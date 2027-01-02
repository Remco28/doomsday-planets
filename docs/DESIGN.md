# Design

Decided with Frank on 2026-12-31. Change this page before changing the look.

## Desktop: a cosmic comic

One idea: **the game is a printed comic page, and the collision is the art.** Mood: offset-printed space comics, circa 1970.

### Ink
| Role | Color | Use |
|---|---|---|
| Black | `#0b0b0d` | Sky, contours, shadows, text |
| Paper | `#ffffff` | Page, gutters, boxes, stars. Clean white, never cream |
| Vermilion | `#ee3a22` | Impact energy, molten rock, the one main button |
| Yellow | `#ffd21a` | The hottest energy, story captions |
| Blue | `#2585c7` | Oceans, ice, vapor |
| **Magenta** | `#ff3f9e` | **Physics only:** arrows, speeds, angles, limits, graphs |

Planets add at most three flat inks of their own.

**The magenta rule.** If it is magenta, it is measured. If it is measured, it is magenta. Nothing else may use it.

### Drawing
- Flat color inside brush contours of uneven width. Shadows are solid black with a narrow band of halftone at the edge.
- Energy has a shape: jagged bursts and clusters of solid black dots. No bloom, glow, blur, lens flare or nebula.
- Rock breaks into angular chunks, magma pools into outlined blobs, ice bursts into outlined white clouds, gas giants swirl and never crack.
- **Comic ink, honest physics.** The shapes may be stylized; what happens may not be made up:
  - Color follows temperature: white only for the first hottest moments, then yellow, red and dark crust. Melted rock is never white or blue.
  - A big hit sears the whole surface. Oceans and clouds give way to brown crust, spreading from the wound.
  - Burned surfaces stay burned. A world that cools goes dark; seas, forests and clouds do not come back.
  - A burn mark belongs to the ground or clouds it was made in and turns with them. It is an uneven stain, never a regular shape, and it never covers anything hot enough to glow. On a giant the winds draw it out along the bands and it fades.
  - Bands and storms always run around a giant's spin axis, and rings lie around its equator, passing behind and in front. A hit may tip the axis; the picture never rolls like a wheel.
  - Gas torn off a giant is a wisp, never a ball or a boulder, on both pages. Giants get a fireball and a bruise, never a crater.
  - A hot mark on a giant fades before the clouds can be seen turning underneath it.
  - Broken chunks are lumps with chipped edges and worn corners. The surface mesh must never show as straight-sided slabs or triangles.
  - Rubble that has come to rest is ground: one crust with a shaded side, glowing cracks and a few stones on top. It must never look like a bag of gravel.
  - Loose rock is gray or brown. White billows are for ice worlds only.
  - Escaping air is a few thin pale streaks. An atmosphere is thinner than an eggshell at this scale.
  - A black hole is solid black with a thin white ring of light. Its leaning disc passes in front below and is bent up over the top, in flat white, yellow and red. Whatever lies behind it is pulled out of shape. Its name goes underneath.
  - No shock rings in empty space: there is nothing for them to travel through.
- Color plates sit very slightly out of register with the black.
- Effects are drawn "on twos" (about 12 drawings a second). Physics stays smooth.
- At contact: a beat of stillness, one reversed frame, then the burst. Reduced-motion settings skip the reversed frame. Shake is off unless switched on under Rules.

### Layout
- The picture fills the page inside a white gutter. One control strip runs below it.
- One drawer opens at a time. Physics panels appear at a freeze or on request.
- Words must match what happens. Captions, forecast and results come from the same outcome, and nothing is called "in orbit" if it is falling back or still touching the planet.
- One list says which worlds exist (`shared/worlds.js`). Every label, caption, button, count and camera move reads that list, and none decides for itself.
- One lump has one name. Worlds that have merged are labeled "merged world", or keep the name of the one that swallowed the rest.
- Every scene ends with a sentence saying what happened, including a miss, a rescue, worlds that flew apart and a world knocked over. The worlds it talks about are in the picture, also during a slow-motion close-up: it leans in only as far as every world still fits.
- Nothing may hide a frozen crash. A world too small to see gets a ring around it.
- "Speed between them" and the impact speed measure the same thing, so the number never jumps at the hit. With three worlds it follows the pair that will hit first.
- Old words never outlive their scene: rewinding or loading clears the caption.
- If the picture has been dragged away from every world, it finds them again while the action runs.
- A jump in time, or anything staged instead of calculated, says so in its caption.
- Every slider can be undone. A small back arrow appears beside one that has been moved (a RESET button on the phone), and one button puts them all back.
- Square corners, black rules. No floating cards, glass, gradients, shadows, pills or emoji.

### Type
- Shantell Sans for everything, Dela Gothic One for the title and big moments. Both OFL, hosted in `fonts/`.
- Short story captions may be capitals. Controls and explanations use sentence case. Nothing under 13px.
- No sound-effect lettering ("POW!").

## Phone: the tracker handset

A different style on purpose: a molded blue gadget with a pixel screen, orange alerts, red and amber side buttons, and green rocker switches. No Marvel or Sony names, logos or assets. Worlds are called A, B and C here.

- **Plastic:** flat color with hard light and dark edges. No soft shadows or glossy gradients.
- **Screen:** one game pixel is 2 CSS pixels. Every pixel snaps to the palette in `shared/render.js`, lit in flat steps, with a light dither. No glow.
- **Text:** the hand-made pixel font, snapped to whole screen pixels. Capitals are never shorter than 9px. Buttons are at least 40px.
- **Character:** it starts switched off and wakes on the first press. The lamp turns amber for warnings and red after an impact, and each signal bar is one world still separate.
- **Physics:** the same honest rules as the desktop. Color follows temperature, big hits sear the surface, escaping air is thin, and there are no shock rings in space.
- **Sheets:** the action moves into the free part of the screen while a sheet is open. The main button sits in a footer that never scrolls away.
- **Loss of a world:** brief static, light if other worlds remain, with no shaking. The view never jumps: a surviving world must not seem to move. Reduced-motion settings skip the flash.

## Loading (both pages)

- Never make the page wait for the graphics driver. Shaders are started together and only used once they report ready.
- Each world has its own small map shader, painted in strips over several frames. Worlds not on screen are painted one at a time while nothing is moving.
- Loop lengths in map shaders come from uniforms. Otherwise the compiler writes out every pass, which froze the page for seconds.
- If the graphics chip resets, the page rebuilds its picture by itself.

## Sound (both pages)

- Recorded-style effects made with OpenAI Sound through Codex. **No music.**
- Chosen by what collides (rock, ice, gas) and how hard. Slow motion lowers the pitch. Just before contact, everything drops out.
- Sound starts on with the first press. One switch turns it off.
