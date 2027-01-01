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
    const meshData = new Float32Array(1200 * 7);
    const indexData = new Uint16Array(8000);
    const used = new Uint8Array(Lab.sim.MAX), damaged = new Uint8Array(Lab.sim.MAX);

    /* ---------- planet meshes ---------- */

    function buildMesh(s, b) {
      const N = b.end - b.start;
      const ca = Math.cos(b.angle), sa = Math.sin(b.angle);
      let v = 0, n = 0;
      const push = (x, y, u, w, temp) => {
        meshData[v * 7] = x; meshData[v * 7 + 1] = y;
        meshData[v * 7 + 2] = u; meshData[v * 7 + 3] = w;
        meshData[v * 7 + 4] = u * ca - w * sa; meshData[v * 7 + 5] = u * sa + w * ca;
        meshData[v * 7 + 6] = temp; v++;
      };
      for (let i = b.start; i < b.end; i++) push(s.px[i], s.py[i], s.u[i], s.v[i], s.temp[i]);
      const tris = b.tris;
      for (let t = 0, f = 0; t < tris.length; t += 3, f++) {
        if (b.broken[f]) continue;
        for (let e = 0; e < 3; e++) {
          const i = tris[t + e];
          indexData[n++] = i - b.start;
          used[i] = 1;
        }
      }
      for (let t = 0, f = 0; t < tris.length; t += 3, f++) {
        if (b.broken[f]) for (let e = 0; e < 3; e++) damaged[tris[t + e]] = 1;
      }
      // a skirt around the rim so the outline is a smooth circle
      const count = b.end - b.outerStart;
      const skirtBase = v;
      for (let k = 0; k < count; k++) {
        const i = b.outerStart + k;
        const len = Math.hypot(s.u[i], s.v[i]) || 1;
        let dx = s.px[i] - b.cx, dy = s.py[i] - b.cy;
        const d = Math.hypot(dx, dy) || 1;
        const grow = Math.max(0, 1.05 - len) * b.R;
        push(s.px[i] + dx / d * grow, s.py[i] + dy / d * grow, s.u[i] / len * 1.05, s.v[i] / len * 1.05, s.temp[i]);
      }
      const spacing = b.R * 6.2832 / count;
      for (let k = 0; k < count; k++) {
        const k2 = (k + 1) % count, i = b.outerStart + k, j = b.outerStart + k2;
        if (!s.alive[i] || !s.alive[j] || !used[i] || !used[j]) continue;
        if (Math.hypot(s.px[i] - s.px[j], s.py[i] - s.py[j]) > spacing * 2) continue;
        const a = i - b.start, c = j - b.start, A = skirtBase + k, C = skirtBase + k2;
        indexData[n++] = a; indexData[n++] = A; indexData[n++] = C;
        indexData[n++] = a; indexData[n++] = C; indexData[n++] = c;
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
    const isFluid = b => b.def.kind !== 'rocky' && !b.destroyed && !b.absorbed;
    let lastFluidTime = -1;

    function buildFluids(sim) {
      const s = sim.s, groups = [];
      fluidIn.fill(0);
      for (const b of sim.bodies.filter(isFluid).sort((a, c) => c.M - a.M)) {
        // overlapping deeply and no longer rushing past each other means the two are fusing
        let host = null, target = 0;
        for (const g of groups) {
          const a = g.lead, reach = a.R + b.R;
          const d = Math.hypot(b.cx - a.cx, b.cy - a.cy) / reach;
          const slow = Math.hypot(b.vx - a.vx, b.vy - a.vy) < 0.75 * Math.sqrt(2 * (a.M + b.M) / reach);
          const m = d < 0.75 && slow ? 1 : 0;
          if (!host || m > target) { if (m > 0 || d < 0.75) { target = m; host = g; } }
        }
        let merge = sim.time === 0 ? 0 : fused.get(b) || 0;
        if (!host) host = groups.find(g => Math.hypot(b.cx - g.lead.cx, b.cy - g.lead.cy) < (g.lead.R + b.R) * 1.15) || null;
        if (sim.time !== lastFluidTime) merge = Math.max(0, Math.min(1, merge + (target ? 0.018 : -0.03)));
        if (!host) merge = 0;
        fused.set(b, merge);
        if (host && merge >= 1) host.members.push(b);
        else {
          groups.push({ lead: b, members: [b], fade: 1 - merge });
          if (host && merge > 0) host.growing = (host.growing || 0) + merge * Math.pow(b.R / host.lead.R, 3);
        }
      }
      for (const g of groups) {
        const lead = g.lead;
        let cx = 0, cy = 0, w = 0, vol = 0;
        for (const b of g.members) { cx += b.cx * b.M; cy += b.cy * b.M; w += b.M; vol += b.R ** 3; }
        g.cx = cx / w; g.cy = cy / w;
        g.R = Math.cbrt(vol + (g.growing || 0) * lead.R ** 3);
        const far = new Float32Array(SECT), next = new Float32Array(SECT), heat = new Float32Array(SECT), count = new Float32Array(SECT);
        let total = 0, n = 0;
        for (const b of g.members) for (let i = b.start; i < b.end; i++) {
          if (!s.alive[i]) continue;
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
        let st = fluidState.get(lead);
        if (!st || sim.time === 0) {
          const avg = prof.reduce((a, c) => a + c, 0) / SECT;
          st = { rest: avg, prof: new Float32Array(SECT).fill(1) };
          fluidState.set(lead, st);
        }
        for (let k = 0; k < SECT; k++) {
          const want = Math.max(0.6, Math.min(1.35, smoothOutline(prof, st.rest, k)));
          st.prof[k] += (want - st.prof[k]) * (sim.time === 0 ? 1 : 0.25);
        }
        g.prof = st.prof; g.temp = temp; g.mean = mean;
        for (const b of g.members) for (let i = b.start; i < b.end; i++) {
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
    const FLAT = { jupiter: 0.065, saturn: 0.098, uranus: 0.023, neptune: 0.017 }, flats = {};
    function flatten(b) {
      if (!flats[b.type]) {
        const t = tiltMatrix(b.def), x = t[1], y = -t[4];            // where the pole points on screen
        flats[b.type] = [(FLAT[b.type] || 0) * (x * x + y * y), Math.atan2(y, x)];
      }
      return flats[b.type];
    }

    function fluidMesh(g) {
      const angle = g.lead.angle, [flat, pole] = flatten(g.lead);
      let v = 0, n = 0;
      const push = (x, y, u, w, temp) => { meshData.set([x, y, u, w, 0, 0, temp], v * 7); v++; };
      push(g.cx, g.cy, 0, 0, g.mean);
      for (let r = 1; r <= RINGS; r++) {
        const rr = r / RINGS * 1.05;
        for (let k = 0; k < SECT; k++) {
          const a = (k + 0.5) / SECT * 6.2831853 - Math.PI;
          const reach = g.R * (1 + (g.prof[k] - 1) * Math.min(1, rr)) * (1 - flat * Math.cos(a - angle - pole) ** 2);
          push(g.cx + Math.cos(a) * rr * reach, g.cy + Math.sin(a) * rr * reach,
            Math.cos(a - angle) * rr, Math.sin(a - angle) * rr, g.mean + (g.temp[k] - g.mean) * Math.min(1, rr));
          meshData[(v - 1) * 7 + 4] = Math.cos(a) * rr; meshData[(v - 1) * 7 + 5] = Math.sin(a) * rr;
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
      const push = (x, y, u, w) => { meshData.set([x, y, u, w, u, w, temp], v * 7); v++; };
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

    // how far a rocky world's surface is seared, 0 to 1. It spreads from the wound over a second or so
    const seared = new WeakMap();
    function scorch(b, time) {
      const aim = Math.max(0, Math.min(1, (b.avgTemp - b.def.temp - 60) / 700)), was = seared.get(b);
      if (!was || time === 0) { seared.set(b, { k: 0, time }); return 0; }
      was.k += (aim - was.k) * Math.min(1, (time - was.time) * 0.9);
      was.time = time;
      return was.k;
    }

    return { meshData, indexData, used, damaged, fluidIn, isFluid, buildMesh, buildFluids, fluidMesh, ballMesh, scorch };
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
    const wells = sim.bodies.filter(b => !b.destroyed && !b.absorbed).map(b => [b.cx, b.cy, 0.5 * G * Math.pow(b.M, 0.62) * Math.max(0.2, b.intact), b.R]);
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

  Lab.gl = { LIGHT, FULL_VS, NOISE3, MAP_NOISE, CAMERA, createContext, noiseTextures, tiltMatrix, hexRgb, gridLines, createGeometry };
})(typeof globalThis !== 'undefined' ? globalThis : this);
