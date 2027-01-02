/* The phone's renderer: a low-resolution screen with a fixed set of colors. Worlds are lit in
 * flat steps, blasts are hard-edged, and every pixel is snapped to PALETTE with a dither. */
(function (root) {
  'use strict';
  const Lab = root.Lab;
  const { BODIES, BODY_ORDER, MATERIALS } = Lab.data;
  const { LIGHT, FULL_VS, NOISE3, MAP_NOISE, CAMERA, createContext, noiseTextures, tiltMatrix, ringPoint, hexRgb } = Lab.gl;


  const PALETTE = ('050816 0b1030 131c52 24378c 2156c8 3d8bf0 7cc4ff d4f1ff 1c7a8c 58c9c8 a6ece2 1d6b34 4caf3a a5d84a ' +
    '3a1d1a 6b3a26 a3623a d49a62 f0cf95 fff0cc 5a1016 a81f1a e8402a ff8126 ffc23a ffee8a ' +
    '2c2f42 55596e 8b90a3 c3c8d6 ffffff 5b3a8c b06ae0').split(' ').map(h => [0, 2, 4].map(i => parseInt(h.substr(i, 2), 16)));
  // nearest palette color for every RGB cell, compared the way eyes do (OKLab)
  const LUT = 32;
  function paletteLut() {
    const lin = v => (v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4));
    const lab = ([r, g, b]) => {
      r = lin(r / 255); g = lin(g / 255); b = lin(b / 255);
      const l = Math.cbrt(0.4122 * r + 0.5363 * g + 0.0515 * b), m = Math.cbrt(0.2119 * r + 0.6807 * g + 0.1074 * b), s = Math.cbrt(0.0883 * r + 0.2817 * g + 0.63 * b);
      return [0.2105 * l + 0.7936 * m - 0.0041 * s, 1.978 * l - 2.4286 * m + 0.4506 * s, 0.0259 * l + 0.7828 * m - 0.8087 * s];
    };
    const labs = PALETTE.map(lab), out = new Uint8Array(LUT * LUT * LUT * 4);
    for (let b = 0, k = 0; b < LUT; b++) for (let g = 0; g < LUT; g++) for (let r = 0; r < LUT; r++, k += 4) {
      const c = lab([r, g, b].map(v => v / (LUT - 1) * 255));
      let best = 0, bd = 9;
      for (let i = 0; i < labs.length; i++) {
        const q = labs[i], d = (c[0] - q[0]) ** 2 + 1.6 * ((c[1] - q[1]) ** 2 + (c[2] - q[2]) ** 2);
        if (d < bd) { bd = d; best = i; }
      }
      out.set(PALETTE[best], k); out[k + 3] = 255;
    }
    return out;
  }

  let cube = null;
  const snap = (r, g, b) => {
    cube = cube || paletteLut();
    const i = v => Math.round(v / 255 * (LUT - 1)), k = (i(b) * LUT * LUT + i(g) * LUT + i(r)) * 4;
    return cube.subarray(k, k + 3);
  };

  /* ------------------------------------------------------------------ shaders */

  // Paints one equirectangular surface map per world, once, at start-up
  const GEN_FS = type => `#version 300 es
  #define TYPE ${type}
  precision highp float;
  in vec2 v_uv;
  out vec4 o;
  uniform sampler2D u_coast;
  ${MAP_NOISE}
  // returns (bowl, rim, random) for a field of craters
  vec3 craters(vec3 p, float freq, float density) {
    vec3 q = p * freq, cell = floor(q);
    float bowl = 0.0, rim = 0.0, rnd = 0.0;
    for (int x = -u_one; x <= u_one; x++) for (int y = -u_one; y <= u_one; y++) for (int z = -u_one; z <= u_one; z++) {
      vec3 c = cell + vec3(x, y, z);
      vec3 h = hash3(c);
      if (hash(c + 5.5) > density) continue;
      float r = 0.18 + 0.42 * h.x * h.x;
      float d = length(q - (c + h)) / r;
      bowl = max(bowl, 1.0 - smoothstep(0.75, 0.98, d));
      float k = (d - 1.02) / 0.14;
      float w = exp(-k * k);
      if (w > rim) { rim = w; rnd = h.y; }
    }
    return vec3(bowl, rim, rnd);
  }
  vec3 bands(float t, vec3 a, vec3 b, vec3 c, vec3 d) {
    t = fract(t) * 4.0;
    if (t < 1.0) return mix(a, b, smoothstep(0.2, 0.8, t));
    if (t < 2.0) return mix(b, c, smoothstep(0.2, 0.8, t - 1.0));
    if (t < 3.0) return mix(c, d, smoothstep(0.2, 0.8, t - 2.0));
    return mix(d, a, smoothstep(0.2, 0.8, t - 3.0));
  }
  void main() {
    float lon = v_uv.x * 6.2831853, lat = (v_uv.y - 0.5) * 3.14159265;
    vec3 p = vec3(cos(lat) * sin(lon), sin(lat), cos(lat) * cos(lon));
    vec3 col = vec3(0.5);
    float alpha = 0.0;
    float al = abs(lat) / 1.5708;

    #if TYPE == 0                         // Mercury
      float n = fbm(p * 3.0), m = fbm(p * 9.0);
      col = mix(vec3(0.30, 0.27, 0.25), vec3(0.62, 0.57, 0.51), smoothstep(0.3, 0.72, n));
      col *= 0.85 + 0.3 * m;
      vec3 a = craters(p, 4.0, 0.6), b = craters(p + 3.1, 11.0, 0.7), c = craters(p + 7.7, 27.0, 0.8);
      col *= 1.0 - 0.22 * a.x - 0.18 * b.x - 0.14 * c.x;
      col += 0.20 * a.y + 0.16 * b.y + 0.10 * c.y;
      col += vec3(0.22) * smoothstep(0.62, 0.9, fbm(p * 14.0)) * smoothstep(0.55, 0.75, fbm(p * 2.0 + 4.0));
    #elif TYPE == 1                  // Venus: cloud tops
      vec3 w = vec3(fbm(p * 2.0), fbm(p * 2.0 + 5.2), fbm(p * 2.0 + 9.1)) - 0.5;
      float t = fbm(vec3(p.x * 2.0, (p.y + 0.35 * w.y + 0.2 * abs(p.x)) * 7.0, p.z * 2.0) + w * 2.0);
      col = mix(vec3(0.80, 0.52, 0.24), vec3(0.99, 0.90, 0.66), smoothstep(0.28, 0.70, t));
      col = mix(col, vec3(1.0, 0.96, 0.84), smoothstep(0.55, 0.9, fbm(p * 5.0 + w * 3.0)) * 0.6);
    #elif TYPE == 2                  // Earth
      float h = fbm(p * 5.0) - 0.5;
      float land = smoothstep(0.45, 0.55, texture(u_coast, vec2(v_uv.x + 0.5, v_uv.y)).r);
      float shelf = textureLod(u_coast, vec2(v_uv.x + 0.5, v_uv.y), 3.5).r;
      vec3 sea = mix(vec3(0.10, 0.30, 0.76), vec3(0.22, 0.52, 0.92), smoothstep(0.08, 0.35, shelf));
      vec3 ground = mix(vec3(0.16, 0.46, 0.20), vec3(0.32, 0.68, 0.24), smoothstep(-0.08, 0.14, h));
      float dry = smoothstep(0.10, 0.02, abs(al - 0.25) - 0.06 + h * 0.25);      // the desert belts
      ground = mix(ground, vec3(0.84, 0.64, 0.38), dry);
      ground = mix(ground, vec3(0.48, 0.52, 0.34), smoothstep(0.64, 0.74, al));
      col = mix(sea, ground, land);
      float cold = lat < 0.0 ? 0.74 : 0.80;
      col = mix(col, vec3(0.93, 0.97, 1.0), smoothstep(cold, cold + 0.02, al + 0.12 * h));
      alpha = 1.0;
    #elif TYPE == 3                  // Moon
      float n = fbm(p * 5.0);
      col = vec3(0.58, 0.57, 0.56) * (0.8 + 0.4 * n);
      float maria = smoothstep(0.52, 0.60, fbm(p * 1.6 + 8.0)) * smoothstep(-0.2, 0.5, p.z + 0.4 * p.x);
      col = mix(col, vec3(0.24, 0.24, 0.27) * (0.9 + 0.25 * n), maria);
      vec3 a = craters(p, 3.5, 0.55), b = craters(p + 2.0, 10.0, 0.7), c = craters(p + 4.0, 24.0, 0.8);
      col *= 1.0 - 0.16 * a.x - 0.14 * b.x - 0.10 * c.x;
      col += 0.16 * a.y + 0.14 * b.y + 0.09 * c.y;
      vec3 t = normalize(vec3(0.25, -0.65, 0.72));          // bright young crater with rays
      vec3 d = p - t;
      float ang = atan(d.y, d.x), r = length(d);
      float ray = pow(noise(vec3(ang * 14.0, 1.0, 2.0)), 5.0) * exp(-r * 1.8) * smoothstep(0.08, 0.2, r);
      col += vec3(0.7) * ray + vec3(0.35) * smoothstep(0.09, 0.05, r);
    #elif TYPE == 4                  // Mars
      float n = fbm(p * 4.0);
      col = mix(vec3(0.62, 0.27, 0.12), vec3(0.85, 0.48, 0.24), smoothstep(0.3, 0.7, n));
      col = mix(col, vec3(0.33, 0.17, 0.12), smoothstep(0.52, 0.64, fbm(p * 2.4 + 21.0)) * 0.85);
      vec3 a = craters(p, 7.0, 0.35), b = craters(p + 5.0, 19.0, 0.45);
      col *= 1.0 - 0.15 * a.x - 0.10 * b.x;
      col += 0.10 * a.y + 0.06 * b.y;
      float dx = lat + 0.14 + 0.16 * (fbm(p * 5.0) - 0.5) + 0.04 * (noise(p * 24.0) - 0.5);
      float canyon = exp(-dx * dx * 900.0) * smoothstep(0.1, 0.5, p.z) * smoothstep(0.9, 0.6, abs(p.x));
      col = mix(col, vec3(0.24, 0.09, 0.06), canyon);
      float cap = smoothstep(0.80, 0.84, al + 0.12 * (fbm(p * 9.0) - 0.5));
      col = mix(col, vec3(0.97, 0.94, 0.92), cap);
    #elif TYPE == 5                  // Jupiter
      vec3 w = vec3(fbm(p * vec3(3.0, 9.0, 3.0)), fbm(p * vec3(3.0, 9.0, 3.0) + 4.0), fbm(p * vec3(3.0, 9.0, 3.0) + 8.0)) - 0.5;
      float y = p.y + 0.075 * w.x + 0.025 * (fbm(p * 20.0 + w * 4.0) - 0.5);
      col = bands(y * 2.6 + 0.35 * noise(vec3(y * 9.0, 0.0, 0.0)), vec3(0.93, 0.86, 0.74), vec3(0.72, 0.48, 0.30), vec3(0.96, 0.92, 0.84), vec3(0.62, 0.42, 0.31));
      col *= 0.86 + 0.28 * fbm(vec3(p.x * 6.0, y * 40.0, p.z * 6.0) + w * 5.0);
      col = mix(col, vec3(0.55, 0.47, 0.44), smoothstep(0.68, 0.95, al));
      float slon = atan(sin(lon - 0.4), cos(lon - 0.4));      // the Great Red Spot
      vec2 s = vec2(slon * cos(lat) / 0.27, (lat + 0.38) / 0.14);
      float r = length(s);
      float swirl = fbm(vec3(cos(atan(s.y, s.x) - r * 5.0) * 2.0, sin(atan(s.y, s.x) - r * 5.0) * 2.0, r * 5.0));
      col = mix(col, vec3(0.98, 0.92, 0.82), exp(-pow((r - 1.25) * 4.0, 2.0)) * 0.7);
      col = mix(col, mix(vec3(0.74, 0.27, 0.13), vec3(0.92, 0.52, 0.30), swirl), smoothstep(1.15, 0.8, r));
    #elif TYPE == 6                  // Saturn
      float w = fbm(p * vec3(3.0, 10.0, 3.0)) - 0.5;
      float y = p.y + 0.03 * w;
      col = bands(y * 2.9, vec3(0.93, 0.82, 0.57), vec3(0.80, 0.65, 0.43), vec3(0.96, 0.89, 0.68), vec3(0.84, 0.71, 0.48));
      col *= 0.93 + 0.14 * fbm(vec3(p.x * 4.0, y * 34.0, p.z * 4.0));
      float ang = atan(p.z, p.x);
      float hexr = length(p.xz) * cos(mod(ang, 1.0472) - 0.5236);
      col = mix(col, vec3(0.50, 0.56, 0.58), step(0.0, p.y) * smoothstep(0.34, 0.31, hexr));
      col = mix(col, vec3(0.72, 0.60, 0.42), smoothstep(0.75, 0.95, al));
    #elif TYPE == 7                  // Uranus
      float y = p.y + 0.02 * (fbm(p * 5.0) - 0.5);
      col = mix(vec3(0.55, 0.82, 0.85), vec3(0.70, 0.91, 0.91), 0.5 + 0.5 * sin(y * 16.0) * 0.5);
      col = mix(col, vec3(0.86, 0.97, 0.96), smoothstep(0.5, 0.85, y));
      col *= 0.96 + 0.08 * fbm(p * vec3(2.0, 14.0, 2.0));
    #elif TYPE == 8                  // Neptune
      vec3 w = vec3(fbm(p * 3.0), fbm(p * 3.0 + 6.0), fbm(p * 3.0 + 13.0)) - 0.5;
      float y = p.y + 0.06 * w.y;
      col = mix(vec3(0.09, 0.23, 0.70), vec3(0.24, 0.47, 0.93), 0.5 + 0.5 * sin(y * 11.0 + 1.0));
      col *= 0.9 + 0.2 * fbm(p * vec3(3.0, 16.0, 3.0) + w * 3.0);
      float slon = atan(sin(lon - 5.6), cos(lon - 5.6));
      float r = length(vec2(slon * cos(lat) / 0.30, (lat + 0.33) / 0.15));
      col = mix(col, vec3(0.04, 0.09, 0.36), smoothstep(1.2, 0.6, r));
      float streak = smoothstep(0.58, 0.78, fbm(vec3(p.x * 3.0, y * 24.0, p.z * 3.0) + w * 4.0));
      col = mix(col, vec3(0.86, 0.93, 1.0), streak * smoothstep(0.6, 0.35, abs(abs(lat) - 0.5)) * 0.8);
    #else                                   // Earth's clouds
      vec3 w = vec3(fbm(p * 2.5), fbm(p * 2.5 + 14.0), fbm(p * 2.5 + 27.0)) - 0.5;
      float c = fbm(vec3(p.x, p.y * 2.2, p.z) * 2.6 + w * 3.2);
      c = smoothstep(0.47, 0.72, c + 0.06 * sin(lat * 9.0));
      col = vec3(1.0);
      alpha = c;
      o = vec4(col, alpha);
      return;
    #endif
    o = vec4(clamp(col, 0.0, 1.0), alpha);
  }`;

  // molten rock in five solid colors; white is kept for the blast itself
  const LAVA = `
  vec3 lava(float T) {
    if (T < 1500.0) return vec3(0.353, 0.063, 0.086);
    if (T < 2600.0) return vec3(0.66, 0.122, 0.102);
    if (T < 4600.0) return vec3(0.91, 0.251, 0.165);
    if (T < 8000.0) return vec3(1.0, 0.506, 0.149);
    if (T < 15000.0) return vec3(1.0, 0.761, 0.227);
    return vec3(1.0, 0.933, 0.541);
  }`;

  const PLANET_VS = `#version 300 es
  layout(location=0) in vec2 a_pos;
  layout(location=1) in vec2 a_uv;
  layout(location=2) in vec2 a_n;
  layout(location=3) in vec2 a_temp;
  ${CAMERA}
  out vec2 v_uv, v_n, v_world; out float v_temp, v_sear;
  void main() { v_uv = a_uv; v_n = a_n; v_temp = a_temp.x; v_sear = a_temp.y; v_world = a_pos; gl_Position = project(a_pos); }`;

  const PLANET_FS = `#version 300 es
  precision highp float;
  in vec2 v_uv, v_n, v_world; in float v_temp, v_sear;
  out vec4 o;
  uniform sampler2D u_tex, u_cloud, u_noise;
  uniform mat3 u_tilt;
  uniform float u_spin, u_lod, u_time, u_R, u_atm, u_px, u_fade;
  uniform vec3 u_atmColor, u_light;
  uniform int u_kind;          // 0 rocky, 1 gas or ice giant
  uniform int u_earth, u_bump;
  uniform vec4 u_lights[4];    // x, y, radius, intensity
  uniform vec3 u_lightCol[4];
  uniform vec4 u_scars[8];     // u, v, age, size
  uniform int u_nScars;
  uniform float u_scorch;       // how seared
  ${LAVA}
  vec2 lonlat(vec3 q, float spin) {
    return vec2(fract((atan(q.x, q.z) + spin) / 6.2831853), asin(clamp(q.y, -1.0, 1.0)) / 3.14159265 + 0.5);
  }
  void main() {
    float r = length(v_uv);
    float aa = max(u_px, 0.004);
    float cover = 1.0 - smoothstep(1.0 - aa, 1.0 + aa * 0.5, r);
    if (cover <= 0.0) discard;

    vec2 uv = v_uv;
    float dark = 0.0; vec3 scarGlow = vec3(0.0); float ripple = 0.0;
    for (int i = 0; i < 8; i++) {
      if (i >= u_nScars) break;
      vec4 s = u_scars[i];
      vec2 d = uv - s.xy; float dl = length(d) + 1e-4, age = s.z;
      float ring = s.w * 0.6 + age * 0.16;
      float wave = exp(-abs(dl - ring) * 16.0) * max(0.0, 1.0 - age / 7.0);
      if (u_kind == 1) {
        uv += d / dl * sin((dl - ring) * 55.0) * 0.025 * wave;
        ripple += exp(-pow((dl - ring) * 42.0, 2.0)) * max(0.0, 1.0 - age / 6.0);
      }
      float jag = texture(u_noise, uv * 0.55 + float(i) * 0.13).r - 0.5;
      dark = max(dark, smoothstep(s.w, s.w * 0.3, dl + jag * s.w * 0.8) * max(0.0, 1.0 - age / 45.0));
      scarGlow += vec3(2.6, 1.1, 0.3) * exp(-age * 0.7) * smoothstep(s.w * 0.8, 0.0, dl);
      if (u_kind == 0) scarGlow += vec3(1.4, 0.5, 0.15) * exp(-pow((dl - s.w) * 30.0, 2.0)) * exp(-age * 0.25);
    }

    float z = sqrt(max(0.0, 1.0 - min(1.0, dot(uv, uv))));
    vec3 q = u_tilt * vec3(uv.x, -uv.y, z);
    vec2 t = lonlat(q, u_spin);
    vec4 tex = textureLod(u_tex, t, u_lod);
    vec3 albedo = tex.rgb;

    float nr = min(0.999, length(v_n));
    vec3 n = vec3(v_n.x, -v_n.y, sqrt(1.0 - nr * nr));
    if (u_bump == 1) {           // fake relief from brightness, so craters catch the light
      vec2 e = vec2(1.6 / 1024.0, 0.0);
      float h0 = dot(albedo, vec3(0.333));
      float hx = dot(textureLod(u_tex, t + e.xy, u_lod).rgb, vec3(0.333)) - h0;
      float hy = dot(textureLod(u_tex, t + e.yx, u_lod).rgb, vec3(0.333)) - h0;
      n = normalize(n + vec3(-hx, -hy, 0.0) * 2.2);
    }
    n = normalize(n);
    float ndl = dot(n, u_light);
    float diff = max(0.0, ndl);
    float day = smoothstep(-0.12, 0.28, ndl);

    if (u_earth == 1) {          // a few solid white cloud banks
      float cloud = step(0.62, textureLod(u_cloud, lonlat(q, u_spin * 1.25 + 0.6), u_lod).a);
      albedo = mix(albedo, vec3(0.95, 0.98, 1.0), cloud);
    }
    // seared rock: oceans boil off and bare dark crust spreads from the wound
    bool ember = false;
    if (u_kind == 0) {
      float s = u_scorch * 1.15 + v_sear - texture(u_noise, q.xy * 0.42 + q.z * 0.19).g;
      if (s > 0.0) {
        albedo = vec3(0.50, 0.37, 0.31) * (dot(tex.rgb, vec3(0.3, 0.59, 0.11)) > 0.33 ? 1.0 : 0.66);
        ember = s > 0.25 && abs(texture(u_noise, q.xy * 0.8 + q.z * 0.37 + 0.5).r * 2.0 - 1.0) < 0.06;
      }
    }
    // light falls in flat steps, with the night side kept readable
    float step3 = ndl < -0.10 ? 0.20 : ndl < 0.22 ? 0.52 : ndl < 0.62 ? 0.88 : 1.10;
    vec3 col = albedo * step3 + vec3(0.02, 0.03, 0.09) * (1.1 - step3);
    if (ember) col = lava(2000.0);
    // glow from nearby explosions
    for (int i = 0; i < 4; i++) {
      vec4 L = u_lights[i];
      if (L.w <= 0.001) continue;
      vec2 d = L.xy - v_world; float dist = length(d);
      vec3 dir = normalize(vec3(d.x, -d.y, u_R * 0.5 + 0.2));
      float fall = 1.0 / (1.0 + pow(dist / L.z, 2.0));
      col += (albedo * 0.8 + 0.06) * u_lightCol[i] * min(L.w, 1.0) * 0.30 * fall * max(0.0, dot(n, dir) + 0.25);
    }

    // a clean edge: lit air on the day side, dark on the night side
    float edge = smoothstep(1.0 - u_px * 1.9, 1.0 - u_px * 1.1, length(v_uv));
    col = mix(col, ndl > 0.12 ? mix(albedo * 1.25, u_atmColor * 1.1, step(0.02, u_atm)) : albedo * 0.10, edge);
    col = mix(col, col * vec3(0.22, 0.15, 0.13), dark);
    col += ripple * vec3(0.75, 0.55, 0.38);

    // melting: cracks open first, then the whole surface glows
    float T = v_temp;
    if (T > 750.0) {
      float n1 = texture(u_noise, q.xy * 0.55 + q.z * 0.23).r;
      float n2 = texture(u_noise, q.yz * 1.25 + q.x * 0.13 + vec2(u_time * 0.006, 0.0)).g;
      float n3 = texture(u_noise, q.zx * 2.9).b;
      float v = n1 * 0.55 + n2 * 0.3 + n3 * 0.15;
      float ridge = 1.0 - abs(v * 2.0 - 1.0);
      float molten = smoothstep(750.0, 5500.0, T);
      float crack = smoothstep(1.0 - 0.75 * molten, 1.04 - 0.45 * molten, ridge);
      float all = smoothstep(3500.0, 12000.0, T);
      if (u_kind == 1) { crack = smoothstep(0.2, 1.0, v) * 0.7; all *= 0.8; }
      col *= 1.0 - 0.72 * molten * (1.0 - crack);
      float swirl = smoothstep(0.28, 0.75, v);
      float heat = max(crack * molten, all * (0.25 + 0.75 * swirl));
      col = mix(col, lava(T * (0.35 + 0.65 * heat)), smoothstep(0.12, 0.3, heat));
    }
    col += min(scarGlow, vec3(0.9, 0.5, 0.15));

    float a = cover * u_fade;
    o = vec4(col * a, a);
  }`;

  const HALO_VS = `#version 300 es
  uniform vec2 u_center; uniform float u_size;
  ${CAMERA}
  out vec2 v_p;
  void main() {
    vec2 c = vec2((gl_VertexID & 1) * 2 - 1, (gl_VertexID >> 1) * 2 - 1);
    v_p = c * u_size;
    gl_Position = project(u_center + c * u_size);
  }`;

  const HALO_FS = `#version 300 es
  precision highp float;
  in vec2 v_p; out vec4 o;
  uniform float u_R, u_th, u_power; uniform vec3 u_color, u_light;
  void main() {
    float r = length(v_p) / u_R;
    if (r < 0.9) discard;
    vec2 dir = normalize(v_p);
    float lit = smoothstep(-0.7, 0.85, dot(vec2(dir.x, -dir.y), normalize(u_light.xy)));
    if (r < 1.0 || r > 1.0 + u_th * (0.35 + 0.65 * lit)) discard;
    o = vec4(u_color * 0.55, 1.0) * min(1.0, u_power * (0.25 + 0.5 * lit));
  }`;

  const GRAIN_VS = `#version 300 es
  layout(location=0) in vec4 a_a;   // x, y, radius, seed
  layout(location=1) in vec4 a_b;   // r, g, b, temperature
  layout(location=2) in float a_kind;
  ${CAMERA}
  out vec2 v_c; out vec4 v_b; out float v_seed, v_kind;
  void main() {
    vec2 c = vec2((gl_VertexID & 1) * 2 - 1, (gl_VertexID >> 1) * 2 - 1);
    v_c = c * 1.25; v_b = a_b; v_seed = a_a.w; v_kind = a_kind;
    gl_Position = project(a_a.xy + c * a_a.z * 1.25);
  }`;

  const GRAIN_FS = `#version 300 es
  precision highp float;
  in vec2 v_c; in vec4 v_b; in float v_seed, v_kind;
  out vec4 o;
  uniform sampler2D u_noise; uniform vec3 u_light;
  ${LAVA}
  void main() {
    float r = length(v_c);
    float T = v_b.a;
    if (v_kind > 0.5) {                     // gas: soft puff
      float n = texture(u_noise, v_c * 0.16 + v_seed).r;
      if (r + (n - 0.5) * 0.8 > 0.8) discard;
      float a = 0.8;
      vec3 c = v_b.rgb * (0.65 + 0.5 * max(0.0, dot(vec2(v_c.x, -v_c.y), u_light.xy)) + 0.3 * n);
      if (T > 1500.0) c = mix(c, lava(T), 0.55);
      o = vec4(c * a, a);
      return;
    }
    float ang = atan(v_c.y, v_c.x);
    float edge = 0.82 + 0.36 * texture(u_noise, vec2(ang * 0.16 + v_seed, v_seed * 3.7)).r;
    if (r > edge) discard;
    vec2 c = v_c / edge;
    vec3 n = normalize(vec3(c.x, -c.y, sqrt(max(0.0, 1.0 - dot(c, c))) + 0.15));
    float rough = texture(u_noise, v_c * 0.2 + v_seed * 5.0).g;
    float lit = dot(n, u_light);
    vec3 col = v_b.rgb * (0.75 + 0.5 * rough) * (lit < 0.1 ? 0.4 : lit < 0.6 ? 0.8 : 1.15);
    if (T > 1100.0) col = lava(T * (0.55 + 0.9 * rough));
    o = vec4(col, 1.0);
  }`;

  const SPRITE_VS = `#version 300 es
  layout(location=0) in vec4 a_a;   // center x,y, axis x,y
  layout(location=1) in vec4 a_col;
  layout(location=2) in vec2 a_w;   // half width, shape
  ${CAMERA}
  out vec2 v_c; out vec4 v_col; out float v_shape;
  void main() {
    vec2 c = vec2((gl_VertexID & 1) * 2 - 1, (gl_VertexID >> 1) * 2 - 1);
    vec2 axis = a_a.zw;
    float len = length(axis);
    vec2 dir = len > 1e-5 ? axis / len : vec2(1.0, 0.0);
    if (len <= 1e-5) axis = dir * a_w.x;
    vec2 w = a_a.xy + axis * c.x + vec2(-dir.y, dir.x) * a_w.x * c.y;
    v_c = c; v_col = a_col; v_shape = a_w.y;
    gl_Position = project(w);
  }`;

  const SPRITE_FS = `#version 300 es
  precision highp float;
  in vec2 v_c; in vec4 v_col; in float v_shape;
  out vec4 o;
  uniform sampler2D u_noise; uniform float u_time;
  void main() {
    float r = length(v_c), a = 0.0;
    vec3 col = v_col.rgb;
    if (v_shape < 0.5) {                                                         // ragged puff
      float n = texture(u_noise, v_c * 0.22 + v_col.rg * 3.1 + floor(u_time * 8.0) * 0.07).r;
      a = step(r + (n - 0.5) * 0.9, 0.52) * 0.8;
    }
    else if (v_shape < 1.5) a = step(abs(r - 0.86), fwidth(r) * 0.9) * step(0.3, v_col.a) / max(v_col.a, 0.01);   // shock ring
    else if (v_shape < 2.5) a = (1.0 - v_c.y * v_c.y) * smoothstep(-1.0, 0.7, v_c.x) * smoothstep(1.0, 0.75, v_c.x);   // streak
    else if (v_shape < 3.5) {                                                    // plasma beam
      float n = texture(u_noise, vec2(v_c.x * 2.0 - u_time * 1.7, v_c.y * 0.3)).r;
      a = exp(-v_c.y * v_c.y * 40.0) + exp(-v_c.y * v_c.y * 5.0) * (0.25 + 0.7 * n);
      col = mix(col, vec3(1.0), exp(-v_c.y * v_c.y * 60.0));
    }
    else if (v_shape < 4.5) a = smoothstep(1.0, 0.45, r);                        // ice grain
    else if (v_shape < 5.5) {                                                    // accretion disk
      float ang = atan(v_c.y, v_c.x);
      float n = texture(u_noise, vec2(ang * 0.5 / 3.14159 * 2.0 + r * 1.3 - u_time * 0.35, r * 1.7)).r;
      a = smoothstep(0.24, 0.34, r) * smoothstep(1.0, 0.35, r) * (0.25 + 1.5 * n * n);
      col = mix(col, vec3(1.0, 0.95, 0.85), smoothstep(0.55, 0.3, r));
      a += exp(-pow((r - 0.3) * 40.0, 2.0)) * 1.6;
    }
    else { a = smoothstep(1.0, 0.9, r); }                                        // solid disc
    if (v_shape > 6.5) {                                                         // jagged blast
      float seed = floor(v_shape) - 7.0, age = v_col.a, ang = atan(v_c.y, v_c.x);
      float spikes = 11.0 + mod(seed, 4.0);
      float tooth = abs(fract(ang / 6.2831853 * spikes + seed * 0.37) - 0.5) * 2.0;
      float reach = 0.45 + 0.55 * texture(u_noise, vec2(floor(ang / 6.2831853 * spikes + seed * 0.37) * 0.17, seed * 0.13)).r;
      float R = mix(0.42, 1.0, tooth * tooth * reach);
      float hole = smoothstep(0.30, 1.0, age) * 1.05;
      if (r > R || r < hole * R) discard;
      float k = r / R + age * 0.75;
      o = vec4(k < 0.50 ? vec3(1.0) : k < 0.72 ? vec3(1.0, 0.933, 0.541) : k < 0.95 ? vec3(1.0, 0.761, 0.227) : k < 1.25 ? vec3(1.0, 0.506, 0.149) : vec3(0.91, 0.251, 0.165), 1.0);
      return;
    }
    a = max(a, 0.0) * v_col.a;
    o = vec4(col * a, a);
  }`;

  const LINE_VS = `#version 300 es
  layout(location=0) in vec2 a_pos;
  ${CAMERA}
  void main() { gl_Position = project(a_pos); }`;
  const LINE_FS = `#version 300 es
  precision mediump float;
  uniform vec4 u_color; out vec4 o;
  void main() { o = vec4(u_color.rgb * u_color.a, u_color.a); }`;

  const BG_FS = `#version 300 es
  precision highp float;
  in vec2 v_uv; out vec4 o;
  uniform sampler2D u_noise;
  uniform vec2 u_res, u_cam; uniform float u_time, u_crimson, u_cell;
  uniform vec3 u_base;
  vec3 stars(vec2 px, float cell, float par, float bright) {
    vec2 q = (px + u_cam * par) / cell, i = floor(q), f = fract(q);
    vec4 h = texture(u_noise, (i + 0.5) / 256.0 + par * 0.013);
    vec4 k = texture(u_noise, (i.yx + 91.5) / 256.0);
    if (k.r > 0.55) return vec3(0.0);
    float d = length((f - (0.15 + 0.7 * h.xy)) * cell);
    float size = 0.45 + 1.5 * h.z * h.z * h.z;
    float tw = 0.75 + 0.25 * sin(u_time * (0.6 + 2.0 * k.g) + k.b * 40.0);
    vec3 tint = k.a < 0.25 ? vec3(0.72, 0.85, 1.0) : (k.a > 0.8 ? vec3(1.0, 0.85, 0.65) : vec3(1.0));
    float core = smoothstep(size, 0.0, d);
    float glow = h.z > 0.93 ? exp(-d * 0.45) * 0.35 : 0.0;
    return tint * (core + glow) * bright * tw * (0.35 + h.w);
  }
  void main() {
    vec2 px = vec2(v_uv.x, 1.0 - v_uv.y) * u_res;
    vec3 col = mix(u_base, vec3(0.13, 0.03, 0.10), u_crimson * 0.7);      // an incursion stains the sky
    col += stars(px, 26.0 * u_cell, 1.2, 0.5) + stars(px, 70.0 * u_cell, 2.4, 0.9) + stars(px, 190.0 * u_cell, 4.0, 1.4);
    o = vec4(col, 1.0);
  }`;

  const FINAL_FS = `#version 300 es
  precision highp float;
  in vec2 v_uv; out vec4 o;
  uniform sampler2D u_scene, u_lut, u_noise;
  uniform vec2 u_res; uniform float u_time, u_flash, u_glitch;
  uniform vec3 u_flashColor;
  uniform vec4 u_holes[3];     // x, y, radius px, on
  void main() {
    vec2 px = vec2(v_uv.x, 1.0 - v_uv.y) * u_res;
    vec2 off = vec2(0.0);
    float shadow = 1.0;
    for (int i = 0; i < 3; i++) {
      vec4 h = u_holes[i];
      if (h.w <= 0.0) continue;
      vec2 d = px - h.xy; float l = length(d) + 1e-3;
      off -= d / l * min(l * 0.9, h.z * h.z * 2.4 / l) * smoothstep(h.z * 9.0, h.z * 2.0, l);   // light bends round the hole
      shadow *= smoothstep(h.z * 0.72, h.z * 0.95, l);
    }
    if (u_glitch > 0.001) {
      float row = floor(px.y / (6.0 + 20.0 * u_glitch));
      float n = texture(u_noise, vec2(row * 0.037, floor(u_time * 18.0) * 0.071)).r;
      off.x += (n - 0.5) * step(0.62, n) * 44.0 * u_glitch;      // a small slip: big ones cut planets in half and seem to move them
    }
    vec2 uv = v_uv + vec2(off.x, -off.y) / u_res;
    vec3 col = texture(u_scene, uv).rgb;
    if (u_glitch > 0.001) col = vec3(texture(u_scene, uv + vec2(0.012 * u_glitch, 0.0)).r, col.g, texture(u_scene, uv - vec2(0.012 * u_glitch, 0.0)).b);
    col *= shadow;
    col += u_flashColor * u_flash;
    if (u_glitch > 0.001) {
      float s = texture(u_noise, px / 97.0 + fract(u_time * 31.0)).b;
      col = mix(col, vec3(s), u_glitch * 0.4);
      col *= 1.0 - u_glitch * 0.35 * step(0.5, fract(px.y / 4.0));
    }
    // snap to the palette, with a light dither where two colors meet
    ivec2 c = ivec2(gl_FragCoord.xy);
    int bayer[16] = int[16](0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5);
    col = clamp(col + (float(bayer[(c.y & 3) * 4 + (c.x & 3)]) / 15.0 - 0.5) * 0.085 * smoothstep(0.16, 0.45, max(col.r, max(col.g, col.b))), 0.0, 1.0);
    ivec3 q = ivec3(col * 31.0 + 0.5);
    col = texelFetch(u_lut, ivec2(q.r + q.b * 32, q.g), 0).rgb;
    o = vec4(col, 1.0);
  }`;

  /* ------------------------------------------------------------------ renderer */

  function create(canvas, overlay, options = {}) {
    const pixel = options.pixel || 2;       // CSS pixels per screen pixel
    const gl = canvas.getContext('webgl2', { antialias: false, alpha: false, premultipliedAlpha: true, preserveDrawingBuffer: !!options.preserve, powerPreference: 'high-performance' });
    if (!gl) return null;
    const ctx = overlay.getContext('2d', { willReadFrequently: true });
    const H = createContext(gl);

    const P = {
      bg: H.program(FULL_VS, BG_FS),
      planet: H.program(PLANET_VS, PLANET_FS), halo: H.program(HALO_VS, HALO_FS),
      grain: H.program(GRAIN_VS, GRAIN_FS), sprite: H.program(SPRITE_VS, SPRITE_FS),
      line: H.program(LINE_VS, LINE_FS), final: H.program(FULL_VS, FINAL_FS)
    };

    const { noiseTex, smoothTex } = noiseTextures(gl, H);

    const texture = (unpack, filter) => {
      const t = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, t); unpack();
      if (filter) gl.generateMipmap(gl.TEXTURE_2D);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter ? gl.LINEAR_MIPMAP_LINEAR : gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter ? gl.LINEAR : gl.NEAREST);
      return t;
    };
    const coastTex = texture(() => gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, Lab.maps.earthMask(1024)), true);
    const lutTex = texture(() => {          // blue slices laid side by side
      snap(0, 0, 0);
      const flat = new Uint8Array(cube.length);
      for (let b = 0; b < LUT; b++) for (let g = 0; g < LUT; g++) flat.set(cube.subarray((b * LUT + g) * LUT * 4, (b * LUT + g + 1) * LUT * 4), (g * LUT + b) * LUT * 4);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, LUT * LUT, LUT, 0, gl.RGBA, gl.UNSIGNED_BYTE, flat);
    }, false);

    const emptyVAO = gl.createVertexArray();
    const grains = H.stream([4, 4, 1], true);
    const sprites = H.stream([4, 4, 2], true);
    const lines = H.stream([2], false);
    const mesh = H.stream([2, 2, 2, 2], false);
    const indexBuf = gl.createBuffer();
    gl.bindVertexArray(mesh.vao);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, indexBuf);
    gl.bindVertexArray(null);

    const grainData = new Float32Array(Lab.sim.MAX * 9);
    const { packed, ground, meshData, indexData, used, damaged, fluidIn, isFluid, sortMatter, buildMesh, buildFluids, fluidMesh, ballMesh, scorch, axes, turnWorlds, cloudScars } = Lab.gl.createGeometry();
    let spriteData = new Float32Array(10 * 6000);

    /* planet surfaces */
    const texW = options.texW || 1024, texH = texW / 2;
    const surfaces = H.painter({
      w: texW, h: texH,
      make: key => H.program(FULL_VS, GEN_FS(key === 'clouds' ? 9 : BODY_ORDER.indexOf(key))),
      setup(prog, key) { if (key === 'earth') { gl.activeTexture(gl.TEXTURE6); gl.bindTexture(gl.TEXTURE_2D, coastTex); gl.uniform1i(prog.u.u_coast, 6); } },
      blank: key => key === 'clouds' ? [0, 0, 0, 0] : [...BODIES[key].color, 0],
      done: key => options.onPainted && options.onPainted(key === 'clouds' ? 'earth' : key)
    });
    const surface = type => surfaces.get(type), clouds = () => surfaces.get('clouds');
    let ready = false, rest = 0;
    // called once per frame: true when there is something to draw with
    function advance(idle) {
      if (gl.isContextLost()) return false;
      if (!ready) {
        if (!H.settleAll(P)) return false;
        ready = true;
        surfaces.request('earth'); surfaces.request('clouds');
      }
      if (surfaces.busy || !idle) rest = 0;
      else if (++rest > 45) { const next = BODY_ORDER.find(k => !surfaces.has(k)); if (next) surfaces.request(next); }
      surfaces.pump();
      return true;
    }

    const tilts = {};
    for (const k of BODY_ORDER) tilts[k] = tiltMatrix(BODIES[k]);

    let W = 0, Hh = 0, scale = 1, sceneT = null;
    const holeU = new Float32Array(12);
    const lightU = new Float32Array(16), lightC = new Float32Array(12), scarU = new Float32Array(32);

    function resize(cssW, cssH) {
      W = cssW; Hh = cssH;
      scale = 1 / pixel;
      const pw = Math.max(2, Math.round(cssW * scale)), ph = Math.max(2, Math.round(cssH * scale));
      canvas.width = pw; canvas.height = ph;
      overlay.width = pw; overlay.height = ph;
      if (sceneT) { gl.deleteTexture(sceneT.tex); gl.deleteFramebuffer(sceneT.fb); }
      sceneT = H.target(pw, ph, false);
    }

    function setCamera(prog, view, w = W, h = Hh) {
      gl.uniform2f(prog.u.u_cam, view.cam.x, view.cam.y);
      gl.uniform1f(prog.u.u_zoom, view.cam.zoom);
      gl.uniform2f(prog.u.u_res, w, h);
      gl.uniform2f(prog.u.u_shake, view.shakeX || 0, view.shakeY || 0);
    }
    const bind = (unit, tex) => { gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, tex); };

    /* sprite batching */
    let spriteN = 0;
    function sprite(x, y, ax, ay, w, shape, r, g, b, a) {
      if (spriteN * 10 + 10 > spriteData.length) {
        const bigger = new Float32Array(spriteData.length * 2);
        bigger.set(spriteData); spriteData = bigger;
      }
      const k = spriteN * 10;
      spriteData[k] = x; spriteData[k + 1] = y; spriteData[k + 2] = ax; spriteData[k + 3] = ay;
      spriteData[k + 4] = r; spriteData[k + 5] = g; spriteData[k + 6] = b; spriteData[k + 7] = a;
      spriteData[k + 8] = w; spriteData[k + 9] = shape;
      spriteN++;
    }
    function flushSprites(view, additive, w, h) {
      if (!spriteN) return;
      gl.useProgram(P.sprite.p);
      setCamera(P.sprite, view, w, h);
      gl.uniform1f(P.sprite.u.u_time, view.time);
      bind(0, smoothTex); gl.uniform1i(P.sprite.u.u_noise, 0);
      gl.blendFunc(gl.ONE, additive ? gl.ONE : gl.ONE_MINUS_SRC_ALPHA);
      gl.bindVertexArray(sprites.vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, sprites.buf);
      gl.bufferData(gl.ARRAY_BUFFER, spriteData.subarray(0, spriteN * 10), gl.STREAM_DRAW);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, spriteN);
      spriteN = 0;
    }

    function drawPlanetProgram(view, w, h) {
      gl.useProgram(P.planet.p);
      setCamera(P.planet, view, w, h);
      gl.uniform1f(P.planet.u.u_time, view.time);
      gl.uniform3fv(P.planet.u.u_light, LIGHT);
      gl.uniform1i(P.planet.u.u_tex, 0);
      gl.uniform1i(P.planet.u.u_cloud, 1);
      gl.uniform1i(P.planet.u.u_noise, 2);
      bind(2, smoothTex);
      gl.uniform4fv(P.planet.u.u_lights, lightU);
      gl.uniform3fv(P.planet.u.u_lightCol, lightC);
    }

    function planetUniforms(type, R, atm, spin, pxRadius, scars, time, fade, sear = 0, face = tilts[type]) {
      const def = BODIES[type];
      bind(1, clouds());
      bind(0, surface(type));
      const u = P.planet.u;
      gl.uniformMatrix3fv(u.u_tilt, false, face);
      gl.uniform1f(u.u_spin, spin);
      gl.uniform1f(u.u_lod, Math.max(0, Math.log2(texH / Math.max(8, pxRadius * scale * 2.4))));
      gl.uniform1f(u.u_R, R);
      gl.uniform1f(u.u_px, 1.2 / Math.max(4, pxRadius * scale));
      gl.uniform1f(u.u_fade, fade);
      gl.uniform1f(u.u_atm, def.atmosphere ? def.atmosphere.density * atm : 0);
      gl.uniform3fv(u.u_atmColor, hexRgb(def.atmosphere ? def.atmosphere.color : [0, 0, 0]));
      gl.uniform1i(u.u_kind, def.kind === 'rocky' ? 0 : 1);
      gl.uniform1i(u.u_earth, type === 'earth' ? 1 : 0);
      gl.uniform1i(u.u_bump, def.kind === 'rocky' && type !== 'venus' && type !== 'earth' ? 1 : 0);
      gl.uniform1f(u.u_scorch, sear);
      let n = 0;
      if (scars) for (const sc of scars) {
        scarU[n * 4] = sc.u; scarU[n * 4 + 1] = sc.v; scarU[n * 4 + 2] = time - sc.t; scarU[n * 4 + 3] = sc.size;
        if (++n === 8) break;
      }
      gl.uniform1i(u.u_nScars, n);
      gl.uniform4fv(u.u_scars, scarU);
    }

    function halo(view, x, y, R, th, color, power, w, h) {
      if (power <= 0.01) return;
      gl.useProgram(P.halo.p);
      setCamera(P.halo, view, w, h);
      const u = P.halo.u;
      gl.uniform2f(u.u_center, x, y);
      gl.uniform1f(u.u_size, R * (1 + th * 2));
      gl.uniform1f(u.u_R, R);
      gl.uniform1f(u.u_th, th);
      gl.uniform1f(u.u_power, power);
      gl.uniform3fv(u.u_color, color);
      gl.uniform3fv(u.u_light, LIGHT);
      gl.bindVertexArray(emptyVAO);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }

    const surfaceColor = {};
    for (const k of BODY_ORDER) surfaceColor[k] = hexRgb(BODIES[k].color).map(c => c * 0.9);
    surfaceColor.earth = hexRgb([150, 128, 108]);          // broken crust, not blue sea
    const matColor = MATERIALS.map(m => hexRgb(m.color));
    matColor[0] = hexRgb([139, 144, 153]); matColor[1] = hexRgb([148, 112, 90]);      // cold iron and mantle rock

    const CRUST = [[150, 104, 74], [122, 82, 60], [200, 56, 34], [66, 42, 36]].map(hexRgb);

    /* ---------- one frame ---------- */

    function draw(sim, view) {
      const s = sim.s, cam = view.cam, opts = view.opts;
      const zoom = cam.zoom;
      const toScreen = (x, y) => [(x - cam.x) * zoom + W / 2 + (view.shakeX || 0), (y - cam.y) * zoom + Hh / 2 + (view.shakeY || 0)];

      lightU.fill(0); lightC.fill(0);
      view.lights.slice(0, 4).forEach((l, i) => {
        lightU.set([l.x, l.y, l.r, l.i], i * 4);
        lightC.set(l.color, i * 3);
      });

      gl.bindFramebuffer(gl.FRAMEBUFFER, sceneT.fb);
      gl.viewport(0, 0, sceneT.w, sceneT.h);
      gl.disable(gl.BLEND);
      gl.useProgram(P.bg.p);
      bind(0, noiseTex); gl.uniform1i(P.bg.u.u_noise, 0);
      gl.uniform2f(P.bg.u.u_res, W, Hh);
      gl.uniform2f(P.bg.u.u_cam, cam.x, cam.y);
      gl.uniform1f(P.bg.u.u_time, view.time);
      gl.uniform1f(P.bg.u.u_crimson, view.crimson || 0);
      gl.uniform3fv(P.bg.u.u_base, options.sky || [0.008, 0.012, 0.028]);
      gl.uniform1f(P.bg.u.u_cell, pixel * 0.55);
      gl.bindVertexArray(emptyVAO);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.enable(gl.BLEND);

      if (opts.grid) drawGrid(sim, view);

      // trails
      if (opts.trails) {
        for (const b of sim.bodies) {
          const t = b.trail, n = t.length;
          const c = hexRgb(b.rgb);
          for (let i = 1; i < n; i++) {
            const a = t[i - 1], q = t[i];
            const f = i / n;
            sprite((a.x + q.x) / 2, (a.y + q.y) / 2, (q.x - a.x) * 0.62, (q.y - a.y) * 0.62, 2.4 / zoom, 2, c[0], c[1], c[2], 0.55 * f);
          }
        }
        flushSprites(view, true);
      }

      // Saturn and Uranus rings
      const ringGrains = front => { for (const g of view.fx.rings) if (g.z > 0 === front) sprite(g.x, g.y, 0, 0, Math.max(g.size * 1.6, 2 / zoom), 4, g.r, g.g, g.b, Math.min(1, g.a * 2)); };
      ringGrains(false);
      flushSprites(view, false);

      // atmospheres and heat glow, behind the worlds
      const fluids = buildFluids(sim);
      turnWorlds(sim);
      for (const g of fluids) {
        const a = g.lead.def.atmosphere;
        if (a && g.lead.atm > 0.02) halo(view, g.cx, g.cy, g.R, a.thickness, hexRgb(a.color), a.density * g.lead.atm * g.fade * 1.1);
        const hot = Math.max(0, Math.min(1, (g.mean - 700) / 3500));
        if (hot > 0.01) halo(view, g.cx, g.cy, g.R, 0.22, [1.5, 0.45, 0.1], hot * g.fade * 0.55);
      }
      for (const b of sim.bodies) {
        if (b.def.kind !== 'rocky' || b.destroyed || b.absorbed || b.intact < 0.2) continue;
        // a round glow only suits a round world: fade it as the rim is torn, squashed or stretched
        let rim = 0;
        for (let i = b.outerStart; i < b.end; i++) if (s.alive[i] && Math.abs(Math.hypot(s.px[i] - b.cx, s.py[i] - b.cy) / b.R - 1) < 0.14) rim++;
        const round = Math.max(0, Math.min(1, (rim / (b.end - b.outerStart) - 0.55) / 0.35));
        if (!round) continue;
        const a = b.def.atmosphere;
        if (a && b.atm > 0.02) halo(view, b.cx, b.cy, b.R, a.thickness, hexRgb(a.color), a.density * b.atm * (1 - scorch(b, sim.time)) * b.intact * b.intact * 1.15 * round);
        const hot = Math.max(0, Math.min(1, (b.avgTemp - 700) / 3500));
        if (hot > 0.01) halo(view, b.cx, b.cy, b.R, 0.28, [1.5, 0.45, 0.1], hot * b.intact * 0.75 * round);
      }

      // interiors and loose debris
      used.fill(0); damaged.fill(0);
      for (const b of sim.bodies) {
        if (isFluid(b)) { for (let i = b.start; i < b.end; i++) used[i] = fluidIn[i]; continue; }
        sortMatter(b);
      }
      // rock that has settled into one lump is drawn as solid ground, with only a few boulders left on it
      const crust = packed(s);
      for (const pass of [3, 0, 1, 2]) for (const { i, k } of crust) if (k === pass) { const c = CRUST[k]; sprite(s.px[i], s.py[i], 0, 0, s.rad[i] * (pass === 1 ? 1.6 : pass === 2 ? 1.5 : 2.1), 4, c[0], c[1], c[2], 1); }
      flushSprites(view, false);
      let n = 0;
      for (const b of sim.bodies) {
        const type = b.type;
        for (let i = b.start; i < b.end; i++) {
          if (!s.alive[i] || (used[i] && !damaged[i])) continue;
          if (ground[i] && s.temp[i] < 2600 && (s.temp[i] > 1500 || (i * 0.7548777) % 1 > 0.07)) continue;
          const mat = s.mat[i];
          const shallow = s.u[i] * s.u[i] + s.v[i] * s.v[i] > 0.72;
          const c = shallow && mat !== 4 ? surfaceColor[type] : (mat === 4 ? surfaceColor[type] : matColor[mat]);
          const gas = mat === 4 || mat === 5 || (s.boiled[i] && mat === 3);
          if (gas) {      // gas torn off a giant is a wisp drawn out along its path, never a lump
            const v = Math.hypot(s.vx[i], s.vy[i]) || 1, long = s.rad[i] * (1.6 + Math.min(2.4, v * 0.5)), T = s.temp[i], ice = T > 9000 ? [1, 0.86, 0.45] : T > 4500 ? [1, 0.55, 0.18] : mat === 3 ? matColor[3] : c;
            sprite(s.px[i], s.py[i], s.vx[i] / v * long, s.vy[i] / v * long, s.rad[i] * 1.5, 2, ice[0], ice[1], ice[2], 0.5);
            continue;
          }
          const k = n * 9;
          grainData[k] = s.px[i]; grainData[k + 1] = s.py[i];
          grainData[k + 2] = s.rad[i] * (gas ? 2.1 : (used[i] ? 1.15 : (s.temp[i] > 1600 ? 1.55 : 0.8 + 0.5 * ((i * 0.7548777) % 1))));
          grainData[k + 3] = (i * 0.6180339) % 1;
          grainData[k + 4] = c[0]; grainData[k + 5] = c[1]; grainData[k + 6] = c[2];
          grainData[k + 7] = s.temp[i];
          grainData[k + 8] = gas ? 1 : 0;
          n++;
        }
      }
      if (n) {
        gl.useProgram(P.grain.p);
        setCamera(P.grain, view);
        bind(0, smoothTex); gl.uniform1i(P.grain.u.u_noise, 0);
        gl.uniform3fv(P.grain.u.u_light, LIGHT);
        gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
        gl.bindVertexArray(grains.vao);
        gl.bindBuffer(gl.ARRAY_BUFFER, grains.buf);
        gl.bufferData(gl.ARRAY_BUFFER, grainData.subarray(0, n * 9), gl.STREAM_DRAW);
        gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, n);
      }
      flushSprites(view, false);

      // a world melted through but still whole is a round drop, not the hexagon its particles sit in
      for (const b of sim.bodies) if (b.def.kind === 'rocky' && !b.destroyed && !b.absorbed && b.intact > 0.95 && b.avgTemp > 4000) {
        const hot = b.avgTemp > 9000 ? [1, 0.93, 0.54] : b.avgTemp > 6000 ? [1, 0.76, 0.23] : [1, 0.5, 0.15];
        sprite(b.cx, b.cy, 0, 0, b.R, 6, hot[0], hot[1], hot[2], 1);
      }
      flushSprites(view, false);

      // surfaces (biggest first, so small worlds sit on top)
      drawPlanetProgram(view);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      used.fill(0);
      const order = sim.bodies.filter(b => !isFluid(b)).map(b => ({ b, R: b.R }))
        .concat(fluids.map(g => ({ g, b: g.lead, R: g.R }))).sort((a, c) => c.b.R - a.b.R);
      for (const item of order) {
        const b = item.b;
        const m = item.g ? fluidMesh(item.g) : buildMesh(s, b);
        if (!m.indices) continue;
        const scars = item.g ? [].concat(...item.g.members.map(x => cloudScars(x, 0))).slice(-8) : b.scars;
        const sear = item.g ? 0 : scorch(b, sim.time);
        planetUniforms(b.type, item.R, b.atm * (1 - sear), -b.spinPhase, item.R * zoom, scars, sim.time, item.g ? item.g.fade : 1, sear, axes(b));
        gl.bindVertexArray(mesh.vao);
        gl.bindBuffer(gl.ARRAY_BUFFER, mesh.buf);
        gl.bufferData(gl.ARRAY_BUFFER, meshData.subarray(0, m.verts * 8), gl.STREAM_DRAW);
        gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indexData.subarray(0, m.indices), gl.STREAM_DRAW);
        gl.drawElements(gl.TRIANGLES, m.indices, gl.UNSIGNED_SHORT, 0);
      }

      ringGrains(true);
      flushSprites(view, false);
      for (const q of view.fx.bursts) {
        const age = q.age / q.life;
        if (age <= 0 || age >= 1) continue;
        const grow = 1 - Math.pow(1 - Math.min(1, age * 3.2), 3);
        sprite(q.x, q.y, 0, 0, Math.min(q.reach * 0.5, 130 / zoom) * (0.35 + 0.65 * grow), 7 + q.seed % 8, 1, 1, 1, age);
      }
      flushSprites(view, false);
      view.fx.emit(sprite, view);
      flushSprites(view, false);
      view.fx.emitSolid(sprite, view);      // black holes sit on top
      flushSprites(view, false);

      /* ---- composite ---- */
      gl.disable(gl.BLEND);
      gl.bindVertexArray(emptyVAO);
      holeU.fill(0);
      sim.holes.slice(-3).forEach((q, i) => {
        const [x, y] = toScreen(q.x, q.y);
        holeU.set([x, y, Math.max(7, q.rc * zoom), 1], i * 4);
      });

      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.useProgram(P.final.p);
      const u = P.final.u;
      bind(0, sceneT.tex); bind(1, lutTex); bind(2, noiseTex);
      gl.uniform1i(u.u_scene, 0); gl.uniform1i(u.u_lut, 1); gl.uniform1i(u.u_noise, 2);
      gl.uniform2f(u.u_res, W, Hh);
      gl.uniform1f(u.u_time, view.time % 97);
      gl.uniform1f(u.u_flash, view.flash > 0.12 ? 0.35 : 0);
      gl.uniform3fv(u.u_flashColor, view.flashColor || [1, 0.94, 0.86]);
      gl.uniform1f(u.u_glitch, view.glitch || 0);
      gl.uniform4fv(u.u_holes, holeU);
      gl.bindVertexArray(emptyVAO);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.activeTexture(gl.TEXTURE0);

      ctx.setTransform(scale, 0, 0, scale, 0, 0);
      ctx.clearRect(0, 0, W, Hh);
    }

    // The bendy spacetime grid
    function drawGrid(sim, view) {
      const { verts, count } = Lab.gl.gridLines(sim, view.cam, W, Hh, 34);
      if (!count) return;
      gl.useProgram(P.line.p);
      setCamera(P.line, view);
      const hot = view.crimson || 0;
      gl.uniform4f(P.line.u.u_color, 0.075 + 0.34 * hot, 0.11 - 0.05 * hot, 0.322 - 0.22 * hot, 1);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.bindVertexArray(lines.vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, lines.buf);
      gl.bufferData(gl.ARRAY_BUFFER, verts, gl.STREAM_DRAW);
      gl.drawArrays(gl.LINES, 0, count);
    }

    /* A little portrait of a world, for menus and the sky view */
    const thumbs = {}, blankThumb = document.createElement('canvas');
    function thumbnail(type, size) {
      type = BODIES[type].look || type;
      const key = type + size;
      if (thumbs[key]) return thumbs[key];
      if (!ready) { surfaces.request(type); return blankThumb; }
      const final = surfaces.has(type) && (type !== 'earth' || surfaces.has('clouds'));      // a flat stand-in is not worth keeping
      const def = BODIES[type];
      const t = H.target(size, size, false);
      const R = def.ringSystem ? 0.43 : 0.8;
      const view = { cam: { x: 0, y: 0, zoom: size / 2 }, time: 0 };
      lightU.fill(0); lightC.fill(0);
      gl.bindFramebuffer(gl.FRAMEBUFFER, t.fb);
      gl.viewport(0, 0, size, size);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.enable(gl.BLEND);
      const ring = front => {
        if (!def.ringSystem) return;
        for (const [a, b, alpha, col] of def.ringSystem.bands) {
          for (let r = a; r <= b; r += 0.035) {
            const c = hexRgb(col);
            for (let i = 0; i < 90; i++) {
              const q = ringPoint(def, i / 90 * Math.PI * 2);
              if (q.z > 0 === front) sprite(q.x * r * R, q.y * r * R, 0, 0, 0.022, 4, c[0], c[1], c[2], alpha * 0.55);
            }
          }
        }
        flushSprites(view, false, size, size);
      };
      ring(false);
      if (def.atmosphere) halo(view, 0, 0, R, def.atmosphere.thickness, hexRgb(def.atmosphere.color), def.atmosphere.density, size, size);
      const { verts: v, indices: n } = ballMesh(R, def.temp);
      drawPlanetProgram(view, size, size);
      planetUniforms(type, R, 1, 0.5, size * R / 2 / scale, null, 0, 1);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.bindVertexArray(mesh.vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, mesh.buf);
      gl.bufferData(gl.ARRAY_BUFFER, meshData.subarray(0, v * 8), gl.STREAM_DRAW);
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indexData.subarray(0, n), gl.STREAM_DRAW);
      gl.drawElements(gl.TRIANGLES, n, gl.UNSIGNED_SHORT, 0);

      ring(true);

      const pix = new Uint8Array(size * size * 4);
      gl.readPixels(0, 0, size, size, gl.RGBA, gl.UNSIGNED_BYTE, pix);
      const out = document.createElement('canvas');
      out.width = out.height = size;
      const c2 = out.getContext('2d');
      const img = c2.createImageData(size, size);
      for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
        const from = ((size - 1 - y) * size + x) * 4, to = (y * size + x) * 4;
        const a = pix[from + 3];
        for (let k = 0; k < 3; k++) img.data[to + k] = a ? Math.min(255, pix[from + k] * 255 / a) : 0;
        img.data[to + 3] = a;
      }
      c2.putImageData(img, 0, 0);
      gl.deleteFramebuffer(t.fb); gl.deleteTexture(t.tex);
      if (final) thumbs[key] = out;
      return out;
    }

    return {
      gl, ctx, resize, draw, thumbnail, axes, advance, painted: type => ready && surfaces.has(BODIES[type].look || type) && (type !== 'earth' || surfaces.has('clouds')),
      get width() { return W; }, get height() { return Hh; }, get scale() { return scale; }
    };
  }

  Lab.render = { create, PALETTE, snap };
})(typeof globalThis !== 'undefined' ? globalThis : this);
