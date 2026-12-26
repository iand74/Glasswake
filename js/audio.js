// Glasswake sound: everything is synthesised live, so the score can follow the run.

const SND = (() => {
  let ac, master, musicBus, sfxBus, filt, noiseBuf, delay, timer = 0, step = 0, nextT = 0;
  let playing = false, muted = false, heat = 0, surge = false, scale = [0, 2, 4, 7, 9], root = 50, windG, windF;
  const mtof = n => 440 * Math.pow(2, (n - 69) / 12);
  const BPM = 142, S16 = 60 / BPM / 4, PROG = [0, 0, 3, 1];

  function start() {
    if (ac) { if (ac.state !== 'running') ac.resume().catch(() => {}); return; }
    const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return;
    try { ac = new AC(); } catch (e) { return; }
    const comp = ac.createDynamicsCompressor(); comp.threshold.value = -16; comp.ratio.value = 5;
    master = ac.createGain(); master.gain.value = muted ? 0 : 0.8; master.connect(comp); comp.connect(ac.destination);
    filt = ac.createBiquadFilter(); filt.type = 'lowpass'; filt.frequency.value = 700; filt.Q.value = 0.8;
    musicBus = ac.createGain(); musicBus.gain.value = 0.5; musicBus.connect(filt); filt.connect(master);
    sfxBus = ac.createGain(); sfxBus.gain.value = 0.75; sfxBus.connect(master);
    delay = ac.createDelay(1); delay.delayTime.value = S16 * 3; const fb = ac.createGain(); fb.gain.value = 0.38; const wet = ac.createGain(); wet.gain.value = 0.3;
    delay.connect(fb); fb.connect(delay); delay.connect(wet); wet.connect(filt); wet.connect(sfxBus);
    noiseBuf = ac.createBuffer(1, ac.sampleRate, ac.sampleRate); const d = noiseBuf.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    const w = ac.createBufferSource(); w.buffer = noiseBuf; w.loop = true; windF = ac.createBiquadFilter(); windF.type = 'bandpass'; windF.frequency.value = 400; windF.Q.value = 0.6; windG = ac.createGain(); windG.gain.value = 0; w.connect(windF); windF.connect(windG); windG.connect(master); w.start();
    nextT = ac.currentTime + 0.08; timer = setInterval(tick, 40);
    if (ac.state !== 'running') ac.resume().catch(() => {});
  }
  function tone(t, f, dur, type, vol, bus, o = {}) {
    const os = ac.createOscillator(), g = ac.createGain(); os.type = type; os.frequency.setValueAtTime(f, t);
    if (o.to) os.frequency.exponentialRampToValueAtTime(o.to, t + dur);
    g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(vol, t + (o.att || 0.004)); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    os.connect(g); if (o.det) os.detune.value = o.det; g.connect(bus); if (o.echo) g.connect(delay); os.start(t); os.stop(t + dur + 0.03);
  }
  function hiss(t, dur, freq, vol, bus, o = {}) {
    const s = ac.createBufferSource(), f = ac.createBiquadFilter(), g = ac.createGain(); s.buffer = noiseBuf; s.loop = true; f.type = o.type || 'highpass'; f.frequency.setValueAtTime(freq, t); if (o.to) f.frequency.exponentialRampToValueAtTime(o.to, t + dur); f.Q.value = o.q || 0.7;
    g.gain.setValueAtTime(o.att ? 0.0001 : vol, t); if (o.att) g.gain.linearRampToValueAtTime(vol, t + o.att); g.gain.exponentialRampToValueAtTime(0.0001, t + dur); s.connect(f); f.connect(g); g.connect(bus); s.start(t, Math.random() * 0.8); s.stop(t + dur + 0.03);
  }
  const note = (deg, oct = 0) => { const n = scale.length; return root + scale[((deg % n) + n) % n] + 12 * (Math.floor(deg / n) + oct); };
  function tick() {
    if (!ac || ac.state !== 'running') return;
    if (nextT < ac.currentTime - 0.3) nextT = ac.currentTime + 0.05;
    while (nextT < ac.currentTime + 0.16) { seq(step, nextT); step = (step + 1) % 256; nextT += S16; }
  }
  function seq(s, t) {
    const b = s % 16, bar = (s >> 4) % 4, ch = PROG[bar], big = (s >> 6) % 4, lv = playing ? heat : 0.12;
    if (playing) {
      if (b % 4 === 0) { tone(t, 150, 0.2, 'sine', 0.85, musicBus, { to: 42 }); hiss(t, 0.02, 3000, 0.16, musicBus); }
      if (b % 8 === 4) { hiss(t, 0.16, 1500, 0.24, musicBus, { type: 'bandpass' }); tone(t, 210, 0.09, 'triangle', 0.22, musicBus, { to: 130 }); }
      if (b % 2 === 0 && lv > 0.15) hiss(t, b % 4 === 2 ? 0.075 : 0.025, 8000, b % 4 === 2 ? 0.17 : 0.07, musicBus);
      if (lv > 0.55) hiss(t, 0.02, 9500, 0.05, musicBus);
      if ([0, 3, 6, 8, 11, 14].includes(b)) { const f = mtof(note(ch, -2) + (b === 14 ? 12 : 0)); tone(t, f, 0.17, 'sawtooth', 0.27, musicBus); tone(t, f / 2, 0.18, 'square', 0.13, musicBus); }
    }
    const pat = [0, 2, 4, 5, 4, 2, 7, 5]; if (lv > 0.08 && b % 2 === 0) tone(t, mtof(note(ch + pat[(b / 2 + big) % 8], 0)), 0.17, 'triangle', playing ? 0.13 : 0.09, musicBus, { echo: 1 });
    if (playing && lv > 0.4 && b % 2 === 1) tone(t, mtof(note(ch + pat[(b + big * 3) % 8], 1)), 0.1, 'square', 0.035 + 0.04 * lv, musicBus, { echo: 1 });
    if (surge && b % 4 !== 3) { const n = mtof(note(ch + [4, 7, 5, 9, 7, 11, 9, 7, 5, 7, 4, 5][(s * 5) % 12], 1)); tone(t, n, 0.15, 'sawtooth', 0.09, musicBus, { det: 9, echo: 1 }); tone(t, n, 0.15, 'sawtooth', 0.09, musicBus, { det: -9 }); }
    if (b === 0) for (const k of [0, 2, 4]) for (const de of [-6, 6]) tone(t, mtof(note(ch + k, 0)), S16 * 17, 'sawtooth', 0.028, musicBus, { att: 0.25, det: de });
  }
  const now = () => ac.currentTime;
  const on = f => (...a) => { if (ac && ac.state === 'running' && !muted) f(...a); };
  return {
    start, step: tick,
    set(o) {
      if ('playing' in o) playing = o.playing; if ('heat' in o) heat = o.heat; if ('surge' in o) surge = o.surge; if (o.world) { scale = o.world.scale; root = o.world.root; }
      if (!ac) return; const t = now();
      filt.frequency.setTargetAtTime(o.under ? 380 : surge ? 14000 : playing ? 1300 + 7000 * heat * heat : 900, t, 0.14);
      if ('speed' in o) { windG.gain.setTargetAtTime(playing ? 0.02 + o.speed * 0.085 : 0.008, t, 0.12); windF.frequency.setTargetAtTime(300 + o.speed * 1500, t, 0.12); }
    },
    mute(m) { muted = m; if (ac) master.gain.setTargetAtTime(m ? 0 : 0.8, now(), 0.02); },
    pause(p) { if (ac) (p ? ac.suspend() : ac.resume()).catch(() => {}); },
    spark: on(n => { const t = now(), f = mtof(note(Math.min(n, 14), 1)); tone(t, f, 0.13, 'triangle', 0.24, sfxBus, { echo: 1 }); tone(t + 0.03, f * 2, 0.1, 'sine', 0.12, sfxBus); }),
    graze: on((n, hard) => { const t = now(); hiss(t, 0.24, 700, hard ? 0.5 : 0.32, sfxBus, { type: 'bandpass', to: 5200, q: 1.6, att: 0.03 }); tone(t, mtof(note(4 + (n % 10), 0)), 0.22, 'square', hard ? 0.14 : 0.08, sfxBus, { echo: 1 }); }),
    hop: on(() => { const t = now(); tone(t, 220, 0.2, 'sine', 0.3, sfxBus, { to: 620 }); hiss(t, 0.2, 900, 0.22, sfxBus, { to: 4000 }); }),
    land: on(() => { const t = now(); tone(t, 120, 0.14, 'sine', 0.35, sfxBus, { to: 50 }); hiss(t, 0.25, 2600, 0.2, sfxBus, { to: 700, type: 'bandpass' }); }),
    ring: on(() => { const t = now(); [0, 2, 4, 7].forEach((k, i) => tone(t + i * 0.035, mtof(note(k, 1)), 0.3, 'triangle', 0.18, sfxBus, { echo: 1 })); hiss(t, 0.5, 400, 0.3, sfxBus, { type: 'bandpass', to: 6000, att: 0.08 }); }),
    surge: on(() => { const t = now(); tone(t, 90, 0.7, 'sawtooth', 0.32, sfxBus, { to: 900 }); hiss(t, 0.9, 300, 0.5, sfxBus, { type: 'bandpass', to: 9000, att: 0.2 }); [0, 4, 7, 9].forEach((k, i) => tone(t + 0.08 * i, mtof(note(k, 1)), 0.5, 'sawtooth', 0.1, sfxBus, { echo: 1 })); }),
    smash: on(() => { const t = now(); hiss(t, 0.3, 2200, 0.5, sfxBus, { type: 'lowpass', to: 200 }); tone(t, 170, 0.22, 'square', 0.25, sfxBus, { to: 45 }); tone(t, 1300 + Math.random() * 900, 0.12, 'triangle', 0.14, sfxBus, { to: 500, echo: 1 }); }),
    crash: on(() => { const t = now(); hiss(t, 1.2, 3500, 0.9, sfxBus, { type: 'lowpass', to: 90 }); tone(t, 210, 0.9, 'sawtooth', 0.5, sfxBus, { to: 28 }); for (let i = 0; i < 6; i++) tone(t + 0.05 + i * 0.05, 900 + Math.random() * 2600, 0.3, 'triangle', 0.08, sfxBus, { to: 300, echo: 1 }); }),
    shield: on(() => { const t = now(); tone(t, 500, 0.4, 'sine', 0.3, sfxBus, { to: 1500, echo: 1 }); }),
    broken: on(() => { const t = now(); tone(t, 1500, 0.4, 'sawtooth', 0.25, sfxBus, { to: 160 }); hiss(t, 0.4, 3000, 0.4, sfxBus); }),
    ui: on(() => tone(now(), 660, 0.07, 'triangle', 0.18, sfxBus)),
    win: on(() => { const t = now(); [0, 2, 4, 7, 9].forEach((k, i) => tone(t + i * 0.07, mtof(note(k, 1)), 0.45, 'triangle', 0.2, sfxBus, { echo: 1 })); }),
    thunder: on(() => { const t = now() + 0.15; hiss(t, 2.2, 500, 0.55, sfxBus, { type: 'lowpass', to: 60, att: 0.05 }); }),
  };
})();
