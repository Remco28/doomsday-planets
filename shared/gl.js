/* WebGL plumbing and planet geometry shared by both renderers: the phone's pixel look
 * (render.js) and the desktop's ink look (ink.js). */
(function (root) {
  'use strict';
  const Lab = root.Lab;

  const LIGHT = (() => { const v = [-0.62, 0.48, 0.62], l = Math.hypot(...v); return v.map(c => c / l); })();

  const FULL_VS = `#version 300 es
  out vec2 v_uv;
  void main() {
    vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
    v_uv = p;
    gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
  }`;

  const NOISE3 = `
  float hash(vec3 p) { p = fract(p * 0.3183099 + vec3(0.1, 0.2, 0.3)); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
  vec3 hash3(vec3 p) { return vec3(hash(p), hash(p + 19.19), hash(p + 47.77)); }
  float noise(vec3 x) {
    vec3 i = floor(x), f = fract(x);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(mix(hash(i), hash(i + vec3(1,0,0)), f.x), mix(hash(i + vec3(0,1,0)), hash(i + vec3(1,1,0)), f.x), f.y),
               mix(mix(hash(i + vec3(0,0,1)), hash(i + vec3(1,0,1)), f.x), mix(hash(i + vec3(0,1,1)), hash(i + vec3(1,1,1)), f.x), f.y), f.z);
  }
  float fbm(vec3 p) { float a = 0.5, s = 0.0; for (int i = 0; i < 6; i++) { s += a * noise(p); p = p * 2.03 + 11.7; a *= 0.5; } return s / 0.984; }
  `;

  /* For the map painters. Loop lengths come from uniforms, because compilers (Microsoft's above
   * all) otherwise write out every pass of every loop and can spend many seconds on it. */
  const MAP_NOISE = 'uniform int u_six, u_one;' + NOISE3.replace('i < 6', 'i < u_six');

  /* How far a point of a globe is from a burn mark's middle: under 1 is inside it. Measured over the curved ground,
   * so a mark narrows toward the edge of the disc. The edge is uneven like a stain, never a repeating pattern. On a
   * giant the winds draw the mark out along the cloud bands and then thin it away; on rock it stays. */
  const MARK = `
  float burnMark(vec3 p, vec4 s, mat3 tilt, int kind, sampler2D noise) {
    vec3 S = tilt * vec3(s.x, -s.y, sqrt(max(0.0, 1.0 - dot(s.xy, s.xy)))), d = tilt * p - S;
    vec3 east = normalize(vec3(S.z + 1e-4, 0.0, -S.x));
    vec2 l = vec2(dot(d, east), dot(d, cross(S, east)));
    l *= length(d) / max(1e-4, length(l)) / s.w;
    vec2 seed = vec2(S.y * 3.1, S.y * 7.7);
    if (kind == 1) l = vec2((l.x + l.y * min(0.8, s.z * 0.03)) / (1.25 + min(1.2, s.z * 0.035)), l.y * 1.4);
    float uneven = (texture(noise, l * 0.10 + seed).r - 0.5) * 1.3 + (texture(noise, l * vec2(0.22, 0.4) + seed.yx).g - 0.5) * 0.7;
    return length(l) + uneven + (kind == 1 ? s.z / 50.0 : 0.0);
  }`;

  const CAMERA = `
  uniform vec2 u_cam; uniform float u_zoom; uniform vec2 u_res; uniform vec2 u_shake;
  vec4 project(vec2 w) {
    vec2 s = (w - u_cam) * u_zoom + u_res * 0.5 + u_shake;
    return vec4(s.x / u_res.x * 2.0 - 1.0, 1.0 - s.y / u_res.y * 2.0, 0.0, 1.0);
  }`;


  /* ------------------------------------------------------------------ GL helpers */

  function createContext(gl) {
    /* Compiling can take seconds on some graphics drivers, and asking for the result too early
     * freezes the page until it is done. So start a program here, and only look at it in settle(). */
    const parallel = gl.getExtension('KHR_parallel_shader_compile');
    function program(vs, fs) {
      const p = gl.createProgram();
      const parts = [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]].map(([type, src]) => {
        const s = gl.createShader(type);
        gl.shaderSource(s, src); gl.compileShader(s); gl.attachShader(p, s);
        return s;
      });
      gl.linkProgram(p);
      return { p, u: null, parts };
    }
    // true once the program can be used
    function settle(prog) {
      if (prog.u) return true;
      const p = prog.p;
      if (gl.isContextLost() || (parallel && !gl.getProgramParameter(p, parallel.COMPLETION_STATUS_KHR))) return false;
      if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
        if (gl.isContextLost()) return false;
        throw new Error('Shader: ' + [gl.getProgramInfoLog(p), ...prog.parts.map(s => gl.getShaderInfoLog(s))].filter(Boolean).join(' '));
      }
      prog.parts.forEach(s => gl.deleteShader(s));
      prog.u = {};
      const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
      for (let i = 0; i < n; i++) {
        const name = gl.getActiveUniform(p, i).name.replace(/\[0\]$/, '');
        prog.u[name] = gl.getUniformLocation(p, name);
      }
      return true;
    }
    // for a whole set; without the parallel extension, one program per call so the page stays alive
    function settleAll(set) {
      for (const prog of Object.values(set)) {
        if (prog.u) continue;
        if (!settle(prog) || !parallel) return false;
      }
      return true;
    }

    /* Paints planet maps in the background: one small program per world, then one strip of the
     * map per frame, so no single job is long enough to stall the graphics chip.
     * make(key) starts a program, setup(prog, key) sets its uniforms, blank(key) is [r, g, b, a]. */
    const STRIPS = 8;
    function painter({ w, h, float = false, make, setup, blank, done }) {
      const ready = {}, blanks = {}, jobs = [], fb = gl.createFramebuffer(), vao = gl.createVertexArray();
      const request = key => { if (!ready[key] && !jobs.some(j => j.key === key)) jobs.push({ key, prog: make(key), strip: 0 }); };
      function pump() {
        const at = jobs.findIndex(j => {
          try { return settle(j.prog); } catch (e) { console.error(e); j.failed = true; return true; }
        });
        if (at < 0) return;
        const j = jobs[at];
        if (j.failed) { ready[j.key] = plain(j.key); jobs.splice(at, 1); return; }
        gl.activeTexture(gl.TEXTURE7);
        if (!j.tex) j.tex = texture(w, h, { float, wrapS: gl.REPEAT });
        gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, j.tex, 0);
        gl.viewport(0, 0, w, h);
        gl.disable(gl.BLEND);
        gl.enable(gl.SCISSOR_TEST);
        gl.scissor(0, j.strip * h / STRIPS, w, h / STRIPS);
        gl.useProgram(j.prog.p);
        gl.uniform1i(j.prog.u.u_six, 6); gl.uniform1i(j.prog.u.u_one, 1);
        setup(j.prog, j.key);
        gl.bindVertexArray(vao);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        gl.disable(gl.SCISSOR_TEST);
        if (++j.strip === STRIPS) {
          gl.activeTexture(gl.TEXTURE7);
          gl.bindTexture(gl.TEXTURE_2D, j.tex);
          gl.generateMipmap(gl.TEXTURE_2D);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
          gl.deleteProgram(j.prog.p);
          ready[j.key] = j.tex;
          jobs.splice(at, 1);
          done(j.key);
        }
        gl.activeTexture(gl.TEXTURE0);
      }
      function plain(key) {
        if (!blanks[key]) {
          gl.activeTexture(gl.TEXTURE7);
          blanks[key] = texture(1, 1, { data: new Uint8Array(blank(key)) });
          gl.activeTexture(gl.TEXTURE0);
        }
        return blanks[key];
      }
      return {
        request, pump, has: key => !!ready[key], get busy() { return jobs.length > 0; },
        // the finished map, or flat color until it is done
        get(key) { if (!ready[key]) request(key); return ready[key] || plain(key); }
      };
    }
    function texture(w, h, { float = false, filter = gl.LINEAR, wrapS = gl.CLAMP_TO_EDGE, wrapT = gl.CLAMP_TO_EDGE, data = null } = {}) {
      const t = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, t);
      gl.texImage2D(gl.TEXTURE_2D, 0, float ? gl.RGBA16F : gl.RGBA8, w, h, 0, gl.RGBA, float ? gl.HALF_FLOAT : gl.UNSIGNED_BYTE, data);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrapS);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrapT);
      return t;
    }
    function target(w, h, float) {
      const tex = texture(w, h, { float });
      const fb = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
      return { tex, fb, w, h };
    }
    // a vertex array whose single buffer is re-filled every frame
    function stream(attribs, instanced) {
      const vao = gl.createVertexArray(), buf = gl.createBuffer();
      gl.bindVertexArray(vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      const stride = attribs.reduce((a, b) => a + b, 0);
      let off = 0;
      attribs.forEach((size, i) => {
        gl.enableVertexAttribArray(i);
        gl.vertexAttribPointer(i, size, gl.FLOAT, false, stride * 4, off * 4);
        if (instanced) gl.vertexAttribDivisor(i, 1);
        off += size;
      });
      gl.bindVertexArray(null);
      return { vao, buf, stride };
    }
    return { program, settleAll, painter, texture, target, stream };
  }

  function tiltMatrix(def) {
    // spin axis tipped sideways by the real axial tilt, and leaned a little toward the viewer
    const roll = def.tilt * Math.PI / 180, pitch = 0.30;
    const cr = Math.cos(roll), sr = Math.sin(roll), cp = Math.cos(pitch), sp = Math.sin(pitch);
    // M = Rx(pitch) * Rz(roll), column-major for GL
    return new Float32Array([cr, cp * sr, sp * sr, -sr, cp * cr, sp * cr, 0, -sp, cp]);
  }

  /* A point in a world's ring plane, in the simulation's directions (y down, z toward the viewer):
   * r in planet radii at angle a, and the direction it orbits in */
  function ringPoint(body, a) {
    const m = tiltMatrix(body), c = Math.cos(a), s = Math.sin(a);
    return { x: m[0] * s + m[2] * c, y: -(m[3] * s + m[5] * c), z: m[6] * s + m[8] * c,
      vx: m[0] * c - m[2] * s, vy: -(m[3] * c - m[5] * s), vz: m[6] * c - m[8] * s };
  }

  const hexRgb = rgb => rgb.map(v => v / 255);

  // White noise, and the same numbers blurred into tileable fractal noise
  function noiseTextures(gl, H) {
    const noiseData = new Uint8Array(256 * 256 * 4);
    {
      let seed = 1234567;
      const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) >>> 16 & 255;
      for (let i = 0; i < noiseData.length; i++) noiseData[i] = rnd();
    }
    const noiseTex = H.texture(256, 256, { data: noiseData, wrapS: gl.REPEAT, wrapT: gl.REPEAT });

    // The same random numbers blurred into tileable fractal noise, for clouds, lava and smoke
    const smoothData = new Uint8Array(256 * 256 * 4);
    for (let ch = 0; ch < 4; ch++) {
      for (let y = 0; y < 256; y++) for (let x = 0; x < 256; x++) {
        let v = 0, amp = 0.5;
        for (const cell of [32, 16, 8, 4]) {
          const n = 256 / cell, gx = x / cell, gy = y / cell;
          const ix = Math.floor(gx), iy = Math.floor(gy);
          let fx = gx - ix, fy = gy - iy;
          fx *= fx * (3 - 2 * fx); fy *= fy * (3 - 2 * fy);
          const at = (i, j) => noiseData[(((j % n) + cell * 3) * 256 + (i % n) + ch * 47) * 4 + ch] / 255;
          v += amp * ((at(ix, iy) * (1 - fx) + at(ix + 1, iy) * fx) * (1 - fy) + (at(ix, iy + 1) * (1 - fx) + at(ix + 1, iy + 1) * fx) * fy);
          amp *= 0.5;
        }
        smoothData[(y * 256 + x) * 4 + ch] = Math.max(0, Math.min(255, ((v / 0.9375 - 0.5) * 1.6 + 0.5) * 255));
      }
    }
    const smoothTex = H.texture(256, 256, { data: smoothData, wrapS: gl.REPEAT, wrapT: gl.REPEAT });
    return { noiseTex, smoothTex };
  }

  /* ------------------------------------------------------------------ geometry */

  function createGeometry() {
    const MESH_ROOM = 6000, meshData = new Float32Array((MESH_ROOM + 20) * 8);
    const indexData = new Uint16Array(36000);
    const used = new Uint8Array(Lab.sim.MAX), damaged = new Uint8Array(Lab.sim.MAX);

    /* ---------- planet meshes ---------- */

    /* Which surface triangles are still worth drawing, and which of their edges are torn.
     * Worked out again only when something new has broken. */
    const WHOLE = -1, TORN = -2, CHIPS = 6, wrecks = new WeakMap(), covered = new Uint8Array(Lab.sim.MAX);
    const chip = (a, b) => { const x = Math.sin(a * 12.9898 + b * 78.233) * 43758.5453; return x - Math.floor(x); };
    function tears(b) {
      const tris = b.tris, F = tris.length / 3;
      let gone = 0;
      for (let f = 0; f < F; f++) if (b.broken[f]) gone++;
      let w = wrecks.get(b);
      if (w && w.gone === gone) return w;
      if (!w) {
        w = { bare: new Uint8Array(b.end - b.outerStart), beside: new Int32Array(tris.length).fill(-1), edge: new Int32Array(tris.length) };
        const seen = new Map();
        for (let k = 0; k < tris.length; k++) {
          const i = tris[k], j = tris[k - k % 3 + (k + 1) % 3], key = Math.min(i, j) * 8192 + Math.max(i, j), other = seen.get(key);
          if (other === undefined) seen.set(key, k); else { w.beside[k] = other; w.beside[other] = k; }
        }
        wrecks.set(b, w);
      }
      w.gone = gone; w.live = []; w.corners = [];
      // scraps of up to three triangles are left to the loose rocks drawn in the same place
      const mark = new Uint8Array(F);
      for (let f = 0; f < F; f++) {
        if (b.broken[f] || mark[f]) continue;
        const group = [f]; mark[f] = 1;
        for (let g = 0; g < group.length; g++) for (let e = 0; e < 3; e++) {
          const k = w.beside[group[g] * 3 + e], o = k < 0 ? -1 : k / 3 | 0;
          if (o >= 0 && !b.broken[o] && !mark[o]) { mark[o] = 1; group.push(o); }
        }
        if (group.length > 3) w.live.push(...group);
      }
      const near = new Map(), rough = new Set(), shown = new Uint8Array(F), count = b.end - b.outerStart;
      for (const f of w.live) shown[f] = 1;
      w.bare.fill(0);
      for (let k = 0; k < tris.length; k++) {      // rim edges whose own triangle is gone get no skirt
        const p = tris[k] - b.outerStart, q = tris[k - k % 3 + (k + 1) % 3] - b.outerStart;
        if (p < 0 || q < 0 || w.beside[k] >= 0 || shown[k / 3 | 0]) continue;
        if ((p + 1) % count === q) w.bare[p] = 1; else if ((q + 1) % count === p) w.bare[q] = 1;
      }
      for (const f of w.live) for (let e = 0; e < 3; e++) {
        const k = f * 3 + e, i = tris[k], j = tris[f * 3 + (e + 1) % 3], o = w.beside[k];
        for (const [a, c] of [[i, j], [j, i]]) { if (!near.has(a)) near.set(a, new Set()); near.get(a).add(c); }
        if (o >= 0) w.edge[k] = shown[o / 3 | 0] ? WHOLE : TORN;
        else {                                     // the planet's own rim
          const p = i - b.outerStart, q = j - b.outerStart;
          w.edge[k] = p < 0 || q < 0 ? WHOLE : (p + 1) % count === q ? p : (q + 1) % count === p ? q : WHOLE;
        }
        if (w.edge[k] === TORN) { rough.add(i); rough.add(j); }
      }
      w.shown = shown;
      for (const i of rough) if (i < b.outerStart) w.corners.push([i, [...near.get(i)]]);
      return w;
    }

    // Which particles are part of the drawn surface, and which are loose or next to a tear
    function sortMatter(b) {
      const { shown } = tears(b);
      for (let t = 0, f = 0; t < b.tris.length; t += 3, f++) {
        const into = shown[f] ? used : damaged;
        for (let e = 0; e < 3; e++) into[b.tris[t + e]] = 1;
      }
    }

    function buildMesh(s, b) {
      const N = b.end - b.start;
      const ca = Math.cos(b.angle), sa = Math.sin(b.angle);
      let v = 0, n = 0;
      const push = (x, y, u, w, temp, seared) => {
        const k = v++ * 8;
        meshData[k] = x; meshData[k + 1] = y;
        meshData[k + 2] = u; meshData[k + 3] = w;
        meshData[k + 4] = u * ca - w * sa; meshData[k + 5] = u * sa + w * ca;
        meshData[k + 6] = temp; meshData[k + 7] = seared;
      };
      for (let i = b.start; i < b.end; i++) push(s.px[i], s.py[i], s.u[i], s.v[i], s.temp[i], s.seared[i]);
      const tris = b.tris, wreck = tears(b);
      sortMatter(b);
      // a skirt around the rim so the outline is a smooth circle
      const count = b.end - b.outerStart;
      const skirtBase = v;
      for (let k = 0; k < count; k++) {
        const i = b.outerStart + k;
        const len = Math.hypot(s.u[i], s.v[i]) || 1;
        let dx = s.px[i] - b.cx, dy = s.py[i] - b.cy;
        const d = Math.hypot(dx, dy) || 1;
        const grow = Math.max(0, 1.05 - len) * b.R;
        push(s.px[i] + dx / d * grow, s.py[i] + dy / d * grow, s.u[i] / len * 1.05, s.v[i] / len * 1.05, s.temp[i], s.seared[i]);
      }
      const spacing = b.R * 6.2832 / count;
      covered.fill(0, 0, count);
      for (let k = 0; k < count; k++) {
        const k2 = (k + 1) % count, i = b.outerStart + k, j = b.outerStart + k2;
        if (!s.alive[i] || !s.alive[j] || !used[i] || !used[j] || wreck.bare[k]) continue;
        if (Math.hypot(s.px[i] - s.px[j], s.py[i] - s.py[j]) > spacing * 2) continue;
        covered[k] = 1;
        const a = i - b.start, c = j - b.start, A = skirtBase + k, C = skirtBase + k2;
        indexData[n++] = a; indexData[n++] = A; indexData[n++] = C;
        indexData[n++] = a; indexData[n++] = C; indexData[n++] = c;
      }
      // wear the torn corners down, so that a chunk is a lump and not a cut-out from the mesh
      if (wreck.corners.length) {
        const moved = wreck.corners.map(([i, near]) => {
          const k = (i - b.start) * 8, w = (near.length < 4 ? 0.34 : 0.24) + 0.36 * (chip(i, 7) - 0.5), out = [k];
          for (let c = 0; c < 4; c++) { let m = 0; for (const j of near) m += meshData[(j - b.start) * 8 + c]; out.push(meshData[k + c] + (m / near.length - meshData[k + c]) * w); }
          return out;
        });
        for (const [k, x, y, u, w] of moved) { meshData[k] = x; meshData[k + 1] = y; meshData[k + 2] = u; meshData[k + 3] = w; meshData[k + 4] = u * ca - w * sa; meshData[k + 5] = u * sa + w * ca; }
      }
      const mix = (a, b, c, p, q, r) => {
        const A = a * 8, B = b * 8, C = c * 8, at = k => meshData[A + k] * p + meshData[B + k] * q + meshData[C + k] * r, lo = Math.max(0, r);
        const P = p + (r - lo) / 2, Q = q + (r - lo) / 2, soft = k => meshData[A + k] * P + meshData[B + k] * Q + meshData[C + k] * lo;
        push(at(0), at(1), at(2), at(3), soft(6), soft(7));
        return v - 1;
      };
      for (const f of wreck.live) {
        const t = f * 3, I = [tris[t] - b.start, tris[t + 1] - b.start, tris[t + 2] - b.start];
        const torn = [0, 1, 2].map(e => {
          const rim = wreck.edge[t + e];
          return rim === TORN || rim !== WHOLE && !covered[rim];                       // on the rim: torn only where the skirt has gone
        });
        if (!torn[0] && !torn[1] && !torn[2] || v > MESH_ROOM || n > 35900) { indexData[n++] = I[0]; indexData[n++] = I[1]; indexData[n++] = I[2]; continue; }
        const mid = mix(I[0], I[1], I[2], 1 / 3, 1 / 3, 1 / 3);
        for (let e = 0; e < 3; e++) {
          const i = I[e], j = I[(e + 1) % 3], o = I[(e + 2) % 3];
          let last = i;
          if (torn[e]) for (let q = 1; q < CHIPS; q++) {
            // a broken edge bulges and chips; the numbers depend only on its two ends, so it holds still
            const x = (q + 0.55 * (chip(i * 31 + j, q) - 0.5)) / CHIPS;
            const d = 0.17 * Math.sin(Math.PI * x) + 0.26 * (chip(i * 17 + j * 3, q + 9) - 0.5);
            const p = mix(i, j, o, 1 - x + d / 2, x + d / 2, -d);
            indexData[n++] = mid; indexData[n++] = last; indexData[n++] = p; last = p;
          }
          indexData[n++] = mid; indexData[n++] = last; indexData[n++] = j;
        }
      }
      return { verts: v, indices: n, N };
    }

    /* Giants are fluid, so they never crack. Each one is a smooth textured ball whose outline
     * follows its particles, and two that sink into each other become a single bigger ball. */
    const SECT = 48, RINGS = 9;
    const sector = (dx, dy) => Math.max(0, Math.min(SECT - 1, Math.floor((Math.atan2(dy, dx) / 6.2831853 + 0.5) * SECT)));
    const WAVES = Array.from({ length: 9 }, (_, m) => Array.from({ length: SECT }, (_, k) => [Math.cos(m * k * 2 * Math.PI / SECT), Math.sin(m * k * 2 * Math.PI / SECT)]));
    let waves = null, wavesOf = null;
    function smoothOutline(prof, rest, k) {
      if (wavesOf !== prof) {
        wavesOf = prof;
        waves = WAVES.map((w, m) => {
          let c = 0, s = 0;
          for (let i = 0; i < SECT; i++) { const v = prof[i] / rest - 1; c += v * w[i][0]; s += v * w[i][1]; }
          const n = m ? 2 / SECT : 1 / SECT, size = Math.hypot(c, s) * n, keep = size > 0 ? Math.max(0, size - (m < 4 ? 0.025 : 0.035)) / size : 0;
          return [c * n * keep, s * n * keep];
        });
      }
      return WAVES.reduce((sum, w, m) => sum + waves[m][0] * w[k][0] + waves[m][1] * w[k][1], 1);
    }
    const fluidIn = new Uint8Array(Lab.sim.MAX);
    const fluidState = new WeakMap(), fused = new WeakMap();
    const isFluid = b => b.def.kind !== 'rocky' && b.M > 0 && b.world.lost !== 'blown';
    let lastFluidTime = -1;

    function buildFluids(sim) {
      const s = sim.s, groups = [], dt = sim.time === 0 ? 0 : Math.max(0, Math.min(0.1, sim.time - lastFluidTime));
      const volume = b => b.R ** 3 * Math.min(1, b.M / b.startM);       // less of it once something has eaten some
      fluidIn.fill(0);
      for (const b of sim.bodies.filter(isFluid).sort((a, c) => c.startM - a.startM || a.id - c.id)) {
        // Giants that have become one world are drawn as one ball. The roll of worlds says when; the
        // two outlines then melt together over a moment, so nothing pops.
        let f = fused.get(b);
        if (!f || sim.time === 0) fused.set(b, f = { k: 0, to: null });
        const host = groups.find(g => g.members.some(a => a.world === b.world)) || (f.k > 0 && groups.find(g => g.members.includes(f.to)));
        const joined = host && host.members.some(a => a.world === b.world);
        if (joined) f.to = host.members.find(a => a.world === b.world);
        f.k = Math.max(0, Math.min(1, f.k + (joined ? 0.7 : -0.7) * dt));
        if (host && f.k >= 1) host.members.push(b);
        else groups.push({ lead: b, members: [b], joining: [], fade: 1 - f.k });
        if (host && f.k > 0 && f.k < 1) host.joining.push([b, f.k]);
      }
      for (const g of groups) {
        const lead = g.lead, parts = g.members.map(b => [b, 1]).concat(g.joining);
        g.R = Math.cbrt(parts.reduce((v, [b, k]) => v + k * volume(b), 0));
        let st = fluidState.get(lead);
        const fresh = !st || sim.time === 0;
        if (fresh) fluidState.set(lead, st = { x: lead.cx, y: lead.cy, vx: lead.vx, vy: lead.vy, whole: 1, standing: true });
        // glide with the matter itself: nearby gas counts most, so the ball never hops
        g.cx = st.x + st.vx * dt; g.cy = st.y + st.vy * dt;
        for (let pass = 0; pass < (fresh ? 0 : 3); pass++) {
          let w = 0, x = 0, y = 0, vx = 0, vy = 0;
          for (const [b, k] of parts) for (let i = b.start; i < b.end; i++) {
            if (!s.alive[i]) continue;
            const dx = s.px[i] - g.cx, dy = s.py[i] - g.cy, near = 1 - (dx * dx + dy * dy) / (2.2 * g.R * g.R);
            if (near <= 0) continue;
            const m = s.mass[i] * k * near;
            w += m; x += m * dx; y += m * dy; vx += m * s.vx[i]; vy += m * s.vy[i];
          }
          if (!w) break;
          g.cx += x / w; g.cy += y / w; st.vx = vx / w; st.vy = vy / w;
        }
        st.x = g.cx; st.y = g.cy;
        const far = new Float32Array(SECT), next = new Float32Array(SECT), heat = new Float32Array(SECT), count = new Float32Array(SECT);
        let total = 0, n = 0, alive = 0;
        for (const b of g.members) for (let i = b.start; i < b.end; i++) {
          if (!s.alive[i]) continue;
          alive++;
          const dx = s.px[i] - g.cx, dy = s.py[i] - g.cy, d = Math.hypot(dx, dy);
          if (d > g.R * 1.45) continue;
          const k = sector(dx, dy);
          const reach = d + s.rad[i] * 0.7;
          if (reach > far[k]) { next[k] = far[k]; far[k] = reach; } else if (reach > next[k]) next[k] = reach;
          if (d > g.R * 0.55) { heat[k] += s.temp[i]; count[k]++; }
          total += s.temp[i]; n++;
        }
        const mean = n ? total / n : lead.def.temp;
        let prof = new Float32Array(SECT), temp = new Float32Array(SECT);
        for (let k = 0; k < SECT; k++) {
          prof[k] = (next[k] || far[k] || g.R * 0.8) / g.R;
          temp[k] = count[k] ? heat[k] / count[k] : mean;
        }
        for (let pass = 0; pass < 9; pass++) {
          const p2 = new Float32Array(SECT), t2 = new Float32Array(SECT);
          for (let k = 0; k < SECT; k++) {
            const a = (k + SECT - 1) % SECT, c = (k + 1) % SECT;
            p2[k] = prof[a] * 0.27 + prof[k] * 0.46 + prof[c] * 0.27;
            t2[k] = temp[a] * 0.27 + temp[k] * 0.46 + temp[c] * 0.27;
          }
          prof = p2; temp = t2;
        }
        // The particles sit in a rough hexagon, which is not the planet's shape. Describe the outline
        // as a sum of smooth waves and keep only what stands clear of that: real stretching and dents.
        if (fresh) { st.rest = prof.reduce((a, c) => a + c, 0) / SECT; st.prof = new Float32Array(SECT).fill(1); }
        // a giant that has been torn to shreds fades into loose gas instead of staying a full-sized ball
        const held = n / g.members.reduce((a, b) => a + b.end - b.start, 0);
        // blown open from inside, what is left of it is no longer a ball either
        const alone = g.members.length === 1 && !g.joining.length, open = alone && n < alive * (st.standing ? 0.72 : 0.85);
        st.standing = held > (st.standing ? 0.36 : 0.5) && !open;
        st.whole = Math.max(0, Math.min(1, st.whole + (st.standing ? 1.2 : -1.2) * dt));
        g.fade *= st.whole;
        for (let k = 0; k < SECT; k++) {
          const want = Math.max(alone ? 0.85 : 0.72, Math.min(1.35, smoothOutline(prof, st.rest, k)));
          st.prof[k] += (want - st.prof[k]) * (sim.time === 0 ? 1 : 0.25);
        }
        // The particles hold still while the clouds race round, so an old hot spot would seem nailed to the
        // picture. What has been hot for a while is taken as smeared round the whole planet, which goes on
        // glowing until it has really cooled; only what is newly hot stands out.
        if (fresh) st.old = new Float32Array(SECT);
        const smear = 1 - Math.exp(-dt * 0.5);
        for (let k = 0; k < SECT; k++) {
          const above = temp[k] - mean;
          st.old[k] += (above - st.old[k]) * smear;
          temp[k] = mean + above - st.old[k];
        }
        g.prof = st.prof; g.temp = temp; g.mean = mean;
        if (st.whole >= 1) for (const b of g.members) for (let i = b.start; i < b.end; i++) {
          const dx = s.px[i] - g.cx, dy = s.py[i] - g.cy;
          const k = sector(dx, dy);
          // a particle still touching the edge is part of the planet; only one that has left it is debris
          if (Math.hypot(dx, dy) < g.prof[k] * g.R * 1.04 + s.rad[i]) fluidIn[i] = 1;
        }
      }
      lastFluidTime = sim.time;
      return groups;
    }

    // Giants spin fast enough to bulge at the equator. Real flattening, seen at the angle of their tilt
    const FLAT = { jupiter: 0.065, saturn: 0.098, uranus: 0.023, neptune: 0.017 };
    function flatten(b) {
      const t = axes(b), x = t[1], y = -t[4];            // where the pole points on screen
      return [(FLAT[b.type] || 0) * (x * x + y * y), Math.atan2(y, x)];
    }

    /* Which way a world faces: a matrix from picture directions (y up, z toward the viewer) to the globe.
     * A giant's bands always run round its spin axis. Its own day turns about the tilted pole, and an
     * off-center hit adds spin about the line of sight, so the pole swings to the sum of the two. */
    const facing = new WeakMap();
    function axes(b) {
      const f = facing.get(b);
      return f ? f.m : tiltMatrix(b);
    }
    function turnWorlds(sim) {
      for (const b of sim.bodies) {
        let f = facing.get(b);
        if (!f || sim.time === 0) { f = { m: tiltMatrix(b), home: null, time: sim.time }; f.home = [f.m[1], f.m[4], f.m[7]]; facing.set(b, f); }
        const dt = sim.time - f.time;
        f.time = sim.time;
        if (dt <= 0 || b.def.kind === 'rocky') continue;      // rock carries its map with it; only fluid re-forms its bands
        let want = [f.home[0] * b.day, f.home[1] * b.day, f.home[2] * b.day - b.turn];
        const size = Math.hypot(...want) || 1, from = [f.m[1], f.m[4], f.m[7]];
        want = want.map(x => x / size);
        const axis = [from[1] * want[2] - from[2] * want[1], from[2] * want[0] - from[0] * want[2], from[0] * want[1] - from[1] * want[0]];
        const sin = Math.hypot(...axis), angle = Math.atan2(sin, from[0] * want[0] + from[1] * want[1] + from[2] * want[2]) * (1 - Math.exp(-dt * 0.8));
        if (sin < 1e-4 || angle < 1e-5) continue;
        const [x, y, z] = axis.map(q => q / sin), c = Math.cos(angle), s = Math.sin(angle), k = 1 - c;
        for (let r = 0; r < 3; r++) {                            // turn each of the globe's own axes the same way
          const p = f.m[r], q = f.m[r + 3], w = f.m[r + 6], d = (x * p + y * q + z * w) * k;
          f.m[r] = p * c + (y * w - z * q) * s + x * d;
          f.m[r + 3] = q * c + (z * p - x * w) * s + y * d;
          f.m[r + 6] = w * c + (x * q - y * p) * s + z * d;
        }
      }
    }
    /* Burn marks belong to the ground or clouds they were made in. Each is kept as a place on the globe that is
     * drawn (`lead`, turned by `spin`), so it goes round with it and out of sight on the far side. When a giant
     * joins another, only the other's globe is left to draw, so its marks move over from where they were last seen. */
    function burnMarks(lead, members, spin, ball) {
      const m = axes(lead), c = Math.cos(spin), s = Math.sin(spin), out = [];
      for (const b of members) for (const sc of b.scars) {
        if (sc.on !== lead) {
          let x = ball ? (sc.px - ball.cx) / ball.R : sc.u, y = ball ? (ball.cy - sc.py) / ball.R : -sc.v;
          const l = Math.max(1, Math.hypot(x, y) / 0.94);
          x /= l; y /= l;
          const z = Math.sqrt(1 - x * x - y * y) * (sc.hidden ? -1 : 1);
          const q = [0, 1, 2].map(r => m[r] * x + m[r + 3] * y + m[r + 6] * z);
          sc.at = [q[0] * c + q[2] * s, q[1], q[2] * c - q[0] * s];
          sc.on = lead;
        }
        const q = [sc.at[0] * c - sc.at[2] * s, sc.at[1], sc.at[2] * c + sc.at[0] * s];
        const v = [0, 3, 6].map(k => m[k] * q[0] + m[k + 1] * q[1] + m[k + 2] * q[2]);
        sc.hidden = v[2] < 0;
        if (ball) { sc.px = ball.cx + v[0] * ball.R; sc.py = ball.cy - v[1] * ball.R; }
        if (v[2] > 0.02) out.push({ u: v[0], v: -v[1], t: sc.t, size: sc.size * (ball ? b.R / ball.R : 1) * Math.min(1, v[2] * 2.5) });
      }
      return out.sort((a, b) => a.t - b.t).slice(-8);
    }

    function fluidMesh(g) {
      const [flat, pole] = flatten(g.lead);
      let v = 0, n = 0;
      const push = (x, y, u, w, temp) => { meshData.set([x, y, u, w, 0, 0, temp, 0], v * 8); v++; };
      push(g.cx, g.cy, 0, 0, g.mean);
      for (let r = 1; r <= RINGS; r++) {
        const rr = r / RINGS * 1.05;
        for (let k = 0; k < SECT; k++) {
          const a = (k + 0.5) / SECT * 6.2831853 - Math.PI;
          const reach = g.R * (1 + (g.prof[k] - 1) * Math.min(1, rr)) * (1 - flat * Math.cos(a - pole) ** 2);
          push(g.cx + Math.cos(a) * rr * reach, g.cy + Math.sin(a) * rr * reach,
            Math.cos(a) * rr, Math.sin(a) * rr, g.mean + (g.temp[k] - g.mean) * Math.min(1, rr));
          meshData[(v - 1) * 8 + 4] = Math.cos(a) * rr; meshData[(v - 1) * 8 + 5] = Math.sin(a) * rr;
        }
      }
      for (let k = 0; k < SECT; k++) { indexData[n++] = 0; indexData[n++] = 1 + k; indexData[n++] = 1 + (k + 1) % SECT; }
      for (let r = 1; r < RINGS; r++) {
        const a = 1 + (r - 1) * SECT, b = 1 + r * SECT;
        for (let k = 0; k < SECT; k++) {
          const j = (k + 1) % SECT;
          indexData[n++] = a + k; indexData[n++] = b + k; indexData[n++] = b + j;
          indexData[n++] = a + k; indexData[n++] = b + j; indexData[n++] = a + j;
        }
      }
      return { verts: v, indices: n };
    }

    // a plain round world, for portraits
    function ballMesh(R, temp) {
    const N = 48;
      let v = 0, n = 0;
      const push = (x, y, u, w) => { meshData.set([x, y, u, w, u, w, temp, 0], v * 8); v++; };
      push(0, 0, 0, 0);
      for (let k = 1; k <= 10; k++) {
        const rr = k / 10 * 1.05;
        for (let i = 0; i < N; i++) {
          const a = i / N * Math.PI * 2;
          push(Math.cos(a) * rr * R, Math.sin(a) * rr * R, Math.cos(a) * rr, Math.sin(a) * rr);
        }
      }
      for (let i = 0; i < N; i++) { indexData[n++] = 0; indexData[n++] = 1 + i; indexData[n++] = 1 + (i + 1) % N; }
      for (let k = 1; k < 10; k++) {
        const a = 1 + (k - 1) * N, b = 1 + k * N;
        for (let i = 0; i < N; i++) {
          const j = (i + 1) % N;
          indexData[n++] = a + i; indexData[n++] = b + i; indexData[n++] = b + j;
          indexData[n++] = a + i; indexData[n++] = b + j; indexData[n++] = a + j;
        }
      }
      return { verts: v, indices: n };
    }

    // How far a rocky world's surface is seared, 0 to 1. It spreads from the wound over a second or so,
    // and it stays: a cooled world is bare rock, not the old seas and clouds
    const seared = new WeakMap();
    function scorch(b, time) {
      const aim = Math.max(b.sear, Math.min(1, (b.avgTemp - b.def.temp - 40) / 360)), was = seared.get(b);
      if (!was || time === 0) { seared.set(b, { k: 0, time }); return 0; }
      was.k += Math.max(0, aim - was.k) * Math.min(1, (time - was.time) * 0.9);
      was.time = time;
      return was.k;
    }

    /* Broken rock that has come to rest against other rock is ground again, not gravel. Returns the packed
     * pieces as { i, k }: k is how the ground there is drawn, 0 lit, 1 a second shade of rock, 2 still glowing, 3 on the night side. */
    const ground = new Uint8Array(Lab.sim.MAX), lump = new Int32Array(Lab.sim.MAX), cells = new Map();
    function packed(s) {
      ground.fill(0); lump.fill(-1); cells.clear();
      const size = 0.34, solid = i => s.alive[i] && s.mat[i] < 3, key = (x, y) => x * 4096 + y;
      for (let i = 0; i < s.n; i++) if (solid(i)) {
        const k = key(Math.floor(s.px[i] / size), Math.floor(s.py[i] / size)), list = cells.get(k);
        if (list) list.push(i); else cells.set(k, [i]);
      }
      const touching = (i, f) => {
        const cx = Math.floor(s.px[i] / size), cy = Math.floor(s.py[i] / size);
        for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) {
          const list = cells.get(key(cx + a, cy + b));
          if (list) for (const j of list) {
            const dx = s.px[i] - s.px[j], dy = s.py[i] - s.py[j], reach = Math.min(size, (s.rad[i] + s.rad[j]) * 1.5);
            if (j !== i && dx * dx + dy * dy < reach * reach) f(j);
          }
        }
      };
      const out = [], lumps = [];
      for (let i = 0; i < s.n; i++) if (solid(i) && lump[i] < 0) {        // one lump: everything that hangs together
        const id = lumps.length, todo = [i], L = { m: 0, x: 0, y: 0, r: 0, n: 0 };
        lump[i] = id; lumps.push(L);
        while (todo.length) {
          const j = todo.pop();
          L.m += s.mass[j]; L.x += s.mass[j] * s.px[j]; L.y += s.mass[j] * s.py[j]; L.n++;
          touching(j, q => { if (lump[q] < 0) { lump[q] = id; todo.push(q); } });
        }
        L.x /= L.m; L.y /= L.m;
      }
      for (let i = 0; i < s.n; i++) if (lump[i] >= 0) { const L = lumps[lump[i]]; L.r += s.mass[i] * ((s.px[i] - L.x) ** 2 + (s.py[i] - L.y) ** 2); }
      for (let i = 0; i < s.n; i++) {
        if (!solid(i) || (used[i] && !damaged[i])) continue;
        const L = lumps[lump[i]];
        if (L.n < 25) continue;
        let near = 0;
        touching(i, () => near++);
        if (near < 3) continue;
        ground[i] = 1;
        const R = Math.sqrt(2 * L.r / L.m) || 1, x = (s.px[i] - L.x) / R, y = (s.py[i] - L.y) / R;
        const night = (x * LIGHT[0] - y * LIGHT[1]) / Math.hypot(LIGHT[0], LIGHT[1]) < -0.66 * Math.sqrt(Math.max(0.05, 1 - 0.55 * Math.abs(x * LIGHT[1] + y * LIGHT[0])));
        out.push({ i, k: s.temp[i] > 1500 ? 2 : night ? 3 : Math.sin(s.u[i] * 5 + s.body[i] * 2) + Math.cos(s.v[i] * 6 + s.body[i]) > 0.5 ? 1 : 0 });
      }
      return out;
    }

    return { packed, ground, meshData, indexData, used, damaged, fluidIn, isFluid, sortMatter, buildMesh, buildFluids, fluidMesh, ballMesh, scorch, axes, turnWorlds, burnMarks };
  }

  // A square grid pulled towards every mass
  function gridLines(sim, cam, W, H, cell) {
    const zoom = cam.zoom;
    if (!sim.bodies.length) return { count: 0 };
    let step = 1;
    while (step * zoom < cell) step *= 2;
    const x0 = Math.floor((cam.x - W / 2 / zoom) / step - 2) * step, y0 = Math.floor((cam.y - H / 2 / zoom) / step - 2) * step;
    const cols = Math.min(80, Math.ceil(W / zoom / step) + 5), rows = Math.min(60, Math.ceil(H / zoom / step) + 5);
    const pts = new Float32Array(cols * rows * 2);
    const G = Math.max(0, sim.settings.gravity);
    const wells = sim.worlds.map(b => [b.cx, b.cy, 0.5 * G * Math.pow(b.M, 0.62) * Math.max(0.2, b.whole), b.R]);
    for (const q of sim.holes) wells.push([q.x, q.y, 0.9 * G * Math.pow(q.M, 0.62) + 0.4, 0.6]);
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
      const wx = x0 + c * step, wy = y0 + r * step;
      let ox = 0, oy = 0;
      for (const [bx, by, m, R] of wells) {
        const dx = bx - wx, dy = by - wy;
        const pull = Math.min(0.72, m / (dx * dx / Math.max(1, R) + dy * dy / Math.max(1, R) + 1.4 * R));
        ox += dx * pull; oy += dy * pull;
      }
      const k = (r * cols + c) * 2;
      pts[k] = wx + ox; pts[k + 1] = wy + oy;
    }
    const idx = [];
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols - 1; c++) idx.push(r * cols + c, r * cols + c + 1);
    for (let c = 0; c < cols; c++) for (let r = 0; r < rows - 1; r++) idx.push(r * cols + c, (r + 1) * cols + c);
    const verts = new Float32Array(idx.length * 2);
    idx.forEach((i, k) => { verts[k * 2] = pts[i * 2]; verts[k * 2 + 1] = pts[i * 2 + 1]; });
    return { verts, count: idx.length };
  }

  Lab.gl = { LIGHT, FULL_VS, NOISE3, MAP_NOISE, MARK, CAMERA, createContext, noiseTextures, tiltMatrix, ringPoint, hexRgb, gridLines, createGeometry };
})(typeof globalThis !== 'undefined' ? globalThis : this);
