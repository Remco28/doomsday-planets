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
| Mars | liquid iron-sulfur core to 54% · mantle · crust | Good (InSight seismometer) |
| Jupiter | fuzzy heavy-element core to 40% · metallic hydrogen to 80% · H₂ + He | Core is debated |
| Saturn | diffuse rock and ice core to 45% · metallic hydrogen to 60% · H₂ + He | Ring seismology suggests a wide, diffuse core |
| Uranus | rock to 20% · water/ammonia/methane ice to 75% · H₂ + He + CH₄ | Very uncertain: many mixes fit the data |
| Neptune | rock to 25% · ice to 80% · gas | Very uncertain |

- Mercury: [Hauck et al. 2013, internal structure from MESSENGER](https://doi.org/10.1002/jgre.20091)
- Venus: [Margot et al. 2021, spin state and moment of inertia](https://www.nature.com/articles/s41550-021-01339-7)
- Mars: [Stähler et al. 2021, InSight detection of the core](https://doi.org/10.1126/science.abi7730)
- Jupiter and Saturn: [fuzzy cores](https://arxiv.org/html/2403.11657v1), [Mankovich & Fuller 2021](https://arxiv.org/abs/2104.13385)
- Uranus and Neptune: [Morf & Helled](https://arxiv.org/pdf/2510.00175), [interior models](https://arxiv.org/pdf/2205.04100)
- [Gravitational binding energy](https://en.wikipedia.org/wiki/Gravitational_binding_energy)

## How composition changes a crash

| Made of | In the sim | Real-world basis |
|---|---|---|
| Rock and iron | Cracks, throws fragments, melts into glowing magma; dense iron holds together longer | Giant impacts melt and partly vaporize rock; silicate vapor matters above roughly 7 km/s |
| The wreck afterward | A red and yellow molten mass with dark seared crust, pulling itself back into a ball | A 2026 model of two Earth-sized worlds colliding finds a glow of roughly 2,000 to 3,000 K a day later, inside a very large cloud of rock vapor. The cloud is left out here because it would hide everything |
| Ice | Flashes to expanding blue-white vapor at much lower energy | Ices start vaporizing at impact speeds of a few km/s |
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
- **Collision speed:** *v² = v_approach² + v_escape²*.
- **Roche distance:** *d ≈ 2.44 R (ρ_big / ρ_small)^⅓*.
- **Weapons:** impactor mass from *E = ½mv²* at 20 km/s (rock of 3,000 kg/m³); antimatter mass from *E = 2mc²*; black-hole horizon *r = 2GM/c²*. The dinosaur-killer yardstick is 3×10²³ J.
- **Momentum:** every internal force is equal and opposite, so the total stays put. Cannons, weapons and new worlds bring momentum in from outside; the panel subtracts what they added.

## Where it bends the truth

- It is **two-dimensional**, with a few hundred to a thousand particles per world. Research simulations are 3D with millions.
- Temperatures are indicative. Hot matter is given extra heat capacity to stand in for melting, vaporization and ionization.
- Crusts are drawn far thicker than real ones so you can see them.
- Small worlds break apart more easily than they would in a proper hydrodynamic model.
- Rotation and angular momentum are not tracked faithfully.
- A black hole's capture zone is enormously exaggerated: one Earth mass has a real horizon of about 9 mm.
- The plasma cannons are fiction.
- Cooling is hugely sped up.
