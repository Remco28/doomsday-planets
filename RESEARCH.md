# Research notes

The numbers behind the sim, where they came from, and where it bends the truth.

## The worlds

| World | Mass (kg) | Mean radius (km) | Density (kg/m³) | Escape speed (km/s) | Binding energy (J)¹ |
|---|---|---|---|---|---|
| Mercury | 3.30×10²³ | 2,439 | 5,429 | 4.3 | 1.9×10³⁰ |
| Venus | 4.87×10²⁴ | 6,052 | 5,243 | 10.4 | 1.7×10³² |
| Earth | 5.97×10²⁴ | 6,371 | 5,513 | 11.2 | 2.4×10³² |
| Moon | 7.35×10²² | 1,737 | 3,340 | 2.4 | 1.3×10²⁹ |
| Mars | 6.42×10²³ | 3,390 | 3,934 | 5.0 | 5.1×10³⁰ |
| Jupiter | 1.90×10²⁷ | 69,911 | 1,326 | 60.2 | 2.6×10³⁶ |
| Saturn | 5.68×10²⁶ | 58,232 | 687 | 36.1 | 2.8×10³⁵ |
| Uranus | 8.68×10²⁵ | 25,362 | 1,270 | 21.4 | 1.4×10³⁴ |
| Neptune | 1.02×10²⁶ | 24,622 | 1,638 | 23.6 | 2.0×10³⁴ |

¹ Estimated here by integrating *G m(r) dm / r* through the layers below (gas giants use the n = 1 polytrope, 3GM²/4R). Earth comes out at 2.44×10³² J against a published 2.49×10³² J.

