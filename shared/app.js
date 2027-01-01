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
      sparks: [], puffs: [], waves: [], lights: [], shots: [], rings: [], bursts: [], beams: null,
      reset() { this.sparks = []; this.bursts = []; this.puffs = []; this.waves = []; this.lights = []; this.shots = []; this.rings = []; this.beams = null; },
      spark(x, y, vx, vy, temp, life, width = 1) {
        if (this.sparks.length < 900) this.sparks.push({ x, y, vx, vy, temp, life: 1, decay: 1 / life, width });
      },
      puff(x, y, vx, vy, r, color, alpha, life, grow = 1.6, air = false) {
        if (this.puffs.length < 220) this.puffs.push({ x, y, vx, vy, r, color, alpha, life: 1, decay: 1 / life, grow, air });
      },
      wave(x, y, vr, alpha, color, warp = 1, r = 0.15) {
        this.waves.push({ x, y, r, vr, alpha, color, warp });
        if (this.waves.length > 16) this.waves.shift();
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
        for (let i = this.waves.length - 1; i >= 0; i--) {
          const w = this.waves[i];
          w.r += w.vr * dt; w.alpha -= 0.55 * Math.max(dt, dtReal * 0.15);
          if (w.alpha <= 0) this.waves.splice(i, 1);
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
          const hot = s.temp > 6500;
          const k = 0.07;
          const len = Math.max(Math.hypot(s.vx, s.vy) * k, 3 * px);
          const d = Math.hypot(s.vx, s.vy) || 1;
          sprite(s.x - s.vx / d * len, s.y - s.vy / d * len, s.vx / d * len, s.vy / d * len, 1.7 * px * s.width, 2,
            hot ? 2.2 : 2.0, hot ? 1.8 : 0.7, hot ? 1.2 : 0.16, Math.min(1, s.life * 1.5));
        }
        for (const w of this.waves) {
          sprite(w.x, w.y, 0, 0, w.r * 1.16, 1, w.color[0], w.color[1], w.color[2], Math.max(0, w.alpha) * 0.75);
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
      slowmo: true, cinema: !reduceMotion, shake: !reduceMotion, freeze: false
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
      forecast: null, lostSeen: new Set(), steam: 0, lastBoom: 0, lastWave: 0
    };

    /* ----- weapons -----
     * impactor power = log10 of (energy / target binding energy)
     * antimatter     = log10 of (energy / target binding energy)
     * blackhole      = log10 of mass in Earth masses */
    const WEAPONS = {
      impactor:   { name: 'Kinetic impactor', icon: '☄', min: -9, max: 0.7, step: 0.1, speed: 20 },
      antimatter: { name: 'Antimatter charge', icon: '⚛', min: -6, max: 0.7, step: 0.1, speed: 0 },
      blackhole:  { name: 'Rogue mini black hole', icon: '●', min: -2, max: 2, step: 0.1, speed: 30 }
    };
    const bindingOf = b => b.def.bindingJ * Math.pow(b.massScale, 5 / 3);

    function weaponReadout(type, target) {
      const p = state.weapon.power[type];
      if (type === 'blackhole') {
        const M = Math.pow(10, p);
        const rs = 2 * U.G * M * U.M_EARTH_KG / (U.C * U.C);
        return {
          title: `${M < 1 ? M.toFixed(2) : M.toFixed(M < 10 ? 1 : 0)} Earth masses`,
          lines: [`Real event horizon radius: ${rs < 1 ? (rs * 1000).toFixed(1) + ' mm' : rs.toFixed(2) + ' m'}`,
                  'Drawn far bigger so you can watch it feed.']
        };
      }
      const b = target || sim.bodies.find(x => !x.destroyed && !x.absorbed);
      const U0 = b ? bindingOf(b) : BODIES.earth.bindingJ;
      const ratio = Math.pow(10, p), E = ratio * U0;
      const effect = ratio < 1e-6 ? 'A flash and a crater. Invisible from space.' :
        ratio < 0.01 ? 'A huge crater and a spray of molten rock.' :
        ratio < 0.2 ? 'A wound the size of a continent.' :
        ratio < 0.9 ? 'Tears off a big chunk of the world.' : 'More than enough to pull it apart.';
      const chicx = E / U.CHICXULUB_J;
      const lines = [];
      if (type === 'impactor') {
        const v = WEAPONS.impactor.speed * 1000;
        const m = 2 * E / (v * v);
        const d = Math.cbrt(6 * m / (Math.PI * 3000)) / 1000;
        lines.push(`A rock ${d < 100 ? d.toFixed(0) : Lab.data.formatNum(d)} km wide at 20 km/s`);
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
        if (b.absorbed) continue;
        const d = Math.hypot(wx - b.cx, wy - b.cy) - b.R;
        if (d < bd) { bd = d; best = b; }
      }
      return best ? { body: best, gap: bd } : null;
    }

    // Fire the selected weapon at a point in the world
    function fireAt(wx, wy, type = state.weapon.type) {
      const hit = bodyAt(wx, wy);
      if (!hit || !type) return false;
      const b = hit.body;
      let ox = wx - b.cx, oy = wy - b.cy;
      let d = Math.hypot(ox, oy);
      // aim from the side you tapped; a dead-centre tap comes from the sunlit side
      let dx, dy;
      if (d < b.R * 0.15) { dx = 0.78; dy = 0.62; }
      else { dx = -ox / d; dy = -oy / d; }
      if (d > b.R * 0.95) { ox *= b.R * 0.95 / d; oy *= b.R * 0.95 / d; }
      const span = Math.max(renderer.width, renderer.height) / cam.zoom * 0.55 + b.R;
      if (type === 'blackhole') {
        const M = Math.pow(10, state.weapon.power.blackhole);
        const dist = Math.max(b.R * 2.5 + 3, Math.min(span, b.R * 5 + 6));
        const speed = WEAPONS.blackhole.speed / U.V0_KMS;
        const sx = b.cx + ox - dx * dist, sy = b.cy + oy - dy * dist;
        sim.addHole(sx, sy, b.vx + dx * speed, b.vy + dy * speed, M);
        emit('banner', { title: 'ROGUE BLACK HOLE', sub: `${weaponReadout('blackhole').title} inbound at 30 km/s`, tone: 'warn' });
        audio.play('hole-arrive');
      } else {
        const ratio = Math.pow(10, state.weapon.power[type]);
        const len = Math.min(span, b.R * 4 + 5);
        const size = b.R * (type === 'impactor' ? 0.015 + 0.16 * Math.pow(Math.min(1, ratio), 0.33) : 0.05);
        fx.shots.push({ kind: type, body: b.id, ox, oy, dx, dy, len, size, energyJ: ratio * bindingOf(b), t: 0, dur: 0.75,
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
        if (sh.t < sh.dur) continue;
        fx.shots.splice(i, 1);
        const r = sim.strike({ bodyId: sh.body, x: sh.tx, y: sh.ty, dx: sh.dx, dy: sh.dy, energyJ: sh.energyJ, speed: WEAPONS[sh.kind].speed });
        if (r) strikeFx(sh, r);
      }
    }

    function strikeFx(sh, r) {
      const b = r.body, k = Math.max(0.04, Math.min(1.4, Math.pow(r.ratio, 0.25)));
      const anti = sh.kind === 'antimatter';
      const color = anti ? [0.85, 0.7, 1.6] : [1.6, 0.75, 0.3];
      fx.light(sh.tx, sh.ty, b.R * (0.4 + k), 0.6 + 2.2 * k, color);
      fx.wave(sh.tx, sh.ty, b.R * (0.6 + 2.4 * k), 0.35 + 0.6 * k, color, k);
      if (r.ratio > 0.3) fx.wave(sh.tx, sh.ty, b.R * 2.2, 0.8, [0.7, 0.85, 1.4], 1.2);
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
      const word = r.ratio >= 0.9 ? `${b.name.toUpperCase()} IS TORN APART` : `DIRECT HIT ON ${b.name.toUpperCase()}`;
      emit('banner', { title: word, sub: `${formatSci(r.energyJ)} J = ${r.ratio >= 0.01 ? r.ratio.toFixed(2) : formatSci(r.ratio, 1)}× its binding energy`, tone: r.ratio >= 0.9 ? 'bad' : 'warn' });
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
      if (!rs) return;
      const total = Math.round(rs.count * (options.detail && options.detail < 1 ? 0.5 : 1));
      const weight = rs.bands.reduce((a, [lo, hi, al]) => a + (hi - lo) * al, 0);
      for (const [lo, hi, alpha, col] of rs.bands) {
        const n = Math.round(total * (hi - lo) * alpha / weight);
        for (let i = 0; i < n; i++) {
          const r = rand(lo, hi) * b.R, a = rand(0, Math.PI * 2);
          const v = Math.sqrt(Math.max(0, sim.settings.gravity) * b.M / r);
          const shade = rand(0.75, 1.1);
          fx.rings.push({
            x: b.cx + Math.cos(a) * r, y: b.cy + Math.sin(a) * r,
            vx: b.vx - Math.sin(a) * v, vy: b.vy + Math.cos(a) * v,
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
            const dx = x - p.x, dy = y - p.y, r2 = dx * dx + dy * dy;
            if (r2 < r2body * 0.96) { dead = true; break; }
            const inv = gm / (r2 * Math.sqrt(r2));
            p.vx += dx * inv * h; p.vy += dy * inv * h;
          }
          p.x += p.vx * h; p.y += p.vy * h;
        }
        if (dead) fx.rings.splice(i, 1);
      }
    }

    function updateForecast() {
      const active = (cfg.mode === 'double' ? [0, 1] : [0, 1, 2]).map(i => {
        const s = cfg.slots[i], d = BODIES[s.type];
        return { name: d.name, kind: d.kind, M: d.M * s.massScale, R: d.R * Math.cbrt(s.massScale), bindingJ: d.bindingJ * Math.pow(s.massScale, 5 / 3), def: d };
      });
      const pair = cfg.mode === 'double' || cfg.mode === 'staggered' ? [active[0], active[1]] : [active[0], active[1]];
      state.forecast = Lab.sim.forecast(pair[0], pair[1], cfg.approach, cfg.angle, sim.settings.gravity);
    }

    function fit(instant) {
      if (!sim.bodies.length) return;
      const live = sim.bodies.filter(b => !b.absorbed);
      let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, cx = 0, cy = 0, M = 0;
      for (const b of live) { cx += b.cx * b.M; cy += b.cy * b.M; M += b.M; }
      cx /= M || 1; cy /= M || 1;
      const limit = 22 * Math.max(1, sim.scale);
      for (const b of live) {
        if (!instant && Math.hypot(b.cx - cx, b.cy - cy) > limit) continue;   // don't chase escapees forever
        const pad = b.R * (b.def.ringSystem ? 2.4 : ink ? 1.25 : 1.5) + (ink ? 0.3 : 0.5);
        minX = Math.min(minX, b.cx - pad); maxX = Math.max(maxX, b.cx + pad);
        minY = Math.min(minY, b.cy - pad); maxY = Math.max(maxY, b.cy + pad);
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
      state.lostSeen = new Set();
      state.crimson = 0.04;
      cam.auto = true; cam.follow = 'com';
      fit(true);
      updateForecast();
      setRunning(!!launch);
      emit('loaded');
      emit('ui');
    }

    function loadPreset(id, launch = true) {
      const p = PRESETS.find(q => q.id === id) || PRESETS[0];
      Object.assign(cfg, { preset: p.id, mode: p.mode, approach: p.approach, angle: p.angle, stagger: p.stagger, dist: p.dist, aims: [null, null, null] });
      if (p.bodies) cfg.slots = [0, 1, 2].map(i => ({ type: p.bodies[i] || cfg.slots[i].type, massScale: (p.masses && p.masses[i]) || 1 }));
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
        } else if (e.type === 'swallowed') {
          state.lostSeen.add(e.body.id);
          audio.play('swallow', { gain: 0.9, pan: panOf(e.body.cx) });
          emit('banner', { title: `${e.into.name.toUpperCase()} SWALLOWED ${e.body.name.toUpperCase()}`, sub: 'No surface, no crater: just a dark scar and a little extra weight.', tone: 'bad' });
          emit('lost', { body: e.body, how: 'swallowed' });
        } else if (e.type === 'roche') {
          audio.play('groan', { gain: 0.75, every: 4 });
          emit('banner', { title: 'ROCHE LIMIT BREACHED', sub: 'Tides now pull harder than self-gravity: the smaller world starts coming apart.', tone: 'warn' });
        } else if (e.type === 'detonate') {
          const b = e.body;
          fx.wave(e.x, e.y, b.R * 6, 1, [1.6, 0.5, 0.6], 1.4);
          fx.wave(e.x, e.y, b.R * 3.6, 0.95, [1.2, 1.4, 1.8], 1);
          fx.light(e.x, e.y, b.R * 2.2, 3, [1.4, 0.8, 1.2], 0.8);
          fx.burst({ x: e.x, y: e.y, ax: 1, ay: 0, round: true, reach: reachWorld() * 0.9, hold: 1, life: 2.6, delay: beat(), main: true });
          for (let i = 0; i < 300; i++) {
            const a = rand(0, 6.283), v = rand(0.5, 4.5) * Math.sqrt(b.M / b.R);
            fx.spark(e.x, e.y, b.vx + Math.cos(a) * v, b.vy + Math.sin(a) * v, rand(4000, 14000), rand(0.5, 2.5), 1.6);
          }
          state.trauma = 1; state.flash = 0.55; state.flashColor = [1, 0.9, 0.95];
          audio.hush(beat());
          audio.play('antimatter-hit', { delay: beat(), gain: 1.1 });
          audio.play(HUGE, { delay: beat() + 0.05 });
          emit('banner', { title: `ANTIMATTER CORE DETONATED: ${b.name.toUpperCase()}`, sub: 'Earth-1127 protocol.', tone: 'bad' });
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
      if (e.speed > 0.7 && state.time - state.lastWave > 0.45) {
        state.lastWave = state.time;
        fx.wave(e.x, e.y, (2 + e.speed * 1.4) * spread, Math.min(0.7, 0.2 + e.speed * 0.2), gas ? [1, 0.85, 0.65] : [1.3, 0.75, 0.4], 0.6);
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
      const x = (a.cx * b.R + b.cx * a.R) / (a.R + b.R), y = (a.cy * b.R + b.cy * a.R) / (a.R + b.R);
      const spread = Math.max(1, sim.scale);
      fx.wave(x, y, 5 * Math.sqrt(spread) + info.vKms * 0.12, 0.95, [1.5, 1.25, 1.0], 1.3);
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
        sub = 'Crusts shatter, mantles melt into magma, iron cores sink and merge.';
      } else if (kinds.includes('gas')) {
        title = 'IMPACT: GAS SPLASH';
        sub = 'No surfaces to crack. The gas ripples, heats and sheds outer layers.';
      } else {
        title = 'IMPACT: ICE FLASH';
        sub = 'Shock heat turns icy mantle into expanding vapor.';
      }
      for (const loss of info.atmLoss) {
        if (loss.x < 0.01) continue;
        const pct = Math.round(loss.x * 100);
        sub += ` ${loss.body.name} loses ${pct}% of its air.`;
        const n = Math.round(30 * loss.x);
        for (let i = 0; i < n; i++) {
          const t = loss.body, ang = rand(0, 6.283), v = rand(0.3, 1.2);
          fx.puff(t.cx + Math.cos(ang) * t.R * 1.05, t.cy + Math.sin(ang) * t.R * 1.05,
            t.vx + Math.cos(ang) * v, t.vy + Math.sin(ang) * v, t.R * rand(0.12, 0.3),
            t.def.atmosphere.color.map(c => c / 255), 0.28, rand(1.5, 3.5), 1.2, true);
        }
      }
      emit('banner', { title, sub, tone: 'bad' });
      emit('contact', info);
      if (opts.slowmo || opts.cinema) {
        state.cine = state.cineDur = 2.8;
        state.cineFocus = { x, y };
      }
      if (opts.freeze && !state.frozeThisRun) {
        state.frozeThisRun = true;
        const p = (q) => formatSci(q.M * U.M_EARTH_KG * Math.hypot(q.vx, q.vy) * U.V0_KMS * 1000);
        freeze({
          title: 'FROZEN AT IMPACT',
          rows: [
            ['Collision speed', `${info.vKms.toFixed(1)} km/s (${info.vOverVesc.toFixed(2)}× escape speed)`],
            ['Angle off head-on', `${Math.round(Math.asin(info.impact) * 180 / Math.PI)}°`],
            ['Impact energy', `${formatSci(info.energyJ)} J`],
            [`Energy ÷ ${info.small.def.name} binding`, `${info.bindingRatio.toFixed(1)}×`],
            [`${a.name} momentum`, `${p(a)} kg·m/s`],
            [`${b.name} momentum`, `${p(b)} kg·m/s`]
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
        const eaten = b.M < b.startM * 0.3;
        if (b.destroyed || eaten || (sim.time > 0 && b.intact < 0.22)) {
          state.lostSeen.add(b.id);
          audio.play('shatter', { gain: 0.9, pan: panOf(b.cx), every: 0.8 });
          emit('lost', { body: b, how: eaten ? 'eaten' : 'destroyed' });
        }
      }
    }

    /* ----- interventions ----- */
    function cannons() {
      sim.fire(false); audio.play('cannons', { gain: 0.8 }); setRunning(true);
      emit('banner', {
        title: sim.plasma.power < 0.3 ? 'REALISTIC FUSION BEAMS' : 'PLASMA CANNONS FIRING',
        sub: sim.plasma.power < 0.3 ? 'Planetary inertia is enormous: barely a nudge.' : 'Same thrust on every world, so F = ma: heavy planets barely budge.', tone: 'info'
      });
    }
    function doom() {
      sim.fire(true); audio.play('sabotage', { gain: 0.8 }); setRunning(true);
      emit('banner', { title: 'DOOM SABOTAGE', sub: `Thrust reversed: ${sim.bodies[1] ? sim.bodies[1].name : 'a world'} is rammed into the nexus.`, tone: 'bad' });
    }
    function bomb(id) {
      if (!sim.detonate(id)) emit('banner', { title: 'TARGET ALREADY GONE', sub: '', tone: 'info' });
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
      const clean = v => (Math.abs(v) < Math.max(1e23, size * 0.002) ? 0 : v);
      return {
        bodies,
        total: clean(Math.hypot(m.cx, m.cy) * MOM),
        matter: clean(Math.hypot(m.x, m.y) * MOM),
        delivered: clean(Math.hypot(m.dx, m.dy) * MOM),
        sumOfSizes: bodies.reduce((a, b) => a + b.p, 0),
        keJ: sim.ke * U.E0_J, peJ: Math.abs(sim.pe + (sim.holePe || 0)) * U.E0_J, heatJ: sim.heat * U.E0_J
      };
    }

    /* ----- camera and loop ----- */
    function updateCamera(dtReal) {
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
        const amt = Math.sin(Math.min(1, p * 1.25) * Math.PI);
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
        updateRings(advanced);
        updateShots(dtReal * Math.min(1, slow * 2.5));
        if (state.cine > 0) state.cine -= dtReal;
      }
      handleEvents();
      fx.update(advanced, state.running ? dtReal : 0);
      if (state.running) checkLosses();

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
      if (++uiTick % 5 === 0) emit('ui');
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

    const arrowScale = () => 34 / Math.max(1, Math.pow(sim.scale, 0.15));     // pixels per speed unit
    function arrowTip(b) {
      const c = toScreen(b.cx, b.cy);
      const v = Math.hypot(b.vx, b.vy);
      const ang = v > 1e-3 ? Math.atan2(b.vy, b.vx) : Math.atan2(-b.cy, -b.cx);
      const start = Math.min(b.R * cam.zoom, 70) + 10;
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

      for (const b of live) {
        const p = toScreen(b.cx, b.cy), rPx = b.R * cam.zoom;
        if (b.intact < 0.55) continue;            // no labels on wreckage
        if (showArrows() && !(options.touch && sim.impacted) && (!state.running || Math.hypot(b.vx, b.vy) > 0.15)) {
          const t = arrowTip(b);
          const setup = !state.running;
          const h = setup ? 12 : 8, x0 = p.x + Math.cos(t.ang) * Math.min(rPx, t.start - 10), y0 = p.y + Math.sin(t.ang) * Math.min(rPx, t.start - 10);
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
            if (ink) { if (!sim.impacted) text(ctx, tag, t.x + Math.cos(t.ang) * 56, t.y + Math.sin(t.ang) * 30, skin.value, skin.valueSize); }
            else if (!options.touch || (drag.mode === 'aim' && drag.body === b)) text(ctx, tag, t.x, t.y + (options.touch ? -30 : 26), skin.value, skin.valueSize);
          }
          ctx.globalAlpha = 1;
        }
        if (opts.labels) {
          const y = p.y - Math.min(rPx, H * 0.42) - 13;
          text(ctx, b.name, p.x, y, skin.name(b), skin.nameSize);
        }
      }

      if (opts.labels) for (const q of sim.holes) {
        const p = toScreen(q.x, q.y);
        text(ctx, 'black hole', p.x, p.y - Math.max(q.rc * cam.zoom, 12) - 10, skin.hole, skin.valueSize);
      }

      if (state.weapon.type && drag.hover) {
        const w = toWorld(drag.hover.x, drag.hover.y), hit = bodyAt(w.x, w.y);
        const { x, y } = drag.hover;
        ctx.strokeStyle = skin.aim; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.arc(x, y, 13, 0, Math.PI * 2);
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { ctx.moveTo(x + dx * 7, y + dy * 7); ctx.lineTo(x + dx * 21, y + dy * 21); }
        ctx.stroke();
        if (hit) text(ctx, `target: ${hit.body.name}`, x, y + 34, skin.aimText, skin.valueSize);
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
        if (b.destroyed || b.absorbed || b.intact < 0.3) continue;
        if (state.running && Math.hypot(b.vx, b.vy) <= 0.15) continue;
        const t = arrowTip(b);
        if (Math.hypot(t.x - x, t.y - y) < reach) return b;
      }
      return null;
    }
    function dragAim(x, y) {
      const b = drag.body, c = toScreen(b.cx, b.cy);
      const dx = x - c.x, dy = y - c.y, d = Math.hypot(dx, dy) || 1;
      const start = Math.min(b.R * cam.zoom, 70) + 10;
      const v = Math.min(45 / U.V0_KMS, Math.max(0, d - start) / arrowScale());
      sim.aim(b.id, dx / d * v, dy / d * v);
      if (sim.time === 0 && b.slot >= 0) cfg.aims[b.slot] = { vx: dx / d * v, vy: dy / d * v };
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
        cam.auto = false; cam.follow = 'free'; state.cine = 0;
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
          const b = sim.spawn(state.spawnType, drag.wx, drag.wy, v.x, v.y);
          if (b) {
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
      weaponReadout, readouts, updateForecast, fit, tick, toScreen,
      toggle() { setRunning(!state.running); },
      reset() { build(false); },
      step() { setRunning(false); sim.step(0.012); updateRings(0.012); handleEvents(); emit('ui'); },
      fitView() { cam.auto = true; cam.follow = 'com'; state.cine = 0; emit('camera'); },
      follow(i) { cam.follow = i; cam.auto = false; emit('camera'); },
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
