# Incursion Lab

A playable planet-collision sandbox, inspired by the three-Earth incursion in *Avengers: Doomsday*. Smash Earths together, or swap in any planet from the solar system, and watch rock shatter, ice flash to vapor and gas giants swallow smaller worlds.

An unofficial fan project, not affiliated with Marvel or Sony.

## Play

- **Computer:** `index.html`
- **Phone:** `mobile.html`, a pocket "World Watch" tracker with touch controls and a pixel screen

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
- Moved a slider by mistake? Press the small back arrow beside it (**Reset** on the phone), or put them all back from **Rules** or **Lab**.
- Open **Data** on the phone, or **Physics** on the desktop, for live momentum and energy.
- Shift+drag on the desktop page to sling a new world in.

Keys on desktop: `Space` play/pause, `R` reset, `A` aim, `F` freeze, `.` single step, `1`–`0` scenarios, `P` cannons, `D` sabotage, `B` core bomb, `C` fit, `H` open or close the drawer, `Esc` close, `M` sound.

## How real is it?

Masses, radii, layers, binding energies and atmosphere loss come from published data. The collisions are a fast 2D particle toy, not research-grade. Numbers, sources and shortcuts are in [RESEARCH.md](RESEARCH.md).

## Files

| File | What's in it |
|---|---|
| `index.html`, `mobile.html` | the two interfaces |
| `shared/data.js` | planets, materials, scenarios |
| `shared/sim.js` | physics |
| `shared/worlds.js` | keeps the list of worlds: which have merged, sunk in, broken up or been eaten |
| `shared/ink.js` | desktop graphics: inked comic |
| `shared/render.js` | phone graphics: fixed-palette pixel art |
| `shared/gl.js`, `shared/maps.js` | WebGL helpers, real coastlines |
| `shared/app.js` | camera, effects, weapons, input |
| `shared/audio.js`, `shared/sounds.js` | sound playback, and the clips packed into one file |
| `sounds/`, `tools/pack-sounds.py` | the original clips, and the script that packs them |
| `fonts/` | Shantell Sans and Dela Gothic One |
| `tests/` | the checks |
| `docs/DESIGN.md` | style rules for both pages |

`node tests/run.js` plays every scene on both pages in eleven ways, without a browser, and checks that the picture, the words and the physics agree. It takes about two minutes. Add words to run only some: `node tests/run.js titans phone`.

After changing a clip in `sounds/`, run `python3 tools/pack-sounds.py`.

## Credits

- Sound effects were generated with OpenAI's audio tools. There is no music.
- Coastlines: Natural Earth, public domain.
- Fonts: Shantell Sans and Dela Gothic One, both under the SIL Open Font License (texts in `fonts/`).
