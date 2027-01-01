# Incursion Lab

A playable planet-collision sandbox, inspired by the three-Earth incursion in *Avengers: Doomsday*. Smash Earths together, or swap in any planet from the solar system, and watch rock shatter, ice flash to vapor and gas giants swallow smaller worlds.

An unofficial fan project, not affiliated with Marvel or Sony.

## Play

- **Computer:** `index.html`
- **Phone:** `mobile.html`, a pocket "World Watch" tracker with touch controls

There is nothing to install or build. Open `index.html` in a current browser with WebGL 2, or put the folder on any static host such as GitHub Pages.

To try it on a phone from your computer, run this in the project folder, then visit `http://<your computer's IP>:8000/mobile.html` on the same Wi-Fi:

```
python3 -m http.server
```

## Things to do

- Pick each world in **Worlds**, then run three at once, two then one, or a duel.
- Press **Aim** and drag the arrows to set each world's direction and speed.
- Turn on **Freeze at impact** to study the moment they touch, then resume in slow motion.
- Fire a kinetic impactor, an antimatter charge or a rogue mini black hole at a planet.
- Watch the momentum panel: energy changes form, total momentum doesn't.
- Slide gravity to zero in the middle of a crash.
- Shift+drag on the desktop page to sling a new world in.

Keys on desktop: `Space` play/pause, `R` reset, `A` aim, `F` freeze, `1`–`0` scenarios, `P` cannons, `D` sabotage, `B` core bomb, `C` fit, `H` hide controls, `M` sound.

## How real is it?

Masses, radii, layers, binding energies and atmosphere loss come from published data. The collisions are a fast 2D particle toy, not research-grade. Numbers, sources and shortcuts are in [RESEARCH.md](RESEARCH.md).

## Files

| File | What's in it |
|---|---|
| `index.html`, `mobile.html` | the two interfaces |
| `shared/data.js` | planets, materials, scenarios |
| `shared/sim.js` | physics |
| `shared/render.js` | WebGL graphics |
| `shared/app.js` | camera, effects, weapons, sound, input |
