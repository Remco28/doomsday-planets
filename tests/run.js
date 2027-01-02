// Plays every scene on both pages in many ways and checks that the picture, the words and the physics agree.
//   node tests/run.js              everything
//   node tests/run.js titans hole  only the cases whose name has all these words
const { Worker, isMainThread, parentPort, workerData } = require('worker_threads');

/* ---------- what is done to a scene ---------- */
const WAYS = {
  plain: {},
  'no gravity': { set: app => { app.setGravity(0); } },
  'half gravity': { set: app => { app.setGravity(0.5); } },
  'triple gravity': { set: app => { app.setGravity(3); } },
  swapped: { set: app => { const s = app.cfg.slots; [s[0], s[1]] = [s[1], s[0]]; app.build(false); } },
  'hole early': { at: 1, act: (app, w) => shoot(app, w, 'blackhole') },
  'hole late': { at: 7, act: (app, w) => shoot(app, w, 'blackhole') },
  'giant hole': { at: 1.5, act: (app, w) => { app.state.weapon.power.blackhole = 33; shoot(app, w, 'blackhole'); } },
  bomb: { at: 2, act: (app, w) => app.bomb(w.lead.id) },
  sabotage: { at: 0.5, act: app => app.doom() },
  beams: { at: 0.5, act: app => app.cannons() }
};
const shoot = (app, w, type) => app.fireAt(w.cx - w.R * 0.3, w.cy - w.R * 0.3, type);
const UNTIL = 14;

/* ---------- one case ---------- */
function play(name) {
  const { make } = require('./headless.js');
  const [id, page, way] = name.split(' / '), { set, at, act } = WAYS[way], wrong = new Set();
  const check = (ok, text) => { if (!ok) wrong.add(text); };
  const run = (frame, watch) => {
    const t = make({ phone: page === 'phone', frame }), { app, sim } = t;
    app.loadPreset(id);
    if (set) { set(app); app.updateForecast(); }
    const forecast = app.state.forecast, M0 = total(sim), p0 = sim.momentum();
    app.setRunning(true);
    let done = !act;
    const hit = () => { if (!done && sim.time >= at) { done = true; const w = app.standing()[0]; if (w) act(app, w); } };
    const end = (() => { let n = 0; return dt => { if (watch) watch(t, dt, n++); hit(); }; })();
    t.go(UNTIL, end);
    return { ...t, forecast, M0, p0 };
  };

  // 1. the same start gives the same ending, however fast the computer draws
  let away = 0, worst = 0;
  const a = run(() => 1 / 60, (t, dt, n) => { if (n % 3 === 0) look(t, check, 3 * dt); });
  function look({ app, sim, labels, width, height }, check, dt) {
    const worlds = sim.worlds, names = labels.map(l => l.text);
    // 2. one name for each world in the picture, and none for a world that is gone
    for (const b of sim.bodies) {
      const own = worlds.some(w => w.name === b.name);
      if (!own) check(!names.includes(b.name), `"${b.name}" is written in the picture when no such world stands`);
    }
    for (const w of worlds) check(names.filter(n => n === w.name).length <= worlds.filter(q => q.name === w.name).length, `"${w.name}" is written twice`);
    for (const w of worlds) check([w.cx, w.cy, w.vx, w.vy, w.M, w.R].every(Number.isFinite), 'a world has a broken number');
    // 3. the main world and a black hole near it stay in the picture
    const main = app.standing().reduce((m, w) => (!m || w.M > m.M ? w : m), null);
    const out = p => p.x < 0 || p.y < 0 || p.x > width || p.y > height;
    if (main) {
      const lost = out(app.toScreen(main.cx, main.cy)) || sim.holes.some(q => Math.hypot(q.x - main.cx, q.y - main.cy) < 8 * sim.scale && out(app.toScreen(q.x, q.y)));
      away = lost ? away + dt : 0; worst = Math.max(worst, away);
    }
    claims(app, app.fateText(), check);
  }
  check(worst < 0.4, `the action was out of the picture for ${worst.toFixed(1)} s`);

  if (!act) {      // a weapon goes off at the first picture after its time, so only untouched scenes can be compared
    let r = 7;
    const b = run(() => { r = (r * 16807) % 2147483647; return 0.012 + 0.03 * (r / 2147483647); });
    const key = t => t.sim.bodies.map(q => q.state).join() + ' ' + t.said.filter(s => s.lost || s.title).map(s => s.lost ? `${s.lost} ${s.how}` : s.title).join(', ');
    check(key(a) === key(b), `a replay ended differently: ${key(a)} | ${key(b)}`);
  }

  // 4. nothing is created or lost, and nothing pushes itself along
  const { sim, app, said, forecast } = a;
  check(Math.abs(total(sim) - a.M0) < 1e-6 * a.M0 || act, 'mass changed');
  if (!act) { const p = sim.momentum(); check(Math.hypot(p.cx - a.p0.cx, p.cy - a.p0.cy) < 1e-6 * a.M0, 'momentum changed'); }

  // 5. what was forecast is what happened
  if (!act && forecast) {
    const real = sim.impact;
    if (forecast.loose);      // a giant without gravity drifts apart on the way, and the forecast says so
    else if (forecast.outcome === 'MISS') check(!real || forecast.brush, `forecast a miss, but they hit: ${real && real.outcome}`);
    else if (!real) check(forecast.at > UNTIL - 0.5, `forecast ${forecast.outcome}, but nothing touched`);
    else {
      check(Math.abs(forecast.vImp / real.vKms - 1) < 0.08, `forecast ${forecast.vImp.toFixed(1)} km/s, hit at ${real.vKms.toFixed(1)}`);
      check(forecast.outcome === real.outcome, `forecast ${forecast.outcome}, got ${real.outcome}`);
    }
  }

  // 6. a world is lost once
  for (const b of sim.bodies) {
    const times = said.filter(s => s.lost === b.name).length;
    check(times <= 1, `${b.name} was lost ${times} times`);
  }
  for (const s of said) if (s.title) check(!/\b(undefined|NaN|null)\b/.test(`${s.title} ${s.sub}`), `a banner has a hole in its text: ${s.title} ${s.sub}`);
  return { name, wrong: [...wrong], fate: app.fateText() };
}
const total = sim => { let M = 0; for (let i = 0; i < sim.s.n; i++) if (sim.s.alive[i]) M += sim.s.mass[i]; return M; };

