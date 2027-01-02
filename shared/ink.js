/* The desktop's ink renderer: a printed comic page drawn in real time.
 * Everything is flat ink. Shapes write a color plate and an ink plate; the last pass draws the
 * contour lines where one shape meets another, then prints the plates slightly out of register. */
(function (root) {
  'use strict';
  const Lab = root.Lab;
  const { BODIES, BODY_ORDER } = Lab.data;
  const { FULL_VS, NOISE3, MAP_NOISE, CAMERA, createContext, noiseTextures, tiltMatrix, ringPoint } = Lab.gl;

  // the sun sits nearer the reader than in the phone version, for a slimmer shadow
  const LIGHT = (v => { const l = Math.hypot(...v); return v.map(c => c / l); })([-0.50, 0.52, 0.72]);

  const hex = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16) / 255);
  const INK = { black: '#0b0b0d', paper: '#ffffff', red: '#ee3a22', yellow: '#ffd21a', blue: '#2585c7', magenta: '#ff3f9e' };
  const C = Object.fromEntries(Object.entries(INK).map(([k, v]) => [k, hex(v)]));

  // base, second and third ink of every world (never more than three)
  const PLATES = {
    mercury: ['#b9b1a6', '#857c74', '#ffffff'], venus: ['#f2c45c', '#ffffff', '#d98b2f'],
    earth: ['#2585c7', '#ffffff', '#ffffff'], moon: ['#ececee', '#a3a7b0', '#ffffff'],
    mars: ['#d0653c', '#8f3d26', '#ffffff'], jupiter: ['#f8e6c4', '#c97b48', '#b8402a'],
    saturn: ['#f6d68a', '#d8a04a', '#8fa3a8'], uranus: ['#9bdcdf', '#ffffff', '#62b9c6'],
    neptune: ['#3568d8', '#173a95', '#ffffff']
  };
  // how heavy the line is round each ink boundary, in pixels (0 = no line)
  const WEIGHT = {
    mercury: [0.5, 0], venus: [0.9, 0.7], earth: [1.5, 0], moon: [0.55, 0], mars: [0.6, 1.1],
    jupiter: [1.1, 1.3], saturn: [0.8, 0.9], uranus: [0.6, 0.6], neptune: [0.7, 0.6]
  };

  const TONE = `
  const vec3 BLACK = vec3(${C.black}), PAPER = vec3(1.0), RED = vec3(${C.red}), YELLOW = vec3(${C.yellow}), BLUE = vec3(${C.blue}), CRUST = vec3(${hex('#806353')});
  `;
  const PLATE_OUT = `
  layout(location=0) out vec4 o_col;    // flat color
  layout(location=1) out vec4 o_ink;    // shape id, black ink, bright-background flag
  void put(vec3 c, float ink, float id) { o_col = vec4(c, 1.0); o_ink = vec4(id / 255.0, ink, 0.0, 1.0); }
  `;

  /* ------------------------------------------------------------------ the maps
   * r and g are fields whose 0.5 level is a coastline, band edge or cloud edge.
   * b is black line work. Drawn once per world. */
  const MAP_FS = type => `#version 300 es
  #define TYPE ${type}
  precision highp float;
  in vec2 v_uv; out vec4 o;
  uniform sampler2D u_land;
  ${MAP_NOISE}
  const float D = 0.01745329;
  vec3 dirOf(float lat, float lon) { return vec3(cos(lat * D) * sin(lon * D), sin(lat * D), cos(lat * D) * cos(lon * D)); }
  // an irregular patch centred on a latitude and longitude, radius in degrees; >0 inside
  float patch_(vec3 p, float lat, float lon, float r, float stretch) {
    vec3 c = dirOf(lat, lon), e = normalize(cross(vec3(0, 1, 0), c)), n = cross(c, e), d = p - c;
    float l = length(vec2(dot(d, e) / stretch, dot(d, n))) / (r * D);
    return dot(p, c) > 0.0 ? 1.0 - l : -1.0;
  }
  // craters inked as a dark crescent on the side facing the sun
  float craters(vec3 p, vec3 e, vec3 n, float freq, float density, float r0) {
    vec3 q = p * freq, cell = floor(q);
    float best = -1.0, wob = 1.0 + 0.12 * (noise(p * freq * 4.0) - 0.5), gap = noise(p * freq * 3.0 + 9.0);
    for (int x = -u_one; x <= u_one; x++) for (int y = -u_one; y <= u_one; y++) for (int z = -u_one; z <= u_one; z++) {
      vec3 c = cell + vec3(x, y, z), h = hash3(c);
      if (hash(c + 5.5) > density) continue;
      float r = r0 * (0.35 + 0.65 * h.x * h.x);
      vec3 d = q - (c + h);
      float a = 1.0 - length(d) / r * wob;
      float b = length(d - (e * 0.34 - n * 0.24) * r) / r * wob - 0.93;
      best = max(best, min(a, b) * r * 3.0);
      float rim = 0.05 - abs(length(d) / r * wob - 1.0);          // broken far rim
      if (dot(d, e * 0.8 - n * 0.6) > 0.35 * r && gap > 0.45) best = max(best, rim * r * 2.0);
    }
    return best;
  }
  void main() {
    float lon = v_uv.x * 6.2831853, lat = (v_uv.y - 0.5) * 3.14159265;
    vec3 p = vec3(cos(lat) * sin(lon), sin(lat), cos(lat) * cos(lon));
    vec3 e = vec3(cos(lon), 0.0, -sin(lon)), n = cross(p, e);
    float al = abs(lat) / 1.5708, a = 0.0, b = 0.0, k = -1.0;
    vec3 w = vec3(fbm(p * 2.2), fbm(p * 2.2 + 31.0), fbm(p * 2.2 + 57.0)) - 0.5;

    #if TYPE == 0                         // Mercury
      a = 0.5 + (fbm(p * 2.6 + w) - 0.56) * 3.0;
      k = max(craters(p, e, n, 3.4, 0.62, 0.42), craters(p + 3.1, e, n, 8.5, 0.55, 0.40));
      k = max(k, craters(p + 7.7, e, n, 19.0, 0.4, 0.38));
    #elif TYPE == 1                  // Venus: sideways chevrons of cloud
      float y = p.y + 0.30 * abs(p.x) * sign(p.y) * 0.6 + 0.12 * w.y;
      float t = fbm(vec3(p.x * 1.6, y * 6.0, p.z * 1.6) + w * 2.2);
      a = 0.5 + (t - 0.57) * 4.0;
      b = 0.5 + (fbm(vec3(p.x * 1.6 + 8.0, y * 7.0, p.z * 1.6) + w * 2.0) - 0.60) * 4.0;
      b = min(b, 1.2 - a);
    #elif TYPE == 2                  // Earth: real coastlines
      vec2 uv = vec2(fract(v_uv.x + 0.5), v_uv.y) + (vec2(noise(p * 42.0), noise(p * 42.0 + 7.0)) - 0.5) * 0.0022;
      a = textureLod(u_land, uv, 0.0).r * 0.30 + textureLod(u_land, uv, 1.5).r * 0.35 + textureLod(u_land, uv, 2.6).r * 0.35;
      float ice = smoothstep(0.80, 0.84, al + 0.10 * (fbm(p * 6.0) - 0.5)) * step(0.0, lat);
      a = max(a, ice * 0.95);
      // dry-brush cloud: long streaks that follow the winds
      float curl = lat + 0.55 * w.x + 0.10 * sin(lon * 2.0 + w.y * 6.0);
      float c = fbm(vec3(p.x * 2.1, curl * 9.0, p.z * 2.1) + w * 1.3);
      c += 0.16 * (fbm(vec3(p.x * 9.0, curl * 46.0, p.z * 9.0)) - 0.5);
      b = 0.5 + (c - 0.635) * 5.0;
      b -= 0.55 * smoothstep(0.35, 0.65, a);
      // mountain hatching
      float m = 0.0;
      m = max(m, patch_(p, 45.0, -113.0, 17.0, 0.42)); m = max(m, patch_(p, -20.0, -68.0, 30.0, 0.16));
      m = max(m, patch_(p, 33.0, 84.0, 9.0, 2.2)); m = max(m, patch_(p, 62.0, 60.0, 12.0, 0.25));
      m = max(m, patch_(p, 46.0, 10.0, 3.5, 2.0)); m = max(m, patch_(p, 5.0, 37.0, 13.0, 0.4));
      float hatch = noise(vec3(dot(p, normalize(e + n * 0.7)) * 74.0, dot(p, normalize(n - e * 0.7)) * 17.0, 3.0));
      k = m > 0.0 && a > 0.62 ? (hatch - 0.70 + 0.10 * m) * 2.0 : -1.0;
    #elif TYPE == 3                  // Moon: the real seas
      float m = -1.0;
      m = max(m, patch_(p, 33.0, -16.0, 19.0, 1.0)); m = max(m, patch_(p, 28.0, 18.0, 12.0, 1.0));
      m = max(m, patch_(p, 9.0, 31.0, 13.0, 1.15)); m = max(m, patch_(p, 17.0, 59.0, 8.5, 1.2));
      m = max(m, patch_(p, -4.0, 51.0, 11.0, 0.75)); m = max(m, patch_(p, -15.0, 35.0, 7.5, 1.0));
      m = max(m, patch_(p, 18.0, -56.0, 27.0, 0.75)); m = max(m, patch_(p, -14.0, -19.0, 15.0, 1.5));
      m = max(m, patch_(p, -24.0, -39.0, 8.5, 1.0)); m = max(m, patch_(p, 56.0, 0.0, 6.0, 5.0));
      a = 0.5 + (m + 0.9 * (fbm(p * 7.0) - 0.5)) * 1.2;
      k = max(craters(p, e, n, 4.2, 0.45, 0.40), craters(p + 2.0, e, n, 11.0, 0.5, 0.40));
      k = mix(k, -1.0, smoothstep(0.45, 0.8, a) * 0.6);
      vec3 ty = dirOf(-43.0, -11.0), d = p - ty;
      float r = length(d), ang = atan(dot(d, n), dot(d, e));
      b = r < 0.9 && dot(p, ty) > 0.0 ? 0.5 + (pow(noise(vec3(ang * 5.0, 1.0, 2.0)), 3.0) - 0.16 - r * 0.28) * 2.0 : 0.0;
      if (r < 0.06) b = 1.0;
      k = max(k, (0.012 - abs(r - 0.065)) * 40.0);
    #elif TYPE == 4                  // Mars
      float s = -1.0;
      s = max(s, patch_(p, 8.0, 69.0, 15.0, 0.6)); s = max(s, patch_(p, -28.0, 20.0, 17.0, 2.2));
      s = max(s, patch_(p, -30.0, -65.0, 15.0, 2.0)); s = max(s, patch_(p, 45.0, -25.0, 15.0, 1.9));
      s = max(s, patch_(p, -22.0, 130.0, 15.0, 2.6)); s = max(s, patch_(p, -35.0, -150.0, 13.0, 2.4));
      a = 0.5 + (s + 1.1 * (fbm(p * 5.0) - 0.47)) * 1.3;
      b = 0.5 + (al - (lat > 0.0 ? 0.84 : 0.86) + 0.14 * (fbm(p * 8.0) - 0.5)) * 12.0;
      float la = lat / D, lo = atan(p.x, p.z) / D;
      float y = la + 9.0 + 5.0 * (fbm(p * 7.0) - 0.5) - 1.6 * sin(lo * 0.09);
      float width = 1.9 * smoothstep(-97.0, -80.0, lo) * smoothstep(-34.0, -50.0, lo) * (0.5 + 1.1 * noise(p * 16.0));
      k = (width - abs(y)) * 0.25;                                // Valles Marineris
      vec3 ol = dirOf(18.0, -134.0); float r = length(p - ol) * (1.0 + 0.1 * (noise(p * 20.0) - 0.5));
      k = max(k, (0.010 - abs(r - 0.10)) * 40.0); k = max(k, (0.020 - r) * 20.0);
      k = max(k, craters(p + 5.0, e, n, 7.5, 0.24, 0.36));
    #elif TYPE == 5                  // Jupiter
      vec3 v = vec3(fbm(p * vec3(3.0, 8.0, 3.0)), fbm(p * vec3(3.0, 8.0, 3.0) + 4.0), 0.0) - 0.5;
      float slon = atan(sin(lon + 0.35), cos(lon + 0.35));
      vec2 s = vec2(slon * cos(lat) / 0.30, (lat + 0.38) / 0.155);
      float r = length(s), push_ = exp(-r * r * 0.35) * 0.10 * sign(s.y);
      float y = p.y + 0.085 * v.x + 0.03 * (fbm(p * 15.0 + v * 5.0) - 0.5) - push_;
      float belts = sin(y * 15.5 + 0.9) + 0.42 * sin(y * 31.0 + 2.0);
      a = 0.5 + belts * 0.32;
      b = 0.5 + (1.0 - r) * 0.9;
      float swirl = abs(fract(fbm(vec3(p.x * 3.0, y * 15.0, p.z * 3.0) + v * 4.0) * 7.0) - 0.5);
      k = (0.055 - swirl) * 1.5 * step(0.5, noise(p * 6.0 + 3.0)) - 0.02;
      if (r < 1.35) k = r < 0.9 ? (0.08 - abs(fract(atan(s.y, s.x) / 6.2832 + r * 1.7) - 0.5)) * 1.5 : -1.0;
      if (r < 1.5 && r > 1.0) a = min(a, 0.2);
    #elif TYPE == 6                  // Saturn
      float y = p.y + 0.03 * (fbm(p * vec3(3.0, 10.0, 3.0)) - 0.5);
      a = 0.5 + (sin(y * 17.0 + 0.6) + 0.5 * sin(y * 29.0)) * 0.3 - 0.07;
      float ang = atan(p.z, p.x), hx = length(p.xz) * cos(mod(ang, 1.0472) - 0.5236);
      b = p.y > 0.0 ? 0.5 + (0.30 - hx) * 6.0 : 0.0;
      k = (0.030 * noise(vec3(lon * 2.0, y * 20.0, 1.0)) - abs(fract(y * 7.0 + 0.3) - 0.5)) * 2.0;
    #elif TYPE == 7                  // Uranus
      float y = p.y + 0.05 * w.x;
      a = 0.5 + (y - 0.66) * 4.0;
      b = 0.5 + (sin(y * 12.0 + 1.0) - 0.62 + 0.5 * w.y) * 0.9;
      b = min(b, 1.1 - a);
    #else                                   // Neptune
      float y = p.y + 0.10 * w.y;
      float slon = atan(sin(lon - 5.9), cos(lon - 5.9));
      float r = length(vec2(slon * cos(lat) / 0.34, (lat + 0.33) / 0.17));
      a = max(0.5 + (sin(y * 9.5 + 1.0) - 0.45 + 0.8 * w.x) * 0.5, 0.5 + (1.0 - r) * 0.9);
      float st = fbm(vec3(p.x * 2.6, y * 21.0, p.z * 2.6) + w * 3.0);
      b = 0.5 + (st - 0.66 - 0.25 * smoothstep(0.35, 0.0, abs(lat + 0.1))) * 5.0;
      b = max(b, 0.5 + (0.35 - length(vec2(slon * cos(lat) / 0.30, (lat + 0.53) / 0.05)) + 0.5 * w.z) * 1.0);
    #endif
    o = vec4(clamp(a, 0.0, 1.0), clamp(b, 0.0, 1.0), clamp(0.5 + k * 3.0, 0.0, 1.0), 1.0);
  }`;

  /* ------------------------------------------------------------------ worlds */
  const PLANET_VS = `#version 300 es
  layout(location=0) in vec2 a_pos;
  layout(location=1) in vec2 a_uv;
  layout(location=2) in vec2 a_n;
  layout(location=3) in vec2 a_temp;
  ${CAMERA}
  uniform vec2 u_center;
  out vec2 v_uv, v_n, v_px; out float v_temp, v_sear;
  void main() { v_uv = a_uv; v_n = a_n; v_temp = a_temp.x; v_sear = a_temp.y; v_px = (a_pos - u_center) * u_zoom; gl_Position = project(a_pos); }`;

  const PLANET_FS = `#version 300 es
  precision highp float;
  in vec2 v_uv, v_n, v_px; in float v_temp, v_sear;
  ${PLATE_OUT}
  ${TONE}
  uniform sampler2D u_map, u_noise;
  uniform mat3 u_tilt;
  uniform float u_spin, u_lod, u_fade, u_id, u_ss, u_rpx, u_boil, u_scorch;
  uniform vec3 u_light, u_a, u_b, u_c;
  uniform vec2 u_weight;
  uniform int u_kind, u_nScars;
  uniform vec4 u_scars[8];
  float line(float f, float w) {           // constant-width line along the 0.5 level
    float g = length(vec2(dFdx(f), dFdy(f)));
    return step(abs(f - 0.5), g * w * u_ss * 0.5) * step(0.00002, g);
  }
  float dots(vec2 px, float cell) {        // distance to the nearest halftone dot, 0..1
    vec2 q = mat2(0.7071, 0.7071, -0.7071, 0.7071) * px / cell;
    return length(fract(q) - 0.5) * 1.4142;
  }
  void main() {
    float r = length(v_uv);
    if (r > 1.0) discard;
    if (u_fade < 0.999 && dots(v_px, 6.0) > u_fade * 1.02) discard;

    vec2 uv = v_uv;
    float burn = -1.0, ember = -1.0, ripple = 0.0;
    for (int i = 0; i < 8; i++) {
      if (i >= u_nScars) break;
      vec4 s = u_scars[i];
      vec2 d = uv - s.xy; float dl = length(d) + 1e-4, age = s.z;
      if (u_kind == 1) {
        float ring = s.w * 0.7 + age * 0.15, amp = max(0.0, 1.0 - age / 6.5);
        float wave = exp(-abs(dl - ring) * 12.0) * amp;
        uv += d / dl * sin((dl - ring) * 46.0) * 0.022 * wave;
        for (int k = 0; k < 3; k++) ripple = max(ripple, step(abs(dl - ring + float(k) * 0.05), (0.008 - 0.002 * float(k)) * amp));
      }
      float ang = atan(d.y, d.x);
      float jag = 0.62 + 0.9 * abs(fract(ang * 1.9 + s.x * 7.0) - 0.5) + 0.5 * texture(u_noise, d * 1.7 + s.xy).r;
      float heal = max(0.0, 1.0 - age / 50.0);
      burn = max(burn, s.w * heal * jag * 0.9 - dl);
      ember = max(ember, s.w * jag * 0.62 * exp(-age * (u_kind == 1 ? 0.9 : 0.22)) - dl);
    }

    float z = sqrt(max(0.0, 1.0 - min(1.0, dot(uv, uv))));
    vec3 q = u_tilt * vec3(uv.x, -uv.y, z);
    vec2 t = vec2(fract((atan(q.x, q.z) + u_spin) / 6.2831853), asin(clamp(q.y, -1.0, 1.0)) / 3.14159265 + 0.5);
    vec4 m = textureLod(u_map, t, u_lod);
    float brush = 0.45 + 1.1 * texture(u_noise, q.xy * 0.9 + q.z * 0.31).g;     // lines swell and thin like a brush

    vec3 col = m.r > 0.5 ? u_b : u_a;
    if (m.g > 0.5) col = u_c;
    float ink = max(line(m.r, u_weight.x * brush * 1.6), line(m.g, u_weight.y * brush * 1.6));
    float face = z > 0.16 ? 1.0 : 0.0;
    ink = max(ink, step(0.5, m.b) * face);
    ink = max(ink, ripple);

    // seared rock: oceans boil off, plants and clouds go, and bare dark crust spreads from the wound
    if (u_kind == 0) {
      float n = texture(u_noise, q.xy * 0.42 + q.z * 0.19).g;
      float s = u_scorch * 1.15 + v_sear - n;
      if (s > 0.0) {
        col = m.r > 0.5 ? CRUST : CRUST * 0.62;
        ink = max(line(m.r, u_weight.x * brush), step(0.5, m.b) * face);
        float crack = 1.0 - abs(texture(u_noise, q.xy * 0.8 + q.z * 0.37 + 0.5).r * 2.0 - 1.0);
        if (s > 0.25 && crack > 0.95) { col = RED; ink = 0.0; }
      }
      ink = max(ink, line(0.5 + s, 1.3));
    }

    // molten rock: the crust splits into black plates with fire between them
    float T = v_temp;
    if (u_kind == 1) T = 400.0 + (T - 400.0) * (0.25 + 1.5 * texture(u_noise, v_uv * 0.55 + 0.2).r);      // ragged edges to the heat
    if (T > 700.0) {
      float n1 = texture(u_noise, q.xy * 0.50 + q.z * 0.23).r;
      float n2 = texture(u_noise, q.yz * 1.15 + q.x * 0.13 + vec2(0.0, u_boil * 0.01)).g;
      float v = n1 * 0.62 + n2 * 0.38;
      float ridge = 1.0 - abs(v * 2.0 - 1.0);
      float melt = clamp((T - 700.0) / 5200.0, 0.0, 1.0);
      float white = clamp((T - 7000.0) / 24000.0, 0.0, 1.0);
      float h = u_kind == 1 ? 0.28 + melt * 0.62 - v * 0.55 : ridge - (1.0 - 0.72 * melt);
      float f0 = 0.5 + h * 2.0, f1 = u_kind == 1 ? 0.55 + (clamp((T - 1500.0) / 9000.0, 0.0, 1.0) * 1.4 - v) * 2.0 : f0 - 0.32 + white * 0.55, f2 = u_kind == 1 ? f1 - 0.9 + white * 1.8 : f1 - 0.62 + white * 0.5;
      if (f0 > 0.5) {
        col = f2 > 0.5 ? PAPER : f1 > 0.5 ? YELLOW : RED;
        ink = 0.0;
        // flecks of crust riding on the melt
        if (u_kind == 0 && texture(u_noise, q.zx * 2.3 + 0.4).b > 0.80 - 0.1 * melt + 0.25 * white) ink = 1.0;
      } else if (u_kind == 0 && f0 > 0.5 - 0.30 * melt) ink = 1.0;
      ink = max(ink, line(f0, 1.6 * brush));
    }
    if (burn > 0.0) { col = u_kind == 1 ? u_a * 0.0 + BLACK : BLACK; ink = ember > 0.0 ? 0.0 : 1.0; }
    if (ember > 0.0) { col = ember > 0.045 ? YELLOW : RED; ink = max(0.0, line(0.5 + ember, 1.4)); }

    // the shadow: solid black with a narrow band of halftone at its edge
    float nr = min(0.999, length(v_n));
    vec3 nn = vec3(v_n.x, -v_n.y, sqrt(1.0 - nr * nr));
    float ndl = dot(nn, u_light);
    float cell = clamp(u_rpx * 0.030, 3.2, 7.5);
    float dark = clamp((0.27 - ndl) / 0.27, 0.0, 1.0);
    bool lit = T > 3200.0;                       // white-hot worlds have no night side
    if (!lit && dark > 0.0 && dots(v_px, cell) < sqrt(dark) * 1.18) ink = 1.0;
    put(col, ink, u_id);
  }`;

  /* ------------------------------------------------------------------ loose matter */
  const ROCK_VS = `#version 300 es
  layout(location=0) in vec4 a_a;   // x, y, radius, seed
  layout(location=1) in vec4 a_b;   // color, id
  ${CAMERA}
  out vec2 v_c; flat out vec4 v_b; flat out float v_seed;
  void main() {
    vec2 c = vec2((gl_VertexID & 1) * 2 - 1, (gl_VertexID >> 1) * 2 - 1);
    v_c = c; v_b = a_b; v_seed = a_a.w;
    gl_Position = project(a_a.xy + c * a_a.z);
  }`;
  const ROCK_FS = `#version 300 es
  precision highp float;
  in vec2 v_c; flat in vec4 v_b; flat in float v_seed;
  ${PLATE_OUT}
  ${TONE}
  uniform vec3 u_light;
  float h(float n) { return fract(sin(n * 91.7 + v_seed * 413.1) * 43758.5); }
  void main() {
    // a chipped polygon: a flat face in the middle, lit or shaded facets around it
    float s = -1.0, second = -1.0, lit = 0.0;
    vec2 p = v_c, shift = (vec2(h(20.0), h(21.0)) - 0.5) * 0.3;
    for (int i = 0; i < 6; i++) {
      float a = (float(i) + 0.75 * h(float(i))) * 1.0472 + v_seed * 6.28;
      vec2 d = vec2(cos(a), sin(a));
      float k = dot(p, d) / (0.62 + 0.36 * h(float(i) + 9.0));
      if (k > s) { second = s; s = k; lit = dot(vec2(d.x, -d.y), u_light.xy) + 0.35 * (h(float(i) + 30.0) - 0.5); }
      else if (k > second) second = k;
    }
    if (s > 1.0) discard;
    float inner = -1.0;
    for (int i = 0; i < 6; i++) {
      float a = (float(i) + 0.75 * h(float(i))) * 1.0472 + v_seed * 6.28;
      inner = max(inner, dot(p - shift, vec2(cos(a), sin(a))) / (0.62 + 0.36 * h(float(i) + 9.0)));
    }
    float ink = 0.0;
    if (inner > 0.56) ink = lit < -0.08 ? 1.0 : 0.0;
    if (abs(inner - 0.56) < 0.045) ink = 1.0;
    vec3 c = inner > 0.56 ? mix(v_b.rgb, PAPER, 0.45) : v_b.rgb;      // a lit facet is paler stone, not white
    put(c, ink, v_b.a);
  }`;

  // Molten drops and vapor are summed as soft fields at low resolution, then cut out with a
  // hard edge, so a spray of particles pools into single inked shapes.
  const FIELD_VS = `#version 300 es
  layout(location=0) in vec4 a_a;   // x, y, radius, heat (or -1 for vapor)
  layout(location=1) in vec4 a_b;   // vapor color, weight
  ${CAMERA}
  out vec2 v_c; flat out float v_heat; flat out vec4 v_b;
  void main() {
    vec2 c = vec2((gl_VertexID & 1) * 2 - 1, (gl_VertexID >> 1) * 2 - 1);
    float grow = a_a.w < 0.0 ? 2.4 : 5.2;
    v_c = c * grow; v_heat = a_a.w; v_b = a_b;
    gl_Position = project(a_a.xy + c * a_a.z * grow);
  }`;
  const FIELD_FS = `#version 300 es
  precision highp float;
  in vec2 v_c; flat in float v_heat; flat in vec4 v_b;
  layout(location=0) out vec4 o_hot;    // density, density * heat, -, halo
  layout(location=1) out vec4 o_gas;
  float bump(float r) { float k = max(0.0, 1.0 - r * r); return k * k; }
  void main() {
    float r = length(v_c);
    if (v_heat < 0.0) { float k = bump(r / 2.4) * v_b.a; o_hot = vec4(0.0); o_gas = vec4(v_b.rgb * k, k); return; }
    float d = bump(r / 2.1);
    o_hot = vec4(d, d * v_heat, 0.0, bump(r / 5.2) * (0.25 + v_heat) * v_b.a);
    o_gas = vec4(0.0);
  }`;

  const BLOB_FS = `#version 300 es
  precision highp float;
  in vec2 v_uv;
  ${PLATE_OUT}
  ${TONE}
  uniform sampler2D u_hot, u_gas, u_noise, u_rand;
  uniform vec2 u_res, u_scroll, u_texel; uniform vec3 u_light; uniform float u_boil;
  // Kirby dots: solid black dots that crowd together as the energy thins out
  float crackle(vec2 px, float cell, float size) {
    vec2 q = px / cell, i = floor(q), f = fract(q); float best = 9.0;
    for (int x = -1; x <= 1; x++) for (int y = -1; y <= 1; y++) {
      vec2 g = vec2(x, y); vec4 h = texture(u_rand, (i + g + 0.5) / 256.0);
      float r = size * (0.45 + 0.75 * h.z);
      best = min(best, length(g + 0.15 + 0.7 * h.xy - f) / max(r, 1e-3));
    }
    return best;
  }
  void main() {
    vec4 hot = texture(u_hot, v_uv), gas = texture(u_gas, v_uv);
    vec2 px = vec2(v_uv.x, 1.0 - v_uv.y) * u_res + u_scroll;
    float wob = texture(u_noise, px / 620.0 + u_boil * 0.013).r - 0.5;
    if (hot.r > 0.55 + 0.35 * wob) {
      float T = hot.g / hot.r + wob * 0.55 + 0.05 * (hot.r - 1.0) - 0.25 * smoothstep(1.4, 0.8, hot.r);      // lone drops cool first
      vec3 c = T > 0.72 && hot.r > 1.6 ? PAPER : T > 0.42      // white heat only deep inside a pool
        ? YELLOW : RED;
      float ink = T < 0.10 ? 1.0 : 0.0;
      if (T < 0.55 && texture(u_noise, px / 240.0 + 0.3).b > 0.84) ink = 1.0;
      put(c, ink, 250.0);
      return;
    }
    // vapor: billows with scalloped edges, shaded underneath
    if (gas.a > 0.12) {
      float puff = 9.0, puff2 = 9.0; vec2 q = px / 34.0, qi = floor(q), qf = fract(q), toward = vec2(0.0);
      for (int x = -1; x <= 1; x++) for (int y = -1; y <= 1; y++) {
        vec2 g = vec2(x, y); vec4 h = texture(u_rand, (qi + g + 0.5) / 256.0);
        vec2 d = g + 0.15 + 0.7 * h.xy - qf; float l = length(d) / (0.62 + 0.4 * h.z);
        if (l < puff) { puff2 = puff; puff = l; toward = d; } else puff2 = min(puff2, l);
      }
      float body = gas.a * 1.25 - puff * 0.52;
      if (body > 0.16) {
        vec3 tint = gas.rgb / gas.a;
        float under = dot(-toward, vec2(u_light.x, -u_light.y));
        vec3 c = under < 0.22 - 0.16 * (1.6 - puff) ? tint : PAPER;
        float seam = puff2 - puff;                            // pen strokes where two billows meet
        float ink = seam < 0.055 && under < 0.02 && body > 0.22 && body < 0.85 ? 1.0 : 0.0;   // only near the edge
        put(c, ink, 251.0);
        return;
      }
    }
    float e = hot.a * 0.55 + 0.25 * wob;
    if (e > 0.20) {
      float k = crackle(px, 17.0, mix(0.86, 0.10, smoothstep(0.20, 1.1, e)));
      float k2 = crackle(px + 77.0, 7.0, mix(0.80, 0.0, smoothstep(0.20, 0.75, e)));
      vec3 c = e > 1.0 ? YELLOW : RED;
      put(c, min(k, k2) < 1.0 ? 1.0 : 0.0, 0.0);
      o_ink.b = 1.0;
      return;
    }
    discard;
  }`;

  /* ------------------------------------------------------------------ the burst */
  const BURST_FS = `#version 300 es
  precision highp float;
  in vec2 v_uv;
  ${PLATE_OUT}
  ${TONE}
  uniform sampler2D u_rand;
  uniform vec2 u_res, u_at, u_axis; uniform float u_reach, u_width, u_hole, u_seed, u_round, u_boil;
  uniform vec3 u_c0, u_c1, u_c2;
  float rnd(float a, float b) { return fract(sin(a * 127.1 + b * 311.7 + u_seed * 17.3) * 43758.5453); }
  // straight-edged spikes of uneven length
  float spikes(float a, float count, float s) {
    float q = a / 6.2831853 * count, i = mod(floor(q), count), f = fract(q);
    float mid = 0.25 + 0.5 * rnd(i, s + 3.0);
    float tri = f < mid ? f / mid : (1.0 - f) / (1.0 - mid);
    float top = 0.45 + 0.55 * rnd(i, s), base = 0.60;
    return top * base / (base + (1.0 - base) * (1.0 - tri) * 2.6);      // near-straight sides in polar form
  }
  void main() {
    vec2 p = vec2(v_uv.x, 1.0 - v_uv.y) * u_res - u_at;
    float r = length(p); vec2 d = p / max(r, 1e-3);
    float off = acos(clamp(abs(dot(d, u_axis)), 0.0, 1.0));
    float ang = atan(p.y, p.x) + 3.1415927;
    float wob = (rnd(floor(ang * 9.0), floor(u_boil)) - 0.5) * 0.02;
    float env = mix(smoothstep(1.0, 0.72, off / u_width), 1.0, u_round);
    float env1 = mix(smoothstep(0.86, 0.5, off / u_width), 1.0, u_round);
    float env2 = mix(smoothstep(0.55, 0.2, off / u_width), 0.8, u_round);
    float L0 = max(spikes(ang, 15.0, 1.0), spikes(ang, 37.0, 2.0) * 0.80) * env;
    float L1 = max(spikes(ang, 19.0, 5.0) * 0.90, spikes(ang, 43.0, 6.0) * 0.66) * env1;
    float L2 = spikes(ang, 27.0, 8.0) * 0.50 * env2;
    float k = r / u_reach + wob;
    if (k > max(L0, L1)) discard;
    float in0 = u_hole * (0.5 + 0.9 * rnd(floor(ang * 14.0), 4.0));
    if (k < in0) discard;
    vec3 c = k < L2 ? u_c2 : k < L1 ? u_c1 : u_c0;
    float ink = 0.0;
    // black slivers that follow the blast
    float sl = ang / 6.2831853 * 97.0, si = floor(sl), sf = abs(fract(sl) - 0.5) * 2.0;
    float s0 = 0.12 + 0.5 * rnd(si, 11.0), s1 = s0 + 0.10 + 0.25 * rnd(si, 12.0);
    if (rnd(si, 13.0) > 0.86 && k > s0 && k < s1 && sf < 0.75 * sin((k - s0) / (s1 - s0) * 3.14159)) ink = 1.0;
    // clusters of solid dots
    vec2 q = (p / 15.0), i = floor(q), f = fract(q);
    float clump = texture(u_rand, (floor(q / 9.0) + 0.5) / 256.0).r;
    for (int x = -1; x <= 1; x++) for (int y = -1; y <= 1; y++) {
      vec2 g = vec2(x, y); vec4 h = texture(u_rand, (i + g + 0.5) / 256.0);
      vec2 at = (i + g + 0.15 + 0.7 * h.xy) * 15.0;
      float edge = abs(length(at) / u_reach - L1 * 0.8);
      float size = max(0.0, 0.50 - edge * 4.2) * (0.35 + h.z) + (clump > 0.72 ? 0.16 * h.w : 0.0);
      if (length(g + 0.15 + 0.7 * h.xy - f) < size) ink = 1.0;
    }
    put(c, ink, 0.0);
    o_ink.b = 1.0;
  }`;

  /* ------------------------------------------------------------------ marks: sparks, rings, beams */
  const MARK_VS = `#version 300 es
  layout(location=0) in vec4 a_a;   // center, axis
  layout(location=1) in vec4 a_col; // color, amount
  layout(location=2) in vec4 a_w;   // half width, shape, id, seed
  ${CAMERA}
  out vec2 v_c; flat out vec4 v_col, v_w; flat out float v_px;
  void main() {
    vec2 c = vec2((gl_VertexID & 1) * 2 - 1, (gl_VertexID >> 1) * 2 - 1);
    vec2 axis = a_a.zw; float len = length(axis);
    vec2 dir = len > 1e-5 ? axis / len : vec2(1.0, 0.0);
    if (len <= 1e-5) axis = dir * a_w.x;
    v_c = c; v_col = a_col; v_w = a_w; v_px = a_w.x * u_zoom;
    gl_Position = project(a_a.xy + axis * c.x + vec2(-dir.y, dir.x) * a_w.x * c.y);
  }`;
  const MARK_FS = `#version 300 es
  precision highp float;
  in vec2 v_c; flat in vec4 v_col, v_w; flat in float v_px;
  ${PLATE_OUT}
  ${TONE}
  uniform sampler2D u_noise; uniform float u_boil;
  void main() {
    float r = length(v_c), shape = v_w.y, seed = v_w.w, ink = 0.0;
    vec3 c = v_col.rgb;
    if (shape < 0.5) { if (r > 1.0) discard; }                                   // dot
    else if (shape < 1.5) {                                                      // brush ring
      float a = atan(v_c.y, v_c.x) / 6.2831853;
      float n = texture(u_noise, vec2(a * 2.0 + seed, seed)).r, dry = texture(u_noise, vec2(a * 9.0 + seed, r * 2.5)).g;
      float w = (1.5 + 9.0 * n * v_col.a) / max(v_px, 1.0);
      if (r > 0.985 || r < 0.985 - w || dry < 0.92 - v_col.a * 1.1) discard;
    }
    else if (shape < 2.5) { if (abs(v_c.y) > smoothstep(-1.0, 0.75, v_c.x) * smoothstep(1.0, 0.80, v_c.x)) discard; }   // sliver
    else if (shape < 3.5) {                                                      // beam with a torn edge
      float n = texture(u_noise, vec2(v_c.x * 3.0 - u_boil * 0.37, seed)).r;
      float y = abs(v_c.y); if (y > 0.35 + 0.75 * n) discard;
      if (y < 0.10 + 0.30 * n) c = PAPER;
    }
    else if (shape < 5.5) {                                                      // four-point star
      float k = pow(abs(v_c.x), 0.5) + pow(abs(v_c.y), 0.5); if (k > 1.0) discard;
    }
    else {                                                                       // thin line of air round a world
      float a = atan(v_c.y, v_c.x) / 6.2831853, side = dot(v_c / max(r, 0.01), vec2(-0.69, -0.72));
      float w = 2.6 * smoothstep(0.15, 0.8, side) / max(v_px, 1.0);
      if (r > 0.99 || r < 0.99 - w || texture(u_noise, vec2(a * 6.0, seed)).r > v_col.a * 1.15) discard;
    }
    put(c, ink, v_w.z);
  }`;

  const LINE_VS = `#version 300 es
  layout(location=0) in vec2 a_pos;
  ${CAMERA}
  void main() { gl_Position = project(a_pos); }`;
  const LINE_FS = `#version 300 es
  precision mediump float;
  ${PLATE_OUT}
  uniform vec3 u_color;
  void main() { put(u_color, 0.0, 0.0); }`;

  const SKY_FS = `#version 300 es
  precision highp float;
  in vec2 v_uv;
  ${PLATE_OUT}
  ${TONE}
  uniform sampler2D u_rand; uniform vec2 u_res, u_cam;
  bool star(vec2 px, float cell, float par, float keep, float lo, float hi) {
    vec2 q = (px + u_cam * par) / cell, i = floor(q), f = fract(q);
    vec4 h = texture(u_rand, (i + 0.5) / 256.0 + par * 0.013);
    if (h.w > keep) return false;
    return length((f - (0.2 + 0.6 * h.xy)) * cell) < mix(lo, hi, h.z * h.z);
  }
  void main() {
    vec2 px = vec2(v_uv.x, 1.0 - v_uv.y) * u_res;
    bool s = star(px, 47.0, 1.0, 0.45, 0.45, 1.0) || star(px, 91.0, 2.0, 0.5, 0.7, 1.9) || star(px, 210.0, 3.4, 0.5, 1.5, 3.4);
    put(s ? PAPER : BLACK, 0.0, 0.0);
  }`;

  /* ------------------------------------------------------------------ the print */
  const PRINT_FS = `#version 300 es
  precision highp float;
  in vec2 v_at; out vec4 o;
  ${TONE}
  uniform sampler2D u_col, u_ink, u_noise;
  uniform vec2 u_res; uniform vec3 u_light; uniform float u_ss, u_reverse, u_clear, u_weight;
  uniform vec3 u_holes[3];                         // where, and how big, in page pixels
  vec2 bend(vec2 uv) {                             // gravity bends the light from whatever lies behind a black hole
    vec2 px = uv * u_res, off = vec2(0.0);
    for (int i = 0; i < 3; i++) {
      vec3 h = u_holes[i]; if (h.z <= 0.0) continue;
      vec2 d = px - h.xy; float l = max(length(d), 1.0);
      off -= d / l * min(h.z * 2.6, h.z * h.z * 2.6 / l) * smoothstep(h.z * 9.0, h.z * 2.0, l);
    }
    return (px + off) / u_res;
  }
  void main() {
    vec2 v_uv = bend(v_at);
    vec2 texel = 1.0 / (u_res * u_ss), css = 1.0 / u_res;
    vec2 px = v_uv * u_res;
    vec4 me = texture(u_ink, v_uv);
    float id = floor(me.r * 255.0 + 0.5);
    float brush = texture(u_noise, px / 340.0).r;
    float ink = me.g, hold = 0.0;
    bool bare = id > 239.5 && id < 240.5;          // ring dust has no outline
    float mine = (id > 0.5 && id < 48.0 ? 2.5 : id > 249.5 ? 1.7 : 1.3) * u_weight * (0.45 + 1.1 * brush);
    vec2 L = normalize(u_light.xy);
    for (int i = 0; i < 12; i++) {
      float a = float(i) * 0.5235988; vec2 d = vec2(cos(a), sin(a));
      if (bare) break;
      if (id > 0.5) {
        float other = floor(texture(u_ink, v_uv + d * mine * css).r * 255.0 + 0.5);
        if (other != id && other != 240.0) ink = 1.0;
      } else {
        float w = 1.0 + 1.7 * max(0.0, dot(-d, L));
        float other = floor(texture(u_ink, v_uv + d * w * css).r * 255.0 + 0.5);
        if (other > 0.5 && other < 48.0) hold = 1.0;
      }
    }
    // the color plate lands a hair off the black one
    vec3 c = texture(u_col, v_uv + vec2(-1.1, 0.8) * css * (id > 0.5 ? 1.0 : 0.0)).rgb;
    if (hold > 0.5 && me.b < 0.5) { c = PAPER; ink = 0.0; }
    else if (hold > 0.5) ink = 1.0;
    c = mix(c, BLACK, ink);
    if (u_reverse > 0.5) {
      float l = dot(c, vec3(0.3, 0.59, 0.11));
      bool fire = c.r > 0.8 && c.b < 0.25;
      c = fire ? BLACK : l < 0.12 ? PAPER : BLACK;
    }
    float alpha = u_clear > 0.5 ? (id > 0.5 || me.a > 0.5 && dot(c, vec3(1.0)) > 0.3 ? 1.0 : 0.0) : 1.0;
    o = vec4(c * alpha, alpha);
  }`;
  /* A black hole as it would look with a thin hot disc round it. The black middle lets no light out. The
   * near side of the disc crosses in front; light from the far side is bent up and over the top, and a
   * little comes round underneath. The side turning toward you looks brighter. */
  const HOLE_VS = `#version 300 es
  uniform vec2 u_res, u_at; uniform float u_r; out vec2 v_p;
  void main() {
    vec2 c = vec2((gl_VertexID & 1) * 2 - 1, (gl_VertexID >> 1) * 2 - 1) * 3.7;
    v_p = c; gl_Position = vec4((u_at + c * u_r) / u_res * 2.0 - 1.0, 0.0, 1.0);
  }`;
  const HOLE_FS = `#version 300 es
  precision highp float;
  in vec2 v_p; out vec4 o;
  ${TONE}
  uniform sampler2D u_noise; uniform float u_r, u_boil;
  vec3 fire(float t, float side, float ang, float ring) {       // t: 0 at the inner edge, 1 at the outer
    t += 0.15 * side;
    float streak = texture(u_noise, vec2(ang * 0.55 + u_boil * 0.09, ring * 1.35)).r;
    if (streak > 0.63 && t > 0.14) return BLACK;
    return t < 0.15 ? PAPER : t < 0.52 + 0.3 * (streak - 0.4) ? YELLOW : RED;
  }
  vec4 look(vec2 p) {
    float r = length(p);
    vec2 q = mat2(0.951, 0.309, -0.309, 0.951) * p;             // the disc leans
    float side = clamp(q.x / 2.2, -1.0, 1.0);
    float e = length(vec2(q.x, q.y / 0.25)), ang = atan(q.y / 0.25, q.x);
    float torn = texture(u_noise, vec2(ang * 0.8 + u_boil * 0.09, 0.3)).g, edge = 2.55 + 1.1 * torn;
    bool disc = e > 1.45 && e < edge;
    if (disc && q.y < 0.0) return vec4(fire((e - 1.45) / 1.6, side, ang, e), 1.0);
    if (r < 1.0) return vec4(BLACK, 1.0);
    if (r < 1.0 + max(0.09, 1.3 / u_r)) return vec4(PAPER, 1.0);              // light that circled the hole
    float a = atan(q.y, q.x), up = q.y / r;
    float wide = up > 0.0 ? 0.30 + 0.42 * up : 0.16;
    float in0 = 1.24, ragged = 0.10 * (texture(u_noise, vec2(a * 1.3 + u_boil * 0.07, 0.7)).r - 0.5);
    if (r > in0 && r < in0 + wide + ragged) return vec4(fire((r - in0) / 0.72, side, a, r), 1.0);
    if (disc) return vec4(fire((e - 1.45) / 1.6, side, ang, e), 1.0);
    return vec4(BLACK, r < in0 ? 1.0 : 0.0);
  }
  void main() {
    vec4 c = look(v_p);
    if (c.a < 0.5) {                                             // a pen line round the whole shape
      float w = 2.0 / u_r; bool near = false;
      for (int i = 0; i < 8; i++) { float a = float(i) * 0.7853982; if (look(v_p + vec2(cos(a), sin(a)) * w).a > 0.5) near = true; }
      if (!near) discard;
      c = vec4(BLACK, 1.0);
    }
    o = vec4(c.rgb, 1.0);
  }`;
  const COPY_FS = `#version 300 es
  precision highp float;
  in vec2 v_uv; out vec4 o; uniform sampler2D u_src;
  void main() { o = texture(u_src, v_uv); }`;

  /* ------------------------------------------------------------------ renderer */
  function create(canvas, overlay, options = {}) {
    const gl = canvas.getContext('webgl2', { antialias: false, alpha: false, powerPreference: 'high-performance' });
    if (!gl) return null;
    const ctx = overlay.getContext('2d');
    const H = createContext(gl);
    const float = !!gl.getExtension('EXT_color_buffer_float');
    const P = {
      planet: H.program(PLANET_VS, PLANET_FS), rock: H.program(ROCK_VS, ROCK_FS),
      field: H.program(FIELD_VS, FIELD_FS), blob: H.program(FULL_VS, BLOB_FS), burst: H.program(FULL_VS, BURST_FS),
      mark: H.program(MARK_VS, MARK_FS), line: H.program(LINE_VS, LINE_FS), sky: H.program(FULL_VS, SKY_FS),
      print: H.program(FULL_VS.replace(/v_uv/g, 'v_at'), PRINT_FS), hole: H.program(HOLE_VS, HOLE_FS), copy: H.program(FULL_VS, COPY_FS)
    };
    const { noiseTex, smoothTex } = noiseTextures(gl, H);
    const { packed, ground, meshData, indexData, used, damaged, fluidIn, isFluid, sortMatter, buildMesh, buildFluids, fluidMesh, ballMesh, scorch, axes, turnWorlds, cloudScars } = Lab.gl.createGeometry();

    const empty = gl.createVertexArray();
    const rocks = H.stream([4, 4], true), marks = H.stream([4, 4, 4], true), lines = H.stream([2], false);
    const mesh = H.stream([2, 2, 2, 2], false), indexBuf = gl.createBuffer();
    gl.bindVertexArray(mesh.vao); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, indexBuf); gl.bindVertexArray(null);
    const rockData = new Float32Array(Lab.sim.MAX * 8);
    let fieldData = new Float32Array((Lab.sim.MAX + 400) * 8), markData = new Float32Array(12 * 4000), markN = 0;

    const bind = (unit, tex) => { gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, tex); };
    // several color textures drawn in one go
    function plates(w, h, isFloat, count = 2) {
      const tex = [], fb = gl.createFramebuffer();
      for (let i = 0; i < count; i++) tex.push(H.texture(w, h, { float: isFloat }));
      gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
      tex.forEach((t, i) => gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + i, gl.TEXTURE_2D, t, 0));
      gl.drawBuffers(tex.map((_, i) => gl.COLOR_ATTACHMENT0 + i));
      return { tex, fb, w, h };
    }
    const drop = t => { if (t) { t.tex.forEach(x => gl.deleteTexture(x)); gl.deleteFramebuffer(t.fb); } };

    /* ---- maps, drawn in the background the first time a world is needed ---- */
    const MAP_W = 2048;
    let landTex = null;
    function land() {
      if (landTex) return landTex;
      landTex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, landTex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, Lab.maps.earthMask(MAP_W));
      gl.generateMipmap(gl.TEXTURE_2D);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      return landTex;
    }
    const maps = H.painter({
      w: MAP_W, h: MAP_W / 2, float,
      make: type => H.program(FULL_VS, MAP_FS(BODY_ORDER.indexOf(type))),
      setup(prog, type) { if (type === 'earth') { gl.activeTexture(gl.TEXTURE6); bind(6, land()); gl.uniform1i(prog.u.u_land, 6); } },
      blank: () => [0, 0, 0, 255],
      done: type => options.onPainted && options.onPainted(type)
    });
    const surface = type => maps.get(type);
    let ready = false, rest = 0;
    // called once per frame: true when there is something to draw with
    function advance(idle) {
      if (gl.isContextLost()) return false;
      if (!ready) {
        if (!H.settleAll(P)) return false;
        ready = true;
        maps.request('earth');
      }
      if (maps.busy || !idle) rest = 0;
      else if (++rest > 45) { const next = BODY_ORDER.find(k => !maps.has(k)); if (next) maps.request(next); }
      maps.pump();
      return true;
    }

    const tilts = Object.fromEntries(BODY_ORDER.map(k => [k, tiltMatrix(BODIES[k])]));
    const inks = Object.fromEntries(BODY_ORDER.map(k => [k, PLATES[k].map(hex)]));

    /* ---- size: drawn at up to double resolution, because ink lines need clean edges ---- */
    let W = 0, Hh = 0, scale = 1, ss = 2, quality = 2, plate = null, field = null, sheet = null;
    function resize(cssW, cssH) {
      W = Math.max(2, Math.round(cssW)); Hh = Math.max(2, Math.round(cssH));
      scale = Math.min(2, root.devicePixelRatio || 1);
      canvas.width = overlay.width = Math.round(W * scale); canvas.height = overlay.height = Math.round(Hh * scale);
      ss = Math.max(scale, Math.min(quality, Math.sqrt(4.2e6 / (W * Hh))));
      drop(plate); drop(field); drop(sheet);
      const w = Math.round(W * ss), h = Math.round(Hh * ss);
      plate = plates(w, h, false);
      for (const t of [plate.tex[1]]) {
        gl.bindTexture(gl.TEXTURE_2D, t);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      }
      sheet = ss > scale * 1.02 ? plates(w, h, false, 1) : null;
      field = plates(Math.ceil(W / 2), Math.ceil(Hh / 2), float);
    }

    // If the graphics chip cannot keep up, give up some line smoothness rather than speed
    let slow = 0, lastDraw = 0;
    function watchSpeed() {
      const now = performance.now(), dt = now - lastDraw;
      lastDraw = now;
      if (dt > 1500) return;                                 // the tab was in the background
      slow = Math.max(0, Math.min(60, slow + (dt > 21 ? Math.min(20, dt / 21) : -0.5)));
      if (slow >= 60 && quality > 1) { quality = Math.max(1, quality - 0.35); slow = 0; resize(W, Hh); }
    }

    function setCamera(prog, view, w = W, h = Hh) {
      gl.uniform2f(prog.u.u_cam, view.cam.x, view.cam.y);
      gl.uniform1f(prog.u.u_zoom, view.cam.zoom);
      gl.uniform2f(prog.u.u_res, w, h);
      gl.uniform2f(prog.u.u_shake, view.shakeX || 0, view.shakeY || 0);
    }
    function instanced(stream, data, n) {
      gl.bindVertexArray(stream.vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, stream.buf);
      gl.bufferData(gl.ARRAY_BUFFER, data.subarray(0, n * stream.stride), gl.STREAM_DRAW);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, n);
    }

    const DOT = 0, RING = 1, SLIVER = 2, BEAM = 3, STAR = 5, AIR = 6;
    function mark(shape, x, y, ax, ay, w, color, amount = 1, id = 0, seed = 0) {
      if (markN * 12 + 12 > markData.length) { const big = new Float32Array(markData.length * 2); big.set(markData); markData = big; }
      const k = markN++ * 12;
      markData[k] = x; markData[k + 1] = y; markData[k + 2] = ax; markData[k + 3] = ay;
      markData[k + 4] = color[0]; markData[k + 5] = color[1]; markData[k + 6] = color[2]; markData[k + 7] = amount;
      markData[k + 8] = w; markData[k + 9] = shape; markData[k + 10] = id; markData[k + 11] = seed;
    }
    function flush(view, w, h) {
      if (!markN) return;
      gl.useProgram(P.mark.p);
      setCamera(P.mark, view, w, h);
      gl.uniform1f(P.mark.u.u_boil, view.boil || 0);
      bind(0, smoothTex); gl.uniform1i(P.mark.u.u_noise, 0);
      instanced(marks, markData, markN);
      markN = 0;
    }

    /* ---- one world ---- */
    const scarU = new Float32Array(32);
    function world(view, type, o, m, w, h) {
      const u = P.planet.u;
      bind(0, surface(type));
      gl.useProgram(P.planet.p);
      setCamera(P.planet, view, w, h);
      bind(1, smoothTex);
      gl.uniform1i(u.u_map, 0); gl.uniform1i(u.u_noise, 1);
      gl.uniform3fv(u.u_light, LIGHT);
      gl.uniformMatrix3fv(u.u_tilt, false, o.axes || tilts[type]);
      gl.uniform2f(u.u_center, o.x, o.y);
      gl.uniform1f(u.u_spin, o.spin);
      const rpx = o.R * view.cam.zoom;
      gl.uniform1f(u.u_lod, Math.max(0, Math.log2(MAP_W / 2 / Math.max(8, rpx * o.ss * 2.0))));
      gl.uniform1f(u.u_rpx, rpx); gl.uniform1f(u.u_ss, o.ss);
      gl.uniform1f(u.u_fade, o.fade); gl.uniform1f(u.u_id, o.id); gl.uniform1f(u.u_boil, view.boil || 0);
      gl.uniform3fv(u.u_a, inks[type][0]); gl.uniform3fv(u.u_b, inks[type][1]); gl.uniform3fv(u.u_c, inks[type][2]);
      const fine = Math.max(0.45, Math.min(1, rpx / 130));      // small worlds get a finer pen
      gl.uniform2f(u.u_weight, WEIGHT[type][0] * fine, WEIGHT[type][1] * fine);
      gl.uniform1f(u.u_scorch, o.scorch || 0);
      gl.uniform1i(u.u_kind, BODIES[type].kind === 'rocky' ? 0 : 1);
      const scars = (o.scars || []).slice(-8);
      scars.forEach((s, i) => scarU.set([s.u, s.v, o.time - s.t, s.size], i * 4));
      gl.uniform1i(u.u_nScars, scars.length);
      gl.uniform4fv(u.u_scars, scarU);
      gl.bindVertexArray(mesh.vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, mesh.buf);
      gl.bufferData(gl.ARRAY_BUFFER, meshData.subarray(0, m.verts * 8), gl.STREAM_DRAW);
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indexData.subarray(0, m.indices), gl.STREAM_DRAW);
      gl.drawElements(gl.TRIANGLES, m.indices, gl.UNSIGNED_SHORT, 0);
    }

    const MATS = [hex('#8b9099'), hex('#94705a'), hex('#a3927f'), hex('#a9dcef'), C.paper, C.paper, hex('#a59f98')];
    const CRUST = [hex('#7a5a47'), hex('#684a3b'), hex('#b3361f'), hex('#2a1e1a')];
    const heatOf = T => Math.max(0, Math.min(1, (T - 1200) / 11000));

    function draw(sim, view) {
      watchSpeed();
      const s = sim.s, cam = view.cam, zoom = cam.zoom, opts = view.opts, fx = view.fx, px = 1 / zoom;
      view.boil = Math.floor(view.time * 12);              // effects are drawn on twos
      const at = (x, y) => [(x - cam.x) * zoom + W / 2 + (view.shakeX || 0), (y - cam.y) * zoom + Hh / 2 + (view.shakeY || 0)];

      /* which particles are still part of a whole world? */
      const fluids = buildFluids(sim);
      turnWorlds(sim);
      used.fill(0); damaged.fill(0);
      for (const b of sim.bodies) {
        if (isFluid(b)) { for (let i = b.start; i < b.end; i++) used[i] = fluidIn[i]; continue; }
        sortMatter(b);
      }
      let nRock = 0, nField = 0;
      const addField = (x, y, r, heat, c, w) => {
        if (nField * 8 + 8 > fieldData.length) return;
        const k = nField++ * 8;
        fieldData[k] = x; fieldData[k + 1] = y; fieldData[k + 2] = r; fieldData[k + 3] = heat;
        fieldData[k + 4] = c[0]; fieldData[k + 5] = c[1]; fieldData[k + 6] = c[2]; fieldData[k + 7] = w;
      };
      const crust = packed(s);
      for (const b of sim.bodies) {
        const own = b.type === 'earth' ? MATS[2] : inks[b.type][b.type === 'jupiter' || b.type === 'saturn' ? 1 : 0];
        // a world melted through but still whole is a round drop, not the hexagon its particles sit in
        if (b.def.kind === 'rocky' && !b.destroyed && !b.absorbed && b.intact > 0.95 && b.avgTemp > 4000) for (let k = 0; k < 30; k++) {
          const a = k * 0.20944;
          addField(b.cx + Math.cos(a) * b.R * 0.8, b.cy + Math.sin(a) * b.R * 0.8, b.R * 0.13, heatOf(b.avgTemp), C.red, 0.3);
        }
        for (let i = b.start; i < b.end; i++) {
          if (!s.alive[i] || (used[i] && !damaged[i])) continue;
          const T = s.temp[i], mat = s.mat[i], r = s.rad[i];
          const gas = mat === 4 || mat === 5 || (s.boiled[i] && mat === 3);
          if (gas && T < 3500) { addField(s.px[i], s.py[i], r * (mat === 3 ? 0.9 : 0.62), -1, mat === 3 ? MATS[3] : own, mat === 3 ? 0.85 : 0.6); continue; }      // torn-off gas is a wisp, not a ball
          if (ground[i] && T < 2600 && (T > 1500 || (i * 0.7548777) % 1 > 0.07)) continue;      // packed rock is ground, with a few boulders on it
          if (T > 1500 && !(mat === 3 && !s.boiled[i])) { addField(s.px[i], s.py[i], r * 0.95, heatOf(T), C.red, used[i] ? 0.3 : s.boiled[i] ? 0.95 : 0.55); continue; }
          const shallow = s.u[i] * s.u[i] + s.v[i] * s.v[i] > 0.72;
          const c = shallow ? own : MATS[mat], k = nRock++ * 8, q = (i * 0.7548777) % 1;
          rockData[k] = s.px[i]; rockData[k + 1] = s.py[i];
          rockData[k + 2] = r * (used[i] ? 1.25 : 0.72 + 0.85 * q);
          rockData[k + 3] = (i * 0.6180339) % 1;
          rockData[k + 4] = c[0]; rockData[k + 5] = c[1]; rockData[k + 6] = c[2]; rockData[k + 7] = 60 + i % 180;
        }
      }
      for (const p of fx.puffs) {
        if (p.air) continue;
        const a = Math.min(1, p.life * 1.5);
        if (p.color[2] > p.color[0]) addField(p.x, p.y, Math.min(p.r, 0.5) * (0.04 + 0.60 * p.life), -1, MATS[3], 0.95 * a);
        else addField(p.x, p.y, Math.min(0.45, p.r) * 0.26 * p.life, 0.25, C.red, 0.5 * a);
      }

      /* soft fields, half size */
      gl.bindFramebuffer(gl.FRAMEBUFFER, field.fb);
      gl.viewport(0, 0, field.w, field.h);
      gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
      if (nField) {
        gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE);
        gl.useProgram(P.field.p);
        setCamera(P.field, view);
        instanced(rocks, fieldData, nField);
      }
      gl.disable(gl.BLEND);

      /* the plates */
      gl.bindFramebuffer(gl.FRAMEBUFFER, plate.fb);
      gl.viewport(0, 0, plate.w, plate.h);
      gl.useProgram(P.sky.p);
      bind(0, noiseTex); gl.uniform1i(P.sky.u.u_rand, 0);
      gl.uniform2f(P.sky.u.u_res, W, Hh); gl.uniform2f(P.sky.u.u_cam, cam.x, cam.y);
      gl.bindVertexArray(empty); gl.drawArrays(gl.TRIANGLES, 0, 3);
      if (opts.grid) drawGrid(sim, view);

      for (const b of fx.bursts) {
        const u = P.burst.u, [x, y] = at(b.x, b.y);
        const t = b.age, grow = 1 - Math.pow(1 - Math.min(1, t / 0.16), 3), fade = Math.max(0, (t - b.hold) / (b.life - b.hold));
        gl.useProgram(P.burst.p);
        bind(0, noiseTex); gl.uniform1i(u.u_rand, 0);
        gl.uniform2f(u.u_res, W, Hh); gl.uniform2f(u.u_at, x, y); gl.uniform2f(u.u_axis, b.ax, b.ay);
        gl.uniform1f(u.u_reach, b.reach * zoom * (0.25 + 0.75 * grow) * (1 + 0.12 * t));
        gl.uniform1f(u.u_width, b.width * (0.55 + 0.45 * grow) * (1 - 0.55 * fade));
        gl.uniform1f(u.u_hole, fade * fade * 1.25); gl.uniform1f(u.u_seed, b.seed); gl.uniform1f(u.u_round, b.round ? 1 : 0);
        gl.uniform1f(u.u_boil, view.boil);
        const [c0, c1, c2] = b.cold ? [C.blue, MATS[3], C.paper] : [C.red, C.yellow, C.paper];
        gl.uniform3fv(u.u_c0, c0); gl.uniform3fv(u.u_c1, c1); gl.uniform3fv(u.u_c2, c2);
        gl.bindVertexArray(empty); gl.drawArrays(gl.TRIANGLES, 0, 3);
      }

      // air torn off a world is thinner than an eggshell: pale streaks, not clouds. (Blast waves need
      // something to travel through, so none are drawn in empty space.)
      for (const p of fx.puffs) if (p.air && p.life > 0.45) {
        const v = Math.hypot(p.vx, p.vy) || 1, len = Math.min(0.16, p.r);
        mark(SLIVER, p.x, p.y, p.vx / v * len, p.vy / v * len, 2.2 * (p.life - 0.4) * px, MATS[3]);
      }
      if (opts.trails) for (const b of sim.bodies) {
        const t = b.trail;
        for (let i = 2; i < t.length; i += 2) {          // dashes that thin out with age
          const a = t[i - 1], q = t[i], f = i / t.length;
          mark(SLIVER, (a.x + q.x) / 2, (a.y + q.y) / 2, (q.x - a.x) * 0.6, (q.y - a.y) * 0.6, 2.6 * f * px, C.paper);
        }
      }
      for (const pass of [3, 0, 1, 2]) for (const { i, k } of crust) if (k === pass) mark(DOT, s.px[i], s.py[i], 0, 0, s.rad[i] * (pass === 1 ? 1.6 : pass === 2 ? 1.5 : 2.1), CRUST[k], 1, 244);
      const ringGrains = front => { for (const g of fx.rings) if (g.z > 0 === front) mark(DOT, g.x, g.y, 0, 0, Math.max(g.size * 1.15, 0.75 * px), g.shade || (g.shade = g.a > 0.42 ? C.paper : hex('#d9bd86')), 1, front ? 1 + g.of % 46 : 0); };
      ringGrains(false);
      for (const b of sim.bodies) {
        const air = b.def.atmosphere;
        if (!air || !air.strippable || b.destroyed || b.absorbed || b.intact < 0.35 || b.atm < 0.03 || scorch(b, sim.time) > 0.3) continue;
        mark(AIR, b.cx, b.cy, 0, 0, b.R + 8.5 * px, b.type === 'earth' ? MATS[3] : inks[b.type][0], b.atm * (0.4 + 0.6 * b.intact), 0, b.id * 0.13);
      }
      flush(view);

      if (nField) {
        const u = P.blob.u;
        gl.useProgram(P.blob.p);
        bind(0, field.tex[0]); bind(1, field.tex[1]); bind(2, smoothTex); bind(3, noiseTex);
        gl.uniform1i(u.u_hot, 0); gl.uniform1i(u.u_gas, 1); gl.uniform1i(u.u_noise, 2); gl.uniform1i(u.u_rand, 3);
        gl.uniform2f(u.u_res, W, Hh); gl.uniform2f(u.u_scroll, cam.x * zoom, cam.y * zoom);
        gl.uniform2f(u.u_texel, 3 / field.w, 3 / field.h);
        gl.uniform3fv(u.u_light, LIGHT); gl.uniform1f(u.u_boil, view.boil % 512);
        gl.bindVertexArray(empty); gl.drawArrays(gl.TRIANGLES, 0, 3);
      }
      if (nRock) {
        gl.useProgram(P.rock.p);
        setCamera(P.rock, view);
        gl.uniform3fv(P.rock.u.u_light, LIGHT);
        instanced(rocks, rockData, nRock);
      }

      if (fx.beams) {
        const { cx, cy, from, doom } = fx.beams, c = doom ? C.red : C.blue;
        for (const b of from) mark(BEAM, (b.cx + cx) / 2, (b.cy + cy) / 2, (cx - b.cx) / 2, (cy - b.cy) / 2, 13 * px, c, 1, 246, b.id * 0.31);
        mark(STAR, cx, cy, 0, 0, (46 + 8 * (view.boil % 2)) * px, C.paper, 1, 245);
      }
      flush(view);

      // worlds, biggest first so small ones sit on top
      used.fill(0);
      const order = sim.bodies.filter(b => !isFluid(b)).map(b => ({ b, R: b.R }))
        .concat(fluids.map(g => ({ g, b: g.lead, R: g.R }))).sort((a, c) => c.b.R - a.b.R);
      for (const { b, g, R } of order) {
        // a giant being swallowed shrinks into the other one as its gas joins it
        const size = g ? Math.cbrt(g.fade) : 1;
        if (size < 0.2) continue;
        if (g) g.R *= size;
        const m = g ? fluidMesh(g) : buildMesh(s, b);
        if (!m.indices) continue;
        world(view, b.type, {
          x: g ? g.cx : b.cx, y: g ? g.cy : b.cy, R: R * size, scorch: g ? 0 : scorch(b, sim.time), axes: axes(b), spin: FACE[b.type] - b.spinPhase + b.id * (b.type === 'earth' ? 1.75 : 0), id: 1 + b.id % 46, ss, time: sim.time,
          fade: 1, scars: g ? [].concat(...g.members.map(x => cloudScars(x, FACE[x.type]))) : b.scars
        }, m);
      }

      // things in front
      ringGrains(true);
      for (const q of fx.sparks) {
        if (q.skip === undefined) q.skip = Math.random() < 0.45;      // the phone's screen needs more of them than a pen does
        if (q.skip) continue;
        const heat = q.temp * (0.3 + 0.7 * q.life);          // spray cools from white through yellow to red
        const v = Math.hypot(q.vx, q.vy) || 1, len = Math.max(v * 0.055, 4 * px) * Math.min(1, 0.35 + q.life);
        mark(SLIVER, q.x - q.vx / v * len, q.y - q.vy / v * len, q.vx / v * len, q.vy / v * len, (0.9 + 0.8 * q.width) * px * Math.min(1, q.life * 2),
          heat > 12500 ? C.paper : heat > 5200 ? C.yellow : C.red);
      }
      for (const sh of fx.shots) {
        const t = sh.t / sh.dur, x = sh.sx + (sh.tx - sh.sx) * t, y = sh.sy + (sh.ty - sh.sy) * t;
        const tail = sh.len * 0.2, size = Math.max(sh.size, 5 * px), anti = sh.kind === 'antimatter';
        mark(SLIVER, x - sh.dx * tail, y - sh.dy * tail, sh.dx * tail, sh.dy * tail, size * 1.3, anti ? MATS[3] : C.red, 1, 248);
        mark(SLIVER, x - sh.dx * tail * 0.6, y - sh.dy * tail * 0.6, sh.dx * tail * 0.6, sh.dy * tail * 0.6, size * 0.7, anti ? C.paper : C.yellow);
        if (anti) mark(STAR, x, y, 0, 0, Math.max(size * 3.4, 17 * px), C.paper, 1, 247);
        else mark(DOT, x, y, 0, 0, size, MATS[0], 1, 247);
      }
      flush(view);
      const holes = view.holes.slice(-3).map(q => { const [x, y] = at(q.x, q.y); return [x, Hh - y, Math.max(12, q.rc * 1.3 * zoom)]; });

      /* print */
      const to = sheet || { fb: null, w: canvas.width, h: canvas.height };
      print(plate, to, W, Hh, ss, view.reverse ? 1 : 0, 0, 1, holes);
      if (holes.length) {
        const u = P.hole.u;
        gl.useProgram(P.hole.p);
        bind(0, smoothTex); gl.uniform1i(u.u_noise, 0);
        gl.uniform2f(u.u_res, W, Hh); gl.uniform1f(u.u_boil, view.boil || 0);
        gl.bindVertexArray(empty);
        for (const [x, y, size] of holes) { gl.uniform2f(u.u_at, x, y); gl.uniform1f(u.u_r, size); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4); }
      }
      if (sheet) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.viewport(0, 0, canvas.width, canvas.height);
        gl.useProgram(P.copy.p);
        bind(0, sheet.tex[0]); gl.uniform1i(P.copy.u.u_src, 0);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
      }
      gl.activeTexture(gl.TEXTURE0);
      ctx.setTransform(scale, 0, 0, scale, 0, 0);
      ctx.clearRect(0, 0, W, Hh);
    }

    const holeU = new Float32Array(9);
    function print(from, to, w, h, density, reverse, clear, weight, holes = []) {
      const u = P.print.u;
      gl.bindFramebuffer(gl.FRAMEBUFFER, to.fb);
      gl.viewport(0, 0, to.w, to.h);
      gl.useProgram(P.print.p);
      bind(0, from.tex[0]); bind(1, from.tex[1]); bind(2, smoothTex);
      gl.uniform1i(u.u_col, 0); gl.uniform1i(u.u_ink, 1); gl.uniform1i(u.u_noise, 2);
      gl.uniform2f(u.u_res, w, h); gl.uniform3fv(u.u_light, LIGHT); gl.uniform1f(u.u_ss, density);
      gl.uniform1f(u.u_reverse, reverse); gl.uniform1f(u.u_clear, clear); gl.uniform1f(u.u_weight, weight);
      holeU.fill(0); holes.forEach((q, i) => holeU.set(q, i * 3)); gl.uniform3fv(u.u_holes, holeU);
      gl.bindVertexArray(empty);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }

    // The bent sheet of spacetime: a measurement, so it is magenta
    function drawGrid(sim, view) {
      const { verts, count } = Lab.gl.gridLines(sim, view.cam, W, Hh, 46);
      if (!count) return;
      gl.useProgram(P.line.p);
      setCamera(P.line, view);
      gl.uniform3fv(P.line.u.u_color, C.magenta.map(v => v * 0.55));
      gl.bindVertexArray(lines.vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, lines.buf);
      gl.bufferData(gl.ARRAY_BUFFER, verts, gl.STREAM_DRAW);
      gl.drawArrays(gl.LINES, 0, count);
    }

    /* A portrait on clear paper, for the menus and the view from the ground */
    const thumbs = {}, blankThumb = document.createElement('canvas');
    function thumbnail(type, size, turn = 0) {
      type = BODIES[type].look || type;
      if (type !== 'earth') turn = 0;
      const key = `${type} ${size} ${turn}`;
      if (thumbs[key]) return thumbs[key];
      if (!ready) { maps.request(type); return blankThumb; }
      const final = maps.has(type);                          // a flat stand-in is not worth keeping
      const def = BODIES[type], R = def.ringSystem ? 0.43 : 0.8, big = size * 2;
      const t = plates(big, big, false), out = plates(big, big, false, 1);
      for (const x of t.tex) { gl.bindTexture(gl.TEXTURE_2D, x); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST); }
      const view = { cam: { x: 0, y: 0, zoom: size / 2 }, time: 0, boil: 0 };
      gl.disable(gl.BLEND);
      gl.bindFramebuffer(gl.FRAMEBUFFER, t.fb);
      gl.viewport(0, 0, big, big);
      gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
      const ring = front => {
        if (!def.ringSystem) return;
        const dot = (r, a, w, c) => { const q = ringPoint(def, a); if (q.z > 0 === front) mark(DOT, q.x * r * R, q.y * r * R, 0, 0, w, c, 1, 240); };
        for (const [a, b, alpha] of def.ringSystem.bands) {
          for (const r of [a, b]) for (let i = 0; i < 420; i++) dot(r, i / 420 * Math.PI * 2, 0.013, C.black);
          for (let r = a + 0.02; r < b; r += 0.035) for (let i = 0; i < 260; i++) dot(r, i / 260 * Math.PI * 2, 0.0155, alpha > 0.5 ? hex('#d6a24c') : hex('#8f7349'));
        }
        flush(view, size, size);
      };
      ring(false);
      world(view, type, { x: 0, y: 0, R, spin: FACE[type] + 0.5 + turn * 1.75, id: 1, ss: 2, time: 0, fade: 1 }, ballMesh(R, def.temp), size, size);
      ring(true);
      print(t, out, size, size, 2, 0, 1, Math.min(1, size / 180));
      const pix = new Uint8Array(big * big * 4);
      gl.bindFramebuffer(gl.FRAMEBUFFER, out.fb);
      gl.readPixels(0, 0, big, big, gl.RGBA, gl.UNSIGNED_BYTE, pix);
      const raw = document.createElement('canvas'), c2 = raw.getContext('2d');
      raw.width = raw.height = big;
      const img = c2.createImageData(big, big);
      for (let y = 0; y < big; y++) img.data.set(pix.subarray((big - 1 - y) * big * 4, (big - y) * big * 4), y * big * 4);
      c2.putImageData(img, 0, 0);
      const fine = document.createElement('canvas');
      fine.width = fine.height = size;
      fine.getContext('2d').drawImage(raw, 0, 0, size, size);
      drop(t); drop(out);
      if (final) thumbs[key] = fine;
      return fine;
    }

    return {
      gl, ctx, resize, draw, thumbnail, axes, advance, painted: type => ready && maps.has(BODIES[type].look || type),
      get width() { return W; }, get height() { return Hh; }, get scale() { return scale; }, get quality() { return ss; }
    };
  }

  // turn each world so its best-known side faces the reader
  const FACE = { mercury: 0, venus: 0, earth: -1.35, moon: 0, mars: -1.15, jupiter: -0.35, saturn: 0, uranus: 0, neptune: 5.9 };

  Lab.ink = { create, INK, PLATES };
})(typeof globalThis !== 'undefined' ? globalThis : this);
