/* Who is who. The one place that decides which planets are still separate, which have run together,
 * and which are gone. Everything that names, draws, counts or targets a world reads it from here.
 *
 * A body is a planet as it was launched: its pieces never change owner.
 * A world is a lump you can see: one body, or several that have become one.
 *   sim.worlds   the worlds still standing
 *   body.world   the world a body belongs to, or the one that took it in
 *   body.state   'whole', 'joined', 'sinking', 'swallowed', 'eaten', 'blown' or 'broken' */
(function (root) {
  'use strict';
  const Lab = root.Lab;
  const NEAR = 0.95, FAR = 1.25;             // how far apart two middles are, compared with the sum of the radii
  const HOLD = 0.5, CROSS = 2.2;             // overlapping this long while gravity holds them, or longer than flying through would take
  const LOST = 0.22, BACK = 0.45, WHOLE = 0.3;

  // A giant takes in anything up to a tenth of its mass. The small one never lends it a name
  const devours = (g, b) => g.def.kind !== 'rocky' && b.startM <= 0.1 * g.startM;

  function create(sim) {
    let all = [], known = 0, holding = new Map();

    function found(members) {
      const startM = members.reduce((m, b) => m + b.startM, 0);
      const lead = members.reduce((m, b) => (b.startM > m.startM ? b : m));
      const w = {
        id: lead.id, members, lead, startM, def: lead.def, type: lead.type, slot: lead.slot, accent: lead.accent,
        name: lead.startM > 0.7 * startM ? lead.name : 'merged world',
        short: lead.startM > 0.7 * startM ? lead.def.name : 'merged world',
        bindingJ: lead.bindingJ * Math.pow(startM / lead.startM, 5 / 3),
        M: 0, R: 0, cx: 0, cy: 0, vx: 0, vy: 0, whole: 1, up: true, lost: null, told: false
      };
      for (const b of members) b.world = w;
      return w;
    }

    // where a world is now, how big it is, and how much of it is still together
    function measure(w, dt) {
      const live = w.members.filter(b => b.M > 0);
      w.met = w.members.some(b => sim.met.has(b.id));
      if (!live.length) { w.M = w.whole = 0; return; }
      if (live.length === 1) {
        const b = live[0];
        Object.assign(w, { cx: b.cx, cy: b.cy, vx: b.vx, vy: b.vy, R: b.R, M: b.near, whole: Math.min(b.intact, b.near / b.startM) });
        return;
      }
      const s = sim.s;
      w.R = Math.cbrt(live.reduce((v, b) => v + b.R ** 3, 0));
      let cx = w.cx + w.vx * dt, cy = w.cy + w.vy * dt;
      if (!w.M) { const M = live.reduce((m, b) => m + b.M, 0); cx = live.reduce((x, b) => x + b.M * b.cx, 0) / M; cy = live.reduce((y, b) => y + b.M * b.cy, 0) / M; }
      for (let pass = 0; pass < 3; pass++) {
        const reach = (w.R * (pass < 2 ? 1.1 : 1.4)) ** 2;
        let m = 0, x = 0, y = 0, u = 0, v = 0;
        for (const b of live) for (let i = b.start; i < b.end; i++) {
          if (!s.alive[i]) continue;
          const dx = s.px[i] - cx, dy = s.py[i] - cy;
          if (dx * dx + dy * dy > reach) continue;
          m += s.mass[i]; x += s.mass[i] * dx; y += s.mass[i] * dy; u += s.mass[i] * s.vx[i]; v += s.mass[i] * s.vy[i];
        }
        if (!m) { w.M = w.whole = 0; return; }
        if (pass < 2) { cx += x / m; cy += y / m; w.vx = u / m; w.vy = v / m; }
        else { w.M = m; w.whole = Math.min(1, m / w.startM); }
      }
      w.cx = cx; w.cy = cy;
    }

    function join(a, b) {
      all = all.filter(w => w !== a && w !== b);
      const w = found(a.members.concat(b.members));
      w.told = a.told && b.told;
      all.push(w); measure(w, 0);
      sim.events.push({ type: 'joined', world: w, from: [a, b] });
      return w;
    }

    function part(w, b) {
      all = all.filter(q => q !== w);
      const goes = m => m === b || m.sinkingInto === b;      // whatever sank into it goes along
      for (const q of [found(w.members.filter(goes)), found(w.members.filter(m => !goes(m)))]) { all.push(q); measure(q, 0); }
      sim.events.push({ type: 'parted', body: b });
    }

    function meetings(dt) {
      const G = sim.settings.gravity;
      for (let i = 0; i < all.length; i++) for (let j = i + 1; j < all.length; j++) {
        const a = all[i], b = all[j], key = `${a.id},${b.id},${a.members.length + b.members.length}`;
        if (!a.up || !b.up || devours(a, b) || devours(b, a)) continue;
        const d = Math.hypot(a.cx - b.cx, a.cy - b.cy), reach = a.R + b.R;
        if (d > NEAR * reach) { if (d > FAR * reach) holding.delete(key); continue; }
        const v2 = (a.vx - b.vx) ** 2 + (a.vy - b.vy) ** 2, held = v2 < 2 * G * (a.M + b.M) / d;       // too slow to part again
        const t = (holding.get(key) || 0) + dt * (held ? 1 / HOLD : Math.max(0.5, Math.sqrt(v2)) / reach / CROSS);
        holding.set(key, t);
        if (t >= 1) { join(a, b); return meetings(0); }
      }
      for (const w of all) {
        const live = w.members.filter(b => b.M > 0 && !b.sinkingInto);
        // what a black hole pulls off a merged world is rubble, not one of the old planets come back
        if (!w.up || live.length < 2 || sim.holes.length || !live.every(b => b.intact > 0.35)) continue;
        for (const b of live) {
          const rest = live.filter(q => q !== b), M = rest.reduce((m, q) => m + q.M, 0), R = Math.cbrt(rest.reduce((v, q) => v + q.R ** 3, 0));
          const x = rest.reduce((v, q) => v + q.M * q.cx, 0) / M, y = rest.reduce((v, q) => v + q.M * q.cy, 0) / M;
          if (Math.hypot(b.cx - x, b.cy - y) > FAR * (b.R + R)) return part(w, b);
        }
      }
    }

    const merging = w => all.some(q => q !== w && q.up && !devours(q, w) && !devours(w, q) && w.M > 0.1 * w.startM &&
      Math.hypot(q.cx - w.cx, q.cy - w.cy) < NEAR * (q.R + w.R) && (q.vx - w.vx) ** 2 + (q.vy - w.vy) ** 2 < 2 * sim.settings.gravity * (q.M + w.M) / (q.R + w.R));
    // gone for good, or only for now: a broken world can gather itself up again, but is announced lost once
    function losses() {
      for (const w of all) {
        const blown = w.members.some(b => b.destroyed), left = w.members.reduce((m, b) => m + b.M, 0);
        if (!w.up) { if (w.lost === 'broken' && w.whole > BACK) { w.up = true; w.lost = null; } continue; }
        if (!blown && w.whole >= LOST) continue;
        if (!blown && sim.holes.length === 0 && merging(w)) continue;      // squashed out of shape by the one it is becoming part of
        const into = w.members.map(b => b.into).find(Boolean);
        w.up = false;
        w.lost = blown ? 'blown' : into ? 'swallowed' : sim.holes.some(q => q.eaten > 0) && left < 0.92 * w.startM ? 'eaten' : 'broken';
        w.into = into || null;
        if (!w.told) sim.events.push({ type: 'lost', world: w, how: w.lost, into: w.into });
        w.told = true;
      }
    }

    function update(dt) {
      if (sim.bodies.length < known || sim.time === 0) { all = []; known = 0; holding.clear(); }
      for (; known < sim.bodies.length; known++) all.push(found([sim.bodies[known]]));
      for (const w of all) measure(w, dt);
      // something small that has begun to sink is part of what it sinks into
      for (const b of sim.bodies) if (b.sinkingInto && b.sinkingInto.world.up && b.world !== b.sinkingInto.world) join(b.sinkingInto.world, b.world);
      if (dt > 0) meetings(dt);
      losses();
      for (const b of sim.bodies) {
        const w = b.world;
        b.state = w.lost ? w.lost : b.sinkingInto ? 'sinking' : w.members.length > 1 ? 'joined' : 'whole';
      }
      sim.worlds = all.filter(w => w.up);
    }

    return { update };
  }

  /* The lump a body is in now: its own, or the world that swallowed it */
  const homeOf = b => { let w = b.world; for (let n = 0; n < 5 && w.lost === 'swallowed' && w.into; n++) w = w.into.world; return w; };

  Lab.worlds = { create, devours, homeOf, WHOLE };
})(typeof globalThis !== 'undefined' ? globalThis : this);
