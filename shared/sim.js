/* 2D particle physics for colliding worlds: self-gravity + contact pressure + shock heating,
 * with composition-dependent behaviour. No DOM access, so it can run under node for testing.
 *
 * Units: length = Earth radius, mass = Earth mass, G = 1, time = 805.5 s, speed = 7.91 km/s. */
(function (root) {
  'use strict';
  const Lab = root.Lab;
  const { U, MATERIALS, BODIES, SLOTS, ROGUE } = Lab.data;

  const MAX = 3200;
  const V0SQ = (U.V0_KMS * 1000) * (U.V0_KMS * 1000);
  const K_REP = 460, C_NORMAL = 18, C_SHEAR = 3.5, K_COH = 14;
  const TICK = 0.0075;              // time moves in equal ticks, so the same set-up always ends the same way
  const FINE = 340;                  // this many pieces any phone can follow
  const ROCHE_FACTOR = 2.44;
  const SPIN_SHOWN = 2.6;           // days are drawn this many times faster, or nobody would see them turn
  // Melting, boiling and ionisation soak up energy, so very hot matter warms ever more slowly
  const soak = T => 1 + (T / 6500) * (T / 6500);
  const HEAT_SHARE = 0.55;          // rest of the lost energy goes into cracking rock and sound

  const M_CP = MATERIALS.map(m => m.cp), M_MELT = MATERIALS.map(m => m.melt), M_VAP = MATERIALS.map(m => m.vap);
  const M_VBOOST = MATERIALS.map(m => m.vboost), M_COH = MATERIALS.map(m => m.coh), M_DAMP = MATERIALS.map(m => m.damp);

  function createStore() {
    return {
      n: 0,
      px: new Float64Array(MAX), py: new Float64Array(MAX),
      vx: new Float64Array(MAX), vy: new Float64Array(MAX),
      ax: new Float64Array(MAX), ay: new Float64Array(MAX),   // contact + external
      gx: new Float64Array(MAX), gy: new Float64Array(MAX),   // gravity
      mass: new Float64Array(MAX), rad: new Float64Array(MAX),
      temp: new Float32Array(MAX), base: new Float32Array(MAX), seared: new Float32Array(MAX),
      u: new Float32Array(MAX), v: new Float32Array(MAX),     // rest position on the planet, -1..1
      body: new Int16Array(MAX), mat: new Uint8Array(MAX),
      alive: new Uint8Array(MAX), core: new Uint8Array(MAX), boiled: new Uint8Array(MAX), soft: new Uint8Array(MAX),
      order: new Int32Array(MAX), orderN: 0, left: new Float64Array(MAX)
    };
  }

  /* ---------------- force kernels ---------------- */

  function gravity(s, G) {
    const { px, py, mass, rad, alive, gx, gy, n } = s;
    gx.fill(0, 0, n); gy.fill(0, 0, n);
    if (G <= 0) return 0;
    let pe = 0;
    for (let i = 0; i < n; i++) {
      if (!alive[i]) continue;
      const xi = px[i], yi = py[i], mi = mass[i], ri = rad[i];
      let axi = 0, ayi = 0;
      for (let j = i + 1; j < n; j++) {
        if (!alive[j]) continue;
        const dx = px[j] - xi, dy = py[j] - yi;
        const soft = ri + rad[j];
        const inv = 1 / Math.sqrt(dx * dx + dy * dy + 0.36 * soft * soft);
        const inv3 = G * inv * inv * inv;
        const mj = mass[j];
        axi += dx * inv3 * mj; ayi += dy * inv3 * mj;
        gx[j] -= dx * inv3 * mi; gy[j] -= dy * inv3 * mi;
        pe -= G * mi * mj * inv;
      }
      gx[i] += axi; gy[i] += ayi;
    }
    return pe;
  }

  /* Sweep-and-prune over x keeps contact checks cheap even with very mixed particle sizes. */
  function sortOrder(s) {
    const { px, rad, order, left } = s;
    const n = s.orderN;
    for (let k = 0; k < n; k++) { const i = order[k]; left[i] = px[i] - rad[i] * 1.18; }
    for (let k = 1; k < n; k++) {
      const i = order[k], key = left[i];
      let q = k - 1;
      while (q >= 0 && left[order[q]] > key) { order[q + 1] = order[q]; q--; }
      order[q + 1] = i;
    }
  }

  function rebuildOrder(s) {
    let c = 0;
    for (let i = 0; i < s.n; i++) if (s.alive[i]) s.order[c++] = i;
    s.orderN = c;
    const { px, rad } = s;
    const arr = Array.from(s.order.subarray(0, c)).sort((a, b) => (px[a] - rad[a] * 1.18) - (px[b] - rad[b] * 1.18));
    s.order.set(arr);
  }

  function contacts(s, dt, opt, hits) {
    const { px, py, vx, vy, ax, ay, mass, rad, temp, body, mat, order, left, soft } = s;
    const n = s.orderN;
    sortOrder(s);
    const dampScale = 1.0 - opt.elasticity * 0.92;
    const swallow = opt.swallow, nb = opt.nBodies;
    let heat = 0;

    for (let a = 0; a < n; a++) {
      const i = order[a];
      const xi = px[i], yi = py[i], ri = rad[i], bi = body[i], mti = mat[i];
      const limit = xi + ri * 1.18;
      for (let b = a + 1; b < n; b++) {
        const j = order[b];
        if (left[j] > limit) break;
        const dy = py[j] - yi;
        const dc = ri + rad[j], cut = dc * 1.18;
        if (dy > cut || dy < -cut) continue;
        const dx = px[j] - xi;
        const r2 = dx * dx + dy * dy;
        if (r2 >= cut * cut || r2 < 1e-10) continue;
        const bj = body[j];
        if (swallow !== null && bi !== bj && swallow[bi * nb + bj]) continue;

        const r = Math.sqrt(r2), nx = dx / r, ny = dy / r;
        const mi = mass[i], mj = mass[j], mtj = mat[j];
        const mu = (mi * mj) / (mi + mj);
        let fx = 0, fy = 0;

        if (r < dc) {
          const u = (dc - r) / dc;
          let boost = 1;
          const ti = temp[i], tj = temp[j];
          if (ti > M_VAP[mti]) boost += 0.5 * M_VBOOST[mti] * Math.min(1, (ti - M_VAP[mti]) / M_VAP[mti]);
          if (tj > M_VAP[mtj]) boost += 0.5 * M_VBOOST[mtj] * Math.min(1, (tj - M_VAP[mtj]) / M_VAP[mtj]);
          const fRep = -K_REP * mu * (u + 4.2 * u * u) * boost;

          const rvx = vx[j] - vx[i], rvy = vy[j] - vy[i];
          const vn = rvx * nx + rvy * ny;               // < 0 means approaching
          const vt = -rvx * ny + rvy * nx;
          const damp = 0.5 * (M_DAMP[mti] + M_DAMP[mtj]) * dampScale;
          const fDamp = (vn < 0 ? C_NORMAL * damp : C_NORMAL * damp * 0.18 * dampScale) * mu * vn;
          const fTan = bi === bj ? 0 : C_SHEAR * damp * mu * vt;   // no self-friction, so planets keep spinning
          const fN = fRep + fDamp;
          fx = nx * fN - ny * fTan;
          fy = ny * fN + nx * fTan;

          // Motion removed by damping becomes heat. All of it is counted; only real shocks warm the rock
          if (dt > 0) heat += (fDamp * vn + fTan * vt) * dt;
          if (dt > 0 && vn < (bi === bj ? -0.5 : -0.1)) {
            const dE = (fDamp * vn + Math.abs(fTan * vt) * 0.5) * dt;
            if (dE > 0) {
              const k = HEAT_SHARE * dE * V0SQ / (mi + mj);      // same heat per kilogram on both sides
              temp[i] = Math.min(40000, temp[i] + k / (M_CP[mti] * soak(temp[i])));
              temp[j] = Math.min(40000, temp[j] + k / (M_CP[mtj] * soak(temp[j])));
            }
            if (bi !== bj && hits !== null) {
              const sp = -vn, w = sp * mu;
              hits.w += w; hits.x += (xi + px[j]) * 0.5 * w; hits.y += (yi + py[j]) * 0.5 * w;
              hits.vx += (vx[i] + vx[j]) * 0.5 * w; hits.vy += (vy[i] + vy[j]) * 0.5 * w;
              hits.nx += nx * w; hits.ny += ny * w;
              if (sp > hits.speed) hits.speed = sp;
              hits.mats |= (1 << mti) | (1 << mtj);
              const key = bi < bj ? bi * 64 + bj : bj * 64 + bi;
              if (!hits.pairs.has(key)) hits.pairs.add(key);
            }
          }
        } else if (mti !== 4 && mtj !== 4 && !soft[i] && !soft[j]) {
          // Solid strength: disappears as the material melts
          const coh = M_COH[mti] < M_COH[mtj] ? M_COH[mti] : M_COH[mtj];
          if (coh > 0) {
            const melt = M_MELT[mti] < M_MELT[mtj] ? M_MELT[mti] : M_MELT[mtj];
            const t = (temp[i] + temp[j]) * 0.5;
            if (t < melt) {
              const solid = Math.min(1, 1 - (t - melt * 0.25) / (melt * 0.75));
              const q = (cut - r) / (cut - dc);
              const f = K_COH * coh * mu * Math.max(0, solid) * q * (1 - q) * 4;
              fx = nx * f; fy = ny * f;
            }
          }
        }

        ax[i] += fx / mi; ay[i] += fy / mi;
        ax[j] -= fx / mj; ay[j] -= fy / mj;
      }
    }
    return heat;
  }

  /* ---------------- planet templates ---------------- */

  const templateCache = new Map();

  // Delaunay triangulation (Bowyer and Watson): the one with the fewest long, thin triangles
  function delaunay(px, py, n) {
    const x = [...px.subarray(0, n), -1e3, 1e3, 0], y = [...py.subarray(0, n), -1e3, -1e3, 1e3];
    const make = (a, b, c) => {
      if ((x[b] - x[a]) * (y[c] - y[a]) - (y[b] - y[a]) * (x[c] - x[a]) < 0) [b, c] = [c, b];
      const bx = x[b] - x[a], by = y[b] - y[a], cx = x[c] - x[a], cy = y[c] - y[a], d = 2 * (bx * cy - by * cx) || 1e-12;
      const ux = (cy * (bx * bx + by * by) - by * (cx * cx + cy * cy)) / d, uy = (bx * (cx * cx + cy * cy) - cx * (bx * bx + by * by)) / d;
      return { v: [a, b, c], x: x[a] + ux, y: y[a] + uy, r2: ux * ux + uy * uy };
    };
    let list = [make(n, n + 1, n + 2)];
    for (let i = 0; i < n; i++) {
      const edges = new Map(), keep = [];
      for (const t of list) {
        if ((x[i] - t.x) ** 2 + (y[i] - t.y) ** 2 >= t.r2) { keep.push(t); continue; }
        for (let e = 0; e < 3; e++) {
          const a = t.v[e], b = t.v[(e + 1) % 3], key = Math.min(a, b) * 4096 + Math.max(a, b);
          if (edges.has(key)) edges.delete(key); else edges.set(key, [a, b]);
        }
      }
      for (const [a, b] of edges.values()) keep.push(make(a, b, i));
      list = keep;
    }
    return list.map(t => t.v).filter(v => v.every(i => i < n));
  }

  /* Builds a calm, settled planet once: ring lattice, then relaxed under its own gravity. */
  function buildTemplate(type, massScale, detail) {
    const key = `${type}|${massScale.toFixed(2)}|${detail}`;
    if (templateCache.has(key)) return templateCache.get(key);
    const def = BODIES[type];
    const M = def.M * massScale;
    const R = def.R * Math.cbrt(massScale);
    const rings = Math.max(3, Math.round(def.rings * detail));
    const dr = R / (rings + 0.45);

    const pts = [{ ring: 0, j: 0, ang: 0 }];
    const ringStart = [0];
    for (let k = 1; k <= rings; k++) {
      ringStart.push(pts.length);
      const num = 6 * k, off = (k % 2) * (Math.PI / num);
      for (let j = 0; j < num; j++) pts.push({ ring: k, j, ang: (j / num) * Math.PI * 2 + off });
    }
    const N = pts.length;

    // Which layer each particle belongs to
    const layerOf = pts.map(p => {
      const x = p.ring / rings * 0.94;
      for (let i = 0; i < def.layers.length; i++) if (x < def.layers[i].simTo) return i;
      return def.layers.length - 1;
    });
    const count = def.layers.map((_, i) => layerOf.filter(l => l === i).length);
    // A layer too thin for even one ring of particles joins its neighbour, which takes the heavier one's material
    const share = def.massFrac.slice(), matOf = def.layers.map(l => l.mat);
    count.forEach((c, i) => {
      if (c) return;
      let to = i + 1;
      while (to < count.length && !count[to]) to++;
      if (to >= count.length) for (to = i - 1; to > 0 && !count[to]; to--);
      if (share[i] > share[to]) matOf[to] = matOf[i];
      share[to] += share[i];
    });
    let weights = layerOf.map(l => share[l] / count[l]);
    const total = weights.reduce((a, b) => a + b, 0);
    weights = weights.map(w => Math.max(0.6 / N, w / total));
    const total2 = weights.reduce((a, b) => a + b, 0);

    const s = createStore();
    s.n = N;
    for (let i = 0; i < N; i++) {
      const p = pts[i];
      s.px[i] = Math.cos(p.ang) * p.ring * dr;
      s.py[i] = Math.sin(p.ang) * p.ring * dr;
      s.mass[i] = M * weights[i] / total2;
      s.mat[i] = matOf[layerOf[i]];
      s.rad[i] = dr * 0.5;
      s.temp[i] = 50;
      s.alive[i] = 1;
    }
    rebuildOrder(s);

    const opt = { elasticity: 0, swallow: null, nBodies: 1 };
    const h = Math.min(0.008, 0.25 * Math.sqrt(dr / K_REP) * 6);
    let scale = 1;
    for (let it = 0; it < 3; it++) {
      // "Quick-min" relaxation: keep momentum while it helps, stop dead when it overshoots
      s.vx.fill(0, 0, N); s.vy.fill(0, 0, N);
      for (let step = 0; step < 420; step++) {
        gravity(s, 1);
        s.ax.fill(0, 0, N); s.ay.fill(0, 0, N);
        contacts(s, 0, opt, null);
        let power = 0;
        for (let i = 0; i < N; i++) power += s.vx[i] * (s.ax[i] + s.gx[i]) + s.vy[i] * (s.ay[i] + s.gy[i]);
        const keep = power > 0 ? 0.995 : 0;
        let worst = 0;
        for (let i = 0; i < N; i++) {
          s.vx[i] = s.vx[i] * keep + (s.ax[i] + s.gx[i]) * h;
          s.vy[i] = s.vy[i] * keep + (s.ay[i] + s.gy[i]) * h;
          s.px[i] += s.vx[i] * h; s.py[i] += s.vy[i] * h;
          const v2 = s.vx[i] * s.vx[i] + s.vy[i] * s.vy[i];
          if (v2 > worst) worst = v2;
        }
        if (step > 40 && worst < 4e-6) break;
      }
      let mx = 0, my = 0, mm = 0;
      for (let i = 0; i < N; i++) { mx += s.px[i] * s.mass[i]; my += s.py[i] * s.mass[i]; mm += s.mass[i]; }
      mx /= mm; my /= mm;
      let outer = 0;
      for (let i = ringStart[rings]; i < N; i++) outer += Math.hypot(s.px[i] - mx, s.py[i] - my);
      outer = outer / (6 * rings) + 0.45 * dr * scale;
      const f = R / outer;
      for (let i = 0; i < N; i++) {
        s.px[i] = (s.px[i] - mx) * f; s.py[i] = (s.py[i] - my) * f;
        if (it < 2) s.rad[i] *= f;
      }
      if (it < 2) scale *= f;
    }

    // Triangles between neighbouring particles, used to draw the planet surface. Slivers along the
    // rim are left out: the drawn skirt covers them.
    const tris = delaunay(s.px, s.py, N).filter(t => !t.every(i => i >= ringStart[rings])).flat();
    const rest = new Float32Array(tris.length), area = new Float32Array(tris.length / 3);
    for (let t = 0; t < tris.length; t += 3) {
      const [p, q, r] = [tris[t], tris[t + 1], tris[t + 2]];
      area[t / 3] = (s.px[q] - s.px[p]) * (s.py[r] - s.py[p]) - (s.py[q] - s.py[p]) * (s.px[r] - s.px[p]);
    }
    for (let t = 0; t < tris.length; t += 3) {
      for (let e = 0; e < 3; e++) {
        const p = tris[t + e], q = tris[t + ((e + 1) % 3)];
        rest[t + e] = Math.hypot(s.px[p] - s.px[q], s.py[p] - s.py[q]);
      }
    }

    const tpl = {
      N, M, R, rings, dr: dr * scale, ringStart,
      x: Float64Array.from(s.px.subarray(0, N)), y: Float64Array.from(s.py.subarray(0, N)),
      mass: Float64Array.from(s.mass.subarray(0, N)), rad: Float64Array.from(s.rad.subarray(0, N)),
      mat: Uint8Array.from(s.mat.subarray(0, N)), ring: Uint8Array.from(pts, p => p.ring),
      tris: Int32Array.from(tris), rest, area
    };
    templateCache.set(key, tpl);
    return tpl;
  }

  /* ---------------- collision maths ---------------- */

  // Fraction of the two bodies that actually plough into each other (Kegerreis et al. 2020, eq. B1)
  function interactingMass(Rt, Ri, Mt, Mi, b) {
    const d = (Rt + Ri) * (1 - b);
    const cap = R => { const h = Math.min(d, 2 * R); return (Math.PI / 3) * h * h * (3 * R - h); };
    const Vt = (4 / 3) * Math.PI * Rt ** 3, Vi = (4 / 3) * Math.PI * Ri ** 3;
    const rt = Mt / Vt, ri = Mi / Vi;
    return (rt * cap(Rt) + ri * cap(Ri)) / (rt * Vt + ri * Vi);
  }

  // Fraction of the target's thin atmosphere blown away (Kegerreis et al. 2020)
  function atmosphereLoss(target, impactor, b, vcOverVesc) {
    const rhoT = target.M / target.R ** 3, rhoI = impactor.M / impactor.R ** 3;
    const fm = interactingMass(target.R, impactor.R, target.M, impactor.M, b);
    const x = vcOverVesc ** 2 * Math.sqrt(impactor.M / (impactor.M + target.M)) * Math.sqrt(rhoI / rhoT) * fm;
    return Math.max(0, Math.min(1, 0.64 * Math.pow(x, 0.65)));
  }

  /* How a collision goes, from its speed (in escape speeds), how far off-center it is (0 to 1) and
   * the two masses. Same ideas as Leinhardt and Stewart 2012, with limits fitted to this simulation. */
  function outcomeOf(a, b, v, impact) {
    const big = a.M >= b.M ? a : b, small = big === a ? b : a, kind = big.def.kind;
    const ratio = small.M / big.M, half = big.R / (big.R + small.R);      // past `half`, the smaller one's middle misses
    const runs = v > 1.05 + 2.2 * (1 - impact) ** 2;
    if (kind !== 'rocky' && ratio < 0.1) return impact > half + 0.08 && runs ? 'HIT AND RUN' : 'SWALLOWED';
    const shatter = { rocky: 2.35, ice: 3, gas: 3.5 }[kind] * (1 + ratio) ** 2 / (4 * ratio) * (1 + 3 * impact * impact);
    if (v > shatter) return 'SHATTER';
    if (impact > half - 0.2 * Math.sqrt(ratio) && runs) return ratio < 0.3 && v > 2.8 && impact < 0.9 ? 'TORN APART' : 'HIT AND RUN';
    return 'MERGER';
  }

  /* The worlds here are flat, like plates seen from above, and a plate pulls harder along its own plane
   * than a ball does: by 1 + 3/4 s²/d² and smaller terms, where s² is the mean square distance of its
   * matter from its middle. Near contact that adds about a tenth to the energy, so the forecast counts it. */
  const spreads = new Map();
  function spreadOf(b) {
    const key = b.def.key;
    if (!spreads.has(key)) {
      const t = buildTemplate(key, 1, 0.5);
      let m = 0, two = 0, four = 0;
      for (let i = 0; i < t.N; i++) { const q = (t.x[i] ** 2 + t.y[i] ** 2) / (t.R * t.R); m += t.mass[i]; two += t.mass[i] * q; four += t.mass[i] * q * q; }
      spreads.set(key, [two / m, four / m]);
    }
    const [two, four] = spreads.get(key);
    return [two * b.R ** 2, four * b.R ** 4];
  }

  /* "What will happen?" before anything touches: lets the worlds fall as points, from where they are
   * now, until the first two meet. Bodies need name, M, R, bindingJ, def, cx, cy, vx, vy.
   * If those two become one, it carries on with that one and says what a third world does (`then`). */
  const TOUCH = 1.25;      // tides stretch worlds, so they can touch from a little further away than their own sizes
  function forecast(bodies, G = 1, holes = [], deeper = true) {
    const q = bodies.map(b => ({ b, s: spreadOf(b), M: b.M, R: b.R, x: b.cx, y: b.cy, vx: b.vx, vy: b.vy, ax: 0, ay: 0 }))
      .concat(holes.map(h => ({ b: null, s: [0, 0], M: h.M, R: 0, x: h.x, y: h.y, vx: h.vx, vy: h.vy, ax: 0, ay: 0 })));
    const pull = () => {
      for (const p of q) p.ax = p.ay = 0;
      for (let i = 0; i < q.length; i++) for (let j = i + 1; j < q.length; j++) {
        const a = q[i], b = q[j], dx = b.x - a.x, dy = b.y - a.y, d2 = dx * dx + dy * dy + 0.01;
        const k = G / (d2 * Math.sqrt(d2)) * (1 + 0.75 * (a.s[0] + b.s[0]) / d2 + 45 / 64 * (a.s[1] + b.s[1] + 4 * a.s[0] * b.s[0]) / (d2 * d2));
        a.ax += dx * k * b.M; a.ay += dy * k * b.M; b.ax -= dx * k * a.M; b.ay -= dy * k * a.M;
      }
    };
    let closest = { gap: Infinity }, hit = null;
    pull();
    for (let t = 0, n = 0; t < 60 && n < 20000 && !hit; n++) {
      let h = 0.05;
      for (let i = 0; i < bodies.length; i++) for (let j = i + 1; j < bodies.length; j++) {
        const a = q[i], b = q[j], dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy), gap = d - a.R - b.R;
        if (gap < closest.gap) closest = { gap, a: a.b, b: b.b };
        if (gap <= 0) hit = hit || { p: a, q: b, a: a.b, b: b.b, t, dx, dy, d, dvx: b.vx - a.vx, dvy: b.vy - a.vy };
        else h = Math.min(h, Math.max(0.002, 0.1 * (gap + 0.05) / (Math.hypot(b.vx - a.vx, b.vy - a.vy) + 0.2)));
      }
      if (hit) break;
      for (const p of q) { p.vx += p.ax * h / 2; p.vy += p.ay * h / 2; p.x += p.vx * h; p.y += p.vy * h; }
      pull();
      for (const p of q) { p.vx += p.ax * h / 2; p.vy += p.ay * h / 2; }
      t += h;
    }
    const loose = !(G > 0) && bodies.some(b => b.def.kind !== 'rocky');
    if (!hit) return { outcome: 'MISS', gap: closest.gap, a: closest.a, b: closest.b, holes: holes.length, loose, brush: closest.gap < (TOUCH - 1) * (closest.a.R + closest.b.R) };
    const { a, b } = hit, v = Math.hypot(hit.dvx, hit.dvy), vesc = Math.sqrt(2 * G * (a.M + b.M) / (a.R + b.R));
    const impact = Math.min(1, Math.abs(hit.dx * hit.dvy - hit.dy * hit.dvx) / (hit.d * v || 1));
    const small = a.M < b.M ? a : b, big = small === a ? b : a;
    const energyJ = 0.5 * a.M * b.M / (a.M + b.M) * U.M_EARTH_KG * (v * U.V0_KMS * 1000) ** 2;
    const f = {
      a, b, small, big, at: hit.t, vImp: v * U.V0_KMS, vesc: vesc * U.V0_KMS, impact, energyJ, holes: holes.length, loose,
      ratio: energyJ / (small.bindingJ * G), outcome: outcomeOf(a, b, vesc > 0 ? v / vesc : Infinity, impact)
    };
    const other = q.find(p => p.b && p !== hit.p && p !== hit.q);
    if (other && deeper && bodies.length === 3) {
      f.third = other.b;
      if (f.outcome === 'MERGER' || f.outcome === 'SWALLOWED') {
        const { p, q: o } = hit, M = p.M + o.M, mix = k => (p[k] * p.M + o[k] * o.M) / M;
        const one = { name: 'they', def: big.def, M, R: Math.cbrt(p.R ** 3 + o.R ** 3), bindingJ: big.bindingJ * Math.pow(M / big.M, 5 / 3), cx: mix('x'), cy: mix('y'), vx: mix('vx'), vy: mix('vy') };
        f.then = forecast([one, { ...other.b, name: other.b.name, def: other.b.def, M: other.M, R: other.R, bindingJ: other.b.bindingJ, cx: other.x, cy: other.y, vx: other.vx, vy: other.vy }], G, [], false);
        f.together = f.then.outcome !== 'MISS' && f.then.at < 0.35;
      }
    }
    return f;
  }

  /* Where a scenario puts its worlds at the start, in the frame where the total momentum is zero */
  function place(cfg, G = 1) {
    const slots = cfg.slots, mode = cfg.mode;
    const active = mode === 'double' ? [0, 1] : [0, 1, 2];
    const radius = i => BODIES[slots[i].type].R * Math.cbrt(slots[i].massScale);
    const mass = i => BODIES[slots[i].type].M * slots[i].massScale;
    const radii = active.map(radius).sort((a, b) => b - a);
    const S = Math.max(0.55, Math.pow((radii[0] + radii[1]) / 2, 0.92));
    const vm = cfg.approach / U.V0_KMS;
    const ang = cfg.angle * Math.PI / 180;
    const D = cfg.dist;
    const rot = (cfg.rotate || 0) + (cfg.turn || 0), cr = Math.cos(rot), sr = Math.sin(rot);
    const list = [];
    const put = (slot, x, y, vx, vy) => {
      const def = BODIES[slots[slot].type], k = slots[slot].massScale;
      list.push({ slot, def, name: slots[slot].name || def.name, M: mass(slot), R: radius(slot), bindingJ: def.bindingJ * Math.pow(k, 5 / 3),
        cx: x * cr - y * sr, cy: x * sr + y * cr, vx: vx * cr - vy * sr, vy: vx * sr + vy * cr });
    };

    if (mode === 'double') {
      const half = D * 0.65 * S;
      const vx = Math.cos(ang) * vm, vy = Math.sin(ang) * vm;
      put(0, -half, 0, vx, vy);
      put(1, half, 0, -vx, -vy);
    } else if (mode === 'binary') {
      const mA = mass(0), mC = mass(2);
      const sep = 1.45 * (radius(0) + radius(2));
      const mBin = mA + mC;
      const rA = sep * mC / mBin, rC = sep * mA / mBin;
      const vOrb = Math.sqrt(G * mBin / sep);
      const shift = -2.2 * S;
      put(0, shift, -rA, vOrb * mC / mBin, 0);
      put(1, (D + 2.2) * S, Math.sin(ang) * 4.5 * S, -vm * 1.15, -Math.sin(ang) * vm * 0.35);
      put(2, shift, rC, -vOrb * mA / mBin, 0);
    } else if (mode === 'staggered') {
      const d = D * 0.58 * S;
      const vx = Math.cos(ang) * vm, vy = Math.sin(ang) * vm;
      put(0, -d, 0.3 * S, vx, vy * 0.5);
      put(1, d, -0.3 * S, -vx, -vy * 0.5);
      const d3 = D * 0.72 * S + Math.max(2, cfg.stagger) * Math.max(1, S * 0.8);
      const a3 = -Math.PI * 0.48;
      const tx = -Math.cos(a3), ty = -Math.sin(a3);
      const c = Math.cos(ang * 0.5), sn = Math.sin(ang * 0.5);
      put(2, Math.cos(a3) * d3, Math.sin(a3) * d3,
        (tx * c - ty * sn) * vm * 1.15, (ty * c + tx * sn) * vm * 1.15);
    } else {
      const angles = [Math.PI * 0.833, Math.PI * 0.167, -Math.PI * 0.5];
      for (let i = 0; i < 3; i++) {
        const dist = D * 0.72 * S + (i === 2 ? cfg.stagger * Math.max(1, S * 0.8) : 0);
        const a = angles[i];
        const ix = -Math.cos(a), iy = -Math.sin(a);
        put(i, Math.cos(a) * dist, Math.sin(a) * dist,
          (ix * Math.cos(ang) - iy * Math.sin(ang)) * vm,
          (ix * Math.sin(ang) + iy * Math.cos(ang)) * vm);
      }
    }

    let M = 0, x = 0, y = 0, px = 0, py = 0;
    for (const b of list) { M += b.M; x += b.M * b.cx; y += b.M * b.cy; px += b.M * b.vx; py += b.M * b.vy; }
    for (const b of list) {
      b.cx -= x / M; b.cy -= y / M; b.vx -= px / M; b.vy -= py / M;
      // Hand-aimed launches override the scenario's velocities
      const want = cfg.aims && cfg.aims[b.slot];
      if (want) { b.vx = want.vx; b.vy = want.vy; }
    }
    list.scale = S;
    return list;
  }

  /* ---------------- the simulation ---------------- */

  function create(options = {}) {
    const least = options.detail || 1;      // a phone gets coarser worlds, but only when a scene has too many pieces for it
    let detail = least;
    const s = createStore();
    const sim = {
      s, bodies: [], worlds: [], events: [],
      settings: { gravity: 1, elasticity: 0.12 },
      time: 0, ke: 0, pe: 0, holePe: 0, peStart: 0, heat: 0, peakTemp: 288, peakSpeedKms: 0,
      impacted: false, rocheBreached: false, impact: null, minGap: Infinity, closest: Infinity, rocheRatio: Infinity,
      plasma: { active: false, timer: 0, power: 1.8, doom: false },
      holes: [], met: new Set(),
      delivered: { x: 0, y: 0 },   // momentum brought in from outside (cannons, weapons, new worlds)
      detail, scale: 1
    };
    const roll = Lab.worlds.create(sim);
    let touched = new Set();
    let swallow = null;
    let gravityAge = 0, owed = 0, effort = 0;
    // chance, but the same chance every time a scene is loaded
    let seed = 1;
    const random = () => { seed = (seed + 0x6D2B79F5) | 0; let q = Math.imul(seed ^ seed >>> 15, 1 | seed); q = q + Math.imul(q ^ q >>> 7, 61 | q) ^ q; return ((q ^ q >>> 14) >>> 0) / 4294967296; };
    const perG = pe => (sim.settings.gravity > 0 ? pe / sim.settings.gravity : 0);
    // Gravity energy compared with the start: it goes below zero as things fall together
    const gravityEnergy = () => sim.pe + sim.holePe - sim.peStart * sim.settings.gravity;
    const tempBins = new Uint16Array(160);

    const hits = { w: 0, x: 0, y: 0, vx: 0, vy: 0, nx: 0, ny: 0, speed: 0, mats: 0, pairs: null };
    function resetHits() {
      hits.w = hits.x = hits.y = hits.vx = hits.vy = hits.nx = hits.ny = hits.speed = 0;
      hits.mats = 0; hits.pairs = touched;
    }

    function addBody(type, massScale, x, y, vx, vy, slot, options = {}, label = null) {
      const def = { ...BODIES[type], ...(options.name && { name: options.name }), ...(options.look && { look: options.look, atmosphere: null }) };
      const tpl = buildTemplate(type, massScale, detail);
      if (s.n + tpl.N > MAX) return null;
      const id = sim.bodies.length;
      const who = slot >= 0 ? SLOTS[slot] : ROGUE;
      const start = s.n;
      const turned = options.rotate || 0, tc = Math.cos(turned), ts = Math.sin(turned);      // a picture on its side has its particles on their side too, and so the same crash
      const spin = options.spin || 0;        // turning in the plane of the picture; the day itself is only drawn
      for (let k = 0; k < tpl.N; k++) {
        const i = s.n++;
        const lx = tpl.x[k] * tc - tpl.y[k] * ts, ly = tpl.x[k] * ts + tpl.y[k] * tc;
        s.px[i] = x + lx; s.py[i] = y + ly;
        s.vx[i] = vx - spin * ly; s.vy[i] = vy + spin * lx;
        s.ax[i] = s.ay[i] = s.gx[i] = s.gy[i] = 0;
        s.mass[i] = tpl.mass[k]; s.rad[i] = tpl.rad[k];
        s.temp[i] = s.base[i] = def.temp;
        s.u[i] = lx / tpl.R; s.v[i] = ly / tpl.R;
        s.body[i] = id; s.mat[i] = tpl.mat[k];
        s.alive[i] = 1; s.boiled[i] = 0; s.seared[i] = 0; s.soft[i] = 0;
        s.core[i] = tpl.ring[k] / tpl.rings < 0.45 ? 1 : 0;
      }
      const tris = Int32Array.from(tpl.tris, t => t + start);
      const universe = label || who.universe;
      const body = {
        id, type: def.look || type, def, slot, massScale, short: def.name,
        name: `${def.name}-${universe}`, universe, sub: who.sub, accent: who.accent, rgb: who.rgb,
        M: tpl.M, near: tpl.M, R: tpl.R, startM: tpl.M, rings: tpl.rings, bindingJ: def.bindingJ * Math.pow(massScale, 5 / 3),
        start, end: s.n, outerStart: start + tpl.ringStart[tpl.rings],
        tris, rest: tpl.rest, area: tpl.area, broken: new Uint8Array(tris.length / 3),
        cx: x, cy: y, vx, vy, angle: 0, spinPhase: 0, turn: spin, tilt: options.tilt === undefined ? def.tilt : options.tilt, day: options.day || def.spin, noRings: options.rings === false,
        intact: 1, avgTemp: def.temp, sear: 0, atm: def.atmosphere ? 1 : 0, ringsLost: false,
        destroyed: false, absorbed: false, absorbedMass: 0, trail: [], scars: []
      };
      sim.bodies.push(body);
      return body;
    }

    function updateSwallow() {
      const nb = sim.bodies.length;
      let any = false;
      const m = new Uint8Array(nb * nb);
      for (const g of sim.bodies) {
        if (g.def.kind === 'rocky' || g.destroyed) continue;
        for (const small of sim.bodies) {
          if (small === g || !Lab.worlds.devours(g, small)) continue;
          m[g.id * nb + small.id] = m[small.id * nb + g.id] = 1;
          any = true;
        }
      }
      swallow = any ? m : null;
    }

    function load(cfg) {
      s.n = 0; s.orderN = 0;
      sim.bodies = []; sim.events = [];
      sim.time = 0; sim.heat = 0; sim.holePe = 0; sim.peakTemp = 288; sim.peakSpeedKms = 0;
      sim.impacted = false; sim.rocheBreached = false; sim.impact = null; sim.closest = Infinity;
      sim.plasma.active = false; sim.plasma.doom = false; sim.plasma.timer = 0;
      sim.holes = []; sim.delivered.x = 0; sim.delivered.y = 0;
      touched = new Set(); sim.met = new Set(); reported = new Set();
      seed = 1; gravityAge = owed = tracked = 0;

      const list = place(cfg, sim.settings.gravity);
      const pieces = list.reduce((n, q) => n + buildTemplate(cfg.slots[q.slot].type, 1, 1).N, 0);
      detail = sim.detail = pieces <= FINE ? 1 : least;      // the same pieces on both pages mean the same crash
      sim.scale = list.scale;
      for (const q of list) {
        const o = cfg.slots[q.slot];
        addBody(o.type, o.massScale, q.cx, q.cy, q.vx, q.vy, q.slot, { ...o, rotate: (cfg.rotate || 0) + (cfg.turn || 0) });
      }
      refresh();
      sim.ke = 0;
      for (let i = 0; i < s.n; i++) sim.ke += 0.5 * s.mass[i] * (s.vx[i] ** 2 + s.vy[i] ** 2);
      sim.peStart = perG(sim.pe);
      track();
    }

    // Call after bodies are added or changed outside of step()
    function refresh() {
      updateSwallow();
      rebuildOrder(s);
      sim.pe = gravity(s, sim.settings.gravity);
      s.ax.fill(0, 0, s.n); s.ay.fill(0, 0, s.n);
      contacts(s, 0, { elasticity: sim.settings.elasticity, swallow, nBodies: sim.bodies.length }, null);
    }

    function externalForces(h) {
      const p = sim.plasma;
      if (!p.active && !p.doom) return;
      let cx = 0, cy = 0, tm = 0;
      for (const w of sim.worlds) { cx += w.cx * w.M; cy += w.cy * w.M; tm += w.M; }
      if (tm <= 0) return;
      cx /= tm; cy /= tm;
      const [rammer, prey] = p.doom ? ramming() : [];
      for (const b of sim.worlds) {
        let dx = b.cx - cx, dy = b.cy - cy;
        const d = Math.hypot(dx, dy) || 1;
        dx /= d; dy /= d;
        // Same thrust for every world, so F = ma: heavy planets barely move
        const a = Math.min(12, p.power / b.M);
        let tx = (dx * 0.85 - dy * 0.52) * a, ty = (dy * 0.85 + dx * 0.52) * a;
        if (p.doom) {
          // everyone is pushed inward; world B is steered straight at its nearest neighbor
          const k = b === rammer ? 2.1 : 0.45;
          if (b === rammer) {
            const ex = prey.cx - b.cx, ey = prey.cy - b.cy, e = Math.hypot(ex, ey) || 1, u = b.vx - prey.vx, v = b.vy - prey.vy;
            const side = (u * -ey + v * ex) / e;           // cancel the sideways drift, or it would sail past
            dx = -ex / e - ey / e * Math.max(-1, Math.min(1, side)); dy = -ey / e + ex / e * Math.max(-1, Math.min(1, side));
          }
          tx = -dx * a * k; ty = -dy * a * k;
        }
        for (const m of b.members) for (let i = m.start; i < m.end; i++) {
          s.ax[i] += tx; s.ay[i] += ty;
          if (s.alive[i]) { sim.delivered.x += s.mass[i] * tx * h; sim.delivered.y += s.mass[i] * ty * h; }
        }
      }
    }

    // Black holes pull on every particle (and are pulled back equally) and swallow what gets close
    function holeForces(half) {
      let pe = 0, ate = false;
      const G = sim.settings.gravity;
      for (const q of sim.holes) {
        q.ax = 0; q.ay = 0;
        const soft = q.rc * q.rc * 0.6;
        for (let i = 0; i < s.n; i++) {
          if (!s.alive[i]) continue;
          const dx = q.x - s.px[i], dy = q.y - s.py[i];
          const r2 = dx * dx + dy * dy;
          if (r2 < q.rc * q.rc) {
            const m = s.mass[i];
            // give it its pending half-kick first, so no momentum goes missing
            const vx = s.vx[i] + (s.ax[i] + s.gx[i]) * half, vy = s.vy[i] + (s.ay[i] + s.gy[i]) * half;
            q.vx = (q.vx * q.M + vx * m) / (q.M + m);
            q.vy = (q.vy * q.M + vy * m) / (q.M + m);
            q.M += m; q.eaten += m;
            s.alive[i] = 0; ate = true;
            if (sim.events.length < 60) sim.events.push({ type: 'eaten', x: s.px[i], y: s.py[i], hole: q, mat: s.mat[i] });
            continue;
          }
          const inv = 1 / Math.sqrt(r2 + soft), f = G * inv * inv * inv;
          if (r2 < 16 * q.rc * q.rc && s.temp[i] < 9000) s.temp[i] += 40;
          s.ax[i] += dx * f * q.M; s.ay[i] += dy * f * q.M;
          q.ax -= dx * f * s.mass[i]; q.ay -= dy * f * s.mass[i];
          pe -= G * q.M * s.mass[i] * inv;
        }
      }
      if (ate) { rebuildOrder(s); gravityAge = 1; }
      sim.holePe = pe;
    }

    // mass in Earth masses. The capture radius is hugely exaggerated so you can see it feed.
    function addHole(x, y, vx, vy, mass) {
      const q = { x, y, vx, vy, ax: 0, ay: 0, M: mass, startM: mass, eaten: 0, rc: 0.025 + 0.075 * Math.cbrt(mass), trail: [] };
      sim.holes.push(q);
      sim.delivered.x += mass * vx; sim.delivered.y += mass * vy;
      // the gravity energy it arrives with was not there at the start
      const was = sim.holePe;
      holeForces(0);
      sim.peStart += perG(sim.holePe - was);
      return q;
    }

    const partsOf = t => t.members || [t];      // a target is a world, or the loose pieces of one body
    /* Deposit a weapon's energy at a point on a target.
     * (x, y) = where it hits, (dx, dy) = unit vector pointing into the planet.
     * speed = projectile speed in km/s (0 = pure explosion, no momentum). */
    const motion = (b, hit) => {        // motion energy as the target sees it
      let e = 0;
      const add = i => { e += 0.5 * s.mass[i] * ((s.vx[i] - b.vx) ** 2 + (s.vy[i] - b.vy) ** 2); };
      const own = new Set(partsOf(b).map(q => q.id));
      for (const q of partsOf(b)) for (let i = q.start; i < q.end; i++) if (s.alive[i]) add(i);
      for (const [i] of hit) if (!own.has(s.body[i])) add(i);
      return e;
    };
    function strike(o) {
      const b = o.target;
      if (!b || !b.M) return null;
      const E = o.energyJ / U.E0_J;
      const binding = b.bindingJ;
      const ratio = o.energyJ / binding;
      const sigma = b.R * Math.max(0.1, Math.min(1.2, 0.12 + 0.55 * Math.pow(ratio, 0.4)));
      const cx = o.x + o.dx * sigma * 0.35, cy = o.y + o.dy * sigma * 0.35;
      const hit = [];
      let smw2 = 0, smw = 0;
      for (let i = 0; i < s.n; i++) {
        if (!s.alive[i]) continue;
        const dx = s.px[i] - cx, dy = s.py[i] - cy, d2 = dx * dx + dy * dy;
        if (d2 > 9 * sigma * sigma) continue;
        const w = Math.exp(-d2 / (2 * sigma * sigma));
        const d = Math.sqrt(d2) || 1;
        hit.push([i, w, dx / d, dy / d]);
        smw2 += s.mass[i] * w * w; smw += s.mass[i] * w;
      }
      if (!hit.length) return null;
      const kinetic = o.speed > 0 ? 0.45 : 0.6, before = motion(b, hit);
      const v0 = Math.sqrt(2 * kinetic * E / smw2);
      let mx = 0, my = 0;
      for (const [i, w, nx, ny] of hit) {
        const k = Math.min(16, v0 * w);
        const ix = s.mass[i] * nx * k, iy = s.mass[i] * ny * k;
        s.vx[i] += nx * k; s.vy[i] += ny * k;
        mx += ix; my += iy;
        s.temp[i] = Math.min(40000, s.temp[i] + (1 - kinetic) * E * w * w * V0SQ / (smw2 * M_CP[s.mat[i]] * soak(s.temp[i])));
      }
      // The explosion alone cannot change total momentum: spread the recoil over the target
      let tm = 0;
      for (const q of partsOf(b)) for (let i = q.start; i < q.end; i++) if (s.alive[i]) tm += s.mass[i];
      if (tm > 0) for (const q of partsOf(b)) for (let i = q.start; i < q.end; i++) if (s.alive[i]) { s.vx[i] -= mx / tm; s.vy[i] -= my / tm; }
      if (o.speed > 0) {
        const p = 2 * E / (o.speed / U.V0_KMS);     // projectile momentum m v = 2E / v
        for (const [i, w] of hit) { s.vx[i] += o.dx * p * w / smw; s.vy[i] += o.dy * p * w / smw; }
        sim.delivered.x += o.dx * p; sim.delivered.y += o.dy * p;
      }
      sim.heat += Math.max(0, E - (motion(b, hit) - before));
      for (const q of partsOf(b)) q.atm *= Math.max(0, 1 - Math.min(1, 1.4 * Math.sqrt(ratio)));
      const bit = nearest(o.x, o.y), at = bit && partsOf(b).includes(bit.body) ? bit.body : partsOf(b)[0];
      addScar(at, o.x, o.y, b.def.kind === 'rocky' ? 90 * Math.pow(o.energyJ / U.CHICXULUB_J, 0.28) / (b.R * U.R_EARTH_KM) : 0.05 + 0.4 * Math.min(1, Math.pow(ratio, 0.25)));
      sim.peakTemp = Math.max(sim.peakTemp, Math.min(40000, 2000 + 30000 * Math.min(1, ratio)));
      const G = sim.settings.gravity;
      return { body: b, ratio: G > 0 ? ratio / G : Infinity, energyJ: o.energyJ, binding: binding * G };
    }

    // Total momentum bookkeeping, in units of (Earth mass × 7.91 km/s)
    function momentum() {
      let x = 0, y = 0;
      for (let i = 0; i < s.n; i++) {
        if (!s.alive[i]) continue;
        x += s.mass[i] * s.vx[i]; y += s.mass[i] * s.vy[i];
      }
      for (const q of sim.holes) { x += q.M * q.vx; y += q.M * q.vy; }
      return { x, y, dx: sim.delivered.x, dy: sim.delivered.y, cx: x - sim.delivered.x, cy: y - sim.delivered.y };
    }

    function addScar(g, x, y, size) {
      const dx = x - g.cx, dy = y - g.cy, c = Math.cos(-g.angle), sn = Math.sin(-g.angle);
      let u = (dx * c - dy * sn) / g.R, v = (dx * sn + dy * c) / g.R;
      const len = Math.hypot(u, v);
      if (len > 0.9) { u *= 0.9 / len; v *= 0.9 / len; }
      g.scars.push({ u, v, x: dx / g.R, y: dy / g.R, t: sim.time, size: Math.min(0.5, Math.max(0.02, size)) });
      if (g.scars.length > 8) g.scars.shift();
    }

    const gasAt = (g, x, y) => {
      for (let k = g.start; k < g.end; k++) if (s.alive[k] && (s.px[k] - x) ** 2 + (s.py[k] - y) ** 2 < (2.2 * s.rad[k]) ** 2) return true;
      return false;
    };
    // A small body inside a giant: atmospheric drag, fireball, then absorbed
    function plunge(dt) {
      if (swallow === null) return;
      const nb = sim.bodies.length;
      for (const g of sim.bodies) {
        if (g.def.kind === 'rocky') continue;
        g.cx += g.vx * dt; g.cy += g.vy * dt;
        let ix = 0, iy = 0, absorbedAny = false;
        for (const b of sim.bodies) {
          if (!swallow[g.id * nb + b.id] || b.startM > g.startM) continue;      // the small one goes into the big one, never the other way
          for (let i = b.start; i < b.end; i++) {
            if (!s.alive[i]) continue;
            const dx = s.px[i] - g.cx, dy = s.py[i] - g.cy;
            const d2 = dx * dx + dy * dy;
            if (d2 >= g.R * g.R) continue;
            // a giant that has been torn up takes in only what really meets its gas, and only while it outweighs it
            if (g.intact < 0.9 && (g.near < 4 * b.M || !gasAt(g, s.px[i], s.py[i]))) continue;
            const d = Math.sqrt(d2), depth = 1 - d / g.R;
            const rvx = s.vx[i] - g.vx, rvy = s.vy[i] - g.vy;
            const speed2 = rvx * rvx + rvy * rvy;
            const keep = Math.exp(-(0.8 + 9 * depth) * dt);
            const dvx = rvx * (keep - 1), dvy = rvy * (keep - 1);
            s.vx[i] += dvx; s.vy[i] += dvy;
            ix -= dvx * s.mass[i]; iy -= dvy * s.mass[i];
            const lost = 0.5 * s.mass[i] * speed2 * (1 - keep * keep);
            sim.heat += lost;
            s.temp[i] = Math.min(40000, s.temp[i] + 0.5 * lost * V0SQ / (s.mass[i] * M_CP[s.mat[i]] * soak(s.temp[i])));
            const sp = Math.sqrt(speed2);
            if (sp > 0.25) {
              hits.w += sp * s.mass[i]; hits.x += s.px[i] * sp * s.mass[i]; hits.y += s.py[i] * sp * s.mass[i];
              hits.vx += g.vx * sp * s.mass[i]; hits.vy += g.vy * sp * s.mass[i];
              hits.nx += dx / (d || 1) * sp * s.mass[i]; hits.ny += dy / (d || 1) * sp * s.mass[i];
              if (sp > hits.speed) hits.speed = sp;
              hits.mats |= (1 << s.mat[i]) | 16;
              touched.add(b.id < g.id ? b.id * 64 + g.id : g.id * 64 + b.id);
            }
            if (depth > 0.24 || (depth > 0.07 && speed2 < 0.5)) {
              absorbedAny = true;
              absorb(g, b, i, sp, dx / (d || 1), dy / (d || 1));
            }
          }
        }
        if (ix !== 0 || iy !== 0) {
          let gm = 0;
          for (let i = g.start; i < g.end; i++) if (s.alive[i]) gm += s.mass[i];
          if (gm > 0) for (let i = g.start; i < g.end; i++) { s.vx[i] += ix / gm; s.vy[i] += iy / gm; }
        }
        if (absorbedAny) rebuildOrder(s);
      }
    }

    function absorb(g, b, i, speed, nx, ny) {
      let best = -1, bd = Infinity;
      for (let k = g.start; k < g.end; k++) {
        if (!s.alive[k]) continue;
        const dx = s.px[k] - s.px[i], dy = s.py[k] - s.py[i], d = dx * dx + dy * dy;
        if (d < bd) { bd = d; best = k; }
      }
      if (best < 0) return;
      const m = s.mass[i], mk = s.mass[best];
      // share motion and the pull already acting on both, so no momentum goes missing
      for (const a of [s.vx, s.vy, s.ax, s.ay, s.gx, s.gy]) a[best] = (a[best] * mk + a[i] * m) / (mk + m);
      gravityAge = 1;
      s.mass[best] = mk + m;
      s.temp[best] = Math.min(9000, s.temp[best] + 500 + speed * 500);
      // The blast pushes nearby gas outward: a real ripple through the planet
      const kick = Math.min(0.5, 0.12 * speed * Math.sqrt(m / mk));
      const reach = g.R * 0.3;
      let rx = 0, ry = 0, rm = 0;
      for (let k = g.start; k < g.end; k++) {
        if (!s.alive[k]) continue;
        rm += s.mass[k];
        const dx = s.px[k] - s.px[i], dy = s.py[k] - s.py[i], d = Math.hypot(dx, dy);
        if (d > 0.01 && d < reach) {
          const f = kick * (1 - d / reach);
          s.vx[k] += dx / d * f; s.vy[k] += dy / d * f;
          rx += s.mass[k] * dx / d * f; ry += s.mass[k] * dy / d * f;
        }
      }
      if (rm > 0) for (let k = g.start; k < g.end; k++) { s.vx[k] -= rx / rm; s.vy[k] -= ry / rm; }
      s.alive[i] = 0; b.into = g;
      g.absorbedMass += m; g.M += m; b.M = Math.max(0, b.M - m);
      // one dark mark for each world that goes in, sized by that world and not by its crumbs
      if (!b.marked) { b.marked = true; addScar(g, s.px[i] + nx * g.R * 0.08, s.py[i] + ny * g.R * 0.08, 0.08 + 0.8 * Math.pow(b.startM / g.startM, 0.25)); }
      if (sim.events.length < 60) {
        sim.events.push({ type: 'absorb', x: s.px[i], y: s.py[i], vx: g.vx, vy: g.vy, nx, ny, speed, mat: s.mat[i], temp: s.temp[i] });
      }
      let left = 0;
      for (let k = b.start; k < b.end; k++) left += s.alive[k];
      if (left === 0 && !b.absorbed) {
        b.absorbed = true;
      }
    }

    /* A small rocky world caught by a much bigger one. Rock this size has no strength to speak of: it
     * flows like a thick liquid. So once the small world has been hit it goes soft, and when it comes to
     * rest on the big one it spreads out under its own weight and sinks in, iron and all. The particles
     * alone would jam together and sit there like a ball of clay. */
    const DIRS = 48, swell = new Float64Array(DIRS), smoothed = new Float64Array(DIRS);
    function settle(dt) {
      const G = sim.settings.gravity;
      if (!sim.met.size || G <= 0) return;
      for (const b of sim.bodies) {
        if (b.def.kind !== 'rocky' || !sim.met.has(b.id)) continue;
        if (!b.sinkingInto) {
          const g = sim.bodies.find(q => q !== b && q.def.kind === 'rocky' && sim.met.has(q.id) && !q.destroyed && q.intact > 0.8 && b.startM < 0.35 * q.startM);
          if (!g || b.destroyed) continue;
          if (!b.softened) { b.softened = true; s.soft.fill(1, b.start, b.end); }
          const d = Math.hypot(b.cx - g.cx, b.cy - g.cy) || 1;
          const u = b.vx - g.vx + g.turn * (b.cy - g.cy), v = b.vy - g.vy - g.turn * (b.cx - g.cx);      // as seen from the turning ground
          if (d > 1.1 * (g.R + b.R) || u * u + v * v > 0.36 * 2 * G * g.M / d) { b.resting = 0; continue; }
          b.resting = (b.resting || 0) + dt;
          if (b.resting < 0.5) continue;
          b.sinkingInto = g;
          sim.events.push({ type: 'sinking', body: b, into: g, scraps: b.state === 'broken' });
        }
        const g = b.sinkingInto;
        if (g.destroyed || g.intact < 0.5) continue;
        sinkIn(g, b, dt, G);
      }
    }
    function sinkIn(g, b, dt, G) {
      const { px, py, vx, vy, mass, alive } = s, reach = g.R * 2.2;
      b.sunkFor = (b.sunkFor || 0) + dt;
      for (let f = 0; f < b.broken.length; f++) if (!b.broken[f] && random() < dt * 1.2) b.broken[f] = 1;
      // how high the heap stands in each direction
      swell.fill(g.R);
      const dir = (x, y) => Math.floor((Math.atan2(y, x) / 6.2831853 + 1) * DIRS) % DIRS;
      for (let i = b.start; i < b.end; i++) {
        if (!alive[i]) continue;
        const x = px[i] - g.cx, y = py[i] - g.cy, d = Math.hypot(x, y);
        if (d < reach) { const k = dir(x, y); swell[k] = Math.max(swell[k], d); }
      }
      for (let pass = 0; pass < 2; pass++) {
        for (let k = 0; k < DIRS; k++) smoothed[k] = (swell[(k + DIRS - 1) % DIRS] + 2 * swell[k] + swell[(k + 1) % DIRS]) / 4;
        swell.set(smoothed);
      }
      let gone = 0, left = 0, ix = 0, iy = 0;
      const grav = G * g.M / (g.R * g.R);
      for (let i = b.start; i < b.end; i++) {
        if (!alive[i]) continue;
        const x = px[i] - g.cx, y = py[i] - g.cy, d = Math.hypot(x, y) || 1;
        if (d > reach) continue;
        left++;
        const u = vx[i] - g.vx + g.turn * y, v = vy[i] - g.vy - g.turn * x;
        if (u * u + v * v > 1.2 * G * g.M / d) continue;                    // still flying past
        if (s.temp[i] < 4200) s.temp[i] = Math.min(4200, s.temp[i] + 1500 * dt);
        // a slope pushes liquid rock downhill
        const k = dir(x, y), slope = (swell[(k + 1) % DIRS] - swell[(k + DIRS - 1) % DIRS]) / (2 * 6.2831853 / DIRS * d);
        const push = -Math.max(-1.5, Math.min(1.5, slope)) * grav * 1.4 * dt;
        vx[i] += -y / d * push; vy[i] += x / d * push;
        ix -= -y / d * push * mass[i]; iy -= x / d * push * mass[i];
        if (d < g.R + s.rad[i] * 1.5 && random() < dt / (s.mat[i] === 0 ? 0.9 : 2.2)) { drink(g, b, i, d, G); gone++; }
      }
      if (ix || iy) { let m = 0; for (let i = g.start; i < g.end; i++) if (alive[i]) m += mass[i]; for (let i = g.start; i < g.end; i++) { vx[i] += ix / m; vy[i] += iy / m; } }
      if (gone) { rebuildOrder(s); gravityAge = 1; }
      if (left - gone <= 0 && !b.absorbed) { b.absorbed = true; sim.events.push({ type: 'sunk', body: b, into: g }); }
    }
    // One particle joins the big world: its mass goes to the core, and the world swells to match
    function drink(g, b, i, d, G) {
      const { mass, vx, vy, core, alive } = s, m = mass[i];
      let M = 0, near = -1, nd = Infinity, whole = 0, u = 0, v = 0;
      for (let k = g.start; k < g.end; k++) {
        if (!alive[k]) continue;
        whole += mass[k];
        if (core[k]) { M += mass[k]; u += mass[k] * vx[k]; v += mass[k] * vy[k]; }
        const q = (s.px[k] - s.px[i]) ** 2 + (s.py[k] - s.py[i]) ** 2;
        if (q < nd) { nd = q; near = k; }
      }
      if (!(M > 0)) return;
      u /= M; v /= M;
      const du = vx[i] - u, dv = vy[i] - v, f = m / (M + m);
      // the fall to the middle, and the motion it still had, both end as heat
      sim.heat += 0.5 * m * (1 - f) * (du * du + dv * dv) + G * m * whole * Math.max(0, 1.45 / g.R - 1 / d);
      const swellBy = Math.cbrt((whole + m) / whole);
      for (let k = g.start; k < g.end; k++) {
        if (core[k] && alive[k]) {
          vx[k] += du * f; vy[k] += dv * f;
          for (const a of [s.ax, s.ay, s.gx, s.gy]) a[k] = (a[k] * M + a[i] * m) / (M + m);      // and its share of the pull already acting
          mass[k] *= 1 + m / M;
        }
        s.rad[k] *= swellBy;
      }
      if (g.rest === g.sharedRest || !g.sharedRest) { g.sharedRest = g.rest; g.rest = Float32Array.from(g.rest); g.area = Float32Array.from(g.area); }
      for (let k = 0; k < g.rest.length; k++) g.rest[k] *= swellBy;
      for (let k = 0; k < g.area.length; k++) g.area[k] *= swellBy * swellBy;
      g.R *= swellBy; g.M += m; b.M = Math.max(0, b.M - m); g.absorbedMass += m;
      s.temp[near] = Math.min(5200, s.temp[near] + 700); g.sear = 1;
      alive[i] = 0;
      if (sim.events.length < 60) sim.events.push({ type: 'sink', x: s.px[i], y: s.py[i], vx: vx[i], vy: vy[i] });
    }

    /* For a story that jumps ahead: clears away everything that is not part of world g, and lets it cool */
    function skipAhead(g) {
      const was = sim.pe;
      for (let i = 0; i < s.n; i++) {
        if (!s.alive[i]) continue;
        if (s.body[i] === g.id && Math.hypot(s.px[i] - g.cx, s.py[i] - g.cy) < g.R * 1.25) { s.temp[i] = s.base[i]; continue; }
        s.alive[i] = 0; sim.delivered.x -= s.mass[i] * s.vx[i]; sim.delivered.y -= s.mass[i] * s.vy[i];
      }
      for (const b of sim.bodies) { b.trail.length = 0; if (b !== g) b.absorbed = true; }
      refresh(); track();
      sim.peStart += perG(sim.pe - was);
    }
    /* Puts a finished moon on a round orbit, with its planet taking the recoil */
    function addMoon(g, r, angle, sense, name) {
      const m = BODIES.moon.M, v = Math.sqrt(sim.settings.gravity * (g.M + m) / r), c = Math.cos(angle), q = Math.sin(angle), k = m / (g.M + m);
      const was = sim.pe, n = s.n, vx = -q * v * sense, vy = c * v * sense;
      const b = addBody('moon', 1, g.cx + c * r, g.cy + q * r, g.vx + vx * (1 - k), g.vy + vy * (1 - k), -1, { name }, '');
      if (!b) return null;
      b.name = name;
      for (let i = 0; i < n; i++) if (s.alive[i] && s.body[i] === g.id) { s.vx[i] -= vx * k; s.vy[i] -= vy * k; }
      sim.delivered.x += m * g.vx; sim.delivered.y += m * g.vy;
      refresh(); track(); sim.peStart += perG(sim.pe - was); sim.met.add(b.id);
      return b;
    }

    /* Move the clock on by `want`. Time is paid in whole ticks, and each tick depends only on how things
     * stand, never on the speed of the computer. What is left over is owed to the next call (and drawn,
     * see shown). `each` runs after every tick, and can stop the clock by returning false. */
    function advance(want, each) {
      if (s.n === 0 || want <= 0) return 0;
      const from = sim.time;
      owed += want; effort = 0;
      while (owed >= TICK - 1e-9 && effort < 14) {
        const dt = tick();
        owed -= dt;
        if (each && each(dt) === false) { owed = 0; break; }
      }
      owed = Math.max(0, Math.min(owed, TICK));          // too much for this computer: the film runs slower, and ends the same
      return sim.time - from;
    }
    /* Between two ticks, draw everything a little further along its path, then put it back exactly */
    const kept = [new Float64Array(MAX), new Float64Array(MAX)];
    function shown(draw) {
      const n = s.n, h = owed, moved = [...sim.bodies, ...sim.worlds, ...sim.holes], was = moved.map(b => (b.rc ? [b.x, b.y] : [b.cx, b.cy])), time = sim.time;
      if (h <= 0 || !time) return draw();
      kept[0].set(s.px.subarray(0, n)); kept[1].set(s.py.subarray(0, n));
      for (let i = 0; i < n; i++) { s.px[i] += s.vx[i] * h; s.py[i] += s.vy[i] * h; }
      for (const b of moved) if (b.rc) { b.x += b.vx * h; b.y += b.vy * h; } else { b.cx += b.vx * h; b.cy += b.vy * h; }
      sim.time += h;
      try { draw(); } finally {
        s.px.set(kept[0].subarray(0, n)); s.py.set(kept[1].subarray(0, n)); sim.time = time;
        moved.forEach((b, i) => { if (b.rc) [b.x, b.y] = was[i]; else [b.cx, b.cy] = was[i]; });
      }
    }

    function tick() {
      let mx = 0, my = 0, mm = 0;
      for (const b of sim.bodies) { mx += b.vx * b.M; my += b.vy * b.M; mm += b.M; }
      mx /= mm || 1; my /= mm || 1;
      let vmax = 0.5, rmin = 1;
      for (let i = 0; i < s.n; i += 3) {
        if (!s.alive[i]) continue;
        const dx = s.vx[i] - mx, dy = s.vy[i] - my, v2 = dx * dx + dy * dy;
        if (v2 > vmax * vmax && v2 < 900) vmax = Math.sqrt(v2);
        if (s.rad[i] < rmin) rmin = s.rad[i];
      }
      const hStable = Math.max(0.0012, Math.min(0.008, 0.55 * rmin / vmax, 2.4 * Math.sqrt(rmin / K_REP)));
      let sub = Math.max(1, Math.ceil(TICK / hStable)), total = TICK;
      effort += sub;
      const h = total / sub, half = h * 0.5;
      const G = sim.settings.gravity;
      const opt = { elasticity: sim.settings.elasticity, swallow, nBodies: sim.bodies.length };
      resetHits();
      const { px, py, vx, vy, ax, ay, gx, gy, alive } = s;

      for (let k = 0; k < sub; k++) {
        const n = s.n;
        for (let i = 0; i < n; i++) {
          if (!alive[i]) continue;
          vx[i] += (ax[i] + gx[i]) * half; vy[i] += (ay[i] + gy[i]) * half;
          px[i] += vx[i] * h; py[i] += vy[i] * h;
        }
        for (const q of sim.holes) {
          q.vx += q.ax * half; q.vy += q.ay * half;
          q.x += q.vx * h; q.y += q.vy * h;
        }
        gravityAge += h;
        if (gravityAge >= 0.012) { sim.pe = gravity(s, G); gravityAge = 0; }
        ax.fill(0, 0, n); ay.fill(0, 0, n);
        sim.heat += contacts(s, h, opt, hits);
        externalForces(h);
        plunge(h);
        if (sim.holes.length) {
          holeForces(half);
          for (const q of sim.holes) { q.vx += q.ax * half; q.vy += q.ay * half; }
        }
        for (let i = 0; i < n; i++) {
          if (!alive[i]) continue;
          vx[i] += (ax[i] + gx[i]) * half; vy[i] += (ay[i] + gy[i]) * half;
        }
        if (justMet((k + 1) * h) && k + 1 < sub) total = (k + 1) * h, sub = k + 1;
      }
      settle(total);
      sim.time += total;

      // Cooling, boiling, kinetic energy
      let ke = 0, boils = 0, live = 0;
      tempBins.fill(0);
      for (let i = 0; i < s.n; i++) {
        if (!alive[i]) continue;
        ke += 0.5 * s.mass[i] * (vx[i] * vx[i] + vy[i] * vy[i]);
        let t = s.temp[i];
        const ex = t - s.base[i], burnt = (ex - 120) / 700;
        if (burnt > s.seared[i]) s.seared[i] = Math.min(1, burnt);      // seas and forests do not grow back
        if (ex > 1) { t -= Math.min(ex, (0.03 * ex + 3e-6 * ex * ex) * total); s.temp[i] = t; }
        tempBins[Math.min(159, t / 250 | 0)]++; live++;
        // deep inside a whole world the pressure keeps hot ice dense, so it cannot boil there
        const home = sim.bodies[s.body[i]];
        if (!s.boiled[i] && t > M_VAP[s.mat[i]] && !(s.mat[i] === 3 && home.intact > 0.6 && (px[i] - home.cx) ** 2 + (py[i] - home.cy) ** 2 < 0.5 * home.R * home.R)) {
          s.boiled[i] = 1;
          if (boils++ < 12) sim.events.push({ type: 'vapor', x: px[i], y: py[i], vx: vx[i], vy: vy[i], mat: s.mat[i], r: s.rad[i] });
        }
      }
      for (const q of sim.holes) {
        ke += 0.5 * q.M * (q.vx * q.vx + q.vy * q.vy);
        const last = q.trail[q.trail.length - 1];
        if (!last || Math.hypot(q.x - last.x, q.y - last.y) > 0.2) { q.trail.push({ x: q.x, y: q.y }); if (q.trail.length > 60) q.trail.shift(); }
      }
      sim.ke = ke;
      let bin = 159;
      for (let seen = 0; bin > 0; bin--) { seen += tempBins[bin]; if (seen > live * 0.01) break; }
      if (bin * 250 > sim.peakTemp) sim.peakTemp = bin * 250;

      const p = sim.plasma;
      if (p.active || p.doom) {
        p.timer -= total;
        if (p.timer <= 0) { p.active = false; p.doom = false; }
      }

      track(total);
      reportHits();
      return total;
    }

    function reportHits() {
      if (hits.w <= 0) return;
      const w = hits.w;
      sim.events.push({
        type: 'hit', x: hits.x / w, y: hits.y / w, vx: hits.vx / w, vy: hits.vy / w,
        nx: hits.nx / w, ny: hits.ny / w, speed: hits.speed, mats: hits.mats, weight: w
      });
    }

    // A stray chip landing on a world is not a collision of worlds: both have to be mostly in one
    // piece, and close enough for their main bodies to touch (tides can stretch them a little)
    const whole = w => !!w && w.up && w.whole > Lab.worlds.WHOLE;
    const pairOf = key => [sim.bodies[Math.floor(key / 64)], sim.bodies[key % 64]];
    // They meet when their edges do, which is the moment the forecast is about. Worlds stretched by tides
    // can touch a little sooner; if they only brush like that, they meet where they come closest.
    const meeting = (key, t) => {
      const [p, q] = pairOf(key), a = p && p.world, b = q && q.world;
      if (reported.has(key) || a === b || !whole(a) || !whole(b)) return null;
      const u = a.vx - b.vx, v = a.vy - b.vy, x = a.cx - b.cx + u * t, y = a.cy - b.cy + v * t, d = Math.hypot(x, y) / (a.R + b.R);
      return d <= 1 || (d < TOUCH && x * u + y * v >= 0) ? [a, b] : null;
    };

    // End the step at the very moment two worlds touch. Otherwise a fast clock lets them sink into each
    // other and slow down first, and the same crash would be measured as a gentler one
    function justMet(t) {
      const l = sim.worlds;
      for (let i = 0; i < l.length; i++) for (let j = i + 1; j < l.length; j++) {
        const a = l[i], b = l[j];
        if (Math.hypot(a.cx - b.cx + (a.vx - b.vx) * t, a.cy - b.cy + (a.vy - b.vy) * t) <= a.R + b.R) touched.add(Math.min(a.id, b.id) * 64 + Math.max(a.id, b.id));
      }
      for (const key of touched) if (meeting(key, t)) return true;
      return false;
    }

    function onFirstContact(a, b) {
      for (const p of a.members) for (const q of b.members) reported.add(Math.min(p.id, q.id) * 64 + Math.max(p.id, q.id));
      const dx = b.cx - a.cx, dy = b.cy - a.cy, dvx = b.vx - a.vx, dvy = b.vy - a.vy;
      const d = Math.hypot(dx, dy) || 1, v = Math.hypot(dvx, dvy) || 1e-6;
      const impact = Math.min(1, Math.abs(dx * dvy - dy * dvx) / (d * v));
      const vesc = Math.sqrt(2 * Math.max(0.01, sim.settings.gravity) * (a.M + b.M) / (a.R + b.R));
      const mu = a.M * b.M / (a.M + b.M) * U.M_EARTH_KG;
      const energyJ = 0.5 * mu * (v * U.V0_KMS * 1000) ** 2;
      const small = a.startM < b.startM ? a : b;
      const info = {
        a, b, vKms: v * U.V0_KMS, vOverVesc: v / vesc, impact, energyJ,
        small, bindingRatio: energyJ / (small.bindingJ * sim.settings.gravity), atmLoss: [],
        outcome: outcomeOf(a, b, v / vesc, impact), time: sim.time
      };
      for (const [w, i] of [[a, b], [b, a]]) for (const t of w.members) {
        if (!t.def.atmosphere || !t.def.atmosphere.strippable || t.atm <= 0) continue;
        const x = atmosphereLoss(w, i, impact, v / vesc);
        t.atm *= 1 - x;
        info.atmLoss.push({ body: t, x });
      }
      // a blow worth a few percent of a world's binding energy melts its whole surface (less if it only clips)
      for (const w of [a, b]) for (const t of w.members) t.sear = Math.max(t.sear, Math.min(1, energyJ * (1 - impact * impact) / w.bindingJ / 0.05));
      if (!sim.impact) sim.impact = info;
      sim.impacted = true;
      sim.events.push({ type: 'contact', info });
    }

    // The nearest surviving piece to a point
    function nearest(x, y) {
      let best = -1, bd = Infinity;
      for (let i = 0; i < s.n; i++) {
        if (!s.alive[i]) continue;
        const d = Math.hypot(s.px[i] - x, s.py[i] - y);
        if (d < bd) { bd = d; best = i; }
      }
      return best < 0 ? null : { i: best, x: s.px[best], y: s.py[best], dist: bd, body: sim.bodies[s.body[best]] };
    }

    // A broken world's center can end up following a small chip. Look for its biggest clump
    function recenter(b) {
      const r2 = (b.R * 1.1) ** 2;
      const around = (x, y) => {
        let m = 0;
        for (let i = b.start; i < b.end; i++) if (s.alive[i] && (s.px[i] - x) ** 2 + (s.py[i] - y) ** 2 <= r2) m += s.mass[i];
        return m;
      };
      let best = -1, most = around(b.cx, b.cy) * 1.3;
      for (let i = b.start; i < b.end; i++) {
        if (!s.alive[i]) continue;
        const m = around(s.px[i], s.py[i]);
        if (m > most) { most = m; best = i; }
      }
      if (best < 0) return;
      b.cx = s.px[best]; b.cy = s.py[best]; b.vx = s.vx[best]; b.vy = s.vy[best];
      b.trail.length = 0;
    }

    let reported = new Set(), tracked = 0;
    function track(dt = 0) {
      tracked++;
      const { px, py, vx, vy, mass, alive, core, temp, body: owner } = s;
      for (const b of sim.bodies) {
        let sumT = 0, count = 0, M = 0, x = 0, y = 0, wx = 0, wy = 0, c = 0;
        for (let i = b.start; i < b.end; i++) {
          if (!alive[i]) continue;
          count++; sumT += temp[i]; M += mass[i];
          if (core[i]) { x += px[i]; y += py[i]; c++; }
        }
        if (count === 0) { b.intact = b.M = b.near = 0; continue; }
        if (dt > 0 && b.intact < 0.6 && !b.destroyed && (tracked + b.id) % 24 === 0) recenter(b);
        // Follow the main clump: start where it should be now, then settle onto nearby particles
        let gx = b.cx + b.vx * dt, gy = b.cy + b.vy * dt;
        if (dt === 0 && c > 0) { gx = x / c; gy = y / c; }
        const win = (b.R * 1.1) ** 2;
        for (let it = 0; it < 3; it++) {
          let sx = 0, sy = 0, sm = 0; wx = 0; wy = 0;
          for (let i = b.start; i < b.end; i++) {
            if (!alive[i]) continue;
            const dx = px[i] - gx, dy = py[i] - gy;
            if (dx * dx + dy * dy > win) continue;
            const m = mass[i];
            sx += px[i] * m; sy += py[i] * m; wx += vx[i] * m; wy += vy[i] * m; sm += m;
          }
          if (sm <= 0) {          // lost it: jump to the first surviving particle
            for (let i = b.start; i < b.end; i++) if (alive[i]) { gx = px[i]; gy = py[i]; break; }
            continue;
          }
          gx = sx / sm; gy = sy / sm; b.vx = wx / sm; b.vy = wy / sm;
        }
        b.cx = gx; b.cy = gy;
        b.M = M;
        b.avgTemp = sumT / count;
        const r2 = (b.R * 1.4) ** 2;
        let inside = 0, near = 0, cross = 0, dot = 0, L = 0, I = 0;
        for (let i = b.start; i < b.end; i++) {
          if (!alive[i]) continue;
          const dx = px[i] - b.cx, dy = py[i] - b.cy;
          if (dx * dx + dy * dy <= r2) {
            inside++; near += mass[i];
            L += mass[i] * (dx * (vy[i] - b.vy) - dy * (vx[i] - b.vx)); I += mass[i] * (dx * dx + dy * dy);
          }
          if (core[i]) {
            cross += s.u[i] * dy - s.v[i] * dx;
            dot += s.u[i] * dx + s.v[i] * dy;
          }
        }
        b.intact = inside / (b.end - b.start); b.near = near;
        if (dot !== 0 || cross !== 0) b.angle = Math.atan2(cross, dot);
        if (I > 0) b.turn = L / I;          // how fast it is really turning in the plane of the picture
        b.spinPhase += dt * Math.hypot(b.day, b.def.kind === 'rocky' ? 0 : b.turn) * SPIN_SHOWN;

        // Break surface triangles that have been stretched apart
        const t = b.tris, rest = b.rest;
        for (let k = 0, f = 0; k < t.length; k += 3, f++) {
          if (b.broken[f]) continue;
          const p = t[k], q = t[k + 1], r = t[k + 2];
          if (!alive[p] || !alive[q] || !alive[r]) { b.broken[f] = 1; continue; }
          // torn, crushed flat, folded over or melted: it is no longer a piece of surface
          const lim = 1.65;
          const area = (px[q] - px[p]) * (py[r] - py[p]) - (py[q] - py[p]) * (px[r] - px[p]);
          const squash = area / b.area[f];
          if (squash < 0.4 || squash > 2.2 || s.temp[p] + s.temp[q] + s.temp[r] > 24000 ||
              Math.hypot(px[p] - px[q], py[p] - py[q]) > rest[k] * lim ||
              Math.hypot(px[q] - px[r], py[q] - py[r]) > rest[k + 1] * lim ||
              Math.hypot(px[r] - px[p], py[r] - py[p]) > rest[k + 2] * lim) b.broken[f] = 1;
        }

        const last = b.trail[b.trail.length - 1];
        if (dt > 0 && !b.destroyed && (!last || Math.hypot(b.cx - last.x, b.cy - last.y) > 0.14 * Math.max(1, sim.scale * 0.6))) {
          b.trail.push({ x: b.cx, y: b.cy });
          if (b.trail.length > 150) b.trail.shift();
        }
      }

      roll.update(dt);
      let gap = Infinity, roche = Infinity, speed = 0;
      const list = sim.worlds;
      for (let i = 0; i < list.length; i++) {
        const a = list[i];
        for (let j = i + 1; j < list.length; j++) {
          const b = list[j];
          const d = Math.hypot(a.cx - b.cx, a.cy - b.cy);
          gap = Math.min(gap, d - a.R - b.R);
          // the closest these two came during the step: a fast pass can begin and end between two pictures
          const rx = b.cx - a.cx, ry = b.cy - a.cy, ux = b.vx - a.vx, uy = b.vy - a.vy, back = Math.max(-dt, Math.min(0, -(rx * ux + ry * uy) / (ux * ux + uy * uy || 1)));
          sim.closest = Math.min(sim.closest, Math.hypot(rx + ux * back, ry + uy * back) - a.R - b.R);
          speed = Math.max(speed, Math.hypot(a.vx - b.vx, a.vy - b.vy) * U.V0_KMS);
          const big = a.M >= b.M ? a : b, small = big === a ? b : a;
          const dr = ROCHE_FACTOR * big.R * Math.cbrt((big.def.density) / (small.def.density));
          if (sim.settings.gravity > 0) roche = Math.min(roche, d / Math.max(dr, a.R + b.R));
        }
      }
      sim.minGap = gap;
      sim.rocheRatio = roche;
      if (speed > sim.peakSpeedKms) sim.peakSpeedKms = speed;
      if (!sim.rocheBreached && roche <= 1 && sim.time > 0) {
        sim.rocheBreached = true;
        sim.events.push({ type: 'roche' });
      }
      for (const key of touched) {
        const [p, q] = pairOf(key);
        if (!p || !q || reported.has(key) || p.world === q.world) continue;
        sim.met.add(p.id); sim.met.add(q.id);
        const pair = meeting(key, 0);
        if (pair) onFirstContact(...pair);
        else if (!whole(p.world) || !whole(q.world)) sim.impacted = true;      // debris is landing, so count where it goes
      }
      touched.clear();
    }

    /* Where did all the material end up? "In orbit" means it will go round and miss the main body;
     * bound matter on a path that hits it is only falling back. Worlds nothing has touched yet do not count. */
    function fate() {
      const { px, py, vx, vy, mass, alive, body, n } = s;
      const G = sim.settings.gravity, none = { falling: 0, orbit: 0, escaped: 0, waiting: [], coming: [], apart: null, core: 0, coreR: 0 };
      const met = b => sim.met.has(b.id) || b.destroyed;
      const waiting = sim.worlds.filter(w => !w.met);
      let total = 0, big = null;
      for (let i = 0; i < n; i++) if (alive[i] && met(sim.bodies[body[i]])) total += mass[i];
      if (!sim.impacted || total <= 0) return { ...none, merged: 100, total, waiting };
      for (const w of sim.worlds) if (w.met && (!big || w.M > big.M)) big = w;
      if (!big) for (const b of sim.bodies) if (met(b) && !b.destroyed && b.M > 0 && (!big || b.M > big.M)) big = b;      // only wreckage: its biggest clump
      if (!big) return { ...none, merged: 0, escaped: 100, total, waiting };
      let cx = big.cx, cy = big.cy, cvx = big.vx, cvy = big.vy, Mc = big.M, grow = 1;
      for (let it = 0; it < 3; it++) {
        const Rz = big.R * 1.45 * grow;
        let m = 0, x = 0, y = 0, u = 0, v = 0;
        for (let i = 0; i < n; i++) {
          if (!alive[i]) continue;
          const dx = px[i] - cx, dy = py[i] - cy;
          if (dx * dx + dy * dy > Rz * Rz) continue;
          m += mass[i]; x += mass[i] * px[i]; y += mass[i] * py[i]; u += mass[i] * vx[i]; v += mass[i] * vy[i];
        }
        if (m <= 0) break;
        cx = x / m; cy = y / m; cvx = u / m; cvy = v / m; Mc = m;
        grow = Math.cbrt(Math.max(1, m / big.M));
      }
      const R = big.R * grow, Rz = R * 1.45, GM = G * Mc;
      // bound to the main world on an orbit that never comes down to it, as the finished Moon is
      const circling = b => {
        const x = b.cx - cx, y = b.cy - cy, u = b.vx - cvx, v = b.vy - cvy, mu = G * (Mc + b.M), e = (u * u + v * v) / 2 - mu / Math.hypot(x, y), h = x * v - y * u;
        return e < 0 && -mu / (2 * e) * (1 - Math.sqrt(Math.max(0, 1 + 2 * e * h * h / (mu * mu)))) > R + b.R;
      };
      // a whole world still on its way in has only been touched by spray: it is neither merged nor lost yet
      const coming = sim.worlds.filter(b => b !== big && b.met && whole(b) && Math.hypot(b.cx - cx, b.cy - cy) > 1.35 * (R + b.R) && (b.cx - cx) * (b.vx - cvx) + (b.cy - cy) * (b.vy - cvy) < 0 && !circling(b));
      const late = new Set(coming.flatMap(w => w.members));
      for (const b of late) for (let i = b.start; i < b.end; i++) if (alive[i]) total -= mass[i];
      // matter heaped on the main body, touching it and turning with it, is part of it and not "in orbit"
      let L = 0, I = 0;
      const inner = new Uint8Array(n), stack = [], open = [];
      for (let i = 0; i < n; i++) {
        if (!alive[i]) continue;
        const x = px[i] - cx, y = py[i] - cy, d2 = x * x + y * y;
        if (d2 <= Rz * Rz) { inner[i] = 1; stack.push(i); if (d2 < R * R) { L += mass[i] * (x * (vy[i] - cvy) - y * (vx[i] - cvx)); I += mass[i] * d2; } }
        else if (d2 < 9 * R * R) open.push(i);
      }
      const turn = I > 0 ? L / I : 0;
      for (const i of open) {
        const x = px[i] - cx, y = py[i] - cy, u = vx[i] - cvx + turn * y, v = vy[i] - cvy - turn * x;
        if (u * u + v * v > 0.12 * 2 * GM / Math.hypot(x, y)) inner[i] = 2;      // moving too fast to be resting there
      }
      while (stack.length && open.length) {
        const i = stack.pop();
        if ((px[i] - cx) ** 2 + (py[i] - cy) ** 2 < R * R) continue;
        for (let k = open.length - 1; k >= 0; k--) {
          const j = open[k];
          if (inner[j]) { if (inner[j] === 2) { open[k] = open[open.length - 1]; open.pop(); } continue; }
          const reach = (s.rad[i] + s.rad[j]) * 1.2, dx = px[i] - px[j], dy = py[i] - py[j];
          if (dx * dx + dy * dy < reach * reach) { inner[j] = 1; stack.push(j); open[k] = open[open.length - 1]; open.pop(); }
        }
      }
      let merged = 0, falling = 0, orbit = 0;
      for (let i = 0; i < n; i++) {
        if (!alive[i] || !met(sim.bodies[body[i]]) || late.has(sim.bodies[body[i]])) continue;
        const x = px[i] - cx, y = py[i] - cy, u = vx[i] - cvx, v = vy[i] - cvy, d = Math.hypot(x, y);
        if (inner[i] === 1) { merged += mass[i]; continue; }
        const e = 0.5 * (u * u + v * v) - GM / d;
        if (e >= 0) continue;
        const h = x * v - y * u, closest = h * h / GM / (1 + Math.sqrt(Math.max(0, 1 + 2 * e * h * h / (GM * GM))));
        if (closest > R) orbit += mass[i]; else falling += mass[i];
      }
      // a second world still whole and clear of the first: did it get away, or will it be back?
      let apart = null;
      for (const b of sim.worlds) {
        if (b === big || coming.includes(b) || !b.met || !whole(b) || (apart && apart.body.M > b.M)) continue;
        const d = Math.hypot(b.cx - cx, b.cy - cy);
        if (d < 1.35 * (R + b.R)) continue;
        apart = { body: b, gone: 0.5 * ((b.vx - cvx) ** 2 + (b.vy - cvy) ** 2) - G * (Mc + b.M) / d >= 0 };
      }
      const pct = v => Math.round(100 * v / total), mp = pct(merged), fp = pct(falling), op = pct(orbit);
      return { merged: mp, falling: fp, orbit: op, escaped: Math.max(0, 100 - mp - fp - op), total, waiting, coming, apart, big, core: merged, coreR: Rz };
    }

    function detonate(w) {
      if (!whole(w)) return null;      // no core left to set off
      const vesc = Math.sqrt(2 * Math.max(0.3, sim.settings.gravity) * w.M / w.R);
      // Only what is still around the core feels it; pieces thrown clear earlier are out of reach
      const near = [];
      let tm = 0, mx = 0, my = 0;
      for (const b of w.members) {
        b.destroyed = true; b.atm = 0; b.broken.fill(1);
        for (let i = b.start; i < b.end; i++) {
          if (!s.alive[i] || Math.hypot(s.px[i] - w.cx, s.py[i] - w.cy) > w.R * 1.6) continue;
          near.push(i);
          tm += s.mass[i]; mx -= s.mass[i] * s.vx[i]; my -= s.mass[i] * s.vy[i];
        }
      }
      for (const i of near) {
        const dx = s.px[i] - w.cx, dy = s.py[i] - w.cy, r = Math.hypot(dx, dy) || 0.01;
        const f = vesc * 2.0 * (0.65 + 0.75 * r / w.R + random() * 0.35);
        s.vx[i] += dx / r * f; s.vy[i] += dy / r * f;
        s.temp[i] = 9000 + random() * 9000;
      }
      for (const i of near) { mx += s.mass[i] * s.vx[i]; my += s.mass[i] * s.vy[i]; }
      for (const i of near) { s.vx[i] -= mx / tm; s.vy[i] -= my / tm; }
      sim.heat += w.bindingJ / U.E0_J;
      sim.peakTemp = Math.max(sim.peakTemp, 18000);
      sim.events.push({ type: 'detonate', world: w, x: w.cx, y: w.cy });
      roll.update(0);
      return w;
    }

    // Sabotage throws world B (or whatever B has become part of) at its nearest neighbor
    function ramming() {
      const first = sim.bodies.find(q => q.slot === 1), b = first && first.world;
      if (!whole(b)) return [];
      let best = null, near = Infinity;
      for (const q of sim.worlds) {
        const d = Math.hypot(q.cx - b.cx, q.cy - b.cy) - q.R;
        if (q !== b && whole(q) && d < near) { near = d; best = q; }
      }
      return best ? [b, best] : [];
    }

    function fire(doom) {
      const p = sim.plasma;
      p.active = !doom; p.doom = doom;
      p.timer = doom ? 1.8 : 1.6;
    }

    function spawn(type, x, y, vx, vy) {
      detail = least;
      const b = addBody(type, 1, x, y, vx, vy, -1, {}, `X${sim.bodies.length + 1}`);
      if (b) { const was = sim.pe; sim.delivered.x += b.M * vx; sim.delivered.y += b.M * vy; refresh(); track(); sim.peStart += perG(sim.pe - was); }
      return b;
    }

    function topSpeed() {
      let v = 0;
      for (const a of sim.worlds) for (const b of sim.worlds) if (b.id > a.id) v = Math.max(v, Math.hypot(a.vx - b.vx, a.vy - b.vy) * U.V0_KMS);
      return v;
    }
    function aim(w, vx, vy) {
      const dvx = vx - w.vx, dvy = vy - w.vy;
      for (const b of w.members) {
        for (let i = b.start; i < b.end; i++) { s.vx[i] += dvx; s.vy[i] += dvy; }
        b.vx += dvx; b.vy += dvy;
      }
      w.vx = vx; w.vy = vy;
      // before the start the top speed is simply what the arrows say
      if (sim.time === 0) sim.peakSpeedKms = topSpeed(); else sim.peakSpeedKms = Math.max(sim.peakSpeedKms, topSpeed());
    }

    Object.assign(sim, { whole, nearest, load, advance, step: want => advance(want), shown, ahead: () => owed, fate, detonate, fire, ramming, spawn, aim, refresh, skipAhead, addMoon, strike, addHole, momentum, gravityEnergy });
    return sim;
  }

  Lab.sim = { create, forecast, place, outcomeOf, atmosphereLoss, buildTemplate, ROCHE_FACTOR, MAX, TICK };
})(typeof globalThis !== 'undefined' ? globalThis : this);
