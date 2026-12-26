// Glasswake game logic: course generation, flight, scoring, progression and interface.
{
  const $ = id => document.getElementById(id);
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v)), lerp = (a, b, t) => a + (b - a) * t;
  const smooth = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
  const fmt = n => Math.floor(n).toLocaleString('en-GB');
  const calm = matchMedia('(prefers-reduced-motion:reduce)').matches;
  const FIELD = 8.6, AHEAD = 340;

  // ---------- saved progress ----------
  const KEY = 'glasswake.v1';
  const fresh = () => ({ v: 1, bank: 0, best: 0, bestDist: 0, runs: 0, craft: 'tern', owned: ['tern'], up: { surge: 0, magnet: 0, charge: 0 }, level: 0, done: 0, missions: [], daily: { day: '', best: 0 }, mute: false, seen: {} });
  let save = fresh();
  const adopt = d => { if (d && d.v === 1) save = Object.assign(fresh(), d, { up: Object.assign(fresh().up, d.up), seen: Object.assign({}, d.seen) }); };
  try { adopt(JSON.parse(localStorage.getItem(KEY))); } catch (e) { /* private mode: play without saved progress */ }
  let cloud = null, cloudBusy = false, cloudDirty = false;
  function persist() {
    try { localStorage.setItem(KEY, JSON.stringify(save)); } catch (e) { /* see above */ }
    cloudDirty = true; pushCloud();
  }
  async function pushCloud() {
    if (!cloud || cloudBusy || !cloudDirty) return;
    cloudBusy = true; cloudDirty = false;
    try { await cloud.set(JSON.parse(JSON.stringify(save))); } catch (e) { cloud = null; }
    cloudBusy = false; if (cloudDirty) pushCloud();
  }
  (async () => { // the same progress on every device, when the host offers storage
    try {
      if (!window.claude || !window.claude.use) return;
      const [db, user] = await Promise.all([window.claude.use('db'), window.claude.use('user')]);
      if (!db || !user) return; const id = await user.id(); if (!id) return;
      const ref = db.doc('data/users/' + id + '/saves/main'), snap = await ref.get();
      if (snap.metadata && snap.metadata.fromCache && !snap.exists) return;
      const there = snap.exists ? JSON.parse(JSON.stringify(snap.data())) : null;
      if (there && there.runs > save.runs && (state === 'menu' || state === 'boot')) { adopt(there); try { localStorage.setItem(KEY, JSON.stringify(save)); } catch (e) { /* fine */ } GFX.setCraft(craftDef()); refreshMenu(); }
      cloud = ref; if (!there || there.runs < save.runs) { cloudDirty = true; pushCloud(); }
    } catch (e) { /* offline or not signed in */ }
  })();
  const craftDef = () => CRAFT.find(c => c.id === save.craft) || CRAFT[0];

  // ---------- missions ----------
  const MT = {
    dist: { n: t => 800 + t * 450, txt: n => `Fly ${fmt(n)} m in one run` },
    graze: { n: t => 8 + t * 5, txt: n => `Graze ${n} obstacles in one run` },
    razor: { n: t => 2 + t * 2, txt: n => `Pull off ${n} razor grazes in one run` },
    spark: { n: t => 40 + t * 25, txt: n => `Collect ${n} sparks in one run` },
    ring: { n: t => 4 + t * 3, txt: n => `Fly through ${n} rings`, cum: 1 },
    hop: { n: t => 5 + t * 4, txt: n => `Hop ${n} light fences`, cum: 1 },
    smash: { n: t => 6 + t * 6, txt: n => `Smash ${n} obstacles while surging`, cum: 1 },
    mult: { n: t => Math.min(4 + t, 14), txt: n => `Reach a x${n} multiplier` },
    surges: { n: t => 2 + Math.floor(t * 0.7), txt: n => `Trigger ${n} surges in one run` },
    score: { n: t => 6000 * Math.pow(1.35, Math.min(t, 14)), txt: n => `Score ${fmt(n)} in one run` },
  };
  function fillMissions() {
    const keys = Object.keys(MT), start = ['graze', 'spark', 'hop'];
    while (save.missions.length < 3) {
      const used = save.missions.map(m => m.k), pick = save.done < 1 && start.find(k => !used.includes(k));
      const free = keys.filter(k => !used.includes(k) && k !== save.last), k = pick || free[Math.floor(Math.random() * free.length)];
      const n = MT[k].n(Math.floor(save.done / 3)); save.missions.push({ k, n: Math.round(n), p: 0 });
    }
  }
  fillMissions();
  function mission(k, v, add) {
    if (state !== 'run') return;
    for (const m of save.missions) if (m.k === k && !m.done) {
      m.p = add ? m.p + v : Math.max(m.p, v);
      if (m.p >= m.n) { m.p = m.n; m.done = true; toast('Mission complete', MT[k].txt(m.n)); SND.win(); }
    }
  }
  function settleMissions() { // returns the list that was finished this run
    const fin = save.missions.filter(m => m.done), before = Math.floor(save.done / 3);
    for (const m of fin) { save.done++; save.bank += missionPay(); save.last = m.k; }
    save.missions = save.missions.filter(m => !m.done); for (const m of save.missions) if (!MT[m.k].cum) m.p = 0;
    fillMissions(); save.level = Math.min(10, Math.floor(save.done / 3)); return { fin, up: Math.floor(save.done / 3) > before && save.level };
  }
  const missionPay = () => 75 + Math.min(save.done, 40) * 10;

  // ---------- upgrades ----------
  const UPS = {
    surge: { name: 'Surge time', txt: l => `${(4.5 + l * 0.6).toFixed(1)} s of surge` },
    magnet: { name: 'Magnet time', txt: l => `${8 + l * 2} s of magnet` },
    charge: { name: 'Surge charge', txt: l => `Fills ${l * 9}% faster` },
  };
  const upCost = l => [120, 300, 800, 2000, 5000][l];

  // ---------- run state ----------
  let state = 'boot', rng = Math.random, daily = false;
  const R = {}; // everything about the current run
  const ship = { x: 0, y: 0.75, vy: 0, tx: 0, vx: 0, roll: 0, pitch: 0, air: false };
  let obs = [], items = [], scen = [], pts = [], genS = 0, scenS = 0, archS = 0, segN = 0, lastSeg = '', restAt = 3;
  let menuMix = 1, shake = 0, slow = 1, hitstop = 0, flash = 0, expoKick = 0, bolt = 4, ambient = 0, T = 0, deadT = 0;

  const mulberry = a => () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
  const today = () => { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
  const rr = (a, b) => a + (b - a) * rng(), ri = (a, b) => Math.floor(rr(a, b + 0.999)), chance = p => rng() < p;
  const speedAt = s => 47 + 49 * (1 - Math.exp(-s / 4200));
  const diffAt = s => clamp(s / 7500, 0, 1);
  const worldAt = s => Math.max(0, Math.floor(s / WORLD_LEN)) % WORLDS.length;

  function pathAt(s) {
    let i = pts.length - 1; if (i < 0) return 0; if (s >= pts[i].s) return pts[i].x;
    while (i > 0 && pts[i - 1].s > s) i--;
    if (i === 0) return pts[0].x; const a = pts[i - 1], b = pts[i];
    return lerp(a.x, b.x, smooth(a.s, b.s, s));
  }
  const corridor = s => lerp(2.85, 1.65, diffAt(s));
  function rock(s, x, r, h, slack = 0) {
    const cw = corridor(s) + slack;
    for (let k = -1; k <= 1; k += 0.5) if (Math.abs(x - pathAt(s + k * (r + 2))) < cw + r) return false;
    for (let i = obs.length - 1; i >= 0 && i > obs.length - 26; i--) { const o = obs[i]; if (o.t === 'rock' && Math.hypot(o.s - s, o.x - x) < (o.r + r) * 0.8) return false; }
    obs.push({ t: 'rock', s, x, r, h, v: Math.floor(rng() * 3), ry: rng() * 6.28, seed: rng(), w: ROCKS[WORLDS[worldAt(s)].rock] ? WORLDS[worldAt(s)].rock : 0 }); return true;
  }
  function turn(gap, k = 1) { // next point on the guaranteed safe line
    const last = pts[pts.length - 1], m = Math.min(9, 13 * gap / speedAt(genS)) * k; let x;
    do x = last.x + rr(-m, m); while (Math.abs(x) > FIELD - 1.6);
    genS += gap; pts.push({ s: genS, x }); return x;
  }
  function sparks(s0, s1, y = 0.9) { const step = 3.4 * speedAt(s0) / 50; for (let s = s0; s < s1; s += step) items.push({ t: 'spark', s, x: pathAt(s), y }); }

  const SEG = {
    scatter(gap) {
      for (let i = 0, n = ri(4, 6); i < n; i++) {
        turn(gap); const s = genS, c = 2 + Math.round(diffAt(s) * 2.4);
        const side = chance(0.5) ? 1 : -1, r = rr(1.2, 2); rock(s, pathAt(s) + side * (corridor(s) + r + rr(0.3, 0.9)), r, rr(4, 7), 0.1);
        for (let k = 0; k < c; k++) rock(s + rr(-gap * 0.3, gap * 0.3), rr(-10, 10), rr(1.1, 2.3), rr(3.4, 8));
        if (chance(0.5)) sparks(s - gap * 0.45, s + gap * 0.1);
      }
    },
    slalom(gap) {
      let side = chance(0.5) ? 1 : -1; const n = ri(4, 7), s0 = genS;
      for (let i = 0; i < n; i++) {
        genS += gap * 0.92; const x = side * rr(2.4, 4.6); pts.push({ s: genS, x });
        const r = rr(1.9, 2.8); rock(genS, x - side * (corridor(genS) + r + 0.35), r, rr(4.5, 8), 0.1);
        rock(genS + rr(-3, 3), x + side * (corridor(genS) + 1.5 + 0.7), 1.4, rr(3.5, 6), 0.1); side = -side;
      }
      sparks(s0 + gap * 0.5, genS);
    },
    wall(gap) {
      for (let i = 0, n = ri(2, 4); i < n; i++) {
        turn(gap * 1.2); const s = genS;
        for (let x = -11.5; x <= 11.5; x += 2.7) rock(s + rr(-1.2, 1.2), x + rr(-0.3, 0.3), rr(1.35, 1.6), rr(4, 8), 0.15);
        sparks(s - 8, s + 9);
      }
    },
    fence(gap) {
      const n = 1 + (diffAt(genS) > 0.15 && chance(0.55) ? 1 : 0) + (diffAt(genS) > 0.5 && chance(0.4) ? 1 : 0);
      for (let i = 0; i < n; i++) {
        turn(gap * 1.35, 0.5); const s = genS, v = speedAt(s);
        obs.push({ t: 'fence', s, x: 0, r: 99, h: 1.1, seed: 0 });
        for (let k = -3; k <= 3; k++) { const q = k / 4; items.push({ t: 'spark', s: s + q * v * 0.34, x: pathAt(s), y: 0.95 + 2.1 * (1 - q * q) }); }
        if (diffAt(s) > 0.35 && chance(0.5)) for (const e of [-1, 1]) rock(s, pathAt(s) + e * (corridor(s) + 1.7 + 0.9), 1.6, rr(4, 7), 0.4);
      }
      genS += gap * 0.25; pts.push({ s: genS, x: pts[pts.length - 1].x });
    },
    mines(gap) {
      for (let i = 0, n = ri(3, 5); i < n; i++) {
        turn(gap * 1.05); const s = genS, e = chance(0.5) ? 1 : -1;
        for (const k of [e, -e]) { const amp = rr(1.3, 2.8), cx = pathAt(s) + k * (corridor(s) + amp + 1.45); if (Math.abs(cx) < 13) obs.push({ t: 'mine', s, x: cx, cx, amp, w: rr(1.8, 3) * (chance(0.5) ? 1 : -1), ph: rng() * 6.28, r: 1, h: 2.3, seed: rng() }); }
        if (chance(0.6)) sparks(s - gap * 0.4, s);
      }
    },
    squeeze() {
      const v = speedAt(genS), n = ri(9, 15), s0 = genS;
      for (let i = 0; i < n; i++) {
        const last = pts[pts.length - 1].x, m = 3.1; let x; do x = last + rr(-m, m); while (Math.abs(x) > FIELD - 2.2); genS += 17 * v / 55; pts.push({ s: genS, x });
      }
      const end = genS, step = 5.4; for (let s = s0 + v * 0.35; s < end; s += step) for (const e of [-1, 1]) { const r = rr(1.35, 1.75); for (let q = 0.45; q < 3; q += 0.5) if (rock(s, pathAt(s) + e * (corridor(s) + r + q), r, rr(3.5, 7.5), 0.35)) break; }
      sparks(s0 + v * 0.4, end);
    },
    rings(gap) {
      for (let i = 0; i < 3; i++) { turn(gap * 0.85, 0.75); items.push({ t: 'ring', s: genS, x: pathAt(genS), y: 1.5 }); }
      sparks(genS - gap * 1.7, genS); if (R.nextPower <= genS) { items.push({ t: chance(0.5) ? 'magnet' : 'shield', s: genS + gap * 0.4, x: pathAt(genS), y: 1.1 }); R.nextPower = genS + rr(700, 1300); }
    },
  };
  function generate(limit) {
    while (genS < limit) {
      const s = genS, d = diffAt(s), gap = speedAt(s) * lerp(0.98, 0.56, d);
      let bag = ['scatter', 'scatter']; if (s > 220) bag.push('slalom', 'fence'); if (s > 480) bag.push('wall', 'slalom'); if (s > 850) bag.push('mines', 'fence', 'wall'); if (s > 1300) bag.push('squeeze', 'squeeze', 'mines');
      bag = bag.filter(b => b !== lastSeg); let seg = bag[Math.floor(rng() * bag.length)];
      if (segN === 2 && !save.seen.hop) seg = 'fence';
      if (segN >= restAt) { seg = 'rings'; restAt = segN + ri(3, 5); }
      segN++; lastSeg = seg; SEG[seg](gap); genS += gap * 0.45; pts.push({ s: genS, x: pts[pts.length - 1].x });
    }
    while (pts.length > 3 && pts[1].s < R.dist - 60) pts.shift();
  }
  let srng = mulberry(5);
  function scenery(limit) {
    const q = (a, b) => a + (b - a) * srng();
    while (scenS < limit) {
      scenS += q(7, 15); const w = WORLDS[worldAt(scenS)].rock;
      for (const e of [-1, 1]) {
        if (srng() < 0.6) { const far = srng(), x = e * (15 + far * far * 70), r = q(1.8, 4.4) + far * 8; scen.push({ s: scenS + q(-5, 5), x: x + e * r, r, h: q(5, 13) * (1 + far * 1.7), v: Math.floor(srng() * 3), ry: srng() * 6.28, seed: srng(), w }); }
      }
    }
    while (archS < limit) {
      const border = (Math.floor(archS / WORLD_LEN) + 1) * WORLD_LEN, next = archS + q(260, 420);
      archS = archS < border - 1 && next > border - 160 ? border : next; const big = archS === border;
      scen.push({ arch: 1, s: archS, x: 0, r: big ? 19 : q(16, 22), h: big ? 21 : q(13, 24), ry: big ? 0 : q(-0.3, 0.3), seed: srng(), w: WORLDS[worldAt(archS + 1)].rock });
    }
  }

  function resetCourse(seed) {
    rng = seed === null ? Math.random : mulberry(seed); srng = mulberry(seed === null ? (Math.random() * 1e9) | 0 : seed + 1);
    obs = []; items = []; scen = []; genS = 90; scenS = -30; archS = 40; segN = 0; lastSeg = ''; restAt = 3; pts = [{ s: -20, x: 0 }, { s: 90, x: 0 }];
  }
  function newRun(isDaily) {
    daily = !!isDaily; const c = craftDef();
    Object.assign(R, { dist: 0, score: 0, sparks: 0, combo: c.combo || 0, comboT: c.combo ? 8 : 0, top: 1, heat: 0, surge: 0, ghost: 0, boost: 0, magnet: 0, shield: c.shield ? 1 : 0, t: 0, chain: 0, chainT: 0,
      graze: 0, razor: 0, ring: 0, hop: 0, smash: 0, surges: 0, speed: 47, revived: false, world: 0, nextPower: 500, bestPassed: false, banked: 0, dead: false });
    let h = 0; for (const ch of today()) h = h * 31 + ch.charCodeAt(0) | 0;
    resetCourse(daily ? Math.abs(h) : null);
    Object.assign(ship, { x: 0, y: 0.75, vy: 0, tx: 0, vx: 0, roll: 0, pitch: 0, air: false }); GFX.craft.visible = true; GFX.trailVis(true);
    slow = 1; hitstop = 0; shake = 0; deadT = 0; keyV = 0; mouseLive = false; state = 'run'; show('hud'); hud(true);
    SND.start(); SND.set({ playing: true, heat: 0.1, surge: false, world: WORLDS[0] });
    banner(daily ? 'Daily course' : WORLDS[0].name, daily ? 'Same course for everyone today' : '');
    hints = []; if (!save.seen.steer) hints.push({ k: 'steer', at: 0.4, txt: touch ? 'Slide your thumb to steer' : 'Move the mouse or use the arrow keys' });
    if (!save.seen.graze) hints.push({ k: 'graze', at: 5, txt: 'Fly close to obstacles to charge your surge' });
  }

  // ---------- events ----------
  const mult = () => 1 + Math.min(11, Math.floor(R.combo / 4)) + save.level;
  function addCombo(n) { R.combo = Math.min(R.combo + n, 47); R.comboT = 3.8; const m = mult(); if (m > R.top) { R.top = m; mission('mult', m); } }
  function heatUp(n) {
    if (R.surge > 0) { R.surge = Math.min(R.surgeMax, R.surge + n * 0.012); return; }
    R.heat += n * (1 + save.up.charge * 0.09); if (R.heat >= 100) surge();
  }
  function surge() {
    R.heat = 0; R.surgeMax = R.surge = (4.5 + save.up.surge * 0.6) * (craftDef().surge || 1); R.surges++; mission('surges', R.surges); SND.surge(); SND.set({ surge: true }); flash = calm ? 0.15 : 0.7; shake = 0.5; buzz(60); pop('Surge', 'big');
    for (let i = 0; i < 46; i++) { const a = i / 46 * 6.28; GFX.emit(ship.x, ship.y, 0.5, Math.cos(a) * 16, Math.sin(a) * 9 + 3, -R.speed * 0.8 + Math.random() * 8, [2.4, 1.3, 0.4], 0.22, 0.7, { drift: 0.8 }); }
  }
  function burst(o, col, n, power) {
    const z = R.dist - o.s;
    for (let i = 0; i < n; i++) GFX.emit(o.x + rand(-1, 1) * Math.min(o.r, 2), 0.5 + Math.random() * Math.min(o.h, 4), z, rand(-1, 1) * power, rand(0.1, 1) * power, -R.speed * rand(0.3, 1.1), col, rand(0.1, 0.3), rand(0.4, 1), { g: 16 });
  }
  const rand = (a, b) => a + Math.random() * (b - a);
  let chips = [];
  function shatter(o) {
    const c = clamp(o.r, 1, 3), z = R.dist - o.s;
    for (let i = 0; i < 16; i++) chips.push({ x: o.x + rand(-c, c), y: rand(0.4, Math.min(o.h, 5)), z, vx: rand(-13, 13), vy: rand(3, 16), vz: -R.speed * rand(0.55, 1.25), r: rand(0.18, 0.75), a: rand(0, 6), va: rand(-9, 9), l: 1.4, w: o.w || 0, g: o.t === 'rock' ? 0 : 1 });
    if (chips.length > 85) chips.splice(0, chips.length - 85);
  }
  function smash(o) {
    o.dead = true; shatter(o); burst(o, [2.6, 1.2, 0.35], 14, 14); SND.smash(); shake = Math.max(shake, 0.55); hitstop = calm ? 0 : 0.035; R.smash++; mission('smash', 1, true); addCombo(1); R.score += 150 * mult(); buzz(18); pop('+' + fmt(150 * mult()), 'warm');
  }
  function crash(o) {
    if (R.shield) { R.shield = 0; R.ghost = 1.4; o.dead = true; shatter(o); burst(o, [0.5, 1.8, 2.2], 26, 16); SND.broken(); shake = 0.9; hitstop = 0.06; buzz([30, 30, 50]); pop('Shield lost', 'cool'); return; }
    state = 'dying'; deadT = 0; slow = 0.12; shake = calm ? 0.3 : 1.5; flash = calm ? 0.2 : 0.9; SND.crash(); SND.set({ playing: false, surge: false, under: true }); buzz([60, 40, 140]);
    GFX.craft.visible = false; GFX.trailVis(false); const e = GFX.mats.craft.uniforms.uEngine.value;
    for (let i = 0; i < 130; i++) { const a = Math.random() * 6.28, p = rand(3, 24); GFX.emit(ship.x, ship.y + 0.3, 0, Math.cos(a) * p, rand(0, 1) * p, Math.sin(a) * p * 0.6 - R.speed * 0.3, i % 3 ? [2.8, 1.1, 0.3] : [e.x * 3, e.y * 3, e.z * 3], rand(0.08, 0.34), rand(0.5, 1.5), { g: 12, drift: 0.35 }); }
    for (let i = 0; i < 26; i++) chips.push({ x: ship.x, y: ship.y + 0.3, z: 0, vx: rand(-14, 14), vy: rand(3, 17), vz: rand(-24, 4) - R.speed * 0.3, r: rand(0.12, 0.4), a: rand(0, 6), va: rand(-12, 12), l: 2, w: 0, g: 0.15 });
  }
  function buzz(p) { try { if (navigator.vibrate && !save.mute) navigator.vibrate(p); } catch (e) { /* unsupported */ } }
  let hopBuf = 0;
  function hop() { if (state === 'run') hopBuf = 0.14; }

  function finish() {
    state = 'over'; save.runs++; const gain = R.sparks - R.banked; R.banked = R.sparks; save.bank += gain;
    const prev = daily ? (save.daily.day === today() ? save.daily.best : 0) : save.best, isBest = R.score > prev, had = prev > 0;
    if (daily) { save.daily = { day: today(), best: Math.max(prev, Math.floor(R.score)) }; } else save.best = Math.max(save.best, Math.floor(R.score));
    if (!daily) save.bestDist = Math.max(save.bestDist, Math.floor(R.dist));
    const shown = save.missions.map(m => Object.assign({}, m)), res = settleMissions(); persist();
    $('oTitle').textContent = isBest && had ? 'New best' : isBest ? 'First flight' : R.score > prev * 0.85 ? 'So close' : 'Wrecked';
    $('oScore').textContent = fmt(R.score); $('oSub').textContent = isBest ? (had ? `${fmt(R.score - prev)} over your old best` : 'That is the score to beat') : `${fmt(prev - R.score)} short of your best, ${fmt(prev)}`;
    $('oStats').innerHTML = [['Distance', fmt(R.dist) + ' m'], ['Grazes', R.graze], ['Top multiplier', 'x' + R.top], ['Sparks', '+' + fmt(R.sparks)]].map(([a, b]) => `<div><dt>${a}</dt><dd>${b}</dd></div>`).join('');
    $('oMis').innerHTML = shown.map(misRow).join('') + (res.up ? `<li class="up">Rank ${save.level}: every multiplier is now +${save.level}</li>` : '');
    const nxt = CRAFT.find(c => !save.owned.includes(c.id)); $('oNext').textContent = nxt ? (save.bank >= nxt.cost ? `You can afford the ${nxt.name}` : `${fmt(nxt.cost - save.bank)} sparks to the ${nxt.name}`) : `${fmt(save.bank)} sparks banked`;
    const can = !R.revived && !daily && save.bank >= reviveCost(); $('bRev').hidden = !can; $('bRev').textContent = `Carry on for ${reviveCost()} sparks`;
    show('over'); if (isBest && had) SND.win(); overAt = performance.now();
  }
  let overAt = 0; const reviveCost = () => 100 + Math.floor(R.dist / 1000) * 50;
  function revive() {
    if (R.revived || save.bank < reviveCost()) return; save.bank -= reviveCost(); persist(); R.revived = true; state = 'run'; slow = 1; GFX.craft.visible = true; GFX.trailVis(true); clearAhead(R.speed * 1.6); R.ghost = 2.4; ship.y = 0.75; ship.vy = 0; ship.x = ship.tx = pathAt(R.dist + 30); mouseLive = false; show('hud'); SND.set({ playing: true, under: false }); SND.shield(); flash = 0.4;
  }
  function clearAhead(d) { for (const o of obs) if (!o.dead && o.s > R.dist - 3 && o.s < R.dist + d) { o.dead = true; if (o.s < R.dist + d * 0.6) shatter(o); } }

  // ---------- simulation ----------
  let hints = [];
  function step(dt) {
    T += dt; const real = dt;
    if (hitstop > 0) { hitstop -= dt; dt *= 0.08; }
    if (state === 'dying') { deadT += real; slow = deadT < 0.35 ? 0.12 : lerp(slow, 0.45, real * 3); if (deadT > 1.0) finish(); }
    if (state === 'over') slow = lerp(slow, 0.12, real * 2);
    dt *= slow; if (state === 'pause') dt = 0;
    const live = state === 'run', demo = state === 'menu' || state === 'boot';
    U.uTime.value += dt; R.t += dt;

    let v = demo ? 30 : speedAt(R.dist);
    if (live) { R.boost = Math.max(0, R.boost - dt * 0.7); const k = R.surge > 0 ? 1.42 : 1 + R.boost * 0.16; R.speed = lerp(R.speed, v * k, 1 - Math.exp(-dt * 5)); } else if (demo) R.speed = v; else R.speed = lerp(R.speed, 26, 1 - Math.exp(-dt * 2));
    const travel = R.speed * dt, before = R.dist; R.dist += travel;
    if (!demo) generate(R.dist + AHEAD); scenery(R.dist + AHEAD + 60);

    // steering
    if (live) {
      if (window.GW_BOT) window.GW_BOT(R, ship, obs, pathAt, hop);
      else {
        const k = (keys.l ? -1 : 0) + (keys.r ? 1 : 0); keyV = lerp(keyV, k * 25, 1 - Math.exp(-dt * (k ? 11 : 20))); if (Math.abs(keyV) > 0.1) { ship.tx += keyV * dt; mouseLive = false; }
        if (mouseLive) ship.tx = clamp(mouseX, -1, 1) * FIELD;
      }
      ship.tx = clamp(ship.tx, -FIELD, FIELD);
      const nx = lerp(ship.x, ship.tx, 1 - Math.exp(-dt * 19)), mv = clamp(nx - ship.x, -46 * dt, 46 * dt); ship.x += mv; ship.vx = lerp(ship.vx, dt > 0 ? mv / dt : 0, 1 - Math.exp(-dt * 14));
      hopBuf -= dt; if (hopBuf > 0 && !ship.air) { ship.air = true; ship.vy = 14.6; hopBuf = 0; SND.hop(); for (let i = 0; i < 16; i++) GFX.emit(ship.x + rand(-1, 1), 0.2, rand(0, 2), rand(-5, 5), rand(3, 9), -R.speed * 0.5, GFX.look.foam, rand(0.06, 0.16), 0.5, { g: 22, a: 0.7 }); }
      if (ship.air) { ship.vy -= (keys.d ? 95 : 41) * dt; ship.y += ship.vy * dt; if (ship.y <= 0.75) { ship.y = 0.75; ship.vy = 0; ship.air = false; SND.land(); for (let i = 0; i < 22; i++) GFX.emit(ship.x + rand(-1.4, 1.4), 0.15, rand(-1, 2), rand(-9, 9), rand(2, 8), -R.speed * rand(0.2, 0.6), GFX.look.foam, rand(0.06, 0.18), 0.55, { g: 22, a: 0.8 }); } }
      else ship.y = 0.75 + Math.sin(T * 5) * 0.045;
    } else if (demo) { ship.x = Math.sin(T * 0.5) * 1.2; ship.vx = Math.cos(T * 0.5) * 4; ship.y = 0.85 + Math.sin(T * 1.7) * 0.12; }
    ship.roll = lerp(ship.roll, clamp(-ship.vx * 0.034, -0.95, 0.95), 1 - Math.exp(-real * 12)); ship.pitch = lerp(ship.pitch, clamp(ship.vy * 0.022, -0.3, 0.35), 1 - Math.exp(-real * 12));

    if (live) collide(before, dt);
    if (live) {
      const m = mult(); R.score += travel * m * 1.0;
      if (R.combo > 0) { R.comboT -= dt; if (R.comboT <= 0) { R.combo = Math.max(0, (Math.ceil(R.combo / 4) - 1) * 4); R.comboT = 1.3; } }
      R.chainT -= dt; if (R.chainT <= 0) R.chain = 0; R.magnet = Math.max(0, R.magnet - dt); R.ghost = Math.max(0, R.ghost - dt);
      if (R.surge > 0) { R.surge -= dt; if (R.surge <= 0) { R.surge = 0; R.ghost = 1.1; clearAhead(R.speed * 0.95); SND.set({ surge: false }); flash = Math.max(flash, calm ? 0.1 : 0.35); } }
      mission('dist', R.dist); mission('score', R.score);
      const wi = Math.floor(R.dist / WORLD_LEN); if (wi !== R.world) { R.world = wi; const w = WORLDS[wi % WORLDS.length]; banner(w.name, wi >= WORLDS.length ? 'Lap ' + (Math.floor(wi / WORLDS.length) + 1) : ''); SND.set({ world: w }); SND.ring(); flash = Math.max(flash, 0.3); R.score += 500 * m; }
      if (!R.bestPassed && !daily && save.best > 0 && R.score > save.best) { R.bestPassed = true; toast('New best', 'Everything from here is extra'); SND.win(); }
      for (const h of hints) if (!h.done && R.t > h.at) { h.done = true; save.seen[h.k] = 1; hint(h.txt); break; }
      if (!save.seen.hop) { const f = obs.find(o => o.t === 'fence' && o.s > R.dist && o.s < R.dist + R.speed * 1.7); if (f && !R.fh) { R.fh = 1; hint(touch ? 'Flick up to hop the fence' : 'Press space or click to hop'); } }
      SND.set({ heat: clamp(R.combo / 28 + R.dist / 9000 + 0.12, 0, 1), speed: clamp((R.speed - 40) / 80, 0, 1) });
    }
    effects(dt, real, live, demo);
  }

  function collide(before, dt) {
    const inv = R.surge > 0 || R.ghost > 0, grace = 1.15 * (craftDef().graze || 1);
    for (const o of obs) {
      if (o.t === 'mine') o.x = o.cx + Math.sin(R.t * o.w + o.ph) * o.amp;
      if (o.dead || o.passed) continue;
      const dep = o.t === 'fence' ? 0.35 : o.r; if (o.s - dep - 1.5 > R.dist) continue;
      const near = clamp(o.s, before, R.dist), dz = Math.max(0, Math.abs(o.s - near) - 0.7), dx = Math.abs(ship.x - o.x);
      const hit = o.t === 'fence' ? dz < 0.2 && ship.y < o.h + 0.12 : ship.y < o.h && Math.pow(dx / (o.r * 0.9 + 0.62), 2) + Math.pow(dz / (o.r * 0.9), 2) < 1;
      if (hit) { if (R.surge > 0) smash(o); else if (R.ghost > 0) { o.dead = o.t !== 'fence'; if (o.dead) shatter(o); else o.passed = true; } else { crash(o); if (state !== 'run') return; } continue; }
      if (R.dist > o.s + dep * 0.4) {
        o.passed = true;
        if (o.t === 'fence') { if (R.surge <= 0) { R.hop++; save.seen.hop = 1; mission('hop', 1, true); addCombo(2); heatUp(8); R.score += 60 * mult(); pop('Clean hop', 'cool'); } continue; }
        const clear = dx - o.r * 0.9 - 0.62;
        if (clear < grace && !inv && ship.y < o.h) {
          const razor = clear < 0.42; R.graze++; mission('graze', R.graze); if (razor) { R.razor++; mission('razor', R.razor); }
          addCombo(razor ? 3 : 1); heatUp(razor ? 16 : 10); const pts = (razor ? 120 : 50) * mult(); R.score += pts; SND.graze(R.combo, razor); shake = Math.max(shake, razor ? 0.32 : 0.14); buzz(razor ? 22 : 9); pop((razor ? 'Razor +' : 'Graze +') + fmt(pts), razor ? 'hot' : '');
          const e = Math.sign(o.x - ship.x); for (let i = 0; i < (razor ? 26 : 12); i++) GFX.emit(ship.x + e * 1.7, ship.y + rand(-0.2, 0.3), rand(-1, 1), -e * rand(1, 10), rand(0, 9), -rand(5, 40), [2.8, 1.3, 0.35], rand(0.05, 0.13), rand(0.25, 0.6), { g: 18 });
        }
      }
    }
    const pull = R.magnet > 0 ? 9 : R.surge > 0 ? 5 : 0;
    for (const it of items) {
      if (it.dead) continue; const z = R.dist - it.s;
      if (pull && it.t === 'spark' && z > -38 && z < 2 && Math.abs(it.x - ship.x) < pull) { it.x = lerp(it.x, ship.x, 1 - Math.exp(-dt * 13)); it.y = lerp(it.y, ship.y + 0.2, 1 - Math.exp(-dt * 13)); }
      if (z < -1.2) continue; if (z > 3 + (R.dist - before)) { it.dead = true; continue; }
      const dx = Math.abs(it.x - ship.x), dy = Math.abs(it.y - ship.y);
      if (it.t === 'spark') { if (dx < 1.55 && dy < 1.25) { it.dead = true; const n = craftDef().sparks || 1; R.sparks += n; R.chain++; R.chainT = 0.7; R.score += 10 * mult(); heatUp(0.45); if (R.comboT > 0) R.comboT = Math.min(3.8, R.comboT + 0.25); mission('spark', R.sparks); SND.spark(R.chain); for (let i = 0; i < 5; i++) GFX.emit(it.x, it.y, z, rand(-5, 5), rand(-2, 7), -R.speed * 0.9, [2.6, 1.7, 0.5], rand(0.06, 0.13), 0.35, {}); } }
      else if (it.t === 'ring') { if (dx < 2.5) { it.dead = true; R.ring++; mission('ring', 1, true); R.boost = 1; addCombo(2); heatUp(8); R.score += 100 * mult(); SND.ring(); flash = Math.max(flash, 0.16); buzz(15); pop('Ring +' + fmt(100 * mult()), 'cool'); for (let i = 0; i < 30; i++) { const a = i / 30 * 6.28; GFX.emit(it.x + Math.cos(a) * 2.2, it.y + Math.sin(a) * 2.2, 0, Math.cos(a) * 7, Math.sin(a) * 7, -R.speed * 0.85, [0.6, 2.4, 2], 0.14, 0.5, {}); } } }
      else if (dx < 1.9 && dy < 2) { it.dead = true; SND.shield(); buzz(30); if (it.t === 'shield') { R.shield = 1; pop('Shield', 'cool'); } else { R.magnet = 8 + save.up.magnet * 2; pop('Magnet', 'warm'); } }
    }
  }

  function effects(dt, real, live, demo) {
    const w = demo ? menuWorld : worldAt(R.dist), W = WORLDS[w];
    if (demo) GFX.setWorld(w, w, 0); else { const into = R.dist % WORLD_LEN, first = R.dist < WORLD_LEN; GFX.setWorld(first ? 0 : (w + WORLDS.length - 1) % WORLDS.length, w, first ? 1 : smooth(0, 130, into)); }
    U.uScroll.value = R.dist % 512; const bd = demo ? 0.4 : 1;
    U.uBend.value.set((Math.sin(R.dist * 0.0031) * 0.00026 + Math.sin(R.dist * 0.0011 + 2) * 0.00016) * bd, demo ? 0.00001 : 0.00002);
    if (W.storm && state !== 'pause') { bolt -= real; if (bolt < 0) { bolt = rand(3, 8); flash = Math.max(flash, calm ? 0.12 : 0.55); SND.thunder(); } }
    flash = Math.max(0, flash - real * 2.4); U.uFlash.value = flash * flash * 0.8; shake = Math.max(0, shake - real * 2.6);
    const sg = R.surge > 0 ? Math.min(1, R.surge * 2) : 0; U.uSurge.value = lerp(U.uSurge.value, sg, 1 - Math.exp(-real * 8));

    // engine, spray and air streaks
    const on = GFX.craft.visible, rate = dt * 60;
    if (on && dt > 0 && !hangar) {
      const e = GFX.mats.craft.uniforms.uEngine.value;
      for (const s of [-1, 1]) if (Math.random() < rate * 0.8) GFX.emit(ship.x + s * 0.52, ship.y + 0.05, 1.8, rand(-0.6, 0.6), rand(-0.4, 0.6), rand(2, 8) - R.speed * 0.72, [e.x * 1.4, e.y * 1.4, e.z * 1.4], rand(0.06, 0.12) * (1 + sg * 1.6), 0.17, { a: 0.75 });
      if (!ship.air && !demo) for (const s of [-1, 1]) if (Math.random() < rate * (0.5 + Math.abs(ship.vx) * 0.05)) GFX.emit(ship.x + s * 0.9, 0.1, 1, s * rand(1.5, 5) - ship.vx * 0.2, rand(1.5, 5), -R.speed * 0.25, GFX.look.foam, rand(0.04, 0.11), 0.42, { g: 18, a: 0.5 });
    }
    if (dt > 0 && !demo) for (let i = 0; i < 2; i++) if (Math.random() < rate * clamp((R.speed - 48) / 60, 0.05, 1)) { const a = Math.random() * 3.14, q = rand(5, 15); GFX.emit(ship.x * 0.6 + Math.cos(a) * q, 0.6 + Math.sin(a) * q * 0.8, -110, 0, 0, 0, [1, 1, 1], 0.025, 2.2, { len: 2.5 + R.speed * 0.045, a: 0.35 + sg * 0.5 }); }
    ambient += dt; if (ambient > 0.03) {
      ambient = 0; const x = ship.x + rand(-26, 26), z = -rand(20, 95);
      if (W.rock === 2) GFX.emit(x, rand(0, 9), z, rand(-2, 2), rand(1, 5), 0, [3, 0.9, 0.15], rand(0.03, 0.09), 3, { a: 0.9 });
      else if (W.rock === 3) GFX.emit(x, rand(2, 16), z, rand(-1, 1), -2, 0, [0.8, 1, 1.1], rand(0.03, 0.07), 3, { a: 0.7 });
      else if (W.storm) for (let i = 0; i < 4; i++) GFX.emit(ship.x + rand(-22, 22), rand(6, 20), -rand(5, 60), -4, -34, 0, [0.6, 0.75, 0.75], 0.018, 0.6, { len: 0.9, a: 0.5 });
      else if (W.rock === 1) GFX.emit(x, rand(1, 10), z, 0, 0.6, 0, [1.4, 1.1, 1.1], 0.045, 3, { a: 0.5 });
    }
    GFX.stepParticles(dt, R.speed);
    for (const c of chips) { c.vy -= 30 * dt; c.x += c.vx * dt; c.y += c.vy * dt; c.z += (c.vz + R.speed) * dt; c.a += c.va * dt; c.l -= dt; if (c.y < 0.1) { c.y = 0.1; c.vy *= -0.35; c.vx *= 0.6; } }
    if (chips.length) chips = chips.filter(c => c.l > 0 && c.z < 9);
    obs = obs.filter(o => !o.dead && R.dist - o.s < 14); items = items.filter(o => !o.dead && R.dist - o.s < 8); scen = scen.filter(o => R.dist - o.s < 26);

    // craft pose, trails and camera
    const g = GFX.craft; g.position.set(ship.x, ship.y, 0); g.rotation.set(ship.pitch + (demo ? Math.sin(T * 0.9) * 0.04 : 0), -ship.vx * 0.009 + (hangar ? T * 0.55 : 0), ship.roll, 'YXZ');
    const cu = GFX.mats.craft.uniforms; cu.uPower.value = lerp(cu.uPower.value, sg + R.boost * 0.5 + 0.15, 1 - Math.exp(-real * 8)); cu.uGhost.value = R.ghost > 0 && live ? 1 : 0; cu.uHull.value = U.uSurge.value * 0.55; U.uShip.value.set(ship.x, ship.y, 0);
    if (dt > 0) { const sp = craftDef().span + 0.2, c = Math.cos(ship.roll), s = Math.sin(ship.roll); GFX.trail(0, ship.x - sp * c, ship.y + 0.3 - sp * s, 0.9, 0.05 + sg * 0.07, travelZ(dt)); GFX.trail(1, ship.x + sp * c, ship.y + 0.3 + sp * s, 0.9, 0.05 + sg * 0.07, travelZ(dt)); }

    menuMix = lerp(menuMix, demo ? 1 : 0, 1 - Math.exp(-real * (demo ? 3 : 4.2)));
    const cam = GFX.cam, asp = cam.aspect, tall = asp < 0.9, k = smooth(0, 1, menuMix), sf = clamp((R.speed - 44) / 70, 0, 1);
    const gx = ship.x * (tall ? 0.86 : 0.7), gy = (tall ? 4.5 : 3.7) + (ship.y - 0.75) * 0.35, gz = (tall ? 9.4 : 8.3) - sg * 0.9;
    const a = hangar ? 0.4 : 0.72 + Math.sin(T * 0.16) * 0.42, rad = tall ? (hangar ? 11 : 8.6) : hangar ? 10.5 : 7.6, side = tall ? 0 : innerHeight < 560 ? (hangar ? -2.4 : -0.4) : hangar ? 0 : 1.6;
    cam.position.set(lerp(gx, Math.sin(a) * rad + ship.x, k), lerp(gy, 2.3 + Math.sin(T * 0.23) * 0.5, k), lerp(gz, Math.cos(a) * rad, k));
    const lx = lerp(ship.x * (tall ? 0.9 : 0.8), ship.x - side * Math.cos(a), k), ly = lerp(tall ? 0.6 : 1.1, tall ? (hangar ? -0.6 : 1.7) : hangar ? (innerHeight < 560 ? 0.9 : -1.1) : 1.4, k), lz = lerp(-16, side * Math.sin(a), k);
    const sh = shake * shake * (calm ? 0.2 : 1); cam.position.x += Math.sin(T * 71) * sh * 0.35; cam.position.y += Math.sin(T * 93 + 1) * sh * 0.28;
    cam.up.set(Math.sin(ship.vx * 0.0052 * (1 - k)) + Math.sin(T * 57) * sh * 0.02, 1, 0); cam.lookAt(lx, ly, lz);
    cam.fov = lerp((tall ? 70 : 58) + sf * 13 + sg * 9 + R.boost * 3, tall ? 58 : 44, k);
  }
  const travelZ = dt => R.speed * dt * 0.22;

  // ---------- drawing ----------
  const U = GFX.U; let menuWorld = 0, hangar = false;
  function draw() {
    GFX.beginFrame(); const D = R.dist;
    for (const o of scen) { const z = D - o.s, up = smooth(-AHEAD - 55, -AHEAD + 40, z); if (up < 0.01) continue; if (o.arch) GFX.put('arch' + o.w, o.x, -0.4, z, o.r, o.h * up, o.r * 0.8, o.ry, o.seed); else GFX.put('rock' + o.w + o.v, o.x, 0, z, o.r, o.h * up, o.r, o.ry, o.seed); }
    for (const o of obs) {
      const z = D - o.s, up = smooth(-AHEAD, -AHEAD + 60, z); if (up < 0.01) continue;
      if (o.t === 'rock') { GFX.put('rock' + o.w + o.v, o.x, 0, z, o.r, o.h * up, o.r, o.ry, o.seed); if (z > -150) GFX.put('foam', o.x, 0.04, z, o.r * 1.75, 1, o.r * 1.75, 0, o.seed); }
      else if (o.t === 'fence') { const g = 0.25 + 0.25 * Math.sin(T * 9); for (let x = -14; x <= 18; x += 4) { GFX.put('fence', x, 0, z, 1, up, 1, 0, 0, g); if (z > -130) GFX.put('foam', x, 0.04, z, 3, 1, 1.5, 0, 0.3, 1.0); } }
      else { GFX.put('mine', o.x, 1.15 + Math.sin(T * 2 + o.ph) * 0.15, z, 1.15, 1.15 * up, 1.15, T * 1.5 + o.ph, o.seed, 0.1 + 0.15 * Math.sin(T * 7 + o.ph)); if (z > -120) GFX.put('foam', o.x, 0.04, z, 1.7, 1, 1.7, 0, o.seed, 0.5); }
    }
    for (const it of items) {
      const z = D - it.s; if (z < -230) continue; const a = T * 3.2 + it.s * 0.2;
      if (it.t === 'spark') GFX.put('spark', it.x, it.y + Math.sin(T * 4 + it.s) * 0.08, z, 0.85, 1.15, 0.85, a);
      else if (it.t === 'ring') GFX.put('ring', it.x, it.y, z, 1, 1, 1, 0, 0, 0.25 + 0.2 * Math.sin(T * 8), 0, T);
      else GFX.put(it.t, it.x, it.y + 0.3, z, 1.35, 1.35, 1.35, T * 2, 0, 0.1);
    }
    if (R.shield && GFX.craft.visible && state !== 'menu') GFX.put('shield', ship.x, ship.y + 1.5, 0.3, 0.42, 0.42, 0.42, T * 3, 0, 0.2);
    for (const c of chips) GFX.put(c.g ? 'mine' : 'chip' + c.w, c.x, c.y, c.z, c.r * (c.g ? 0.4 : 1), c.r * (c.g ? 0.4 : 1), c.r * (c.g ? 0.4 : 1), c.a, c.a, 0, c.a * 1.3);
    if (!daily && save.bestDist > 60 && state !== 'menu') { const z = D - save.bestDist; if (z > -230 && z < 8) for (const x of [-9.5, 9.5]) { GFX.put('best', x, 1.6, z, 0.5, 60, 0.6, 0, 0, 0.4); } if (z > -230 && z < 8) GFX.put('best', 0, 0.05, z, 19, 0.6, 0.6, 0, 0, 0.3); }
    GFX.endFrame();
    const sf = clamp((R.speed - 50) / 70, 0, 1), play = state === 'run' || state === 'pause', s = U.uSurge.value, q = calm ? 0.35 : 1;
    GFX.render({ blur: play ? (sf * 0.16 + s * 0.2 + R.boost * 0.07) * q : 0, ca: (play ? 0.006 + sf * 0.012 + s * 0.02 : 0.004) * q + Math.min(shake, 1) * 0.02 * q, hurt: state === 'dying' ? 1 : state === 'over' ? 0.7 : 0, sat: state === 'over' ? 0.72 : 1.12 + s * 0.12, expo: state === 'over' ? 0.72 : 1 });
  }

  // ---------- interface ----------
  const touch = matchMedia('(pointer:coarse)').matches;
  function show(id) { for (const s of ['menu', 'hud', 'over', 'paused', 'hang', 'mis']) $(s).hidden = s !== id && !(s === 'hud' && id === 'paused'); document.body.dataset.s = id; }
  const popN = [];
  function pop(txt, cls) { const e = document.createElement('b'); e.textContent = txt; e.className = cls || ''; const far = popN.length % 3; e.style.setProperty('--dx', (far - 1) * 26 + 'px'); $('pops').append(e); popN.push(e); setTimeout(() => { e.remove(); popN.splice(popN.indexOf(e), 1); }, 850); if (popN.length > 5) popN[0].remove(); }
  let tt = 0, bt = 0, ht = 0;
  function toast(a, b) { $('toast').innerHTML = ''; const s = document.createElement('strong'), p = document.createElement('span'); s.textContent = a; p.textContent = b; $('toast').append(s, p); $('toast').className = 'on'; clearTimeout(tt); tt = setTimeout(() => $('toast').className = '', 2600); }
  function banner(a, b) { $('ban').innerHTML = ''; const s = document.createElement('strong'), p = document.createElement('span'); s.textContent = a; p.textContent = b; $('ban').append(s, p); $('ban').className = ''; void $('ban').offsetWidth; $('ban').className = 'on'; clearTimeout(bt); bt = setTimeout(() => $('ban').className = '', 2400); }
  function hint(t) { $('hint').textContent = t; $('hint').className = 'on'; clearTimeout(ht); ht = setTimeout(() => $('hint').className = '', 3000); }
  const last = {};
  const set = (id, v) => { if (last[id] !== v) { last[id] = v; $(id).textContent = v; } };
  function hud(force) {
    if (force) for (const k in last) delete last[k];
    set('score', fmt(R.score)); set('mul', 'x' + mult()); set('spk', fmt(R.sparks)); set('dst', fmt(R.dist) + ' m');
    $('ctime').style.transform = `scaleX(${R.combo > 0 ? clamp(R.comboT / 3.8, 0, 1) : 0})`;
    const s = R.surge > 0; $('heat').style.transform = `scaleX(${s ? R.surge / R.surgeMax : R.heat / 100})`; $('bar').className = s ? 'live' : R.heat > 75 ? 'near' : '';
    const pw = (R.shield ? 'Shield ' : '') + (R.magnet > 0 ? 'Magnet ' + Math.ceil(R.magnet) + ' s' : ''); set('pow', pw);
    const gap = save.best - R.score; set('chase', daily ? 'Daily course' : save.best > 0 ? (gap > 0 ? `${fmt(gap)} to best` : 'New best') : '');
  }
  const misRow = m => `<li class="${m.done ? 'done' : ''}"><span>${MT[m.k].txt(m.n)}</span><i><u style="width:${Math.min(100, m.p / m.n * 100)}%"></u></i><em>${m.done ? '+' + missionPay() : fmt(m.p) + ' / ' + fmt(m.n)}</em></li>`;
  function refreshMenu() {
    $('mBest').textContent = save.best ? fmt(save.best) : 'None yet'; $('mBank').textContent = fmt(save.bank); $('mCraft').textContent = craftDef().name;
    const d = save.daily.day === today() ? save.daily.best : 0; $('mDaily').textContent = d ? 'Best today ' + fmt(d) : 'New course today'; $('bMute').textContent = save.mute ? 'Sound off' : 'Sound on'; $('bMute2').textContent = $('bMute').textContent;
    $('mMis').textContent = `${save.missions.filter(m => m.p > 0).length ? 'In progress' : 'Three to do'}`;
  }
  function menu() { state = 'menu'; hangar = false; Object.assign(R, { surge: 0, boost: 0, ghost: 0, magnet: 0, shield: 0, combo: 0, heat: 0 }); GFX.setCraft(craftDef()); GFX.craft.visible = true; GFX.trailVis(false); chips = []; resetCourse(null); R.dist = menuWorld * WORLD_LEN + 200; scenS = R.dist - 30; archS = R.dist + 30; slow = 1; SND.set({ playing: false, surge: false, under: false, heat: 0.1, world: WORLDS[menuWorld] }); show('menu'); refreshMenu(); }
  let sel = 0;
  function openHangar() { hangar = true; sel = Math.max(0, CRAFT.findIndex(c => c.id === save.craft)); show('hang'); drawHangar(); }
  function drawHangar() {
    const c = CRAFT[sel], own = save.owned.includes(c.id); GFX.setCraft(c); $('hBank').textContent = fmt(save.bank); $('hName').textContent = c.name; $('hPerk').textContent = c.perk; $('hPos').textContent = `${sel + 1} of ${CRAFT.length}`;
    const b = $('bBuy'); b.textContent = own ? (save.craft === c.id ? 'Flying this one' : 'Fly this one') : save.bank >= c.cost ? `Buy for ${fmt(c.cost)} sparks` : `${fmt(c.cost)} sparks`; b.disabled = own ? save.craft === c.id : save.bank < c.cost;
    $('ups').innerHTML = Object.entries(UPS).map(([k, u]) => { const l = save.up[k], max = l >= 5, cost = upCost(l); return `<li><div><strong>${u.name}</strong><span>${u.txt(l)}</span></div><i>${[0, 1, 2, 3, 4].map(n => `<u class="${n < l ? 'on' : ''}"></u>`).join('')}</i><button data-up="${k}" ${max || save.bank < cost ? 'disabled' : ''}>${max ? 'Full' : fmt(cost)}</button></li>`; }).join('');
  }
  function openMissions() { show('mis'); $('misList').innerHTML = save.missions.map(misRow).join(''); $('misRank').textContent = `Rank ${save.level}. ${save.level < 10 ? `${3 - save.done % 3} more to rank up and add +1 to every multiplier.` : 'Top rank reached.'}`; $('misPay').textContent = `Each mission pays ${missionPay()} sparks.`; }
  function pause() { if (state !== 'run') return; state = 'pause'; show('paused'); SND.set({ under: true, speed: 0 }); setTimeout(() => state === 'pause' && SND.pause(true), 200); drag = {}; keys.l = keys.r = 0; }
  function resume() { SND.pause(false); state = 'run'; show('hud'); SND.set({ under: false }); R.ghost = Math.max(R.ghost, 0.8); mouseLive = false; }
  function toggleMute() { save.mute = !save.mute; SND.mute(save.mute); persist(); refreshMenu(); }

  const click = (id, f) => $(id).addEventListener('click', e => { e.stopPropagation(); SND.start(); SND.ui(); f(e); });
  click('bFly', () => newRun(false)); click('bDaily', () => newRun(true)); click('bCraft', openHangar); click('bMis', openMissions); click('bMute', toggleMute); click('bMute2', toggleMute);
  click('bAgain', () => { if (performance.now() - overAt > 250) newRun(daily); }); click('bRev', revive); click('bHome', menu); click('bPause', pause); click('bRes', resume); click('bQuit', () => { SND.pause(false); save.bank += R.sparks - R.banked; settleMissions(); persist(); menu(); });
  click('hBack', () => { hangar = false; GFX.setCraft(craftDef()); show('menu'); refreshMenu(); }); click('mBack', () => { show('menu'); refreshMenu(); });
  click('hPrev', () => { sel = (sel + CRAFT.length - 1) % CRAFT.length; drawHangar(); }); click('hNext', () => { sel = (sel + 1) % CRAFT.length; drawHangar(); });
  click('bBuy', () => { const c = CRAFT[sel]; if (!save.owned.includes(c.id)) { if (save.bank < c.cost) return; save.bank -= c.cost; save.owned.push(c.id); SND.win(); } save.craft = c.id; persist(); drawHangar(); });
  $('ups').addEventListener('click', e => { const b = e.target.closest('[data-up]'); if (!b || b.disabled) return; const k = b.dataset.up, c = upCost(save.up[k]); if (save.bank < c) return; save.bank -= c; save.up[k]++; SND.shield(); persist(); drawHangar(); });

  // ---------- input ----------
  const keys = { l: 0, r: 0, d: 0 }; let keyV = 0, mouseX = 0, mouseLive = false, drag = {};
  const cv = $('cv');
  cv.addEventListener('pointerdown', e => {
    SND.start(); if (state !== 'run') return; e.preventDefault();
    if (e.pointerType === 'mouse') { mouseLive = true; mouseX = (e.clientX / innerWidth - 0.5) * 2.5; hop(); return; }
    if (drag.id !== undefined && drag.id !== e.pointerId) { hop(); return; }
    drag = { id: e.pointerId, x: e.clientX, y: e.clientY, x0: e.clientX, y0: e.clientY, t0: performance.now(), hist: [[performance.now(), e.clientX, e.clientY]], hopAt: 0 }; try { cv.setPointerCapture(e.pointerId); } catch (x) { /* fine */ }
  });
  addEventListener('pointermove', e => {
    if (state !== 'run') return;
    if (e.pointerType === 'mouse') { mouseLive = true; mouseX = (e.clientX / innerWidth - 0.5) * 2.5; return; }
    if (e.pointerId !== drag.id) return; const n = performance.now();
    ship.tx = clamp(ship.tx + (e.clientX - drag.x) * 27 / clamp(innerWidth, 320, 560), -FIELD, FIELD); drag.x = e.clientX; drag.y = e.clientY;
    drag.hist.push([n, e.clientX, e.clientY]); while (drag.hist.length > 2 && n - drag.hist[0][0] > 90) drag.hist.shift();
    const h = drag.hist[0], dy = e.clientY - h[2], dx = e.clientX - h[1];
    if (Math.abs(dy) > 26 && Math.abs(dy) > Math.abs(dx) * 1.1 && n - drag.hopAt > 240) { drag.hopAt = n; drag.hist = [[n, e.clientX, e.clientY]]; if (dy < 0) hop(); else if (ship.air) ship.vy = Math.min(ship.vy, -26); }
  });
  const lift = e => { SND.start(); if (e.pointerId === drag.id) { if (state === 'run' && performance.now() - drag.t0 < 190 && Math.hypot(e.clientX - drag.x0, e.clientY - drag.y0) < 12) hop(); drag = {}; } };
  addEventListener('pointerup', lift); addEventListener('pointercancel', lift);
  addEventListener('keydown', e => {
    if (e.metaKey || e.ctrlKey || e.altKey) return; const k = e.key.toLowerCase(), btn = document.activeElement && document.activeElement.tagName === 'BUTTON';
    if (k === 'arrowleft' || k === 'a') keys.l = 1; else if (k === 'arrowright' || k === 'd') keys.r = 1; else if (k === 'arrowdown' || k === 's') keys.d = 1;
    else if (k === 'm') { if (!e.repeat) toggleMute(); } else if (k === 'escape' || k === 'p') { if (state === 'run') pause(); else if (state === 'pause') resume(); else if (document.body.dataset.s === 'hang') $('hBack').click(); else if (document.body.dataset.s === 'mis') $('mBack').click(); }
    if (document.body.dataset.s === 'hang' && !e.repeat) { if (keys.l && k.includes('left')) $('hPrev').click(); if (keys.r && k.includes('right')) $('hNext').click(); }
    if (k === ' ' || k === 'arrowup' || k === 'w' || k === 'enter') {
      if (state === 'run') { if (!e.repeat && k !== 'enter') hop(); e.preventDefault(); } else if (e.repeat) e.preventDefault(); else if (!btn || document.activeElement.offsetParent === null) { SND.start(); if (document.body.dataset.s === 'menu') newRun(false); else if (state === 'over' && performance.now() - overAt > 250) newRun(daily); else if (state === 'pause') resume(); e.preventDefault(); }
    }
    if (k.startsWith('arrow')) e.preventDefault();
  });
  addEventListener('keyup', e => { const k = e.key.toLowerCase(); if (k === 'arrowleft' || k === 'a') keys.l = 0; if (k === 'arrowright' || k === 'd') keys.r = 0; if (k === 'arrowdown' || k === 's') keys.d = 0; });
  addEventListener('blur', () => { keys.l = keys.r = keys.d = 0; });
  document.addEventListener('visibilitychange', () => { if (document.hidden) { if (state === 'run') pause(); SND.pause(true); } else if (state !== 'pause') SND.pause(false); });
  document.addEventListener('contextmenu', e => e.preventDefault()); document.addEventListener('gesturestart', e => e.preventDefault());

  // ---------- main loop ----------
  let prev = 0, acc = 0, frames = 0, slowest = 0, tuned = 0, baseMs = 0;
  function tune(ms) { // trade resolution for smoothness, and undo it if it does not help
    if (state !== 'run' || ms > 120 || tuned > 3) { acc = frames = 0; return; }
    acc += ms; if (++frames < 70) return; const avg = acc / frames; acc = frames = 0;
    if (baseMs && avg > baseMs * 0.92 && tuned === 1) { GFX.setScale(1); tuned = 9; return; }
    if (avg > 21.5) { baseMs = avg; tuned++; GFX.setScale([1, 0.8, 0.66, 0.54, 0.45][tuned]); }
  }
  function frame(t) {
    requestAnimationFrame(frame); const ms = t - prev; prev = t; const dt = clamp(ms / 1000, 0.001, 0.05);
    if (state === 'pause' && !frame.dirty) return;
    step(dt); draw(); if (state === 'run' || state === 'dying') hud(); tune(ms);
  }
  let rz = 0; addEventListener('resize', () => { clearTimeout(rz); rz = setTimeout(() => { GFX.resize(); if (state === 'pause') draw(); }, 60); });
  try {
    GFX.init(cv); GFX.setCraft(craftDef()); SND.mute(save.mute); Object.assign(R, { dist: 0, speed: 30, t: 0 }); menu(); $('load').remove();
    cv.addEventListener('webglcontextlost', e => { e.preventDefault(); if (state === 'run') pause(); });
    window.GW = { step, draw, hud, R, ship, save, newRun, menu, finish, openHangar, openMissions, pathAt, info: () => ({ obs: obs.length, items: items.length, scen: scen.length, state }), setMenuWorld: w => { menuWorld = w; menu(); }, jump: s => { R.dist = s; genS = s + 60; pts = [{ s: s - 20, x: ship.x }, { s: genS, x: 0 }]; obs = []; items = []; scen = []; scenS = s - 20; archS = s; }, surge, get obs() { return obs; } };
    if (!window.GW_MANUAL) requestAnimationFrame(t => { prev = t; frame(t); });
  } catch (err) { $('load').textContent = 'This game needs WebGL 2, and this browser could not start it. Try a current version of Safari, Chrome, Edge or Firefox.'; console.error(err); }
}
