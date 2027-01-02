/* The shared "game": scenario state, main loop, camera, effects, weapons, sound and input.
 * Each page (desktop, phone) builds its own controls on top of this. */
(function (root) {
  'use strict';
  const Lab = root.Lab;
  const { U, BODIES, PRESETS, SLOTS, formatSci } = Lab.data;

  const MOM = U.M_EARTH_KG * U.V0_KMS * 1000;   // sim momentum unit in kg·m/s
  const rand = (a, b) => a + Math.random() * (b - a);

  /* ---------------- visual effects ---------------- */
  function createFx() {
    const fx = {
      sparks: [], puffs: [], lights: [], shots: [], rings: [], bursts: [], beams: null,
      reset() { this.sparks = []; this.bursts = []; this.puffs = []; this.lights = []; this.shots = []; this.rings = []; this.beams = null; },
      spark(x, y, vx, vy, temp, life, width = 1) {
        if (this.sparks.length < 900) this.sparks.push({ x, y, vx, vy, temp, life: 1, decay: 1 / life, width });
      },
      puff(x, y, vx, vy, r, color, alpha, life, grow = 1.6, air = false) {
        if (this.puffs.length < 220) this.puffs.push({ x, y, vx, vy, r, color, alpha, life: 1, decay: 1 / life, grow, air });
      },
      // the jagged blast shape (only the ink renderer draws it). Starts after `delay` seconds.
      burst(b) {
        this.bursts.push({ width: 0.7, round: false, cold: false, hold: 1.0, life: 2.3, seed: Math.floor(rand(1, 50)), ...b, age: -(b.delay || 0) });
        if (this.bursts.length > 3) this.bursts.shift();
      },
      updateBursts(dt) {
        for (const b of this.bursts) b.age += dt;
        this.bursts = this.bursts.filter(b => b.age < b.life);
      },
      light(x, y, r, i, color, decay = 1.3) {
        this.lights.push({ x, y, r, i, color, decay });
        if (this.lights.length > 4) this.lights.shift();
      },
      update(dt, dtReal) {
        for (let i = this.sparks.length - 1; i >= 0; i--) {
          const s = this.sparks[i];
          s.x += s.vx * dt; s.y += s.vy * dt; s.life -= s.decay * dt;
          if (s.life <= 0) this.sparks.splice(i, 1);
        }
        for (let i = this.puffs.length - 1; i >= 0; i--) {
          const p = this.puffs[i];
          p.x += p.vx * dt; p.y += p.vy * dt; p.r += p.r * p.grow * dt * 0.6; p.life -= p.decay * dt;
          if (p.life <= 0) this.puffs.splice(i, 1);
        }
        for (let i = this.lights.length - 1; i >= 0; i--) {
          const l = this.lights[i];
          l.i -= l.i * l.decay * dt;
          if (l.i < 0.03) this.lights.splice(i, 1);
        }
      },
      // additive layer
      emit(sprite, view) {
        const px = 1 / view.cam.zoom;
        for (const p of this.puffs) {
          const a = p.alpha * Math.min(1, p.life * 1.6) * (p.air ? 0.5 : 1);
          sprite(p.x, p.y, 0, 0, p.air ? Math.min(0.14, p.r) : p.r, 0, p.color[0], p.color[1], p.color[2], a);
        }
        for (const s of this.sparks) {
          const T = s.temp * (0.3 + 0.7 * s.life), hot = T > 9000, warm = T > 5000;      // spray cools from white through yellow to red
          const k = 0.07;
          const len = Math.max(Math.hypot(s.vx, s.vy) * k, 3 * px);
          const d = Math.hypot(s.vx, s.vy) || 1;
          sprite(s.x - s.vx / d * len, s.y - s.vy / d * len, s.vx / d * len, s.vy / d * len, 1.7 * px * s.width, 2,
            hot ? 2.2 : warm ? 1.0 : 0.9, hot ? 1.8 : warm ? 0.72 : 0.25, hot ? 1.2 : 0.16, Math.min(1, s.life * 1.5));
        }
        for (const l of this.lights) sprite(l.x, l.y, 0, 0, l.r * 0.8, 0, l.color[0], l.color[1], l.color[2], Math.min(0.36, l.i * 0.18));
        for (const sh of this.shots) {
          const t = sh.t / sh.dur, x = sh.sx + (sh.tx - sh.sx) * t, y = sh.sy + (sh.ty - sh.sy) * t;
          const tail = sh.len * 0.16;
          const c = sh.kind === 'antimatter' ? [0.9, 0.5, 2.2] : [2.0, 0.9, 0.35];
          sprite(x - sh.dx * tail, y - sh.dy * tail, sh.dx * tail, sh.dy * tail, Math.max(sh.size, 3 * px), 2, c[0], c[1], c[2], 1);
          sprite(x, y, 0, 0, Math.max(sh.size * 3, 11 * px), 0, c[0], c[1], c[2], 0.9);
          if (sh.kind === 'impactor') sprite(x, y, 0, 0, Math.max(sh.size, 3.5 * px), 4, 0.8, 0.7, 0.6, 1);
          else sprite(x, y, 0, 0, Math.max(sh.size, 3 * px), 4, 2.5, 2.2, 3.0, 1);
        }
        if (this.beams) {
          const { cx, cy, from, doom, time } = this.beams;
          const c = doom ? [0.18, 1.5, 0.45] : [0.2, 0.9, 1.9];
          for (const b of from) {
            const ax = (cx - b.cx) / 2, ay = (cy - b.cy) / 2;
            sprite(b.cx + ax, b.cy + ay, ax, ay, (9 + Math.sin(time * 30) * 2.5) * px, 3, c[0], c[1], c[2], 0.95);
          }
          sprite(cx, cy, 0, 0, 60 * px, 0, c[0], c[1], c[2], 1);
          sprite(cx, cy, 0, 0, 20 * px, 0, 2, 2, 2, 1);
        }
        for (const q of view.holes) {
          sprite(q.x, q.y, 0, 0, Math.max(q.rc * 4.5, 26 * px), 5, 2.0, 0.95, 0.35, 0.95);
          sprite(q.x, q.y, 0, 0, Math.max(q.rc * 9, 60 * px), 0, 0.5, 0.2, 0.75, 0.28);
        }
      },
      // opaque layer, drawn last
      emitSolid(sprite, view) {
        const px = 1 / view.cam.zoom;
        for (const q of view.holes) sprite(q.x, q.y, 0, 0, Math.max(q.rc * 1.15, 6 * px), 6, 0, 0, 0, 1);
      }
    };
    return fx;
  }

  /* ---------------- app ---------------- */
  function create(options) {
    const { canvas, overlay } = options;
    const ink = !!options.ink;
    const makeRenderer = () => (ink ? Lab.ink : Lab.render).create(canvas, overlay, { ...options.render, onPainted: type => emit('painted', type) });
    let renderer = makeRenderer();
    if (!renderer) return null;
    const sim = Lab.sim.create({ detail: options.detail || 1 });
    const fx = createFx(), audio = Lab.audio.create();
    const listeners = {};
    const on = (name, fn) => (listeners[name] = listeners[name] || []).push(fn);
    const emit = (name, data) => (listeners[name] || []).forEach(fn => fn(data));

    const reduceMotion = root.matchMedia && root.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const opts = {
      grid: true, roche: true, vectors: true, trails: true, labels: true, glow: true,
      slowmo: true, cinema: !reduceMotion, shake: false, freeze: false
    };

    const cfg = {
      preset: 'triple', mode: 'triple', approach: 4.5, angle: 0, stagger: 0, dist: 7.2,
      slots: [{ type: 'earth', massScale: 1 }, { type: 'earth', massScale: 1 }, { type: 'earth', massScale: 1 }],
      aims: [null, null, null], rotate: 0
    };

    // colors for the arrows, labels and rings drawn over the picture
    const skin = Object.assign({
      arrow: b => b.accent, outline: null, arrowWidth: 3, value: '#fff', name: b => b.accent, nameSize: 12, valueSize: 11,
      roche: 'rgba(160,180,215,0.22)', rocheHot: 'rgba(255,90,120,0.4)', rocheWidth: 1.2,
      handle: 'rgba(255,255,255,0.8)', aim: '#ff5c7a', aimText: '#ff9db0', hole: '#f0abfc', sling: '#a78bfa', slingFill: 'rgba(167,139,250,0.22)'
    }, options.skin);

    const cam = { x: 0, y: 0, zoom: 40, tz: 40, auto: true, follow: 'com' };
    const state = {
      running: false, timeScale: 1, time: 0,
      trauma: 0, flash: 0, flashColor: [1, 0.94, 0.86], crimson: 0.04, glitch: 0,
      cine: 0, cineDur: 2.8, cineFocus: null, cineBoost: 0, slowHold: 0, letterbox: 0,
      spawnType: 'earth', slingMode: false,
      weapon: { type: null, power: { impactor: -2, antimatter: 0, blackhole: 1 } },
      forecast: null, lostSeen: new Set(), steam: 0, lastBoom: 0, nearest: Infinity, clear: false, groups: new Map()
    };

    /* ----- weapons -----
     * impactor power = log10 of (energy / target binding energy)
     * antimatter     = log10 of (energy / target binding energy)
     * blackhole      = log10 of mass in Earth masses */
    const WEAPONS = {
      impactor:   { name: 'Kinetic impactor', icon: '☄', min: -9, max: 0.7, step: 0.1 },
      antimatter: { name: 'Antimatter charge', icon: '⚛', min: -6, max: 0.7, step: 0.1 },
      blackhole:  { name: 'Rogue mini black hole', icon: '●', min: -2, max: 2, step: 0.1, speed: 30 }
    };
    const bindingOf = b => b.def.bindingJ * Math.pow(b.massScale, 5 / 3);
    // A rock comes in at 20 km/s, or at the pull of the planet if that is stronger. Past 1% of the
    // planet's mass it gets faster instead of bigger, or "a rock" would outweigh its target. In km/s.
    const rockSpeed = (E, M, esc) => Math.max(20, esc, Math.sqrt(2 * E / (0.01 * M * U.M_EARTH_KG)) / 1000);
    const shotSpeed = (type, E, b) => type === 'impactor' ? rockSpeed(E, b ? b.startM : 1, (b ? b.def.escKms * Math.cbrt(b.massScale) : 11.2)) : 0;

    function weaponReadout(type, target) {
      const p = state.weapon.power[type];
      if (type === 'blackhole') {
        const M = Math.pow(10, p);
        const rs = 2 * U.G * M * U.M_EARTH_KG / (U.C * U.C);
        return {
          title: `${M < 1 ? M.toFixed(2) : M.toFixed(M < 10 ? 1 : 0)} Earth masses`,
          lines: [`Real event horizon radius: ${rs < 1 ? (rs * 1000).toFixed(1) + ' mm' : rs.toFixed(2) + ' m'}`,
                  'Drawn far bigger, and it eats far faster than a real one, so you can watch.']
        };
      }
      const kinds = [];
      for (const x of sim.bodies) if (sim.whole(x) && !kinds.some(k => k.def.name === x.def.name && k.massScale === x.massScale)) kinds.push(x);
      const b = target || kinds[0];
      const U0 = b ? bindingOf(b) : BODIES.earth.bindingJ;
      const ratio = Math.pow(10, p), E = ratio * U0;
      const among = target ? [target] : kinds, rock = ratio < 1e-7 ? 'A flash, and a crater too small to see from here.' :
        ratio < 0.01 ? 'A huge crater and a spray of molten rock.' : ratio < 0.2 ? 'A wound the size of a continent.' : 'Tears off a big chunk of the world.';
      const cloud = ratio < 0.01 ? 'A fireball and a dark bruise in the clouds. There is no ground to leave a crater in.' : ratio < 0.2 ? 'Blows a great plume of gas out of the clouds.' : 'Tears off a big share of its gas.';
      const solid = !among.length || among.some(k => k.def.kind === 'rocky'), gassy = among.some(k => k.def.kind !== 'rocky');
      const effect = ratio < 0.9 ? (solid && gassy ? `Rocky worlds: ${rock[0].toLowerCase()}${rock.slice(1)} Giants: ${cloud[0].toLowerCase()}${cloud.slice(1)}` : gassy ? cloud : rock) : ratio < 3 ? 'Enough to pull it apart if none were lost as heat. Plenty will be.' : 'Enough to pull it apart even after the waste.';
      // the dial counts in binding energies, so each kind of world needs its own amount
      if (!target && kinds.length > 1) return {
        title: `${ratio >= 0.1 ? ratio.toFixed(1) : ratio >= 0.001 ? ratio.toPrecision(1) : formatSci(ratio, 0)}× the target’s binding energy`,
        lines: [effect, ...kinds.slice(0, 3).map(k => {
          const J = ratio * bindingOf(k), name = k.def.name + (kinds.some(q => q !== k && q.def.name === k.def.name) ? ` ×${k.massScale}` : '');
          if (type !== 'impactor') return `${name}: ${formatSci(J)} J, or ${formatSci(J / (2 * U.C * U.C))} kg of antimatter`;
          const v = shotSpeed(type, J, k) * 1000, wide = Math.cbrt(6 * 2 * J / (v * v) / (Math.PI * 3000)) / 1000;
          return `${name}: ${formatSci(J)} J, a rock ${wide < 100 ? wide.toFixed(0) : Lab.data.formatNum(wide)} km wide at ${Math.round(v / 1000)} km/s`;
        })]
      };
      const chicx = E / U.CHICXULUB_J;
      const lines = [];
      if (type === 'impactor') {
        const v = shotSpeed(type, E, b) * 1000;
        const m = 2 * E / (v * v);
        const d = Math.cbrt(6 * m / (Math.PI * 3000)) / 1000;
        lines.push(`A rock ${d < 100 ? d.toFixed(0) : Lab.data.formatNum(d)} km wide at ${Math.round(v / 1000)} km/s`);
      } else {
        lines.push(`${formatSci(E / (2 * U.C * U.C))} kg of antimatter (E = 2mc²)`);
      }
      lines.push(`${chicx < 10 ? chicx.toFixed(1) : Lab.data.formatNum(chicx)}× the dinosaur-killer impact`);
      lines.push(effect);
      return { title: `${formatSci(E)} J · ${ratio >= 0.1 ? ratio.toFixed(1) : ratio >= 0.001 ? ratio.toPrecision(1) : formatSci(ratio, 0)}× ${b ? b.def.name : 'Earth'} binding`, lines };
    }

    function bodyAt(wx, wy) {
      let best = null, bd = Infinity;
      for (const b of sim.bodies) {
        if (!sim.whole(b)) continue;
        const d = Math.hypot(wx - b.cx, wy - b.cy) - b.R;
        if (d < bd) { bd = d; best = b; }
      }
      // a broken world has no middle to aim at: take the piece of rubble nearest the tap
      const bit = !best || bd > best.R ? sim.nearest(wx, wy) : null;
      if (bit && bit.dist < bd && !sim.whole(bit.body)) return { body: bit.body, gap: bit.dist, piece: bit };
      return best ? { body: best, gap: bd } : null;
    }

    // how far from a point, going one way, the picture still reaches
    function toEdge(x, y, dx, dy) {
      const p = toScreen(x, y), pad = 26, side = (at, d, size) => (Math.abs(d) < 1e-6 ? Infinity : Math.max(0, ((d > 0 ? size - pad : pad) - at) / d));
      return Math.min(side(p.x, dx, renderer.width), side(p.y, dy, renderer.height)) / cam.zoom;
    }

    // Fire the selected weapon at a point in the world
    function fireAt(wx, wy, type = state.weapon.type) {
      const hit = bodyAt(wx, wy);
      if (!hit || !type) return false;
      const b = hit.body, piece = hit.piece ? hit.piece.i : -1;
      let ox = wx - b.cx, oy = wy - b.cy;
      let d = Math.hypot(ox, oy);
      // aim from the side you tapped; a dead-centre tap comes from the sunlit side
      let dx, dy;
      if (d < b.R * 0.15) { dx = 0.78; dy = 0.62; }
      else { dx = -ox / d; dy = -oy / d; }
      if (d > b.R * 0.95) { ox *= b.R * 0.95 / d; oy *= b.R * 0.95 / d; }
      if (hit.piece) { ox = hit.piece.x - b.cx; oy = hit.piece.y - b.cy; dx = 0.78; dy = 0.62; }
      const span = Math.max(renderer.width, renderer.height) / cam.zoom * 0.55 + b.R;
      if (type === 'blackhole') {
        const M = Math.pow(10, state.weapon.power.blackhole);
        const dist = Math.max(b.R * 1.6 + 0.5, Math.min(b.R * 5 + 6, toEdge(b.cx + ox, b.cy + oy, -dx, -dy)));
        const speed = WEAPONS.blackhole.speed / U.V0_KMS;
        const sx = b.cx + ox - dx * dist, sy = b.cy + oy - dy * dist;
        sim.addHole(sx, sy, b.vx + dx * speed, b.vy + dy * speed, M);
        emit('banner', { title: 'ROGUE BLACK HOLE', sub: `${weaponReadout('blackhole').title} inbound at 30 km/s`, tone: 'warn' });
        audio.play('hole-arrive');
      } else {
        const ratio = Math.pow(10, state.weapon.power[type]);
        const len = Math.min(span, b.R * 4 + 5);
        const size = b.R * (type === 'impactor' ? 0.015 + 0.16 * Math.pow(Math.min(1, ratio), 0.33) : 0.05);
        fx.shots.push({ kind: type, body: b.id, piece, ox, oy, dx, dy, len, size, energyJ: ratio * bindingOf(b), t: 0, dur: 0.75,
          sx: b.cx + ox - dx * len, sy: b.cy + oy - dy * len, tx: b.cx + ox, ty: b.cy + oy });
        audio.play(type === 'antimatter' ? 'antimatter-launch' : 'impactor-launch', { gain: 0.8 });
      }
      setRunning(true);
      return true;
    }

    function updateShots(dtReal) {
      for (let i = fx.shots.length - 1; i >= 0; i--) {
        const sh = fx.shots[i], b = sim.bodies[sh.body];
        sh.t += dtReal;
        sh.tx = b.cx + sh.ox; sh.ty = b.cy + sh.oy;
        if (sh.piece >= 0 && sim.s.alive[sh.piece]) { sh.tx = sim.s.px[sh.piece]; sh.ty = sim.s.py[sh.piece]; }
        else {          // if the target has come apart, hit what is really there and not empty space
          const bit = sim.nearest(sh.tx, sh.ty);
          if (bit && bit.dist > b.R * 0.4) { sh.tx = bit.x; sh.ty = bit.y; }
        }
        if (sh.t < sh.dur) continue;
        fx.shots.splice(i, 1);
        state.meddled = state.struck = true;
        const r = sim.strike({ bodyId: sh.body, x: sh.tx, y: sh.ty, dx: sh.dx, dy: sh.dy, energyJ: sh.energyJ, speed: shotSpeed(sh.kind, sh.energyJ, b) });
        if (r) strikeFx(sh, r);
      }
    }

    function strikeFx(sh, r) {
      const b = r.body, rubble = sh.piece >= 0, k = Math.max(0.04, Math.min(1.4, Math.pow(r.ratio, 0.25))) * (rubble ? 0.35 : 1);
      const anti = sh.kind === 'antimatter';
      const color = anti ? [0.85, 0.7, 1.6] : [1.6, 0.75, 0.3];
      fx.light(sh.tx, sh.ty, b.R * (0.4 + k), 0.6 + 2.2 * k, color);
      if (k > 0.1) fx.burst({ x: sh.tx, y: sh.ty, ax: -sh.dx, ay: -sh.dy, round: true, cold: anti, reach: b.R * (0.5 + 4.2 * k), hold: 0.35 + 0.5 * k, life: 0.8 + 1.3 * k });
      const n = Math.round(14 + 240 * Math.min(1, k));
      const base = Math.atan2(-sh.dy, -sh.dx);
      for (let i = 0; i < n; i++) {
        const a = base + rand(-1.35, 1.35), v = rand(0.15, 1) * (0.5 + 3.4 * k) * Math.sqrt(b.M / b.R);
        fx.spark(sh.tx, sh.ty, b.vx + Math.cos(a) * v, b.vy + Math.sin(a) * v, rand(3000, 12000), rand(0.4, 2.2), 1 + k);
      }
      for (let i = 0; i < 10 * k; i++) {
        fx.puff(sh.tx + rand(-0.2, 0.2) * b.R, sh.ty + rand(-0.2, 0.2) * b.R, b.vx - sh.dx * rand(0, 0.5), b.vy - sh.dy * rand(0, 0.5),
          b.R * rand(0.12, 0.3), [0.9, 0.38, 0.16], 0.4, rand(1, 2.5));
      }
      state.trauma = Math.min(1, state.trauma + 0.15 + 0.7 * k);
      state.flash = Math.max(state.flash, Math.min(0.5, 0.42 * k * k + 0.04));
      state.flashColor = anti ? [0.9, 0.86, 1] : [1, 0.9, 0.78];
      const pan = panOf(sh.tx);
      if (anti) audio.play('antimatter-hit', { gain: 0.45 + 0.6 * k, pan });
      else audio.play(k > 0.55 ? HUGE : k > 0.2 ? 'rock-mid-1' : SMALL, { gain: 0.5 + 0.5 * k, pan });
      if (k > 0.3) audio.play('crack-1', { delay: 0.12, gain: 0.6, pan });
      if (k > 0.45) audio.play('rubble', { delay: 1.1, gain: 0.5 });
      const word = rubble ? `DIRECT HIT ON DEBRIS FROM ${b.name.toUpperCase()}` : `DIRECT HIT ON ${b.name.toUpperCase()}`;
      emit('banner', { title: word, sub: `${formatSci(r.energyJ)} J = ${r.ratio >= 0.01 ? r.ratio.toFixed(2) : formatSci(r.ratio, 1)}× its binding energy${r.ratio >= 3 ? '. Enough to pull it apart.' : r.ratio >= 0.9 ? '. Much of that turns into heat, so it may still hold together.' : ''}`, tone: r.ratio >= 0.9 ? 'bad' : 'warn' });
      if (opts.cinema && k > 0.3) { state.cine = state.cineDur = 2.2; state.cineFocus = { x: sh.tx, y: sh.ty }; }
      if (opts.freeze && k > 0.15) freeze({ title: 'WEAPON IMPACT', rows: [['Energy', `${formatSci(r.energyJ)} J`], ['Target binding energy', `${formatSci(r.binding)} J`], ['Ratio', `${r.ratio >= 0.01 ? r.ratio.toFixed(2) : formatSci(r.ratio, 1)}×`]] });
    }

    /* ----- scenarios ----- */
    function seedRings() {
      fx.rings = [];
      for (const b of sim.bodies) seedRingsFor(b);
    }
    function seedRingsFor(b) {
      const rs = b.def.ringSystem;
      if (!rs || b.noRings) return;
      const total = Math.round(rs.count * (options.detail && options.detail < 1 ? 0.5 : 1));
      const weight = rs.bands.reduce((a, [lo, hi, al]) => a + (hi - lo) * al, 0);
      for (const [lo, hi, alpha, col] of rs.bands) {
        const n = Math.round(total * (hi - lo) * alpha / weight);
        for (let i = 0; i < n; i++) {
          const r = rand(lo, hi) * b.R, a = rand(0, Math.PI * 2);
          const v = Math.sqrt(Math.max(0, sim.settings.gravity) * b.M / r), q = Lab.gl.ringPoint(b, a);
          const shade = rand(0.75, 1.1);
          fx.rings.push({
            of: b.id, x: b.cx + q.x * r, y: b.cy + q.y * r, z: q.z * r,
            vx: b.vx + q.vx * v, vy: b.vy + q.vy * v, vz: q.vz * v,
            r: col[0] / 255 * shade, g: col[1] / 255 * shade, b: col[2] / 255 * shade,
            a: alpha * rand(0.35, 0.8), size: b.R * rand(0.005, 0.012)
          });
        }
      }
    }
    // ring grains are massless test particles: gravity moves them, they move nothing
    function updateRings(dt) {
      if (!fx.rings.length || dt <= 0) return;
      const G = Math.max(0, sim.settings.gravity);
      const wells = sim.bodies.filter(b => !b.destroyed && !b.absorbed).map(b => [b.cx, b.cy, G * b.M, b.R * b.R]);
      for (const q of sim.holes) wells.push([q.x, q.y, G * q.M, q.rc * q.rc]);
      const steps = Math.max(1, Math.ceil(dt / 0.01)), h = dt / steps;
      for (let i = fx.rings.length - 1; i >= 0; i--) {
        const p = fx.rings[i];
        let dead = false;
        for (let k = 0; k < steps && !dead; k++) {
          for (const [x, y, gm, r2body] of wells) {
            const dx = x - p.x, dy = y - p.y, r2 = dx * dx + dy * dy + p.z * p.z;
            if (r2 < r2body * 0.96) { dead = true; break; }
            const inv = gm / (r2 * Math.sqrt(r2));
            p.vx += dx * inv * h; p.vy += dy * inv * h; p.vz -= p.z * inv * h;
          }
          p.x += p.vx * h; p.y += p.vy * h; p.z += p.vz * h;
        }
        if (dead) fx.rings.splice(i, 1);
      }
    }

    function updateForecast() {
      // under way: from where the worlds are now. Before launch: from where the sliders would put them
      const G = sim.settings.gravity, moving = sim.time > 0 && !sim.impacted;
      const list = moving ? sim.bodies.filter(b => !b.destroyed && !b.absorbed).map(b => Object.assign(Object.create(b), { bindingJ: bindingOf(b) })) : Lab.sim.place(cfg, G);
      state.gap = Math.hypot(list[0].cx - (list[1] || list[0]).cx, list[0].cy - (list[1] || list[0]).cy);
      const f = state.forecast = Lab.sim.forecast(list, G, moving ? sim.holes : []);
      // on the way out again: the closest pass is the one that has already happened
      if (moving && f.outcome === 'MISS' && sim.closest < sim.minGap - 0.05 * sim.scale) { f.past = true; f.gap = Math.min(f.gap, sim.closest); }
    }

    /* Plain words for a collision, used by the forecast, the captions and both pages */
    const OUTCOMES = {
      MISS: ['They miss', 'Nothing touches, but their gravity bends both paths.'],
      SWALLOWED: ['One swallows the other', 'It plunges in and is vaporized. There is nothing solid to hit.'],
      'HIT AND RUN': ['They hit and run', 'A glancing blow. Both are scarred, and both fly on.'],
      'TORN APART': ['The small one is torn apart', 'The bigger world survives the blow. The smaller one does not.'],
      SHATTER: ['They shatter', 'Too fast for gravity to gather the pieces back in.'],
      MERGER: ['They merge', 'The crash uses up their speed, so gravity keeps hold of them and they end up as one world.']
    };
    function forecastText(f = state.forecast) {
      if (!f) return { title: '', detail: '' };
      let [title, detail] = OUTCOMES[f.outcome];
      const km = v => { const n = v * U.R_EARTH_KM, q = Math.round(n / 100) * 100; return q >= 1000 ? Lab.data.formatNum(q) : Math.round(n); };
      if (f.outcome === 'SHATTER' && sim.settings.gravity === 0) detail = 'With gravity off, nothing gathers the pieces back in.';
      if (f.outcome === 'MISS' && isFinite(f.gap)) { if (f.past) title = 'They missed'; detail = `The closest pass ${f.past ? 'left' : 'leaves'} a gap of ${km(f.gap)} km.`; }
      if (f.outcome === 'MERGER' && f.impact > 0.7) detail = 'A glancing first touch. Then gravity pulls them back together.';
      if (f.together) detail += ' The third world arrives almost at the same moment, so this is a rough guess.';
      return { title, detail };
    }
    // where the rubble ends up, in a sentence
    function fateText(f = sim.fate()) {
      if (!sim.impacted) return '';
      const late = f.waiting.length ? ` Nothing has touched ${f.waiting.map(b => b.name).join(' or ')} yet.` : '';
      const sunk = sim.bodies.find(b => b.sinkingInto);
      const say = state.tale && state.tale.done !== 'spoiled' ? (state.tale.done === true ? 'One world, with a moon in orbit.' : 'One world, and a ring of rubble.')
        : sim.bodies.some(b => b.absorbed && !b.sinkingInto) ? 'A giant has eaten a world.'
        : sunk && f.merged >= 60 ? `${sunk.def.name} has sunk into ${sunk.sinkingInto.def.name}.${f.orbit >= 1 ? ' A little rubble is left in orbit. That is how a moon can start.' : ''}`
        : f.apart && f.apart.gone ? `They hit and flew apart. ${f.apart.body.name} is not coming back.`
        : f.apart ? `${f.apart.body.name} came loose, but it is moving too slowly to escape.`
        : f.escaped >= 50 ? 'Most of it is scattered into space.'
        : f.falling >= 20 ? 'Much of the rubble is on its way back down.'
        : f.merged >= 60 && f.orbit >= 2 ? 'One world, with rubble in orbit. That is how a moon can start.'
        : f.merged >= 60 ? 'They have become one world.' : 'Wreckage in several pieces.';
      return say + (f.coming.length ? ` ${f.coming.map(b => b.name).join(' and ')} ${f.coming.length > 1 ? 'are' : 'is'} still on the way in.` : '') + late;
    }

    /* ----- the Moon's story: after the crash, jump ahead and show the rubble gathering. Staged, and it says so ----- */
    function startTale(g) {
      sim.skipAhead(g);
      fx.reset();
      const sense = g.turn < 0 ? -1 : 1, far = 3.6 * g.R, t = state.tale = { g, sense, far, angle: rand(0, 6.283), t: 0, caught: 0, grains: [], done: false };
      const n = options.detail && options.detail < 1 ? 420 : 1100;
      for (let i = 0; i < n; i++) {
        const shade = rand(0.5, 1.15), u = Math.sqrt(Math.random()), a = rand(0, 6.283), big = Math.random() < 0.12;
        t.grains.push({ tale: true, x: 0, y: 0, z: 1, at: a, orbit: g.R * (1.6 + 1.5 * (Math.random() + Math.random())), due: 1.5 + 10.5 * Math.sqrt(Math.random()), u, spot: rand(0, 6.283), home: false,
          r: 0.66 * shade, g: 0.58 * shade, b: 0.52 * shade, a: rand(0.4, 1), size: g.R * (big ? rand(0.026, 0.045) : rand(0.009, 0.021)), shade: ink ? [0.72 * shade, 0.62 * shade, 0.54 * shade] : null });
      }
      fx.rings = t.grains;
      placeTale(0);
      cam.auto = true; cam.follow = 'com'; state.cine = 0;
      emit('camera');
      audio.play('rubble', { gain: 0.35 });
      emit('banner', { title: 'MANY YEARS LATER', clear: true, sub: 'We skip ahead. This part is staged, not calculated: the rubble left in orbit gathers into a moon.', tone: 'info' });
    }
    function placeTale(dt) {
      const t = state.tale, g = t.g, GM = g.M * Math.max(0, sim.settings.gravity), moonR = BODIES.moon.R;
      t.t += dt;
      t.angle += t.sense * Math.sqrt(GM / t.far ** 3) * dt;
      const size = moonR * Math.cbrt(Math.max(0.02, t.caught / t.grains.length)), sx = g.cx + Math.cos(t.angle) * t.far, sy = g.cy + Math.sin(t.angle) * t.far;
      for (const q of t.grains) {
        q.at += t.sense * Math.sqrt(GM / q.orbit ** 3) * dt;
        const k = Math.max(0, Math.min(1, (t.t - q.due) / 2.4)), e = k * k * (3 - 2 * k);
        if (k >= 1) {
          if (!q.home) { q.home = true; t.caught++; }
          q.x = sx + Math.cos(q.spot + t.t * 0.4 * t.sense) * q.u * size; q.y = sy + Math.sin(q.spot + t.t * 0.4 * t.sense) * q.u * size;
          continue;
        }
        // drift in along its orbit, the short way round, until it meets the growing moon
        let turn = (t.angle - q.at) % 6.2831853; if (turn > Math.PI) turn -= 6.2831853; if (turn < -Math.PI) turn += 6.2831853;
        const a = q.at + turn * e, d = q.orbit + (t.far - q.orbit) * e;
        q.x = g.cx + Math.cos(a) * d; q.y = g.cy + Math.sin(a) * d;
      }
    }
    function updateTale(dt) {
      if (dt <= 0) return;
      const t = state.tale;
      if (!t) {
        // only when the scene went the way it was set up: Theia has sunk in and nothing else has interfered
        const [g, b] = sim.bodies;
        if (cfg.preset !== 'theia' || state.meddled || sim.bodies.length !== 2 || sim.holes.length || sim.settings.gravity !== 1) return;
        if (b.def.name !== 'Theia' || b.sinkingInto !== g || g.intact < 0.85 || !(b.absorbed || b.sunkFor > 9)) return;
        state.taleWait += dt;
        if (state.taleWait > 2) startTale(g);
        return;
      }
      if (t.done) return;
      if (sim.holes.length || t.g.destroyed || t.g.intact < 0.85 || sim.bodies.length !== 2 || sim.settings.gravity <= 0) { fx.rings = []; t.done = 'spoiled'; return; }
      placeTale(dt);
      if (t.caught < t.grains.length) return;
      t.done = true; fx.rings = [];
      if (!sim.addMoon(t.g, t.far, t.angle, t.sense, 'Moon')) return;
      state.lostSeen.add(1);
      emit('loaded');
      emit('banner', { title: 'THE MOON', clear: true, sub: 'It was born about 16 times closer to Earth than it is now, and it has been drifting away ever since.', tone: 'info' });
    }

    /* ----- putting the sliders back ----- */
    const firstPower = { ...state.weapon.power }, firstBounce = sim.settings.elasticity;
    function defaults() {
      const p = PRESETS.find(q => q.id === cfg.preset) || PRESETS[0];
      return {
        approach: p.approach, angle: p.angle, dist: p.dist, stagger: cfg.mode === 'staggered' ? Math.max(p.stagger, 5.5) : cfg.mode === p.mode ? p.stagger : 0,
        gravity: 1, elasticity: firstBounce, power: firstPower,
        mass: [0, 1, 2].map(i => p.masses && p.bodies && cfg.slots[i].type === p.bodies[i] && p.masses[i] || 1)
      };
    }
    // the same list, as things stand now
    function settings() {
      const { approach, angle, dist, stagger } = cfg, { gravity, elasticity } = sim.settings;
      return { approach, angle, dist, stagger, gravity, elasticity, power: state.weapon.power, mass: cfg.slots.map(q => q.massScale) };
    }
    // a new launch speed changes how long the arrows are, not where you pointed them
    function setSpeed(kms) {
      cfg.approach = kms;
      cfg.aims = cfg.aims.map(q => { if (!q) return q; const v = Math.hypot(q.vx, q.vy) || 1, to = Math.max(0.01, kms) / U.V0_KMS; return { vx: q.vx / v * to, vy: q.vy / v * to }; });
    }
    const byHand = () => cfg.aims.some(q => q && Math.abs(Math.hypot(q.vx, q.vy) * U.V0_KMS - cfg.approach) > 0.05);
    // what: 'approach', 'angle', 'dist', 'stagger', 'gravity', 'elasticity', ['mass', slot], ['power', weapon] or nothing for every slider
    function restore(what) {
      const d = defaults(), all = what === undefined, [key, which] = [].concat(what);
      let again = false;
      for (const k of ['approach', 'angle', 'dist', 'stagger']) if ((all || key === k) && cfg[k] !== d[k]) { cfg[k] = d[k]; again = true; }
      for (const k of ['gravity', 'elasticity']) if (all || key === k) sim.settings[k] = d[k];
      cfg.slots.forEach((q, i) => { if ((all || key === 'mass' && which === i) && q.massScale !== d.mass[i]) { cfg.slots[i] = { ...q, massScale: d.mass[i] }; again = true; } });
      for (const k in d.power) if (all || key === 'power' && which === k) state.weapon.power[k] = d.power[k];
      if ((all || key === 'approach') && cfg.aims.some(Boolean)) again = true;
      if (again) { cfg.aims = [null, null, null]; build(false); } else { updateForecast(); emit('ui'); }
      emit('restored');
    }

    // still a world to look at. The middle of a wreck hops from one scrap to another, so never aim at that
    const stands = b => !b.absorbed && !b.sinkingInto && !b.destroyed && b.intact > 0.3;
    // nothing left but rubble: hold the middle of all of it, and pull back as it spreads
    function fitRubble() {
      const s = sim.s;
      let M = 0, x = 0, y = 0, far = 0;
      for (let i = 0; i < s.n; i++) if (s.alive[i]) { M += s.mass[i]; x += s.mass[i] * s.px[i]; y += s.mass[i] * s.py[i]; }
      if (!M) return;
      x /= M; y /= M;
      for (let i = 0; i < s.n; i++) if (s.alive[i]) far += s.mass[i] * ((s.px[i] - x) ** 2 + (s.py[i] - y) ** 2);
      const wide = Math.max(3 * sim.scale, Math.min(12 * Math.max(1, sim.scale), 1.5 * Math.sqrt(far / M)));
      cam.tz = Math.max(1.5, Math.min(110, Math.min(renderer.width, renderer.height) / (2 * wide)));
      return { x, y };
    }

    function fit(instant) {
      if (!sim.bodies.length) return;
      const live = sim.bodies.filter(stands);
      if (!live.length) return fitRubble();
      let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, cx = 0, cy = 0, M = 0;
      for (const b of live) { cx += b.cx * b.M; cy += b.cy * b.M; M += b.M; }
      cx /= M || 1; cy /= M || 1;
      const limit = (sim.impacted ? 34 : 60) * Math.max(1, sim.scale);
      for (const b of live) {
        if (!instant && Math.hypot(b.cx - cx, b.cy - cy) > limit) continue;   // don't chase escapees forever
        const pad = b.R * (b.def.ringSystem ? 2.4 : ink ? 1.25 : 1.5) + (ink ? 0.3 : 0.5);
        minX = Math.min(minX, b.cx - pad); maxX = Math.max(maxX, b.cx + pad);
        minY = Math.min(minY, b.cy - pad); maxY = Math.max(maxY, b.cy + pad);
      }
      // everyone has flown off in their own direction: stay with the heaviest
      if (!isFinite(minX)) { const b = live.reduce((p, q) => (q.M > p.M ? q : p)), r = b.R * 2.5; minX = b.cx - r; maxX = b.cx + r; minY = b.cy - r; maxY = b.cy + r; }
      // keep a black hole in the picture while it is near the action
      if (!instant) for (const q of sim.holes) if (Math.hypot(q.x - cx, q.y - cy) < 11 * Math.max(1, sim.scale)) {
        const r = 4 * q.rc + 0.5;
        minX = Math.min(minX, q.x - r); maxX = Math.max(maxX, q.x + r); minY = Math.min(minY, q.y - r); maxY = Math.max(maxY, q.y + r);
      }
      if (state.tale && state.tale.done !== 'spoiled') {      // room for the whole orbit, so the view holds still
        const { g, far } = state.tale, d = far * (options.touch ? 1.12 : 1.16);
        minX = g.cx - d; maxX = g.cx + d; minY = g.cy - d; maxY = g.cy + d;
      }
      if (!isFinite(minX)) return;
      const inset = options.insets ? options.insets() : { left: 0, right: 0, top: 0, bottom: 0 };
      const least = options.touch ? 90 : 240;
      const availW = Math.max(least, renderer.width - inset.left - inset.right);
      const availH = Math.max(least, renderer.height - inset.top - inset.bottom);
      const z = Math.max(1.5, Math.min(110, Math.min(availW / (maxX - minX), availH / (maxY - minY))));
      const x = (minX + maxX) / 2 - (inset.left - inset.right) / 2 / z;
      const y = (minY + maxY) / 2 - (inset.top - inset.bottom) / 2 / z;
      cam.tz = z;
      if (instant) { cam.x = x; cam.y = y; cam.zoom = z; }
      return { x, y };
    }

    function build(launch) {
      sim.load(cfg);
      fx.reset();
      seedRings();
      state.trauma = state.flash = state.cine = state.slowHold = state.glitch = 0;
      state.pendingFreeze = null;
      state.tale = null; state.taleWait = 0; state.hitAt = 0; state.meddled = false;
      state.one = new Map(); state.parted = state.eatenOnce = false; state.blown = 0; state.pole = state.iron = null; state.clear = state.held = state.struck = false; state.groups = new Map(); state.tipped = false;
      state.lostSeen = new Set();
      state.crimson = 0.04;
      cam.auto = true; cam.follow = 'com';
      fit(true);
      updateForecast();
      setRunning(!!launch);
      emit('loaded');
      emit('ui');
    }

    // a story's special worlds (a young Mercury, a spinning young Earth) stay in that story
    const plain = s => (s.name || s.spin || s.day || BODIES[s.type].look ? { type: BODIES[s.type].look || s.type, massScale: 1 } : s);
    let own = null, told = [];                // the worlds you had picked before a story brought its own
    function loadPreset(id, launch = true) {
      const p = PRESETS.find(q => q.id === id) || PRESETS[0];
      Object.assign(cfg, { preset: p.id, mode: p.mode, approach: p.approach, angle: p.angle, stagger: p.stagger, dist: p.dist, aims: [null, null, null] });
      if (p.bodies && !own) own = cfg.slots;
      else if (!p.bodies && own) { if (cfg.slots.every((s, i) => s === told[i])) cfg.slots = own; own = null; }
      if (p.bodies) cfg.slots = told = [0, 1, 2].map(i => ({ type: p.bodies[i] || plain(cfg.slots[i]).type, massScale: (p.masses && p.masses[i]) || 1, ...(p.extra && p.extra[i]) }));
      else cfg.slots = cfg.slots.map(plain);
      build(launch);
      emit('banner', { title: p.name.toUpperCase(), sub: p.desc, tone: 'info' });
    }

    function setRunning(run) {
      if (state.running === run) return;
      state.running = run;
      emit('running', run);
    }

    // Stop at t = 0 with the aim arrows showing
    function aimMode() {
      build(false);
      opts.vectors = true;
      emit('opts');
      emit('banner', { title: 'AIM YOUR WORLDS', sub: 'Drag each arrow to set speed and direction, then press Launch.', tone: 'info' });
    }

    function freeze(info) {
      setRunning(false);
      state.flash *= 0.3;
      audio.play('freeze', { fixed: true, delay: ink ? 0.45 : 0.1, gain: 0.8 });
      if (ink) state.pendingFreeze = { info, wait: 0.6 };      // let the blast be drawn first
      else emit('freeze', info);
    }
    function resumeSlow() {
      audio.play('resume', { fixed: true, gain: 0.8 });
      state.slowHold = 5;
      state.cine = opts.cinema ? 5 : 0; state.cineDur = 5;
      setRunning(true);
    }

    /* ----- reacting to what the physics reports ----- */
    function handleEvents() {
      const events = sim.events;
      for (const e of events) {
        if (e.type === 'contact') onContact(e.info);
        else if (e.type === 'hit') onHit(e);
        else if (e.type === 'absorb') onAbsorb(e);
        else if (e.type === 'vapor') {
          const ice = e.mat === 3;
          if (++state.steam > 25) { state.steam = 0; audio.play('steam', { gain: ice ? 0.5 : 0.28, pan: panOf(e.x), every: 2.5 }); }
          if (Math.random() < (ice ? 0.9 : 0.3)) {
            fx.puff(e.x, e.y, e.vx, e.vy, Math.max(0.1, e.r * 2), ice ? [0.45, 0.85, 1.1] : [0.9, 0.42, 0.24], ice ? 0.3 : 0.18, rand(0.8, 2));
          }
        } else if (e.type === 'eaten') {
          if (Math.random() < 0.25) fx.spark(e.x, e.y, (e.hole.y - e.y) * 6 + e.hole.vx, (e.x - e.hole.x) * 6 + e.hole.vy, 9000, 0.35);
        } else if (e.type === 'sinking') {
          state.lostSeen.add(e.body.id);
          emit('banner', { title: `${e.body.name.toUpperCase()} SINKS IN`, sub: `Rock this big flows like thick syrup. It spreads over ${e.into.def.name}, and its iron drops to the middle.`, tone: 'bad' });
        } else if (e.type === 'sink') {
          if (Math.random() < 0.5) fx.spark(e.x, e.y, e.vx + rand(-0.4, 0.4), e.vy + rand(-0.4, 0.4), 5200, 0.5);
        } else if (e.type === 'swallowed') {
          const told = state.lostSeen.has(e.body.id);
          state.lostSeen.add(e.body.id);
          audio.play('swallow', { gain: 0.9, pan: panOf(e.body.cx) });
          emit('banner', { title: `${e.into.name.toUpperCase()} SWALLOWED ${e.body.name.toUpperCase()}`, sub: 'No surface, no crater: just a dark scar and some extra weight.', tone: 'bad' });
          if (!told) emit('lost', { body: e.body, name: e.body.name, how: 'swallowed' });
        } else if (e.type === 'roche') {
          audio.play('groan', { gain: 0.75, every: 4 });
          updateForecast();
          const miss = state.forecast.outcome === 'MISS', story = PRESETS.find(p => p.id === cfg.preset).group === 'story';
          const pair = Math.max(...sim.bodies.map(p => Math.max(0, ...sim.bodies.map(q => Math.hypot(p.vx - q.vx, p.vy - q.vy)))));
          if (!story && (miss || sim.minGap / (pair || 1) > 0.9)) emit('banner', { title: 'INSIDE THE ROCHE LIMIT', miss, sub: `A moon that stayed this close would be pulled to pieces by tides. ${miss ? 'These worlds are only passing, so there is no time for that.' : 'These worlds are falling in too fast for that. They will hit first.'}`, tone: 'warn' });
        } else if (e.type === 'detonate') {
          const b = e.body;
          fx.light(e.x, e.y, b.R * 2.2, 3, [1.4, 0.8, 1.2], 0.8);
          fx.burst({ x: e.x, y: e.y, ax: 1, ay: 0, round: true, reach: reachWorld() * (0.3 + 0.6 * Math.min(1, b.intact)), hold: 1, life: 2.6, delay: beat(), main: true });
          for (let i = 0; i < 300; i++) {
            const a = rand(0, 6.283), v = rand(0.5, 4.5) * Math.sqrt(b.M / b.R);
            fx.spark(e.x, e.y, b.vx + Math.cos(a) * v, b.vy + Math.sin(a) * v, rand(4000, 14000), rand(0.5, 2.5), 1.6);
          }
          if (opts.cinema) { state.cine = state.cineDur = 2.8; state.cineFocus = { x: e.x, y: e.y }; }
          state.trauma = 1; state.flash = 0.55; state.flashColor = [1, 0.9, 0.95];
          audio.hush(beat());
          audio.play('antimatter-hit', { delay: beat(), gain: 1.1 });
          audio.play(HUGE, { delay: beat() + 0.05 });
          emit('banner', { title: `ANTIMATTER CORE DETONATED: ${b.name.toUpperCase()}`, sub: 'Matter meets antimatter and both vanish. Every gram turns into energy.', tone: 'bad' });
        }
      }
      events.length = 0;
    }

    function onHit(e) {
      const power = Math.min(1.5, e.speed * 0.5);
      const gas = (e.mats & ((1 << 4) | (1 << 5))) !== 0, ice = (e.mats & (1 << 3)) !== 0;
      const n = Math.min(22, Math.floor(e.speed * e.speed * 3 + Math.random() * e.speed * 3));
      const tx = -e.ny, ty = e.nx;
      const spread = Math.sqrt(Math.max(1, sim.scale));
      for (let i = 0; i < n; i++) {
        const side = Math.random() < 0.5 ? 1 : -1, v = e.speed * rand(0.5, 1.9), j = rand(-0.45, 0.45);
        fx.spark(e.x + tx * side * rand(0, 0.5) * spread, e.y + ty * side * rand(0, 0.5) * spread,
          e.vx + (tx * side + e.nx * j) * v, e.vy + (ty * side + e.ny * j) * v,
          gas ? 3000 : 3500 + e.speed * 3500, rand(0.35, 1.5));
      }
      if (e.speed > 0.5 && Math.random() < 0.22) {
        const col = gas ? [0.8, 0.55, 0.38] : (ice ? [0.45, 0.8, 1.0] : [0.95, 0.38, 0.14]);
        fx.puff(e.x, e.y, e.vx, e.vy, rand(0.25, 0.55) * spread, col, 0.16, rand(0.8, 1.8));
      }
      if (e.speed > 0.35) {
        const near = fx.lights.find(l => Math.hypot(l.x - e.x, l.y - e.y) < l.r);
        const color = ice && !gas ? [0.7, 1.0, 1.4] : [1.5, 0.72, 0.28];
        if (near) { near.i = Math.max(near.i, power); near.x = e.x; near.y = e.y; }
        else fx.light(e.x, e.y, 1.3 * spread, power, color, 1.1);
        state.trauma = Math.min(1, state.trauma + Math.min(0.09, e.speed * 0.045));
      }
      // follow-up knocks, chosen by what is hitting what
      if (e.speed > 0.7 && state.time - state.lastBoom > 0.28 && Math.random() < 0.5) {
        state.lastBoom = state.time;
        const hard = e.speed > 1.7;
        const clip = gas ? 'gas-mid-1' : ice ? 'ice-mid-1' : hard ? 'rock-mid-1' : SMALL.concat('crack-2');
        audio.play(clip, { gain: Math.min(0.75, 0.16 + 0.26 * e.speed), pan: panOf(e.x), muffle: 1200 + 5000 * Math.min(1, e.speed / 2) });
      }
    }

    // the whole picture, in world units; and the beat of stillness before a big blast
    const reachWorld = () => Math.hypot(renderer.width, renderer.height) / cam.zoom * 0.60;
    const beat = () => (ink ? 0.17 : 0);

    const HUGE = ['rock-huge-1', 'rock-huge-2'], SMALL = ['rock-small-1', 'rock-small-2'];
    const panOf = x => ((x - cam.x) * cam.zoom) / (renderer.width / 2) * 0.7;

    // silence for the beat, then the blow
    function soundContact(info, big, small, kinds, pan) {
      const wait = beat(), size = Math.log10(info.energyJ);      // two Earths: about 32, a small moon: about 29
      const gain = Math.max(0.55, Math.min(1.1, 0.55 + (size - 28.5) * 0.14));
      audio.hush(wait);
      if (big.def.kind !== 'rocky' && small.M < 0.1 * big.M) return audio.play('gas-mid-1', { delay: wait, gain, pan });
      if (kinds.includes('gas')) audio.play('gas-huge-1', { delay: wait, gain: 1.1, pan });
      if (kinds.includes('ice')) audio.play('ice-huge-1', { delay: wait, gain, pan });
      if (kinds.includes('rocky')) {
        audio.play(size > 31 ? HUGE : size > 29 ? 'rock-mid-1' : SMALL, { delay: wait, gain: kinds[0] === kinds[1] ? gain : gain * 0.6, pan });
        audio.play('crack-1', { delay: wait + 0.35, gain: 0.55, pan: pan - 0.2 });
        audio.play('rubble', { delay: wait + 1.6, gain: 0.5, pan: pan + 0.2 });
      }
    }

    function onContact(info) {
      const { a, b } = info;
      let x = (a.cx * b.R + b.cx * a.R) / (a.R + b.R), y = (a.cy * b.R + b.cy * a.R) / (a.R + b.R);
      const bit = sim.nearest(x, y);
      if (bit && bit.dist > Math.min(a.R, b.R) * 0.4) { x = bit.x; y = bit.y; }
      const spread = Math.max(1, sim.scale);
      fx.light(x, y, 2 * Math.sqrt(spread), 1.5, [1.5, 0.9, 0.48], 1.1);
      if (!fx.bursts.some(q => q.age < 0.6)) {
        // the blast fans out sideways from the line joining the two worlds
        const ux = b.cx - a.cx, uy = b.cy - a.cy, ul = Math.hypot(ux, uy) || 1;
        const force = Math.min(1, 0.45 + 0.13 * Math.log10(1 + info.energyJ / 1e29)) * (Math.min(a.R, b.R) < 0.16 * Math.max(a.R, b.R) ? 0.45 : 1);
        fx.burst({ x, y, ax: -uy / ul, ay: ux / ul, width: 0.5 + 0.35 * force, reach: reachWorld() * 0.85 * force,
          cold: a.def.kind === 'ice' && b.def.kind === 'ice', hold: 0.55, life: 1.7, delay: beat(), main: true });
      }
      state.trauma = Math.min(1, state.trauma + 0.55);
      state.flash = Math.max(state.flash, Math.min(0.24, 0.07 + info.vKms * 0.004));
      state.flashColor = [1, 0.94, 0.86];
      const kinds = [a.def.kind, b.def.kind];
      const big = a.M >= b.M ? a : b, small = big === a ? b : a;
      soundContact(info, big, small, kinds, panOf(x));
      let title, sub;
      if (big.def.kind !== 'rocky' && small.M < 0.1 * big.M) {
        title = `${small.name.toUpperCase()} PLUNGES INTO ${big.name.toUpperCase()}`;
        sub = 'Fireball in the upper atmosphere. Nothing solid to hit.';
      } else if (kinds.every(k => k === 'rocky')) {
        title = 'IMPACT: ROCK ON ROCK';
        sub = {
          MERGER: 'Crusts shatter and mantles melt into magma. They will become one world, with the iron at the middle.',
          'HIT AND RUN': 'A glancing blow. The edges shear off and melt, but both iron cores carry on.',
          'TORN APART': `${big.def.name} survives. ${small.def.name} is ripped open from end to end.`,
          SHATTER: 'Too fast to hold together. Crust and mantle fly off. Any clump that gathers again is richer in iron.'
        }[info.outcome] || 'Crusts shatter and mantles melt into magma.';
      } else if (kinds.includes('gas')) {
        title = 'IMPACT: GAS SPLASH';
        sub = 'No surfaces to crack. The gas ripples, heats and sheds outer layers.';
      } else {
        title = 'IMPACT: ICE FLASH';
        sub = 'Shock heat turns icy mantle into expanding vapor.';
      }
      // everyone who has lost air so far, not just this pair: three worlds can meet in the same moment
      const thin = title.includes('PLUNGES') ? [] : sim.bodies.filter(q => q.def.atmosphere && q.def.atmosphere.strippable && !q.absorbed && q.atm < 0.99).map(q => [q.name, Math.round((1 - q.atm) * 100)]);
      if (thin.length > 1 && thin.every(q => Math.abs(q[1] - thin[0][1]) < 2)) sub += ` ${thin.length === 2 ? 'Both' : `All ${thin.length === 3 ? 'three' : thin.length}`} lose ${thin[0][1]}% of their air.`;
      else for (const [name, pct] of thin) sub += ` ${name} loses ${pct}% of its air.`;
      for (const loss of info.atmLoss) {
        if (loss.x < 0.01) continue;
        const n = Math.round(30 * loss.x);
        for (let i = 0; i < n; i++) {
          const t = loss.body, ang = rand(0, 6.283), v = rand(0.3, 1.2);
          fx.puff(t.cx + Math.cos(ang) * t.R * 1.05, t.cy + Math.sin(ang) * t.R * 1.05,
            t.vx + Math.cos(ang) * v, t.vy + Math.sin(ang) * v, t.R * rand(0.12, 0.3),
            t.def.atmosphere.color.map(c => c / 255), 0.28, rand(1.5, 3.5), 1.2, true);
        }
      }
      emit('banner', { title, sub, tone: 'bad', where: big.name });
      emit('contact', info);
      if ((opts.slowmo || opts.cinema) && !(state.frozeThisRun && !state.running)) {      // already frozen: leave the camera alone
        state.cine = state.cineDur = 2.8;
        state.cineFocus = { x, y };
      }
      if (opts.freeze && !state.frozeThisRun) {
        state.frozeThisRun = true;
        const p = (q) => formatSci(q.M * U.M_EARTH_KG * Math.hypot(q.vx, q.vy) * U.V0_KMS * 1000);
        freeze({
          title: 'FROZEN AT IMPACT',
          rows: [
            ['Collision speed', `${info.vKms.toFixed(1)} km/s${sim.settings.gravity > 0 ? ` (${info.vOverVesc.toFixed(2)}× escape speed)` : ''}`],
            ['Angle off head-on', `${Math.round(Math.asin(info.impact) * 180 / Math.PI)}°`],
            ['Impact energy', `${formatSci(info.energyJ)} J`],
            [`Energy ÷ ${info.small.def.name} binding`, `${info.bindingRatio.toFixed(1)}×`],
            ...sim.bodies.filter(q => !q.absorbed).slice(0, 3).map(q => [`${q.name} momentum`, `${p(q)} kg·m/s`])
          ],
          note: sub
        });
      }
    }

    function onAbsorb(e) {
      const size = 0.35 + 0.15 * Math.min(2, e.speed);
      if (Math.random() < 0.3) fx.light(e.x, e.y, size * 5, 1.6, [1.7, 1.1, 0.6], 2);
      if (Math.random() < 0.45) fx.puff(e.x, e.y, e.vx + e.nx * 0.4, e.vy + e.ny * 0.4, size, [1.1, 0.6, 0.3], 0.4, rand(0.7, 1.8), 2.2);
      for (let i = 0; i < 2; i++) {
        const a = Math.atan2(e.ny, e.nx) + rand(-0.8, 0.8), v = rand(0.5, 1.4) * Math.max(1, e.speed * 0.6);
        fx.spark(e.x, e.y, e.vx + Math.cos(a) * v, e.vy + Math.sin(a) * v, 8000, rand(0.4, 1.2));
      }
    }

    function checkLosses() {
      for (const b of sim.bodies) {
        if (state.lostSeen.has(b.id)) continue;
        const eaten = !b.into && !b.destroyed && sim.holes.length > 0 && (b.M < b.startM * 0.3 || b.intact < 0.22 && b.M < b.startM * 0.92);
        if (b.destroyed || eaten || (sim.time > 0 && b.intact < 0.22)) {
          state.lostSeen.add(b.id);
          audio.play('shatter', { gain: 0.9, pan: panOf(b.cx), every: 0.8 });
          const name = state.one.get(b.id) || b.name;
          if (eaten && name !== b.name) { if (state.eatenOnce) continue; state.eatenOnce = true; }      // one merged world is eaten once
          emit('lost', { body: b, name, how: eaten ? 'eaten' : b.into ? 'swallowed' : 'destroyed' });
        }
      }
    }

    /* Nothing touched and every world is on its way out: say so, or the run just fades into empty space */
    function checkClear() {
      if (state.clear && !sim.impacted) {      // hold the last view before they shrink to nothing
        if (!state.held && sim.minGap > 40 * Math.max(1, sim.scale)) { state.held = true; setRunning(false); }
        return;
      }
      if (sim.impacted || state.struck || sim.time < 2) return;
      const list = sim.bodies, G = sim.settings.gravity;
      if (list.length < 2 || sim.holes.length || !state.forecast || !state.forecast.past || !list.every(b => sim.whole(b))) return;
      for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
        const a = list[i], b = list[j], dx = b.cx - a.cx, dy = b.cy - a.cy, d = Math.hypot(dx, dy), u = b.vx - a.vx, v = b.vy - a.vy;
        if (dx * u + dy * v <= 0 || d < 2.5 * (a.R + b.R) || (u * u + v * v) / 2 < G * (a.M + b.M) / d) return;
      }
      state.clear = true;
      const pushed = state.meddled, saved = cfg.preset === 'defense' && pushed, all = ['', '', 'Both', 'All three'][list.length] || 'All';
      emit('banner', { title: saved ? 'YOU SAVED THEM' : pushed ? 'PUSHED APART' : 'THEY MISSED', clear: true, tone: 'info',
        sub: pushed ? `${all} worlds are whole, and moving too fast for gravity to bring them back together.` : `Nothing touched, but gravity bent every path, and they will not be back. ${forecastText().detail}` });
    }

    /* They hit, and then flew off for good: say so and stop while they are still in the picture */
    function checkParted() {
      if (!sim.impacted || sim.holes.length || state.held || state.tale) return;
      const list = sim.bodies.filter(stands), G = sim.settings.gravity;
      if (!list.length) {      // nothing whole is left: say why before the pieces fade into empty space
        if (!state.blown) { state.blown = sim.time; return; }
        if (state.parted !== 'blown' && sim.time > state.blown + 4 && sim.fate().escaped > 50) {
          state.parted = 'blown';
          emit('banner', { title: 'BLOWN APART', clear: true, tone: 'info', sub: 'Most of the pieces are moving faster than gravity can pull them back, so no world will form here again.' });
        }
        if (state.parted === 'blown' && sim.time > state.blown + 7) { state.held = true; setRunning(false); }
        return;
      }
      if (list.length < 2) return;
      let near = Infinity;
      for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
        const a = list[i], b = list[j], dx = b.cx - a.cx, dy = b.cy - a.cy, d = Math.hypot(dx, dy), u = b.vx - a.vx, v = b.vy - a.vy;
        if (dx * u + dy * v <= 0 || d < 2.5 * (a.R + b.R) || (u * u + v * v) / 2 < G * (a.M + b.M) / d) return;
        near = Math.min(near, d);
      }
      const k = Math.max(1, sim.scale);
      if (!state.parted && near > 9 * k) {
        state.parted = true;
        const safe = list.filter(b => !sim.met.has(b.id)).map(b => b.name);
        emit('banner', { title: 'THEY FLEW APART', clear: true, tone: 'info', sub: `Too fast for gravity to pull them back together.${safe.length ? ` ${safe.join(' and ')} ${safe.length > 1 ? 'were' : 'was'} never touched.` : ''}` });
      }
      if (near > 24 * k) { state.held = true; setRunning(false); }
    }

    /* Mercury's own story is about iron: measure how much of what stayed together is iron */
    function ironShare(x, y, r) {
      const s = sim.s;
      let iron = 0, all = 0;
      for (let i = 0; i < s.n; i++) if (s.alive[i] && Math.hypot(s.px[i] - x, s.py[i] - y) < r) { all += s.mass[i]; if (s.mat[i] === 0) iron += s.mass[i]; }
      return all ? Math.round(100 * iron / all) : 0;
    }
    function checkStripped() {
      const b = sim.bodies[0];
      if (cfg.preset !== 'mercury' || !b || b.def.key !== 'youngmercury' || state.iron === 'told') return;
      if (sim.time < 0.5) { state.iron = ironShare(b.cx, b.cy, b.R * 1.1); return; }
      if (!sim.impact || !state.iron) return;
      if (!state.hitAt) state.hitAt = sim.time;
      if (sim.time - state.hitAt < 8) return;
      const was = state.iron, f = sim.fate(), at = f.big || b, now = ironShare(at.cx, at.cy, f.coreR || b.R);
      state.iron = 'told';
      emit('banner', now > was + 4 ? { title: 'MERCURY LOST ITS ROCK', clear: true, tone: 'info', sub: `It went from ${was}% iron to ${now}%, because the hit threw off mostly the rock outside. The real Mercury is about 70% iron.` }
        : { title: 'MERCURY KEPT ITS ROCK', clear: true, tone: 'info', sub: `It was ${was}% iron, and what is left is ${now}% iron. It takes a harder hit to strip it.` });
    }

    const rodded = b => cfg.preset === 'uranus' && b.id === 0 && b.def.key === 'uranus' && b.intact > 0.5;      // drawn with a rod through its poles
    /* Uranus's own story ends with its axis: say where it ended up */
    function checkTipped() {
      const b = sim.bodies[0];
      if (cfg.preset === 'uranus' && b && sim.time < 0.5) { const m = renderer.axes(b); state.pole = [m[1], m[4], m[7]]; }
      if (state.tipped || cfg.preset !== 'uranus' || !sim.impact || b.def.key !== 'uranus' || b.intact < 0.6) return;
      if (!state.hitAt) state.hitAt = sim.time;
      if (sim.time - state.hitAt < 9) return;
      state.tipped = true;
      const m = renderer.axes(b), from = state.pole || [0, 1, 0];      // measured from where its pole began, not from the edge of the picture
      const lean = Math.round(Math.acos(Math.max(-1, Math.min(1, m[1] * from[0] + m[4] * from[1] + m[7] * from[2]))) * 180 / Math.PI);
      emit('banner', lean < 30 ? { title: 'URANUS BARELY TIPPED', clear: true, tone: 'info', sub: `Its axis swung by only ${lean}°. The real one leans 98°. Try hitting it farther off center.` }
        : { title: 'URANUS IS KNOCKED OVER', clear: true, tone: 'info', sub: `Its axis has swung by ${lean}°${Math.abs(m[7]) > 0.8 ? ', so now you look straight at a pole, marked with a dot' : ''}. The real one leans 98°, so each pole gets 42 years of sun, then 42 of night.` });
    }

    /* ----- interventions ----- */
    function cannons() {
      state.meddled = true;
      sim.fire(false); audio.play('cannons', { gain: 0.8 }); setRunning(true);
      emit('banner', {
        title: sim.plasma.power < 0.3 ? 'REALISTIC FUSION BEAMS' : 'PLASMA CANNONS FIRING',
        sub: sim.plasma.power < 0.3 ? 'Planetary inertia is enormous: barely a nudge.' : 'Same thrust on every world, so F = ma: heavy planets barely budge.', tone: 'info'
      });
    }
    function doom() {
      state.meddled = true;
      const prey = sim.ramTarget();
      sim.fire(true); audio.play('sabotage', { gain: 0.8 }); setRunning(true);
      emit('banner', { title: 'DOOM SABOTAGE', sub: `Thrust reversed: ${prey ? `${sim.bodies[1].name} is rammed toward ${prey.name}` : 'everything is driven inward'}.`, tone: 'bad' });
    }
    function bomb(id) {
      state.meddled = state.struck = true;
      if (!sim.detonate(id)) emit('banner', { title: 'TARGET ALREADY GONE', clear: true, sub: 'It is in pieces, so there is no core left to detonate.', tone: 'info' });
      else setRunning(true);
    }

    /* ----- numbers for the read-outs ----- */
    function readouts() {
      const s = sim.s, m = sim.momentum();
      const bodies = sim.bodies.map(b => {
        let px = 0, py = 0, ke = 0;
        for (let i = b.start; i < b.end; i++) {
          if (!s.alive[i]) continue;
          px += s.mass[i] * s.vx[i]; py += s.mass[i] * s.vy[i];
          ke += 0.5 * s.mass[i] * (s.vx[i] ** 2 + s.vy[i] ** 2);
        }
        return { body: b, px: px * MOM, py: py * MOM, p: Math.hypot(px, py) * MOM, ke: ke * U.E0_J, speed: Math.hypot(b.vx, b.vy) * U.V0_KMS };
      });
      // Below a ten-billionth of a typical planetary momentum is just round-off: call it zero
      const size = bodies.reduce((a, b) => a + b.p, 0) + Math.hypot(m.dx, m.dy) * MOM;
      const clean = v => (Math.abs(v) < Math.max(1e23, size * 0.0005) ? 0 : v);
      return {
        bodies, skipped: !!state.tale,
        total: clean(Math.hypot(m.cx, m.cy) * MOM),
        matter: clean(Math.hypot(m.x, m.y) * MOM),
        delivered: clean(Math.hypot(m.dx, m.dy) * MOM),
        sumOfSizes: bodies.reduce((a, b) => a + b.p, 0),
        keJ: sim.ke * U.E0_J, peJ: sim.gravityEnergy() * U.E0_J, heatJ: sim.heat * U.E0_J
      };
    }

    /* ----- camera and loop ----- */
    function updateCamera(dtReal) {
      const was = { x: cam.x, y: cam.y, zoom: cam.zoom };
      moveCamera(dtReal);
      // never so fast that a world seems to leap across the screen (with none in sight, hurry)
      const most = Math.min(renderer.width, renderer.height) / cam.zoom * (state.seen < 0.05 ? 8 : 1.1) * dtReal, d = Math.hypot(cam.x - was.x, cam.y - was.y), z = Math.pow(1.9, dtReal);
      if (d > most) { cam.x = was.x + (cam.x - was.x) * most / d; cam.y = was.y + (cam.y - was.y) * most / d; }
      cam.zoom = Math.max(was.zoom / z, Math.min(was.zoom * z, cam.zoom));
    }
    /* Dragged the picture away and nothing is left to see: after a moment, go back to the worlds */
    function findAgain(dtReal) {
      if (!state.running) { state.blind = 0; return; }
      const s = sim.s, w = renderer.width / 2 / cam.zoom, h = renderer.height / 2 / cam.zoom;
      let seen = 0;
      for (let i = 0; i < s.n; i++) if (s.alive[i] && Math.abs(s.px[i] - cam.x) < w && Math.abs(s.py[i] - cam.y) < h) seen += s.mass[i];
      state.seen = seen;
      state.blind = seen < 0.05 ? (state.blind || 0) + dtReal : 0;
      if (state.panned && state.blind > 0.6) { state.blind = 0; state.panned = false; cam.auto = true; cam.follow = 'com'; emit('camera'); }
    }
    function moveCamera(dtReal) {
      findAgain(dtReal);
      const k = 1 - Math.pow(0.001, dtReal);
      if (cam.auto && state.cine <= 0) {
        const target = fit(false);
        if (target && cam.follow === 'com') {
          cam.x += (target.x - cam.x) * k * 0.6; cam.y += (target.y - cam.y) * k * 0.6;
        }
      }
      if (typeof cam.follow === 'number') {
        const b = sim.bodies[cam.follow];
        if (b) { cam.x += (b.cx - cam.x) * k; cam.y += (b.cy - cam.y) * k; }
      } else if (cam.follow === 'com' && !cam.auto && sim.bodies.length && state.cine <= 0) {
        let x = 0, y = 0, M = 0;
        for (const b of sim.bodies) if (!b.destroyed) { x += b.cx * b.M; y += b.cy * b.M; M += b.M; }
        if (M > 0) { cam.x += (x / M - cam.x) * k * 0.5; cam.y += (y / M - cam.y) * k * 0.5; }
      }
      let goal = cam.tz;
      if (state.cine > 0 && opts.cinema && state.cineFocus && cam.follow !== 'free') {
        // push in towards the impact, then ease back out
        const p = 1 - state.cine / state.cineDur;
        // but not when a giant already fills the picture, or half of it would slide out of view
        const big = sim.bodies.reduce((m, b) => (stands(b) ? Math.max(m, b.R) : m), 0), fills = 2 * big * cam.tz / Math.min(renderer.width, renderer.height);
        const amt = sim.holes.length ? 0 : Math.sin(Math.min(1, p * 1.25) * Math.PI) * Math.max(0, Math.min(1, (0.75 - fills) / 0.35));
        goal = cam.tz * (1 + 0.5 * amt);
        cam.x += (state.cineFocus.x - cam.x) * k * 0.45 * amt;
        cam.y += (state.cineFocus.y - cam.y) * k * 0.45 * amt;
      }
      cam.zoom *= Math.pow(goal / cam.zoom, Math.min(1, k * 0.9));
    }

    // the low beds: dread on approach, lava after impact, the pull of a black hole
    function soundscape(slow) {
      const on = state.running ? 1 : 0;
      audio.speed(slow * Math.min(1, state.timeScale));
      const near = sim.impacted ? 0.12 : Math.max(0, Math.min(1, (4.2 - sim.rocheRatio) / 3));
      audio.bed('approach-loop', on * near * 0.9);
      let melt = 0;
      if (sim.impacted) for (const b of sim.bodies) if (!b.absorbed && b.def.kind === 'rocky') melt = Math.max(melt, Math.min(1, (b.avgTemp - 900) / 4000));
      audio.bed('magma-loop', on * melt * 0.55);
      audio.bed('hole-loop', on * (sim.holes.length ? 0.7 : 0));
    }

    // A busy or upset graphics driver can take the picture away. Ask for it back and start over.
    let lostTimer = 0, broken = false;
    const giveUp = why => { broken = true; emit('broken', why); };
    canvas.addEventListener('webglcontextlost', e => {
      e.preventDefault();
      lostTimer = setTimeout(() => giveUp('The graphics chip stopped responding. Reload the page to try again.'), 6000);
    });
    canvas.addEventListener('webglcontextrestored', () => { clearTimeout(lostTimer); broken = false; renderer = makeRenderer(); resize(); emit('mended'); });

    let last = null, uiTick = 0, shown = false;
    function frame(now) {
      root.requestAnimationFrame(frame);
      if (broken) return;
      const dtReal = last === null ? 0.016 : Math.min(0.05, Math.max(0, (now - last) / 1000));
      last = now;
      let ready = false;
      try { ready = renderer.advance(!state.running); } catch (e) { console.error(e); return giveUp('This graphics driver could not draw the page. Try updating it, or another browser.'); }
      if (!ready) return;
      if (!shown) { shown = true; emit('ready'); }
      tick(dtReal);
    }

    function tick(dtReal) {
      state.time += dtReal;
      let advanced = 0, slow = 1;
      // just before a big blast is drawn, everything holds still
      const waiting = fx.bursts.find(b => b.main && b.age < 0);
      const settled = !fx.bursts.some(b => b.age < 0.32);
      fx.updateBursts(!settled ? Math.min(dtReal, 0.034) : state.running ? dtReal * (state.cine > 0 ? 0.6 : 1) : 0);
      if (state.pendingFreeze && (state.pendingFreeze.wait -= dtReal) <= 0) {
        emit('freeze', state.pendingFreeze.info);
        state.pendingFreeze = null;
      }
      if (state.running && !waiting) {
        if (state.cine > 0) {
          const p = 1 - state.cine / state.cineDur;
          if (opts.slowmo) slow = 0.16 + 0.84 * Math.pow(p, 2.2);
        }
        if (state.slowHold > 0) { state.slowHold -= dtReal; slow = Math.min(slow, 0.14); }
        // giant worlds are further apart, so their clock runs a bit faster
        const pace = 1.05 * Math.max(1, Math.min(2.1, Math.sqrt(sim.scale)));
        const want = Math.min(dtReal, 0.035) * pace * state.timeScale * slow;
        advanced = sim.step(want);
        if (!state.tale) updateRings(advanced);
        updateTale(advanced);
        updateShots(dtReal * Math.min(1, slow * 2.5));
        if (state.cine > 0) state.cine -= dtReal;
      }
      handleEvents();
      fx.update(advanced, state.running ? dtReal : 0);
      if (state.running) { checkLosses(); checkClear(); checkParted(); checkTipped(); checkStripped(); groupUp(advanced); }

      // beams
      fx.beams = null;
      if (sim.plasma.active || sim.plasma.doom) {
        let x = 0, y = 0, M = 0;
        const from = sim.bodies.filter(b => !b.destroyed && !b.absorbed);
        for (const b of from) { x += b.cx * b.M; y += b.cy * b.M; M += b.M; }
        if (M > 0) fx.beams = { cx: x / M, cy: y / M, from, doom: sim.plasma.doom, time: state.time };
      }

      updateCamera(dtReal);
      state.trauma = Math.max(0, state.trauma - dtReal * 0.9);
      state.flash *= Math.pow(0.02, dtReal);
      state.glitch = Math.max(0, state.glitch - dtReal * 1.25);
      const crim = sim.impacted ? 0.5 : (sim.rocheBreached ? 0.36 : (sim.rocheRatio < 1.8 ? 0.2 : 0.04));
      state.crimson += (crim - state.crimson) * Math.min(1, dtReal * 1.2);
      state.letterbox += ((state.cine > 0.25 && opts.cinema && options.letterbox !== false ? 1 : 0) - state.letterbox) * Math.min(1, dtReal * 7);
      soundscape(slow);

      const shake = opts.shake ? state.trauma * state.trauma * 16 : 0;
      const view = {
        cam, opts, fx, holes: sim.holes, time: state.time, lights: fx.lights,
        shakeX: shake * (Math.sin(state.time * 71) + Math.sin(state.time * 113)) * 0.5,
        shakeY: shake * (Math.sin(state.time * 89 + 2) + Math.sin(state.time * 137)) * 0.5,
        reverse: !!waiting && waiting.age > -0.05 && !reduceMotion,
        crimson: state.crimson, flash: state.flash, flashColor: state.flashColor, glitch: state.glitch
      };
      renderer.draw(sim, view);
      drawOverlay(view);
      emit('frame', dtReal);
      if (++uiTick % 5 === 0) {
        if (uiTick % 20 === 0 && state.running && !sim.impacted) updateForecast();
        emit('ui');
      }
    }

    /* ----- 2D overlay: labels, arrows, Roche rings ----- */
    const ctx = renderer.ctx;
    const text = options.drawText || function (c, str, x, y, color, size = 11, align = 'center') {
      c.font = `700 ${size}px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`;
      c.textAlign = align; c.textBaseline = 'middle';
      c.lineWidth = 3.5; c.strokeStyle = 'rgba(3,6,14,0.85)'; c.lineJoin = 'round';
      c.strokeText(str, x, y); c.fillStyle = color; c.fillText(str, x, y);
    };
    const toScreen = (x, y) => ({ x: (x - cam.x) * cam.zoom + renderer.width / 2, y: (y - cam.y) * cam.zoom + renderer.height / 2 });
    const toWorld = (x, y) => ({ x: (x - renderer.width / 2) / cam.zoom + cam.x, y: (y - renderer.height / 2) / cam.zoom + cam.y });

    // next to a giant, Earth is a few pixels wide: it gets a ring around it, and its name and arrow keep clear
    const isTiny = b => b.R * cam.zoom < 5;
    const standoff = b => (isTiny(b) ? 24 : Math.min(b.R * cam.zoom, 70) + 10);

    /* Worlds that have run together get one name between them. Map: body id -> time spent overlapping */
    function groupUp(dt) {
      if (!sim.impacted) return;
      for (const a of sim.bodies) for (const b of sim.bodies) {
        if (b.id <= a.id) continue;
        const key = a.id * 64 + b.id, t = state.groups.get(key) || 0, d = Math.hypot(a.cx - b.cx, a.cy - b.cy) / (a.R + b.R);
        const gone = a.absorbed || b.absorbed || a.destroyed || b.destroyed;
        const held = (a.vx - b.vx) ** 2 + (a.vy - b.vy) ** 2 < 2 * sim.settings.gravity * (a.M + b.M) / (d * (a.R + b.R));      // too slow to part again
        const k = gone || d > 1.25 ? 0 : d < 0.95 ? Math.min(2, t + dt * (held ? 4 : 1)) : t;
        state.groups.set(key, k);
        if (k >= 2) for (const q of [a, b]) state.one.set(q.id, groupName(groupOf(q)));
        else if (d > 1.25 && !gone) { state.one.delete(a.id); state.one.delete(b.id); }
      }
    }
    // a merged world has one name, and keeps it while it is being torn up again
    function groupName(g) {
      const M = g.reduce((m, q) => m + q.M, 0), lead = g.reduce((m, q) => (q.M > m.M ? q : m));
      return lead.M > 0.7 * M ? lead.name : 'merged world';
    }
    // the worlds stuck to b, itself included
    function groupOf(b) {
      const g = [b];
      for (let i = 0; i < g.length; i++) for (const q of sim.bodies) {
        if (g.includes(q)) continue;
        const [lo, hi] = q.id < g[i].id ? [q, g[i]] : [g[i], q];
        if (state.groups.get(lo.id * 64 + hi.id) >= 2) g.push(q);
      }
      return g;
    }

    const arrowScale = () => 34 / Math.max(1, Math.pow(sim.scale, 0.15));     // pixels per speed unit
    function arrowTip(b) {
      const c = toScreen(b.cx, b.cy);
      const v = Math.hypot(b.vx, b.vy);
      const ang = v > 1e-3 ? Math.atan2(b.vy, b.vx) : Math.atan2(-b.cy, -b.cx);
      const start = standoff(b);
      const len = start + v * arrowScale();
      return { c, x: c.x + Math.cos(ang) * len, y: c.y + Math.sin(ang) * len, ang, start, speed: v * U.V0_KMS };
    }
    const showArrows = () => opts.vectors && !state.weapon.type;

    function drawOverlay(view) {
      const W = renderer.width, H = renderer.height;
      ctx.save();
      ctx.translate(view.shakeX, view.shakeY);
      const live = sim.bodies.filter(b => !b.destroyed && !b.absorbed && b.intact > 0.25);

      if (opts.roche) {
        ctx.setLineDash([5, 7]);
        ctx.lineWidth = skin.rocheWidth;
        for (const b of live) {
          let d = 0;
          for (const o of live) {
            if (o === b || o.M > b.M * 1.001) continue;
            const r = Lab.sim.ROCHE_FACTOR * b.R * Math.cbrt(b.def.density / o.def.density);
            d = d ? Math.min(d, r) : r;
          }
          if (!d) continue;
          const p = toScreen(b.cx, b.cy);
          ctx.strokeStyle = sim.rocheBreached ? skin.rocheHot : skin.roche;
          ctx.beginPath(); ctx.arc(p.x, p.y, d * cam.zoom, 0, Math.PI * 2); ctx.stroke();
        }
        ctx.setLineDash([]);
      }

      const tags = [];
      for (const b of live) {
        const p = toScreen(b.cx, b.cy), rPx = b.R * cam.zoom;
        if (b.sinkingInto) continue;
        const group = groupOf(b), lead = group.reduce((m, q) => (q.M > m.M || (q.M === m.M && q.id < m.id) ? q : m), b);
        if (group.length > 1) {
          if (lead !== b || !opts.labels) continue;
          let M = 0, x = 0, y = 0, top = Infinity;
          for (const q of group) { M += q.M; x += q.M * q.cx; y += q.M * q.cy; }
          x = toScreen(x / M, 0).x; y = toScreen(0, y / M).y;
          for (const q of group) top = Math.min(top, toScreen(0, q.cy - q.R).y);
          if (x > -20 && x < W + 20 && y > -20 && y < H + 20) text(ctx, groupName(group), x, Math.max(y - H * 0.42, top) - 13, skin.name(b), skin.nameSize);
          continue;
        }
        if (b.intact < 0.55 && !(b.intact > 0.25 && live.every(q => q.M <= b.M))) continue;            // no labels on wreckage, except the main world left
        if (p.x < -rPx - 12 || p.x > W + rPx + 12 || p.y < -rPx - 12 || p.y > H + rPx + 12) continue;      // nor for what is out of the picture
        if (isTiny(b)) { ctx.strokeStyle = skin.name(b); ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(p.x, p.y, 10, 0, Math.PI * 2); ctx.stroke(); }
        if (showArrows() && !(options.touch && sim.impacted) && (!state.running || Math.hypot(b.vx, b.vy) > 0.15)) {
          const t = arrowTip(b);
          const setup = !state.running;
          const h = setup ? 12 : 8, off = isTiny(b) ? 11 : Math.min(rPx, t.start - 10), x0 = p.x + Math.cos(t.ang) * off, y0 = p.y + Math.sin(t.ang) * off;
          const arrow = (color, grow) => {
            ctx.strokeStyle = ctx.fillStyle = color;
            ctx.lineJoin = 'miter';
            ctx.lineWidth = (setup ? skin.arrowWidth : skin.arrowWidth * 0.6) + grow;
            ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(t.x - Math.cos(t.ang) * h * 0.5, t.y - Math.sin(t.ang) * h * 0.5); ctx.stroke();
            ctx.beginPath();
            ctx.moveTo(t.x + Math.cos(t.ang) * h * 0.6, t.y + Math.sin(t.ang) * h * 0.6);
            ctx.lineTo(t.x - Math.cos(t.ang - 0.5) * h, t.y - Math.sin(t.ang - 0.5) * h);
            ctx.lineTo(t.x - Math.cos(t.ang + 0.5) * h, t.y - Math.sin(t.ang + 0.5) * h);
            ctx.closePath(); ctx.fill();
            if (grow) { ctx.lineWidth = grow; ctx.stroke(); }
          };
          ctx.globalAlpha = setup || skin.outline ? 1 : 0.6;
          if (skin.outline) arrow(skin.outline, 4);
          arrow(skin.arrow(b), 0);
          if (setup) {
            ctx.beginPath(); ctx.arc(t.x, t.y, options.touch ? 17 : 11, 0, Math.PI * 2);
            ctx.strokeStyle = skin.handle; ctx.lineWidth = 1.5; ctx.stroke();
            const tag = `${t.speed.toFixed(1)} km/s`;
            if (ink) {
              // clear of the edges, the other labels and the arrow tips
              const x = Math.max(48, Math.min(W - 48, t.x + Math.cos(t.ang) * 56)), y0 = Math.max(16, Math.min(H - 16, t.y + Math.sin(t.ang) * 30)); let y = y0;
              const taken = y => tags.some(q => Math.abs(q[0] - x) < 90 && Math.abs(q[1] - y) < 20) || live.some(q => { const e = arrowTip(q); return Math.abs(e.x - x) < 54 && Math.abs(e.y - y) < 20; });
              for (let n = 1; n < 12 && taken(y); n++) y = y0 + (n % 2 ? 1 : -1) * Math.ceil(n / 2) * 12;
              tags.push([x, y]);
              if (!sim.impacted) text(ctx, tag, x, y, skin.value, skin.valueSize);
            }
            else if (!options.touch || (drag.mode === 'aim' && drag.body === b)) text(ctx, tag, t.x, t.y + (options.touch ? -30 : 26), skin.value, skin.valueSize);
          }
          ctx.globalAlpha = 1;
        }
        if (opts.labels) {
          const y = p.y - Math.max(isTiny(b) ? 12 : 0, Math.min(rodded(b) ? rPx * 1.5 : rPx, H * 0.42)) - 13, name = state.one.get(b.id) || b.name, half = name.length * (skin.nameSize || 11) * 0.3 + 6;
          text(ctx, name, ink ? Math.max(half, Math.min(W - half, p.x)) : p.x, y, skin.name(b), skin.nameSize);
        }
      }

      // Uranus's story is about its axis, so show it: a rod through the poles, and a dot where a pole faces you
      if (live[0] && rodded(live[0])) {
        const b = live[0], m = renderer.axes(b), p = toScreen(b.cx, b.cy), r = b.R * cam.zoom;
        const thick = options.touch ? 4 : 3;
        // dark under light, so it shows on the night sky and on white-hot ice alike
        for (const [color, extra] of [[skin.edge || '#10131c', 4], [skin.value, 0]]) for (const way of [1, -1]) {
          const x = m[1] * way, y = -m[4] * way, z = m[7] * way, l = Math.hypot(x, y), from = z > 0 ? 1 : Math.min(1.5, 1 / (l || 1));
          ctx.strokeStyle = ctx.fillStyle = color; ctx.lineWidth = thick + extra;
          if (1.5 * l > from * l + 0.02) { ctx.beginPath(); ctx.moveTo(p.x + x * r * from, p.y + y * r * from); ctx.lineTo(p.x + x * r * 1.5, p.y + y * r * 1.5); ctx.stroke(); }
          if (z > 0) { ctx.beginPath(); ctx.arc(p.x + x * r, p.y + y * r, thick + 2 + extra / 2, 0, Math.PI * 2); ctx.fill(); }
        }
      }

      if (opts.labels) for (const q of sim.holes) {
        const p = toScreen(q.x, q.y);
        if (p.x < 0 || p.x > W || p.y < 0 || p.y > H) continue;
        text(ctx, 'black hole', p.x, ink ? p.y + Math.max(12, q.rc * 1.3 * cam.zoom) * 1.7 + 20 : p.y - Math.max(q.rc * cam.zoom, 12) - 10, skin.hole, skin.valueSize);
      }

      if (state.weapon.type && drag.hover) {
        const w = toWorld(drag.hover.x, drag.hover.y), hit = bodyAt(w.x, w.y);
        const { x, y } = drag.hover;
        ctx.strokeStyle = skin.aim; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.arc(x, y, 13, 0, Math.PI * 2);
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { ctx.moveTo(x + dx * 7, y + dy * 7); ctx.lineTo(x + dx * 21, y + dy * 21); }
        ctx.stroke();
        if (hit) text(ctx, hit.piece ? 'target: debris' : hit.gap * cam.zoom > 14 ? `hits the nearest: ${hit.body.name}` : `target: ${hit.body.name}`, x, y + 34, skin.aimText, skin.valueSize);
      }

      if (drag.mode === 'sling') {
        const p = toScreen(drag.wx, drag.wy);
        const v = slingVelocity();
        const r = BODIES[state.spawnType].R * cam.zoom;
        ctx.strokeStyle = skin.sling; ctx.fillStyle = skin.slingFill; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.arc(p.x, p.y, r, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
        ctx.setLineDash([5, 4]); ctx.strokeStyle = skin.value;
        ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(p.x + (p.x - drag.sx), p.y + (p.y - drag.sy)); ctx.stroke();
        ctx.setLineDash([]);
        text(ctx, `${(Math.hypot(v.x, v.y) * U.V0_KMS).toFixed(1)} km/s ${BODIES[state.spawnType].name}`, p.x, p.y - r - 14, skin.value, skin.valueSize);
      }
      ctx.restore();

      if (state.letterbox > 0.01) {
        const h = Math.min(54, H * 0.07) * state.letterbox;
        ctx.fillStyle = '#000';
        ctx.fillRect(0, 0, W, h); ctx.fillRect(0, H - h, W, h);
      }
    }

    /* ----- pointer input (mouse and touch) ----- */
    const drag = { mode: null, id: -1, sx: 0, sy: 0, wx: 0, wy: 0, hover: null, moved: 0, camX: 0, camY: 0, body: null, pinch: 0, zoom: 0 };
    const pointers = new Map();
    const local = e => {
      const r = overlay.getBoundingClientRect();
      return { x: e.clientX - r.left, y: e.clientY - r.top };
    };
    const slingVelocity = () => {
      const k = 1 / arrowScale();
      return { x: (toScreen(drag.wx, drag.wy).x - drag.sx) * k, y: (toScreen(drag.wx, drag.wy).y - drag.sy) * k };
    };
    function handleAt(x, y) {
      if (!showArrows()) return null;
      const reach = options.touch ? 30 : 17;
      for (const b of sim.bodies) {
        if (b.destroyed || b.absorbed || b.intact < 0.55 || b.sinkingInto || groupOf(b).length > 1 || (options.touch && sim.impacted)) continue;      // only arrows that are drawn can be grabbed
        if (state.running && Math.hypot(b.vx, b.vy) <= 0.15) continue;
        const t = arrowTip(b);
        if (Math.hypot(t.x - x, t.y - y) < reach) return b;
      }
      return null;
    }
    function dragAim(x, y) {
      const b = drag.body, c = toScreen(b.cx, b.cy);
      const dx = x - c.x, dy = y - c.y, d = Math.hypot(dx, dy) || 1;
      const start = standoff(b);
      const v = Math.min(45 / U.V0_KMS, Math.max(0, d - start) / arrowScale());
      sim.aim(b.id, dx / d * v, dy / d * v);
      if (sim.time === 0 && b.slot >= 0) cfg.aims[b.slot] = { vx: dx / d * v, vy: dy / d * v };
      if (!sim.impacted) updateForecast();
    }

    overlay.addEventListener('pointerdown', e => {
      const p = local(e);
      pointers.set(e.pointerId, p);
      overlay.setPointerCapture(e.pointerId);
      if (pointers.size === 2) {
        const [a, b] = [...pointers.values()];
        drag.mode = 'pinch'; drag.pinch = Math.hypot(a.x - b.x, a.y - b.y) || 1; drag.zoom = cam.zoom; drag.hover = null;
        return;
      }
      drag.sx = p.x; drag.sy = p.y; drag.moved = 0; drag.id = e.pointerId;
      const w = toWorld(p.x, p.y);
      if (state.weapon.type) { drag.mode = 'fire'; drag.hover = p; return; }
      if (e.shiftKey || state.slingMode) { drag.mode = 'sling'; drag.wx = w.x; drag.wy = w.y; return; }
      const h = handleAt(p.x, p.y);
      if (h) { drag.mode = 'aim'; drag.body = h; return; }
      drag.mode = 'pan'; drag.camX = cam.x; drag.camY = cam.y;
    });

    overlay.addEventListener('pointermove', e => {
      const p = local(e);
      if (pointers.has(e.pointerId)) pointers.set(e.pointerId, p);
      if (state.weapon.type && e.pointerType === 'mouse') drag.hover = p;
      if (drag.mode === 'pinch') {
        if (pointers.size < 2) return;
        const [a, b] = [...pointers.values()];
        cam.tz = cam.zoom = Math.max(1.5, Math.min(220, drag.zoom * Math.hypot(a.x - b.x, a.y - b.y) / drag.pinch));
        cam.auto = false; state.cine = 0;
        return;
      }
      if (!drag.mode) {
        overlay.style.cursor = state.weapon.type || state.slingMode ? 'crosshair' : (handleAt(p.x, p.y) ? 'pointer' : 'grab');
        return;
      }
      if (e.pointerId !== drag.id) return;
      drag.moved = Math.max(drag.moved, Math.hypot(p.x - drag.sx, p.y - drag.sy));
      if (drag.mode === 'pan') {
        if (drag.moved < 5) return;
        cam.x = drag.camX - (p.x - drag.sx) / cam.zoom;
        cam.y = drag.camY - (p.y - drag.sy) / cam.zoom;
        cam.auto = false; cam.follow = 'free'; state.cine = 0; state.panned = true;
        emit('camera');
      } else if (drag.mode === 'aim') dragAim(p.x, p.y);
      else if (drag.mode === 'fire') drag.hover = p;
      else if (drag.mode === 'sling') { drag.sx = p.x; drag.sy = p.y; }
    });

    function release(e, cancelled) {
      const p = local(e);
      pointers.delete(e.pointerId);
      if (drag.mode === 'pinch') { if (pointers.size === 0) drag.mode = null; return; }
      if (e.pointerId !== drag.id) return;
      if (!cancelled) {
        if (drag.mode === 'fire') {
          const w = toWorld(p.x, p.y);
          fireAt(w.x, w.y);
          emit('fired');
        } else if (drag.mode === 'sling') {
          const v = slingVelocity();
          const room = !sim.bodies.some(q => sim.whole(q) && Math.hypot(q.cx - drag.wx, q.cy - drag.wy) < q.R + BODIES[state.spawnType].R);
          const b = room && sim.spawn(state.spawnType, drag.wx, drag.wy, v.x, v.y);
          if (!room) emit('banner', { title: 'NO ROOM THERE', sub: 'Start in empty space, clear of the other worlds.', tone: 'warn' });
          else if (b) {
            seedRingsFor(b);
            audio.play('sling');
            emit('loaded');
            emit('banner', { title: `NEW WORLD: ${b.name.toUpperCase()}`, sub: `Launched at ${(Math.hypot(v.x, v.y) * U.V0_KMS).toFixed(1)} km/s`, tone: 'info' });
            setRunning(true);
          } else emit('banner', { title: 'THE UNIVERSE IS FULL', sub: 'Reset to clear some room.', tone: 'warn' });
        } else if (drag.mode === 'aim') emit('ui');
        else if (drag.mode === 'pan' && drag.moved < 5) {
          const w = toWorld(p.x, p.y), hit = bodyAt(w.x, w.y);
          if (hit && hit.gap < 0.2) emit('tap', hit.body);
        }
      }
      if (e.pointerType !== 'mouse') drag.hover = null;
      drag.mode = null;
    }
    overlay.addEventListener('pointerup', e => release(e, false));
    overlay.addEventListener('pointercancel', e => release(e, true));
    overlay.addEventListener('pointerleave', () => { if (!drag.mode) drag.hover = null; });
    overlay.addEventListener('wheel', e => {
      e.preventDefault();
      cam.tz = Math.max(1.5, Math.min(220, cam.tz * (e.deltaY < 0 ? 1.14 : 1 / 1.14)));
      cam.auto = false; state.cine = 0;
    }, { passive: false });

    function resize() {
      renderer.resize(...(options.size ? options.size() : [root.innerWidth, root.innerHeight]));
      if (sim.bodies.length && sim.time === 0 && cam.auto) fit(true);
      emit('resized');
    }
    root.addEventListener('resize', resize);

    on('loaded', () => { state.frozeThisRun = false; });

    const app = {
      sim, get renderer() { return renderer; }, fx, audio, cfg, cam, opts, state, WEAPONS, arrowTip,
      on, emit, build, loadPreset, setRunning, aimMode, resumeSlow, cannons, doom, bomb, fireAt,
      defaults, settings, restore, setSpeed, byHand, groupOf, stands, weaponReadout, readouts, updateForecast, forecastText, fateText, fit, tick, toScreen,
      toggle() { setRunning(!state.running); },
      reset() { build(false); },
      step() { setRunning(false); sim.step(0.012); updateRings(0.012); handleEvents(); emit('ui'); },
      fitView() { state.panned = false; cam.auto = true; cam.follow = 'com'; state.cine = 0; emit('camera'); },
      follow(i) { state.panned = false; cam.follow = i; cam.auto = false; emit('camera'); },
      selectWeapon(type) {
        state.weapon.type = type;
        if (type) state.slingMode = false;
        drag.hover = null;
        overlay.style.cursor = type ? 'crosshair' : 'grab';
        emit('weapon');
      },
      // run a page's own opening, then start the clock
      begin(open) {
        resize();
        open();
        root.requestAnimationFrame(frame);
      },
      start(presetId = 'triple', launch = true) {
        resize();
        loadPreset(presetId, launch);
        root.requestAnimationFrame(frame);
      },
      resize
    };
    return app;
  }

  Lab.app = { create };
})(typeof globalThis !== 'undefined' ? globalThis : this);
