/* Planet, material and scenario data. Numbers and sources: see RESEARCH.md.
 * Shared by index.html (desktop) and mobile.html (phone). No DOM access here. */
(function (root) {
  'use strict';
  const Lab = root.Lab || (root.Lab = {});

  // Units used by the simulation
  const U = {
    R_EARTH_KM: 6371,
    M_EARTH_KG: 5.972e24,
    T0_SEC: 805.5,            // sqrt(R^3 / G M) for Earth
    V0_KMS: 7.9095,           // sqrt(G M / R)
    E0_J: 3.736e32,           // G M^2 / R
    G: 6.674e-11,
    C: 2.998e8,
    CHICXULUB_J: 3e23
  };

  /* Materials. Behaviour per particle:
   *   cp     heat capacity (J/kg/K) - how much shock energy it takes to warm up
   *   melt   temperature where solid strength disappears
   *   vap    temperature where it turns to vapor and starts pushing outward
   *   vboost how violently the vapor expands
   *   coh    solid strength (holds rock together)
   *   damp   how much a collision is soaked up (gas absorbs, rock rebounds a bit)   */
  const MATERIALS = [
    { id: 0, name: 'Iron core',          cp: 800,   melt: 1900, vap: 9000,  vboost: 0.5, coh: 1.35, damp: 0.95, color: [236, 152, 74] },
    { id: 1, name: 'Silicate mantle',    cp: 1200,  melt: 1700, vap: 5200,  vboost: 1.2, coh: 0.80, damp: 1.00, color: [170, 66, 40] },
    { id: 2, name: 'Rocky crust',        cp: 1000,  melt: 1500, vap: 4600,  vboost: 1.3, coh: 1.00, damp: 1.00, color: [128, 112, 98] },
    { id: 3, name: 'Water/ammonia ice',  cp: 2800,  melt: 450,  vap: 900,   vboost: 2.4, coh: 0.35, damp: 1.10, color: [116, 196, 226] },
    { id: 4, name: 'Hydrogen + helium',  cp: 11000, melt: 0,    vap: 2500,  vboost: 0.5, coh: 0.00, damp: 1.45, color: [214, 184, 150] },
    { id: 5, name: 'Metallic hydrogen',  cp: 9000,  melt: 0,    vap: 9000,  vboost: 0.3, coh: 0.00, damp: 1.35, color: [150, 128, 196] },
    { id: 6, name: 'Rock + ice core',    cp: 1300,  melt: 2200, vap: 8000,  vboost: 0.8, coh: 0.70, damp: 1.10, color: [190, 120, 82] }
  ];

  /* Layers run from the center outward.
   *   to      outer radius as a fraction of the planet radius (physical estimate)
   *   rho     density in kg/m^3 (rounded model value)
   *   simTo   outer radius used to assign simulation particles (thin crusts are exaggerated) */
  const BODIES = {
    mercury: {
      key: 'mercury', name: 'Mercury', symbol: '☿', kind: 'rocky', radiusKm: 2439.4, massKg: 3.301e23, density: 5429,
      escKms: 4.25, tilt: 0.03, temp: 440, rings: 5, spin: 0.001, color: [168, 156, 142],
      atmosphere: null,
      layers: [
        { name: 'Iron core (partly molten)', mat: 0, to: 0.828, rho: 7000, simTo: 0.80 },
        { name: 'Silicate mantle',           mat: 1, to: 0.986, rho: 3300, simTo: 0.88 },
        { name: 'Crust',                     mat: 2, to: 1.0,   rho: 2900, simTo: 1.1 }
      ],
      fact: 'Mostly a giant iron ball: the core reaches about 83% of the way out.',
      breakup: 'Thin rock shell peels off and exposes a huge iron core.'
    },
    // Mercury as it may have been born, with an ordinary share of iron. Only the story scene uses it
    youngmercury: {
      key: 'youngmercury', look: 'mercury', name: 'Young Mercury', symbol: '☿', kind: 'rocky', radiusKm: 3510, massKg: 7.43e23, density: 4102,
      escKms: 5.32, tilt: 0.03, temp: 440, rings: 9, spin: 0.02, color: [168, 156, 142],
      atmosphere: null,
      layers: [
        { name: 'Iron core',       mat: 0, to: 0.56,  rho: 7000, simTo: 0.50 },
        { name: 'Silicate mantle', mat: 1, to: 0.985, rho: 3500, simTo: 0.88 },
        { name: 'Crust',           mat: 2, to: 1.0,   rho: 2900, simTo: 1.1 }
      ],
      fact: 'A guess at Mercury’s youth: over twice today’s mass, with a normal share of iron.',
      breakup: 'A hard enough hit throws off the rock and leaves mostly core.'
    },
    venus: {
      key: 'venus', name: 'Venus', symbol: '♀', kind: 'rocky', radiusKm: 6051.8, massKg: 4.867e24, density: 5243,
      escKms: 10.36, tilt: 177.4, temp: 737, rings: 7, spin: 0.0002, color: [226, 186, 120],
      atmosphere: { color: [255, 214, 150], thickness: 0.17, density: 1.0, strippable: true, note: '92× Earth air pressure, mostly CO₂' },
      layers: [
        { name: 'Iron core',       mat: 0, to: 0.51,  rho: 10900, simTo: 0.53 },
        { name: 'Silicate mantle', mat: 1, to: 0.995, rho: 4400,  simTo: 0.88 },
        { name: 'Crust',           mat: 2, to: 1.0,   rho: 2900,  simTo: 1.1 }
      ],
      fact: 'Earth’s near-twin in size, wrapped in sulfuric-acid clouds.',
      breakup: 'Rock shatters and melts; the thick atmosphere gets blasted into space.'
    },
    earth: {
      key: 'earth', name: 'Earth', symbol: '⊕', kind: 'rocky', radiusKm: 6371.0, massKg: 5.972e24, density: 5513,
      escKms: 11.19, tilt: 23.4, temp: 288, rings: 7, spin: 0.0587, color: [86, 150, 230],
      atmosphere: { color: [90, 170, 255], thickness: 0.13, density: 0.8, strippable: true, note: '1 bar of N₂ and O₂' },
      layers: [
        { name: 'Iron-nickel core (inner solid, outer liquid)', mat: 0, to: 0.546, rho: 10900, simTo: 0.55 },
        { name: 'Silicate mantle',                              mat: 1, to: 0.995, rho: 4450,  simTo: 0.88 },
        { name: 'Crust and oceans',                             mat: 2, to: 1.0,   rho: 2800,  simTo: 1.1 }
      ],
      fact: 'The densest planet in the Solar System.',
      breakup: 'Oceans flash to steam, the mantle melts into magma, the core sinks and merges.'
    },
    moon: {
      key: 'moon', name: 'Moon', symbol: '☾', kind: 'rocky', radiusKm: 1737.4, massKg: 7.346e22, density: 3340,
      escKms: 2.38, tilt: 6.7, temp: 250, rings: 4, spin: 0.0021, color: [186, 186, 190],
      atmosphere: null,
      layers: [
        { name: 'Small iron core', mat: 0, to: 0.19,  rho: 7000, simTo: 0.24 },
        { name: 'Silicate mantle', mat: 1, to: 0.977, rho: 3350, simTo: 0.80 },
        { name: 'Anorthosite crust', mat: 2, to: 1.0, rho: 2900, simTo: 1.1 }
      ],
      fact: 'Probably built from debris of a giant impact on the young Earth.',
      breakup: 'Weak gravity: it shatters easily into rock debris.'
    },
    mars: {
      key: 'mars', name: 'Mars', symbol: '♂', kind: 'rocky', radiusKm: 3389.5, massKg: 6.417e23, density: 3934,
      escKms: 5.03, tilt: 25.2, temp: 210, rings: 5, spin: 0.0571, color: [214, 106, 60],
      atmosphere: { color: [255, 158, 120], thickness: 0.07, density: 0.45, strippable: true, note: 'Thin CO₂, under 1% of Earth’s pressure' },
      layers: [
        { name: 'Liquid iron-sulfur core', mat: 0, to: 0.49,  rho: 6500, simTo: 0.50 },
        { name: 'Silicate mantle',         mat: 1, to: 0.985, rho: 3500, simTo: 0.85 },
        { name: 'Crust',                   mat: 2, to: 1.0,   rho: 2900, simTo: 1.1 }
      ],
      fact: 'About half Earth’s width but only a tenth of its mass.',
      breakup: 'Rust-red crust and mantle spray into molten debris.'
    },
    jupiter: {
      key: 'jupiter', name: 'Jupiter', symbol: '♃', kind: 'gas', radiusKm: 69911, massKg: 1.898e27, density: 1326,
      escKms: 60.2, tilt: 3.1, temp: 165, rings: 10, spin: 0.1416, color: [214, 170, 130], polytrope: true,
      atmosphere: { color: [255, 222, 180], thickness: 0.06, density: 0.7, strippable: false, note: 'No surface: gas just gets denser' },
      layers: [
        { name: 'Fuzzy heavy-element core', mat: 6, to: 0.40, rho: 4000, simTo: 0.30 },
        { name: 'Metallic hydrogen',        mat: 5, to: 0.80, rho: 1500, simTo: 0.68 },
        { name: 'Molecular H₂ + helium',    mat: 4, to: 1.0,  rho: 350,  simTo: 1.1 }
      ],
      fact: '318 Earth masses: more than all the other planets combined.',
      breakup: 'No surface to crack. Small bodies plunge in, explode, and vanish.'
    },
    saturn: {
      key: 'saturn', name: 'Saturn', symbol: '♄', kind: 'gas', radiusKm: 58232, massKg: 5.683e26, density: 687,
      escKms: 36.09, tilt: 26.7, temp: 135, rings: 9, spin: 0.1319, color: [226, 200, 142], polytrope: true,
      atmosphere: { color: [255, 228, 170], thickness: 0.07, density: 0.6, strippable: false, note: 'Less dense than water on average' },
      // ring radii in Saturn radii (C, B, Cassini gap, A)
      ringSystem: { count: 1500, bands: [[1.28, 1.57, 0.28, [150, 130, 112]], [1.58, 2.01, 0.9, [232, 210, 170]], [2.09, 2.34, 0.65, [200, 184, 158]]] },
      layers: [
        { name: 'Diffuse rock + ice core', mat: 6, to: 0.45, rho: 2800, simTo: 0.32 },
        { name: 'Metallic hydrogen',       mat: 5, to: 0.60, rho: 900,  simTo: 0.60 },
        { name: 'Molecular H₂ + helium',   mat: 4, to: 1.0,  rho: 300,  simTo: 1.1 }
      ],
      fact: 'Rings are ice chunks inside the Roche limit, so they can’t clump into a moon.',
      breakup: 'Gas ripples and sheds; the rings get scattered by anything passing close.'
    },
    uranus: {
      key: 'uranus', name: 'Uranus', symbol: '⛢', kind: 'ice', radiusKm: 25362, massKg: 8.681e25, density: 1270,
      escKms: 21.38, tilt: 97.8, temp: 78, rings: 8, spin: 0.0815, color: [150, 214, 222],
      atmosphere: { color: [168, 236, 244], thickness: 0.09, density: 0.75, strippable: false, note: 'H₂, He and methane (the blue-green tint)' },
      ringSystem: { count: 260, bands: [[1.63, 1.68, 0.4, [128, 140, 150]], [1.98, 2.03, 0.75, [150, 164, 176]]] },
      layers: [
        { name: 'Rocky core',                mat: 6, to: 0.20, rho: 9000, simTo: 0.24 },
        { name: 'Water, ammonia and methane ice', mat: 3, to: 0.75, rho: 1900, simTo: 0.76 },
        { name: 'H₂ + He + methane',         mat: 4, to: 1.0,  rho: 420,  simTo: 1.1 }
      ],
      fact: 'Tipped 98°, probably by an ancient giant impact.',
      breakup: 'Hot shocks turn its icy mantle to vapor that puffs outward.'
    },
    neptune: {
      key: 'neptune', name: 'Neptune', symbol: '♆', kind: 'ice', radiusKm: 24622, massKg: 1.0241e26, density: 1638,
      escKms: 23.56, tilt: 28.3, temp: 72, rings: 8, spin: 0.0873, color: [72, 124, 232],
      atmosphere: { color: [110, 165, 255], thickness: 0.09, density: 0.85, strippable: false, note: 'Fastest winds of any planet' },
      layers: [
        { name: 'Rocky core',                mat: 6, to: 0.25, rho: 9000, simTo: 0.26 },
        { name: 'Water, ammonia and methane ice', mat: 3, to: 0.80, rho: 2200, simTo: 0.78 },
        { name: 'H₂ + He + methane',         mat: 4, to: 1.0,  rho: 500,  simTo: 1.1 }
      ],
      fact: 'An “ice giant”: its bulk is hot, dense fluid water, ammonia and methane.',
      breakup: 'Icy mantle vaporizes; the gas envelope balloons and sheds.'
    }
  };

  const BODY_ORDER = ['mercury', 'venus', 'earth', 'moon', 'mars', 'jupiter', 'saturn', 'uranus', 'neptune'];

  /* Gravitational binding energy U (joules): the energy needed to pull the whole body apart.
   * Rocky/ice bodies: integrate G m(r) dm / r through the layers above.
   * Gas giants: n = 1 polytrope, U = 3/4 G M^2 / R. */
  function layerModel(body) {
    const R = body.radiusKm * 1000;
    const steps = 4000;
    const dr = R / steps;
    let raw = 0;
    const layerRaw = body.layers.map(() => 0);
    const rhoAt = (x) => {
      for (let i = 0; i < body.layers.length; i++) if (x <= body.layers[i].to) return i;
      return body.layers.length - 1;
    };
    const dens = (x) => body.polytrope
      ? Math.sin(Math.PI * x) / (Math.PI * x)
      : body.layers[rhoAt(x)].rho;
    const shells = [];
    for (let s = 0; s < steps; s++) {
      const r = (s + 0.5) * dr;
      const x = r / R;
      const dm = 4 * Math.PI * r * r * dr * dens(x);
      shells.push([r, dm, rhoAt(x)]);
      raw += dm;
    }
    const scale = body.massKg / raw;
    let m = 0, energy = 0;
    for (const [r, dmRaw, li] of shells) {
      const dm = dmRaw * scale;
      energy += U.G * (m + dm * 0.5) * dm / r;
      m += dm;
      layerRaw[li] += dm;
    }
    if (body.polytrope) energy = 0.75 * U.G * body.massKg * body.massKg / R;
    return {
      bindingJ: energy,
      massFrac: layerRaw.map(v => v / body.massKg),
      modelScale: body.polytrope ? null : scale
    };
  }

  for (const b of Object.values(BODIES)) {
    const model = layerModel(b);
    b.bindingJ = model.bindingJ;
    b.massFrac = model.massFrac;
    b.modelScale = model.modelScale;
    b.M = b.massKg / U.M_EARTH_KG;       // Earth masses
    b.R = b.radiusKm / U.R_EARTH_KM;     // Earth radii
  }

  /* `turn` swings the whole scene round. Jupiter's moons come from the left, so the marks they leave ride across its face.
   * Scenarios. "moves" keep whatever worlds you picked; "stories" choose the worlds too.
   * mode: triple = 3 at once, staggered = 2 at a time (A + B, then C), double = just A vs B,
   *       binary = A and C orbit each other while B dives in. */
  const PRESETS = [
    { id: 'triple',    group: 'move', key: '1', name: '3 at Once: Triple Incursion', tag: '3-Way', tagClass: 'triple',
      desc: 'All three worlds converge at 120°, the Doomsday climax.', mode: 'triple', approach: 4.5, angle: 0, stagger: 0, dist: 7.2 },
    { id: 'staggered', group: 'move', key: '2', name: '2 at a Time: Staggered Doom', tag: '2+1 Wave', tagClass: 'double',
      desc: 'A and B smash first, then C plows into the molten wreckage.', mode: 'staggered', approach: 5.5, angle: 6, stagger: 5.5, dist: 6.4 },
    { id: 'classic2',  group: 'move', key: '3', name: 'Classic 2-World Incursion', tag: '2 Worlds', tagClass: 'double',
      desc: 'A vs B head-on. The cleanest test of tides and impact physics.', mode: 'double', approach: 3.5, angle: 0, stagger: 0, dist: 7.5 },
    { id: 'grazing',   group: 'move', key: '4', name: 'Glancing Blows', tag: 'Scrape', tagClass: 'chaos',
      desc: 'The first two to meet scrape past each other, melt along one side and fly on. The third may slip by untouched.', mode: 'triple', approach: 8.0, angle: 20, stagger: 2.0, dist: 7.5 },
    { id: 'slingshot', group: 'move', key: '5', name: '3-Body Tidal Slingshot', tag: 'Chaos', tagClass: 'chaos',
      desc: 'With three Earths nothing touches. Gravity alone swings them onto new paths.', mode: 'triple', approach: 5.0, angle: 24, stagger: 0, dist: 7.6 },
    { id: 'binary',    group: 'move', key: '6', name: 'Binary Pair + Rogue Third', tag: '2+1 Orbit', tagClass: 'chaos',
      desc: 'A and C swing around each other until B plunges in at high speed.', mode: 'binary', approach: 10.5, angle: 14, stagger: 0, dist: 12 },
    { id: 'defense',   group: 'move', key: '7', name: 'Plasma Deflection Challenge', tag: 'Reed Plan', tagClass: 'tech',
      desc: 'A slow drift. Fire the cannons (P) early and try to save all three.', goal: 'SAVE ALL THREE! OPEN ZAP, THEN PUSH APART.', mode: 'triple', approach: 1.0, angle: 12, stagger: 0, dist: 8.8 },

    { id: 'theia',     group: 'story', key: '8', name: 'Birth of the Moon', tag: 'Theia', tagClass: 'story',
      desc: 'Theia, a bit heavier than Mars, clips the fast-spinning young Earth. Most of it sinks in. A little rubble stays in orbit, and that becomes the Moon.', mode: 'double',
      bodies: ['earth', 'mars'], masses: [1, 1.6], extra: [{ spin: -0.15 }, { name: 'Theia' }], approach: 2.4, angle: 37, stagger: 0, dist: 4.0 },
    { id: 'sl9',       group: 'story', key: '9', name: 'Jupiter Takes a Hit', tag: 'SL9-style', tagClass: 'story',
      desc: 'Two Moon-sized bodies dive into Jupiter. In 1994, pieces of comet Shoemaker-Levy 9 only about a kilometer wide left dark marks as big as Earth.', mode: 'staggered',
      bodies: ['jupiter', 'moon', 'moon'], approach: 14, angle: 14, stagger: 5, dist: 3.4, turn: 2.7 },
    { id: 'uranus',    group: 'story', key: '0', name: 'Who Tipped Uranus?', tag: 'Ice giant', tagClass: 'story',
      desc: 'Uranus starts upright. An off-center hit by a world three times as heavy as Earth may be what tipped it over.', mode: 'double',
      bodies: ['uranus', 'earth'], masses: [1, 3], extra: [{ tilt: 4, day: 0.02, rings: false }, { name: 'Rogue world', look: 'mercury' }], approach: 7, angle: 27, stagger: 0, dist: 3.8 },
    { id: 'mercury',   group: 'story', key: '', name: 'Mercury’s Lost Mantle', tag: 'Stripped', tagClass: 'story',
      desc: 'A fast, head-on hit blasts the rock off a bigger young Mercury. One idea for why about 70% of today’s Mercury is iron.', mode: 'double',
      bodies: ['youngmercury', 'moon'], masses: [1, 1.7], extra: [{}, { name: 'Rogue world', look: 'mercury' }], approach: 11, angle: 1, stagger: 0, dist: 6.5 },
    { id: 'titans',    group: 'story', key: '', name: 'Clash of the Titans', tag: 'Gas giants', tagClass: 'story',
      desc: 'Jupiter meets Saturn. No surfaces, no shards, just a planet-sized splash.', mode: 'double',
      bodies: ['jupiter', 'saturn'], approach: 6, angle: 22, stagger: 0, dist: 3.4 },
    { id: 'icesmash',  group: 'story', key: '', name: 'Ice Giant Smash', tag: 'Vapor', tagClass: 'story',
      desc: 'Uranus vs Neptune: the icy mantles flash into vapor.', mode: 'double',
      bodies: ['uranus', 'neptune'], approach: 9, angle: 10, stagger: 0, dist: 3.6 },
    { id: 'rocky3',    group: 'story', key: '', name: 'Small Rocks, Big Mess', tag: '3 rocks', tagClass: 'story',
      desc: 'Mercury, Venus and Mars at once: three very different iron cores.', mode: 'triple',
      bodies: ['mercury', 'venus', 'mars'], approach: 9, angle: 8, stagger: 0, dist: 6.5 }
  ];

  const SLOTS = [
    { universe: '616',   sub: 'MCU Avengers',     accent: '#38bdf8', rgb: [56, 189, 248] },
    { universe: '10005', sub: 'X-Men Universe',   accent: '#f43f5e', rgb: [244, 63, 94] },
    { universe: '828',   sub: 'Fantastic Four',   accent: '#f59e0b', rgb: [245, 158, 11] }
  ];
  const ROGUE = { universe: 'X', sub: 'Multiversal Anomaly', accent: '#a78bfa', rgb: [167, 139, 250] };

  function formatSci(v, digits = 2) {
    if (!isFinite(v) || v === 0) return '0';
    const exp = Math.floor(Math.log10(Math.abs(v)));
    const sup = String(exp).split('').map(c => '⁰¹²³⁴⁵⁶⁷⁸⁹'[+c] || '⁻').join('');
    return `${(v / Math.pow(10, exp)).toFixed(digits)}×10${sup}`;
  }
  function formatNum(v) {
    if (v >= 1e12) return `${(v / 1e12).toFixed(1)} trillion`;
    if (v >= 1e9) return `${(v / 1e9).toFixed(1)} billion`;
    if (v >= 1e6) return `${(v / 1e6).toFixed(1)} million`;
    if (v >= 1e4) return `${Math.round(v / 1e3)},000`;
    return String(Math.round(v));
  }

  Lab.data = { U, MATERIALS, BODIES, BODY_ORDER, PRESETS, SLOTS, ROGUE, formatSci, formatNum };
})(typeof globalThis !== 'undefined' ? globalThis : this);