/* The line that says how it went, against the worlds that are really there */
function claims(app, text, check) {
  const { sim } = app, W = sim.worlds, joined = sim.bodies.some(b => b.state === 'joined' || b.state === 'sinking');
  const say = (pattern, ok) => { if (pattern.test(text)) check(ok, `said "${text}" with ${W.map(w => w.name).join(' + ') || 'nothing'} standing, and ${sim.bodies.map(b => b.state).join(', ')}`); };
  say(/undefined|NaN|null/, false);
  say(/^They have become one world/, joined && W.length >= 1);
  say(/^One world is left/, W.length >= 1);
  say(/torn everything up/, !W.length);
  say(/^Most of it is scattered/, sim.fate().escaped >= 50);
  say(/has eaten a world/, sim.bodies.some(b => b.state === 'swallowed'));
}

/* ---------- hand the cases out ---------- */
if (isMainThread) {
  const { Lab } = require('./headless.js'), words = process.argv.slice(2), names = [];
  for (const p of Lab.data.PRESETS) for (const page of ['computer', 'phone']) for (const way of Object.keys(WAYS)) names.push(`${p.id} / ${page} / ${way}`);
  const todo = names.filter(n => words.every(w => n.includes(w))), count = todo.length, start = Date.now(), bad = [];
  const crew = Math.min(count, Math.max(1, require('os').cpus().length - 1));
  let busy = crew;
  for (let i = 0; i < crew; i++) {
    const w = new Worker(__filename, { workerData: true });
    const next = () => { if (todo.length) w.postMessage(todo.shift()); else { w.terminate(); if (!--busy) finish(); } };
    w.on('message', r => { if (r.wrong.length) bad.push(r); if (process.env.SHOW) console.log(r.name, '|', r.fate); next(); });
    next();
  }
  const finish = () => {
    bad.sort((a, b) => a.name.localeCompare(b.name));
    for (const r of bad) console.log(`✗ ${r.name}\n${r.wrong.map(w => '    ' + w).join('\n')}`);
    console.log(`${count - bad.length} of ${count} cases agree with themselves (${Math.round((Date.now() - start) / 1000)} s)`);
    process.exit(bad.length ? 1 : 0);
  };
} else if (workerData) {
  parentPort.on('message', name => {
    try { parentPort.postMessage(play(name)); } catch (e) { parentPort.postMessage({ name, wrong: ['crashed: ' + e.stack.split('\n').slice(0, 3).join(' ')], fate: '' }); }
  });
}
