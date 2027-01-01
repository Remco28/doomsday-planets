/* Sound for both pages: recorded-style clips picked by what collides and how hard.
 * The clips load on the first press, so the page itself opens quickly. */
(function (root) {
  'use strict';
  const Lab = root.Lab;
  const src = document.currentScript ? document.currentScript.src.replace(/audio\.js.*$/, 'sounds.js') : 'shared/sounds.js';
  const LOOP_PAD = 0.15;       // loops carry this much of themselves at both ends, so the join is seamless

  function create() {
    const KEY = 'incursion-sound';
    let wanted = true;
    try { wanted = localStorage.getItem(KEY) !== 'off'; } catch (e) { /* private mode */ }
    let ctx = null, out = null, buses = null, ready = null, rate = 1;
    const buffers = {}, loops = {}, last = {}, live = new Set(), queue = [];

    function start() {
      if (ctx || !wanted) return ready;
      const AC = root.AudioContext || root.webkitAudioContext;
      if (!AC) return null;
      ctx = new AC();
      const squeeze = ctx.createDynamicsCompressor();      // keeps a pile-up of impacts from clipping
      squeeze.threshold.value = -14; squeeze.ratio.value = 5; squeeze.attack.value = 0.004; squeeze.release.value = 0.22;
      out = ctx.createGain(); out.gain.value = 0.9;
      squeeze.connect(out); out.connect(ctx.destination);
      const bus = () => { const g = ctx.createGain(); g.connect(squeeze); return g; };
      buses = { bed: bus(), hit: bus() };
      ready = new Promise(done => {
        if (Lab.sounds) return done();
        const s = document.createElement('script');
        s.src = src; s.onload = s.onerror = done;
        document.head.appendChild(s);
      }).then(() => Promise.all(Object.entries(Lab.sounds || {}).map(([name, b64]) => {
        const raw = Uint8Array.from(atob(b64), c => c.charCodeAt(0)).buffer;
        return new Promise(ok => ctx.decodeAudioData(raw, b => { buffers[name] = b; ok(); }, ok));
      }))).then(() => {
        const now = ctx.currentTime;
        for (const q of queue.splice(0)) if (now - q.at < 0.6) play(...q.args);
      });
      return ready;
    }
    // browsers only allow sound after a press
    const unlock = () => { start(); if (ctx && ctx.state === 'suspended' && wanted) ctx.resume(); };
    for (const e of ['pointerdown', 'keydown', 'touchend']) root.addEventListener(e, unlock, { capture: true, passive: true });
    document.addEventListener('visibilitychange', () => { if (ctx) document.hidden || !wanted ? ctx.suspend() : ctx.resume(); });

    /* o: gain, rate, pan (-1..1), delay, every (seconds before the same clip may repeat), muffle (Hz), fixed (ignore slow motion) */
    function play(name, o = {}) {
      if (!ctx || !wanted) return;
      if (Array.isArray(name)) name = name[Math.floor(Math.random() * name.length)];
      if (!buffers[name]) { if (queue.length < 6) queue.push({ at: ctx.currentTime, args: [name, o] }); return; }
      const t = ctx.currentTime;
      if (o.every && t - (last[name] || -99) < o.every) return;
      if (live.size > 20 && !o.fixed) return;
      last[name] = t;
      const s = ctx.createBufferSource(), g = ctx.createGain();
      s.buffer = buffers[name];
      s.own = (o.rate || 1) * (o.fixed ? 1 : 0.94 + Math.random() * 0.12);
      s.fixed = !!o.fixed;
      s.playbackRate.value = s.own * (s.fixed ? 1 : rate);
      g.gain.value = o.gain === undefined ? 1 : o.gain;
      let tail = g;
      s.connect(g);
      if (o.muffle) { const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = o.muffle; tail.connect(f); tail = f; }
      if (o.pan && ctx.createStereoPanner) { const p = ctx.createStereoPanner(); p.pan.value = Math.max(-0.8, Math.min(0.8, o.pan)); tail.connect(p); tail = p; }
      tail.connect(buses.hit);
      live.add(s); s.onended = () => live.delete(s);
      s.start(t + (o.delay || 0));
    }

    // a background loop, eased to a level between 0 and 1
    function bed(name, level) {
      if (!ctx || !buffers[name]) return;
      let l = loops[name];
      if (!l) {
        if (level < 0.01) return;
        const s = ctx.createBufferSource(), g = ctx.createGain();
        s.buffer = buffers[name]; s.loop = true;
        s.loopStart = LOOP_PAD; s.loopEnd = s.buffer.duration - LOOP_PAD;
        g.gain.value = 0; s.connect(g); g.connect(buses.bed); s.start(0, LOOP_PAD);
        l = loops[name] = { s, g };
      }
      l.g.gain.setTargetAtTime(level, ctx.currentTime, 0.25);
      l.s.playbackRate.setTargetAtTime(0.75 + 0.25 * rate, ctx.currentTime, 0.2);
    }

    return {
      get enabled() { return wanted; }, get ready() { return !!ctx && Object.keys(buffers).length > 0; }, get voices() { return live.size; },
      play, bed, start,
      toggle() {
        wanted = !wanted;
        try { localStorage.setItem(KEY, wanted ? 'on' : 'off'); } catch (e) { /* private mode */ }
        if (wanted) { start(); if (ctx) ctx.resume(); } else if (ctx) ctx.suspend();
        return wanted;
      },
      // 1 = normal time, lower = slow motion: everything drops in pitch like a slowed tape
      speed(k) {
        const next = k < 0.6 ? 0.62 + 0.3 * k : 1;
        if (Math.abs(next - rate) < 0.02) return;
        rate = next;
        if (ctx) for (const s of live) if (!s.fixed) s.playbackRate.setTargetAtTime(s.own * rate, ctx.currentTime, 0.08);
      },
      // the held breath before an impact
      hush(seconds) {
        if (!ctx) return;
        const t = ctx.currentTime, g = buses.bed.gain;
        g.cancelScheduledValues(t); g.setTargetAtTime(0, t, 0.018);
        g.setTargetAtTime(1, t + seconds + 1.2, 0.8);
        for (const s of [...live]) if (!s.fixed) { try { s.stop(t + 0.05); } catch (e) { /* already over */ } }
      }
    };
  }
  Lab.audio = { create };
})(typeof globalThis !== 'undefined' ? globalThis : this);
