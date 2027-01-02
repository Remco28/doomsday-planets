// Runs the game without a browser: the real sim and app, with a renderer and sound that do nothing.
// GAME=/some/folder tests another copy of the game.
const ROOT = process.env.GAME || require('path').join(__dirname, '..');
globalThis.addEventListener = () => {};
globalThis.requestAnimationFrame = () => {};
for (const f of ['data', 'worlds', 'sim', 'gl']) require(`${ROOT}/shared/${f}.js`);
const Lab = globalThis.Lab;
const anything = more => new Proxy({ ...more }, { get: (t, k) => (k in t ? t[k] : () => ({ width: 10 })), set: (t, k, v) => (t[k] = v, true) });
Lab.audio = { create: () => anything({ enabled: false }) };
const geometry = Lab.gl.createGeometry();
let size = [1280, 640];
Lab.ink = Lab.render = { create: () => ({ width: size[0], height: size[1], ctx: anything(), axes: geometry.axes, advance: () => true, resize() {}, draw(sim) { geometry.turnWorlds(sim); }, thumbnail() {}, painted: () => true }) };
require(`${ROOT}/shared/app.js`);

const element = () => ({ style: {}, addEventListener() {}, setPointerCapture() {}, getBoundingClientRect: () => ({ left: 0, top: 0 }) });

/* One page with one scene. `frame(n)` gives the length of the nth picture, in seconds. */
function make({ phone = false, frame = () => 1 / 60 } = {}) {
  size = phone ? [390, 760] : [1280, 640];
  const labels = [], said = [];
  const app = Lab.app.create({
    canvas: element(), overlay: element(), ink: !phone, touch: phone, detail: phone ? 0.72 : 1, letterbox: false,
    drawText: (ctx, text, x, y) => labels.push({ text: String(text), x, y })
  });
  if (phone) app.cfg.rotate = Math.PI / 2;
  app.on('banner', b => said.push({ t: app.sim.time, title: b.title, sub: b.sub || '' }));
  app.on('lost', w => said.push({ t: app.sim.time, lost: w.name, how: w.how }));
  let n = 0;
  return {
    app, sim: app.sim, labels, said, width: size[0], height: size[1],
    go(until, each) {
      for (let guard = 0; app.sim.time < until && app.state.running && guard < 40000; guard++) {
        const dt = frame(n++);
        labels.length = 0;
        app.tick(dt);
        if (each) each(dt);
      }
    }
  };
}
module.exports = { Lab, make };