Masses, radii, densities and escape speeds: [NASA planetary fact sheet](https://nssdc.gsfc.nasa.gov/planetary/factsheet/index.html) and [JPL planetary physical parameters](https://ssd.jpl.nasa.gov/planets/phys_par.html).

## What they're made of

Outer radius of each layer as a share of the planet's radius. Densities are rounded model values.

| World | Inside → outside | How sure are we? |
|---|---|---|
| Mercury | iron core to 83% · rock mantle · thin crust | Good (MESSENGER gravity data) |
| Venus | iron core to 51% · mantle · crust | Weak: the core size has a large uncertainty |
| Earth | iron-nickel core to 55% · mantle · crust and oceans | Excellent (seismology) |
| Moon | tiny iron core to 19% · mantle · anorthosite crust | Fair |
| Mars | liquid iron-sulfur core to 49% · mantle · crust | Good (InSight seismometer). Two 2023 studies found a molten rock layer around the core, so the core is smaller than first thought (54%) |
| Jupiter | fuzzy heavy-element core to 40% · metallic hydrogen to 80% · H₂ + He | Core is debated |
| Saturn | diffuse rock and ice core to 45% · metallic hydrogen to 60% · H₂ + He | Ring seismology suggests a wide, diffuse core |
| Uranus | rock to 20% · water/ammonia/methane ice to 75% · H₂ + He + CH₄ | Very uncertain: many mixes fit the data |
| Neptune | rock to 25% · ice to 80% · gas | Very uncertain |

- Mercury: [Hauck et al. 2013, internal structure from MESSENGER](https://doi.org/10.1002/jgre.20091)
- Venus: [Margot et al. 2021, spin state and moment of inertia](https://www.nature.com/articles/s41550-021-01339-7)
- Mars: [Stähler et al. 2021, InSight detection of the core](https://doi.org/10.1126/science.abi7730), then [Samuel et al. 2023](https://doi.org/10.1038/s41586-023-06601-8) and [Khan et al. 2023](https://doi.org/10.1038/s41586-023-06586-4) on the molten layer above it
- Jupiter and Saturn: [fuzzy cores](https://arxiv.org/html/2403.11657v1), [Mankovich & Fuller 2021](https://arxiv.org/abs/2104.13385)
- Uranus and Neptune: [Morf & Helled](https://arxiv.org/pdf/2510.00175), [interior models](https://arxiv.org/pdf/2205.04100)
- [Gravitational binding energy](https://en.wikipedia.org/wiki/Gravitational_binding_energy)

## How composition changes a crash

| Made of | In the sim | Real-world basis |
|---|---|---|
| Rock and iron | Cracks, throws fragments, melts into glowing magma; dense iron holds together longer | Giant impacts melt and partly vaporize rock; silicate vapor matters above roughly 7 km/s |
| The wreck afterward | A red and yellow molten mass with dark seared crust, pulling itself back into a ball | A 2026 model of two Earth-sized worlds colliding finds a glow of roughly 2,000 to 3,000 K a day later, inside a very large cloud of rock vapor. The cloud is left out here because it would hide everything |
| Ice | Flashes to expanding blue-white vapor at much lower energy | Ices start vaporizing at impact speeds of a few km/s |
| Weapon scars on rock | A bigger hit leaves a wider scar, growing with energy to the power 0.28 and never smaller than a visible dot | Crater-size rules for large impacts grow with energy to a power between about 0.25 and 0.3. The dot for a dinosaur-killer is drawn larger than life |
| Gas | No cracks or craters: it splashes, ripples and wobbles; small bodies are swallowed and leave a dark scar | Comet Shoemaker-Levy 9 hit Jupiter at about 60 km/s in July 1994 and left dark marks for months |
| Atmospheres | A percentage is blown away on impact | Formula from Kegerreis et al. 2020 |

- [Vaporization in impacts](https://arxiv.org/abs/2502.04787)
- Glow after a giant impact: [Blinding Lights, 2026 preprint](https://arxiv.org/abs/2610.08273)
- [NASA on Shoemaker-Levy 9](https://science.nasa.gov/science-research/planetary-science/the-lasting-impacts-comet-shoemaker-levy-9/)
- Collision outcomes (merge, hit-and-run, disruption): [Leinhardt & Stewart 2012](https://arxiv.org/pdf/1109.4588)
- Atmosphere loss: [Kegerreis et al. 2020](https://arxiv.org/abs/2007.04321). *X ≈ 0.64 [(v_c/v_esc)² (M_i/M_tot)^½ (ρ_i/ρ_t)^½ f_M(b)]^0.65*
- Saturn's rings lie inside its Roche limit, about 140,000 km out: [ring origin review](https://arxiv.org/pdf/0912.3017)

## Formulas in use

- **Gravity:** Newtonian, between all particles. The G slider multiplies it.
- **Collision speed:** the forecast lets the worlds fall as points from where they start until two of them touch, so it knows that a short fall gains less speed than one from far away (*v² = v_far² + v_escape²* is the far-away limit). Against the full simulation its speed is usually within 3% and at worst about 10% off.
- **Forecast outcome** (merge, hit and run, torn apart, shatter, swallowed): limits set by eye on 288 runs of this simulation, using speed over escape speed, how far off head-on the hit is, and the mass ratio. They describe this toy. The head-on limit for two Earths lands close to Leinhardt & Stewart's published scaling. A glancing hit near the edge can go either way, and three worlds meeting at once is a rough guess.
- **Energy graph:** gravity energy starts at zero and goes down as worlds fall. Heat is every bit of motion lost to friction, plus what weapons add as heat.
- **Roche distance:** *d ≈ 2.44 R (ρ_big / ρ_small)^⅓*.
- **Weapons:** impactor mass from *E = ½mv²* (rock of 3,000 kg/m³). It flies at 20 km/s, or at the target's escape speed, or as fast as it takes to keep the rock under 1% of the target's mass, whichever is highest; antimatter mass from *E = 2mc²*; black-hole horizon *r = 2GM/c²*. The dinosaur-killer yardstick is 3×10²³ J.
- **Time** moves in equal steps and chance comes from a fixed seed, so the same launch always ends the same way, on a fast computer or a slow one.
- **Forecast:** the worlds are treated as flat discs, which pull a little harder up close than points do. It ignores tides, so the real impact speed is usually within 3%, and up to about 8% off in the worst scenes.
- **Momentum:** every internal force is equal and opposite, so the total stays put. Cannons, weapons and new worlds bring momentum in from outside; the panel subtracts what they added.

## Where it bends the truth

- It is **two-dimensional**, with about 60 to 330 particles per world on the desktop page. The phone page uses 40 to 170 in the big scenes and the same number as the desktop in the small ones. Research simulations are 3D with millions.
- Temperatures are indicative. Hot matter is given extra heat capacity to stand in for melting, vaporization and ionization.
- Crusts are drawn far thicker than real ones so you can see them.
- Small worlds break apart more easily than they would in a proper hydrodynamic model.
- The energy graph does not add up exactly. Steps in time are kept large so the game runs smoothly, and hot vapor pushes harder without paying for it in heat. In most scenes motion, gravity and heat add up to within a tenth of the heat made. The gap reaches about a fifth to a quarter in the ice giant scene and in the small, fast rocky crashes, and more in the Jupiter scene, where the moons' energy is tiny beside Jupiter's own.
- Antimatter's full *2mc²* goes into the planet. In reality a good part of it would leave as neutrinos.
- **Spin:** worlds turn at their real rates relative to each other, sped up 2.6 times on screen. Each world's tilt is real, but collisions happen in a flat plane, so a hit can only add spin around the line of sight. A giant's poles then swing toward that line.
- A black hole's capture zone is enormously exaggerated: one Earth mass has a real horizon of about 9 mm.
- The plasma cannons are fiction.
- Cooling is hugely sped up.
- "In orbit" counts only matter that is clear of the main world. Anything still touching it and turning with it counts as part of it.

## The story scenes

These are set up to show a real idea, and tuned until the simulation does it.

- **Birth of the Moon.** A Theia of 1.6 Mars masses clips an Earth that already spins in about nine hours. Most of Theia sinks in, and about 4 to 7% of all the matter is left in orbit, as rubble and loose clumps. The real Moon is 1.2% of Earth's mass.
  - *Calculated:* the fall, the hit, the sinking and the rubble. Rock this large flows, so once a much smaller rocky world has come to rest on a bigger one it loses its stiffness, spreads downhill and is added to the bigger world. Its mass and momentum are carried over. How fast it sinks is chosen for the screen.
  - *Staged:* everything after the words "Many years later". The ring of grains gathering into a Moon is an animation, and the finished Moon is then placed on a round orbit at 3.6 Earth radii, about 16 times closer than today. Most studies expect this to take months or years. A [2022 study](https://arxiv.org/abs/2210.01814) found that a moon could also be thrown straight into orbit within hours. At this game's pace, even one year would take about eleven hours to watch.
- **Who tipped Uranus?** Uranus starts upright, without rings. The hit by a world of three Earth masses swings its pole nearly toward you. The real planet is tipped by 98 degrees. The exact angle here is a product of the flat plane.
- **Mercury's lost mantle.** A young Mercury of 2.25 times today's mass and about 26 to 28% iron is hit head-on. What is left is about 40% iron, the same on both pages, and the closing caption gives the measured number. The real Mercury is about 70% iron, so the toy shows the direction, not the full result.
- **Jupiter takes a hit.** The two bodies are as big as the Moon so that you can see them. The pieces of Shoemaker-Levy 9 were only about a kilometer wide.
- **Slingshot.** Three Earths pass without touching, and their paths turn by about 80 degrees.
