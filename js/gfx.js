// Glasswake renderer: scene, procedural geometry, mirror pass, bloom and final grade.
// The world is built around the craft, which stays at z = 0 and looks down -z.

const GFX = (() => {
  const T = THREE;
  const lin = hex => { const c = new T.Color(hex); return new T.Vector3(c.r, c.g, c.b); };
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

  let renderer, scene, cam, W = 1, H = 1, scale = 1, dprCap = 2;
  let rtMain, rtMirror, blooms = [], quadScene, quadCam, quad;
  const post = {};
  const U = {
    uTime: { value: 0 }, uMirror: { value: 0 }, uScroll: { value: 0 }, uFog: { value: 0.005 },
    uStars: { value: 0 }, uAurora: { value: 0 }, uCloud: { value: 0 }, uDisk: { value: 0.05 }, uFlash: { value: 0 },
    uCam: { value: new T.Vector3() }, uSun: { value: new T.Vector3(0, 0.2, -1) }, uKey: { value: new T.Vector3(0, 1, 0) },
    uTop: { value: new T.Vector3() }, uMid: { value: new T.Vector3() }, uHor: { value: new T.Vector3() },
    uGlow: { value: new T.Vector3() }, uDiskCol: { value: new T.Vector3() },
    uBend: { value: new T.Vector2() }, tNoise: { value: null },
    uDeep: { value: new T.Vector3() }, uShallow: { value: new T.Vector3() }, uCrack: { value: new T.Vector3() },
    uShip: { value: new T.Vector3() }, uFoamCol: { value: new T.Vector3() },
    uWave: { value: 0 }, uFoam: { value: 0 }, uCrackAmt: { value: 0 }, uRefl: { value: 0 }, uGlit: { value: 0 }, uSolid: { value: 0 },
    uSurge: { value: 0 }, tMirror: { value: null }, uRes: { value: new T.Vector2() },
  };
  let expo = 1;

  // Tiling noise: RG = slope, B = height, A = distance to a cell edge
  function noiseTexture() {
    const S = 256, h = new Float32Array(S * S), a = new Float32Array(S * S);
    let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    let amp = 1, tot = 0;
    for (let f = 4; f <= 128; f *= 2) {
      const g = new Float32Array(f * f).map(rnd), st = S / f;
      for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
        const fx = x / st, fy = y / st, ix = fx | 0, iy = fy | 0;
        let u = fx - ix, v = fy - iy; u = u * u * (3 - 2 * u); v = v * v * (3 - 2 * v);
        const x1 = (ix + 1) % f, y1 = (iy + 1) % f;
        h[y * S + x] += amp * ((g[iy * f + ix] * (1 - u) + g[iy * f + x1] * u) * (1 - v) + (g[y1 * f + ix] * (1 - u) + g[y1 * f + x1] * u) * v);
      }
      tot += amp; amp *= 0.55;
    }
    let lo = 9, hi = -9;
    for (let i = 0; i < h.length; i++) { h[i] /= tot; lo = Math.min(lo, h[i]); hi = Math.max(hi, h[i]); }
    for (let i = 0; i < h.length; i++) h[i] = (h[i] - lo) / (hi - lo);
    const C = 7, px = [], py = []; for (let i = 0; i < C * C; i++) { px.push(rnd()); py.push(rnd()); }
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
      const wob = (h[y * S + x] - 0.5) * 0.7;
      const fx = x / S * C + wob, fy = y / S * C + wob, ix = Math.floor(fx), iy = Math.floor(fy);
      let d1 = 9, d2 = 9;
      for (let j = -1; j < 2; j++) for (let i = -1; i < 2; i++) {
        const k = ((iy + j + C) % C) * C + (ix + i + C) % C;
        const d = Math.hypot(ix + i + px[k] - fx, iy + j + py[k] - fy);
        if (d < d1) { d2 = d1; d1 = d; } else if (d < d2) d2 = d;
      }
      a[y * S + x] = d2 - d1;
    }
    const out = new Uint8Array(S * S * 4);
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
      const i = y * S + x, k = i * 4;
      const dx = h[y * S + (x + 1) % S] - h[y * S + (x + S - 1) % S], dy = h[((y + 1) % S) * S + x] - h[((y + S - 1) % S) * S + x];
      out[k] = clamp(128 + dx * 900, 0, 255); out[k + 1] = clamp(128 + dy * 900, 0, 255);
      out[k + 2] = h[i] * 255; out[k + 3] = clamp(a[i] * 255, 0, 255);
    }
    const t = new T.DataTexture(out, S, S, T.RGBAFormat);
    t.wrapS = t.wrapT = T.RepeatWrapping; t.magFilter = T.LinearFilter; t.minFilter = T.LinearMipmapLinearFilter;
    t.generateMipmaps = true; t.anisotropy = 4; t.needsUpdate = true; return t;
  }

  // ---------- geometry ----------
  function merge(list) {
    const pos = [], col = [], idx = []; let base = 0;
    for (const { g, c } of list) {
      const p = g.attributes.position, n = p.count;
      for (let i = 0; i < n; i++) { pos.push(p.getX(i), p.getY(i), p.getZ(i)); if (c) col.push(c[0], c[1], c[2]); else col.push(1, 1, 1); }
      const ix = g.index ? g.index.array : [...Array(n).keys()];
      for (const k of ix) idx.push(k + base);
      base += n;
    }
    const o = new T.BufferGeometry();
    o.setAttribute('position', new T.Float32BufferAttribute(pos, 3));
    o.setAttribute('color', new T.Float32BufferAttribute(col, 3));
    o.setIndex(idx); return o;
  }
  const hash3 = (x, y, z) => { const s = Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453; return s - Math.floor(s); };
  function vnoise(x, y, z) {
    const X = Math.floor(x), Y = Math.floor(y), Z = Math.floor(z); let r = 0;
    const s = t => t * t * (3 - 2 * t), u = s(x - X), v = s(y - Y), w = s(z - Z);
    for (let i = 0; i < 8; i++) { const a = i & 1, b = i >> 1 & 1, c = i >> 2; r += hash3(X + a, Y + b, Z + c) * (a ? u : 1 - u) * (b ? v : 1 - v) * (c ? w : 1 - w); }
    return r;
  }
  // Obstacle geometry fits a unit footprint (radius 1) and unit height, base sunk below the surface
  function rockGeo(seed) {
    const g = new T.CylinderGeometry(0.62, 1, 1.25, 18, 13, false), p = g.attributes.position;
    for (let i = 0; i < p.count; i++) {
      let x = p.getX(i), y = p.getY(i) + 0.375, z = p.getZ(i);
      const waist = 1 - 0.2 * Math.sin(clamp(y, 0, 1) * 3.1) + (y > 0.8 ? 0.14 : 0);
      const ledge = 0.06 * Math.sin(y * 15 + vnoise(x * 1.3 + seed, y * 2, z * 1.3) * 11);
      const n = (vnoise(x * 1.5 + seed, y * 2.2, z * 1.5) - 0.5) * 0.75 + (vnoise(x * 4 + seed, y * 8, z * 4) - 0.5) * 0.24;
      const r = Math.hypot(x, z), k = r > 0.01 ? waist + ledge + n : 1;
      const top = y > 0.95 ? (vnoise(x * 2 + seed, 3, z * 2) - 0.4) * 0.25 - r * r * 0.12 : 0;
      p.setXYZ(i, x * k * 0.93, y + top, z * k * 0.93);
    }
    return g;
  }
  function crystalGeo(seed) {
    const parts = []; let s = seed;
    const rnd = () => hash3(s += 1.7, 2.2, 3.1);
    for (let i = 0; i < 7; i++) {
      const big = i === 0, r = big ? 0.42 : 0.16 + rnd() * 0.2, h = big ? 1.25 : 0.5 + rnd() * 0.55, a = i * 1.05 + rnd();
      const b = new T.CylinderGeometry(r * 0.92, r * 0.8, h, 6, 1), tip = new T.CylinderGeometry(0, r * 0.92, r * 1.6, 6, 1);
      b.translate(0, h / 2 - 0.25, 0); tip.translate(0, h - 0.25 + r * 0.8, 0);
      for (const g of [b, tip]) {
        g.scale(1, 1 / 1.6, 1); g.rotateY(rnd() * 3);
        if (!big) { g.rotateZ(-(0.2 + rnd() * 0.35)); g.rotateY(-a); g.translate(Math.cos(a) * 0.42, 0, Math.sin(a) * 0.42); } else g.rotateZ((rnd() - 0.5) * 0.16);
        parts.push({ g });
      }
    }
    return merge(parts);
  }
  function basaltGeo(seed) {
    const parts = []; const R = 0.2;
    for (let i = -3; i <= 3; i++) for (let j = -3; j <= 3; j++) {
      const x = (i + (j & 1) * 0.5) * R * 1.76, z = j * R * 1.52, d = Math.hypot(x, z);
      if (d > 0.92) continue;
      const h = clamp((1.08 - d * d * 0.75) * (0.62 + hash3(i + seed, j, 1) * 0.42), 0.12, 1) + 0.25;
      const g = new T.CylinderGeometry(R * 0.97, R, h, 6, 1); g.translate(x, h / 2 - 0.25, z); parts.push({ g });
    }
    return merge(parts);
  }
  function iceGeo(seed) {
    const parts = []; let s = seed; const rnd = () => hash3(s += 1.3, 5.2, 1.1);
    for (let i = 0; i < 6; i++) {
      const big = i < 2, h = big ? 1.2 - i * 0.3 : 0.4 + rnd() * 0.4, r = big ? 0.55 : 0.32, a = i * 1.2 + rnd();
      const g = new T.CylinderGeometry(0.015, r, h, 4, 5); const p = g.attributes.position;
      const lean = (rnd() - 0.3) * 0.6;
      for (let k = 0; k < p.count; k++) { const t = p.getY(k) / h + 0.5; p.setX(k, p.getX(k) + lean * t * t); p.setZ(k, p.getZ(k) * (1 - 0.25 * t)); }
      g.translate(0, h / 2 - 0.2, 0); g.rotateY(a); g.translate(Math.cos(a) * (big ? 0.18 : 0.55), 0, Math.sin(a) * (big ? 0.18 : 0.55)); parts.push({ g });
    }
    return merge(parts);
  }
  function archGeo(seed) {
    const g = new T.TorusGeometry(1, 0.17, 12, 40, Math.PI * 1.16), p = g.attributes.position;
    g.rotateZ(-Math.PI * 0.08);
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), y = p.getY(i), z = p.getZ(i), r = Math.hypot(x, y) || 1, foot = 1 + 0.5 * Math.pow(clamp(1 - y, 0, 1.2), 2);
      const n = (vnoise(x * 4 + seed, y * 4, z * 4) - 0.5) * 0.2 + (vnoise(x * 11 + seed, y * 11, z * 11) - 0.5) * 0.08;
      const tx = x / r, ty = y / r, dr = (r - 1) * foot + n;
      p.setXYZ(i, tx * (1 + dr), ty * (1 + dr * 0.8), z * foot * 1.5 + n * 0.5);
    }
    return g;
  }
  const box = (w, h, d, x, y, z, c) => { const g = new T.BoxGeometry(w, h, d); g.translate(x, y, z); return { g, c }; };
  function fenceGeo() {
    // one 4 m module: a beacon post and two light rails
    const o = [1.7, 0.26, 0.03], k = [0.12, 0.1, 0.1], m = [];
    for (const y of [0.42, 0.98]) m.push(box(4, 0.2, 0.2, 0, y, 0, o));
    m.push(box(0.34, 1.5, 0.34, -2, 0.55, 0, k), box(0.4, 0.16, 0.4, -2, 1.34, 0, [3, 0.6, 0.08]));
    m.push(box(0.12, 0.5, 0.12, 0, 0.7, 0, k));
    return merge(m);
  }
  function mineGeo() {
    const core = new T.IcosahedronGeometry(0.72, 1), m = [{ g: core, c: [0.1, 0.09, 0.1] }];
    const band = new T.TorusGeometry(0.75, 0.09, 6, 20); band.rotateX(Math.PI / 2); m.push({ g: band, c: [1.6, 0.42, 0.07] });
    const dirs = new T.IcosahedronGeometry(1, 0).attributes.position, seen = {};
    for (let i = 0; i < dirs.count; i++) {
      const v = new T.Vector3().fromBufferAttribute(dirs, i), key = v.toArray().map(n => n.toFixed(2)).join();
      if (seen[key]) continue; seen[key] = 1;
      const s = new T.ConeGeometry(0.13, 0.42, 5); s.applyQuaternion(new T.Quaternion().setFromUnitVectors(new T.Vector3(0, 1, 0), v));
      s.translate(v.x * 0.86, v.y * 0.86, v.z * 0.86); m.push({ g: s, c: [1.2, 0.3, 0.06] });
    }
    return merge(m);
  }
  function magnetGeo() {
    const t = new T.TorusGeometry(0.42, 0.15, 8, 18, Math.PI), m = [{ g: t, c: [1, 0.16, 0.1] }];
    for (const x of [-0.42, 0.42]) { m.push(box(0.3, 0.32, 0.3, x, -0.16, 0, [1, 0.16, 0.1]), box(0.3, 0.16, 0.3, x, -0.4, 0, [1.4, 1.4, 1.4])); }
    return merge(m);
  }
  function shieldGeo() {
    const m = [{ g: new T.OctahedronGeometry(0.42, 0), c: [0.7, 1.3, 1.5] }];
    for (const r of [0, 1]) { const t = new T.TorusGeometry(0.68, 0.06, 6, 24); t.rotateY(r * Math.PI / 2); m.push({ g: t, c: [0.4, 1, 1.25] }); }
    return merge(m);
  }

  // ---------- craft, lofted from cross-sections ----------
  function craftGeo(d) {
    const pos = [], col = [], glow = [], idx = [];
    const lc = h => { const c = new T.Color(h); return [c.r, c.g, c.b]; };
    const hull = lc(d.hull), trim = lc(d.trim), dark = lc(d.dark);
    function loft(rings, paint, gl = 0) {
      const n = rings[0].length, b = pos.length / 3;
      rings.forEach((r, i) => r.forEach((v, j) => { pos.push(...v); col.push(...paint(i / (rings.length - 1), j / n, v)); glow.push(typeof gl === 'function' ? gl(i, j) : gl); }));
      for (let i = 0; i < rings.length - 1; i++) for (let j = 0; j < n; j++) {
        const a = b + i * n + j, c = b + i * n + (j + 1) % n; idx.push(a, a + n, c, c, a + n, c + n);
      }
      for (const e of [0, rings.length - 1]) for (let j = 1; j < n - 1; j++) idx.push(b + e * n, b + e * n + j, b + e * n + j + 1);
    }
    const L = d.len, ringN = 20;
    const oval = (z, w, up, dn, y = 0, pw = 0.8) => Array.from({ length: ringN }, (_, j) => {
      const a = j / ringN * Math.PI * 2, c = Math.cos(a), s = Math.sin(a);
      return [Math.sign(c) * Math.pow(Math.abs(c), pw) * w, y + (s > 0 ? up : dn) * Math.sign(s) * Math.pow(Math.abs(s), pw), z];
    });
    // hull
    const prof = [[-2.5, 0.015, 0.015, 0.01], [-2.2, 0.1, 0.07, 0.05], [-1.6, 0.23, 0.15, 0.1], [-0.9, 0.36, 0.25, 0.15], [-0.2, 0.44, 0.32, 0.18], [0.5, 0.46, 0.31, 0.18], [1.1, 0.4, 0.24, 0.15], [1.5, 0.3, 0.15, 0.1], [1.62, 0.2, 0.08, 0.06]];
    const fine = []; for (let i = 0; i < prof.length - 1; i++) for (let k = 0; k < 4; k++) fine.push(prof[i].map((v, q) => v + (prof[i + 1][q] - v) * k / 4)); fine.push(prof[prof.length - 1]);
    loft(fine.map(p => oval(p[0] * L, p[1], p[2], p[3])), (t, j, v) => {
      if (Math.abs(v[0]) < 0.075 && v[1] > 0 && (v[2] < -1.15 * L || v[2] > 0.55)) return trim;
      if (t < 0.12) return trim; if (v[1] < -0.02) return dark; return hull;
    });
    // canopy
    const can = []; for (let i = 0; i <= 10; i++) { const t = i / 10, s = Math.sin(t * Math.PI) ** 0.7; can.push(oval((-1.15 + t * 1.45) * L, 0.02 + 0.2 * s, 0.02 + 0.21 * s, 0.05, 0.2, 1)); }
    loft(can, () => [0.012, 0.022, 0.03]);
    // wings, tips and fins
    const foil = (lead, trail, th) => Array.from({ length: 12 }, (_, j) => {
      const a = j / 12 * Math.PI * 2, t = 0.5 - 0.5 * Math.cos(a), z = lead + (trail - lead) * t; return [z, Math.sin(a) * th * Math.sqrt(Math.max(t, 0.02)) * (1.15 - t) * 1.3];
    });
    for (const s of [-1, 1]) {
      const rings = [], N = 12;
      for (let i = 0; i <= N; i++) {
        const t = i / N, x = 0.3 + t * d.span * 0.92, c = d.chord * (1 - 0.72 * t * t), le = -0.35 * L + d.sweep * t - (1 - t) * 0.25, y = 0.02 + d.dih * t * t * 1.6 + (t > 0.85 ? (t - 0.85) * 1.3 : 0);
        rings.push(foil(le, le + c, 0.11 * (1 - 0.72 * t)).map(([z, h]) => [s * x, y + h, z]));
      }
      loft(rings, (t, j, v) => t > 0.86 || (t > 0.42 && t < 0.5) ? trim : (j > 0.42 && j < 0.6) ? dark : hull);
      // engine pod
      const ez = 1.15 * L, ex = s * 0.52, pod = [];
      for (const [z, r] of [[-0.75, 0.06], [-0.6, 0.16], [-0.1, 0.2], [0.4, 0.19], [0.55, 0.16]]) pod.push(Array.from({ length: 14 }, (_, j) => [ex + Math.cos(j / 7 * Math.PI) * r, 0.05 + Math.sin(j / 7 * Math.PI) * r, ez + z]));
      loft(pod, t => t > 0.9 ? dark : t < 0.3 ? trim : hull);
      const fl = []; for (const [z, r] of [[0.5, 0.135], [0.56, 0.12]]) fl.push(Array.from({ length: 12 }, (_, j) => [ex + Math.cos(j / 6 * Math.PI) * r, 0.05 + Math.sin(j / 6 * Math.PI) * r, ez + z]));
      loft(fl, () => [1, 1, 1], 1);
      if (d.tail !== 1) {
        const f = []; for (let i = 0; i <= 5; i++) { const t = i / 5; f.push(foil((0.75 + t * 0.45) * L, (1.5 + t * 0.3) * L, 0.05).map(([z, h]) => [s * (0.45 + t * 0.28 * d.tail * 0.6) + h, 0.12 + t * d.fin, z])); }
        loft(f, t => t > 0.7 ? trim : hull);
      }
    }
    if (d.tail !== 2) {
      const f = []; for (let i = 0; i <= 6; i++) { const t = i / 6; f.push(foil((0.55 + t * 0.6) * L, (1.55 + t * 0.35) * L, 0.055).map(([z, h]) => [h, 0.15 + t * d.fin * 1.1, z])); }
      loft(f, t => t > 0.62 ? trim : hull);
    }
    const g = new T.BufferGeometry();
    g.setAttribute('position', new T.Float32BufferAttribute(pos, 3)); g.setAttribute('color', new T.Float32BufferAttribute(col, 3));
    g.setAttribute('aGlow', new T.Float32BufferAttribute(glow, 1)); g.setIndex(idx); g.computeVertexNormals(); return g;
  }

  // ---------- instanced pools ----------
  const pools = {};
  function pool(name, geo, mat, max) {
    const m = new T.InstancedMesh(geo, mat, max); m.frustumCulled = false; m.count = 0;
    const data = new T.InstancedBufferAttribute(new Float32Array(max * 4), 4); data.setUsage(T.DynamicDrawUsage);
    geo.setAttribute('aData', data); m.instanceMatrix.setUsage(T.DynamicDrawUsage);
    scene.add(m); pools[name] = { m, data, max, n: 0 }; return pools[name];
  }
  const _m = new T.Matrix4(), _q = new T.Quaternion(), _e = new T.Euler(), _p = new T.Vector3(), _s = new T.Vector3();
  function put(name, x, y, z, sx, sy, sz, ry = 0, seed = 0, glow = 0, rx = 0, rz = 0) {
    const P = pools[name]; if (P.n >= P.max) return;
    _e.set(rx, ry, rz); _q.setFromEuler(_e); _p.set(x, y, z); _s.set(sx, sy, sz); _m.compose(_p, _q, _s);
    P.m.setMatrixAt(P.n, _m); P.data.setXYZW(P.n, seed, glow, 0, 0); P.n++;
  }
  const beginFrame = () => { for (const k in pools) pools[k].n = 0; };
  function endFrame() {
    for (const k in pools) { const P = pools[k]; P.m.count = P.n; P.m.visible = P.n > 0; if (P.n) { P.m.instanceMatrix.needsUpdate = true; P.data.needsUpdate = true; } }
  }

  // ---------- particles ----------
  const PN = 900; let pi = 0, partGeo;
  const part = { p: new Float32Array(PN * 3), v: new Float32Array(PN * 3), c: new Float32Array(PN * 4), s: new Float32Array(PN * 3), life: new Float32Array(PN), max: new Float32Array(PN), g: new Float32Array(PN), a: new Float32Array(PN), drift: new Float32Array(PN) };
  function emit(x, y, z, vx, vy, vz, col, size, life, o = {}) {
    const i = pi; pi = (pi + 1) % PN;
    part.p.set([x, y, z], i * 3); part.v.set([vx, vy, vz], i * 3); part.c.set([col[0], col[1], col[2], 1], i * 4);
    part.s.set([size, o.len || 0, 0], i * 3); part.life[i] = part.max[i] = life; part.g[i] = o.g || 0; part.a[i] = o.a === undefined ? 1 : o.a; part.drift[i] = o.drift === undefined ? 1 : o.drift;
  }
  function stepParticles(dt, speed) {
    let any = 0;
    for (let i = 0; i < PN; i++) {
      if (part.life[i] <= 0) { part.c[i * 4 + 3] = 0; part.s[i * 3] = 0; continue; }
      part.life[i] -= dt; any++;
      const k = i * 3; part.v[k + 1] -= part.g[i] * dt;
      part.p[k] += part.v[k] * dt; part.p[k + 1] += part.v[k + 1] * dt; part.p[k + 2] += (part.v[k + 2] + speed * part.drift[i]) * dt;
      if (part.p[k + 1] < 0.05 && part.g[i]) { part.p[k + 1] = 0.05; part.v[k + 1] *= -0.3; }
      if (part.p[k + 2] > 9) part.life[i] = 0;
      part.c[i * 4 + 3] = part.a[i] * Math.max(0, part.life[i] / part.max[i]);
    }
    for (const n of ['aPos', 'aCol', 'aSz']) partGeo.attributes[n].needsUpdate = true;
    partMesh.visible = any > 0;
  }
  let partMesh;

  // ---------- wing trails ----------
  const TN = 26; let trails = [];
  function makeTrail() {
    const g = new T.BufferGeometry(), idx = [];
    g.setAttribute('position', new T.BufferAttribute(new Float32Array(TN * 6), 3)); g.setAttribute('uv', new T.BufferAttribute(new Float32Array(TN * 4), 2)); g.setAttribute('aA', new T.BufferAttribute(new Float32Array(TN * 2), 1));
    for (let i = 0; i < TN; i++) { g.attributes.uv.setX(i * 2 + 1, 1); if (i < TN - 1) { const a = i * 2; idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3); } }
    g.setIndex(idx); const m = new T.Mesh(g, mats.trail); m.frustumCulled = false; scene.add(m); return { m, pts: [] };
  }
  function stepTrail(t, x, y, z, w, dz) {
    for (const p of t.pts) p[2] += dz;
    t.pts.unshift([x, y, z]); if (t.pts.length > TN) t.pts.pop();
    const P = t.m.geometry.attributes.position, A = t.m.geometry.attributes.aA;
    for (let i = 0; i < TN; i++) {
      const p = t.pts[Math.min(i, t.pts.length - 1)], k = 1 - i / TN;
      P.setXYZ(i * 2, p[0] - w * k, p[1], p[2]); P.setXYZ(i * 2 + 1, p[0] + w * k, p[1] + 0.001, p[2]); A.setX(i * 2, k); A.setX(i * 2 + 1, k);
    }
    P.needsUpdate = A.needsUpdate = true;
  }

  // ---------- materials ----------
  const mats = {};
  const mat = (vs, fs, extra = {}, opt = {}) => new T.ShaderMaterial(Object.assign({ vertexShader: vs, fragmentShader: fs, uniforms: Object.assign({}, U, extra), side: T.DoubleSide }, opt));
  let craft, craftParts, water;

  function init(canvas) {
    renderer = new T.WebGLRenderer({ canvas, antialias: false, alpha: false, powerPreference: 'high-performance', stencil: false });
    renderer.autoClear = false; renderer.toneMapping = T.NoToneMapping; renderer.outputColorSpace = T.LinearSRGBColorSpace;
    scene = new T.Scene(); scene.matrixWorldAutoUpdate = true;
    cam = new T.PerspectiveCamera(70, 1, 0.1, 1200);
    U.tNoise.value = noiseTexture();

    const sky = new T.Mesh(new T.SphereGeometry(1, 32, 20), mat(SKY_VS, SKY_FS, {}, { depthWrite: false, depthFunc: T.LessEqualDepth }));
    sky.frustumCulled = false; sky.renderOrder = 5; scene.add(sky);
    const wg = new T.PlaneGeometry(1000, 460, 8, 90); wg.rotateX(-Math.PI / 2); wg.translate(0, 0, -210); // stops before the curve folds over
    water = new T.Mesh(wg, mat(WATER_VS, WATER_FS)); water.frustumCulled = false; water.renderOrder = 4; scene.add(water);

    const geos = [rockGeo, crystalGeo, basaltGeo, iceGeo, rockGeo];
    ROCKS.forEach((r, i) => {
      const m = mat(SOLID_VS, SOLID_FS, {
        uA: { value: lin(r.a) }, uB: { value: lin(r.b) }, uCap: { value: lin(r.cap) }, uVein: { value: lin(r.vein) },
        uCapAmt: { value: r.capAmt }, uTrans: { value: r.trans }, uVeinAmt: { value: r.veinK }, uGrain: { value: r.grain }, uGlossy: { value: r.gloss } });
      for (let v = 0; v < 3; v++) pool('rock' + i + v, geos[i](v * 9.7 + 1.3), m, 110);
      pool('arch' + i, archGeo(i * 5.1 + 2), m, 6);
      pool('chip' + i, new T.TetrahedronGeometry(1, 0), m, 90);
    });
    const vc = { defines: { USE_VCOL: '' } };
    const glow = (tint, core) => mat(SOLID_VS, GLOW_FS, { uTint: { value: new T.Vector3(...tint) }, uCore: { value: core } }, vc);
    const white = g => { const n = g.attributes.position.count; g.setAttribute('color', new T.Float32BufferAttribute(new Float32Array(n * 3).fill(1), 3)); return g; };
    pool('spark', white(new T.OctahedronGeometry(0.36, 0)), glow([1.5, 0.95, 0.32], 0.55), 160);
    pool('ring', white(new T.TorusGeometry(2.3, 0.13, 8, 48)), glow([0.35, 1.5, 1.3], 1.1), 16);
    pool('fence', fenceGeo(), glow([1.5, 1.5, 1.5], 1.0), 40);
    pool('mine', mineGeo(), glow([1.6, 1.6, 1.6], 0.5), 30);
    pool('shield', shieldGeo(), glow([1.2, 1.2, 1.2], 0.6), 4);
    pool('magnet', magnetGeo(), glow([1.5, 1.5, 1.5], 0.5), 4);
    pool('best', white(new T.BoxGeometry(1, 0.05, 0.5)), glow([1.4, 1.3, 1.1], 0.9), 4);
    const rg = new T.PlaneGeometry(2, 2); rg.rotateX(-Math.PI / 2);
    pool('foam', rg, mat(SOLID_VS, RING_FS, {}, { transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }), 160).m.renderOrder = 6;

    mats.craft = mat(CRAFT_VS, CRAFT_FS, { uEngine: { value: new T.Vector3(1, 0.7, 0.3) }, uPower: { value: 0 }, uGhost: { value: 0 }, uHull: { value: 0 } });
    craft = new T.Group(); craft.add(new T.Mesh(craftGeo(CRAFT[0]), mats.craft)); craft.children[0].frustumCulled = false; scene.add(craft);
    mats.trail = mat(TRAIL_VS, TRAIL_FS, { uTint: { value: new T.Vector3(1, 0.6, 0.3) } }, { transparent: true, blending: T.CustomBlending, blendSrc: T.OneFactor, blendDst: T.OneFactor, depthWrite: false });
    trails = [makeTrail(), makeTrail()]; trails.forEach(t => t.m.renderOrder = 7);

    partGeo = new T.InstancedBufferGeometry(); const q = new T.PlaneGeometry(2, 2); partGeo.index = q.index; partGeo.setAttribute('position', q.attributes.position);
    partGeo.setAttribute('aPos', new T.InstancedBufferAttribute(part.p, 3)); partGeo.setAttribute('aCol', new T.InstancedBufferAttribute(part.c, 4)); partGeo.setAttribute('aSz', new T.InstancedBufferAttribute(part.s, 3)); partGeo.instanceCount = PN;
    partMesh = new T.Mesh(partGeo, mat(PART_VS, PART_FS, {}, { transparent: true, depthWrite: false, blending: T.CustomBlending, blendSrc: T.OneFactor, blendDst: T.OneFactor }));
    partMesh.frustumCulled = false; partMesh.renderOrder = 8; scene.add(partMesh);

    quadScene = new T.Scene(); quadCam = new T.OrthographicCamera(-1, 1, 1, -1, 0, 1); quad = new T.Mesh(new T.PlaneGeometry(2, 2)); quad.frustumCulled = false; quadScene.add(quad);
    const pm = (fs, u) => new T.ShaderMaterial({ vertexShader: QUAD_VS, fragmentShader: fs, uniforms: Object.assign({ tSrc: { value: null }, uPx: { value: new T.Vector2() } }, u), depthTest: false, depthWrite: false });
    post.bright = pm(BRIGHT_FS); post.down = pm(DOWN_FS); post.up = pm(UP_FS, { uK: { value: 1 } });
    post.up.blending = T.CustomBlending; post.up.blendSrc = T.OneFactor; post.up.blendDst = T.OneFactor; post.up.transparent = true;
    post.final = pm(FINAL_FS, { tBloom: { value: null }, uBlur: { value: 0 }, uCA: { value: 0 }, uTime: U.uTime, uFade: { value: 1 }, uSat: { value: 1.12 }, uExpo: { value: 1 }, uHurt: { value: 0 }, uCentre: { value: new T.Vector2(0.5, 0.55) } });
    resize();
  }

  function resize() {
    const w = Math.max(1, innerWidth), h = Math.max(1, innerHeight), pr = Math.min(devicePixelRatio || 1, dprCap, Math.sqrt(3.7e6 / (w * h))) * scale;
    renderer.setPixelRatio(pr); renderer.setSize(w, h, false);
    W = Math.max(2, Math.floor(w * pr)); H = Math.max(2, Math.floor(h * pr));
    cam.aspect = w / h;
    [rtMain, rtMirror, ...blooms].forEach(r => r && r.dispose());
    const o = { type: T.HalfFloatType, minFilter: T.LinearFilter, magFilter: T.LinearFilter };
    rtMain = new T.WebGLRenderTarget(W, H, Object.assign({ samples: GFX.noMSAA ? 0 : 4 }, o));
    rtMirror = new T.WebGLRenderTarget(W >> 1 || 1, H >> 1 || 1, o);
    blooms = []; let bw = W, bh = H; for (let i = 0; i < 6; i++) { bw = Math.max(2, bw >> 1); bh = Math.max(2, bh >> 1); blooms.push(new T.WebGLRenderTarget(bw, bh, Object.assign({ depthBuffer: false }, o))); }
    U.uRes.value.set(W, H);
  }
  function setScale(s) { if (Math.abs(s - scale) > 0.01) { scale = s; resize(); } }

  const look = {};
  WORLDS.forEach(w => { for (const k of ['top', 'mid', 'hor', 'glow', 'diskCol', 'deep', 'shallow', 'crack', 'foamCol']) w['_' + k] = lin(w[k]); w._glow.multiplyScalar(w.glowK); w._diskCol.multiplyScalar(w.diskK); w._sun = new T.Vector3(...w.sun).normalize(); });
  function setWorld(a, b, t) {
    const A = WORLDS[a], B = WORLDS[b], mixN = k => A[k] + (B[k] - A[k]) * t, mv = (u, k) => U[u].value.copy(A[k]).lerp(B[k], t);
    mv('uTop', '_top'); mv('uMid', '_mid'); mv('uHor', '_hor'); mv('uGlow', '_glow'); mv('uDiskCol', '_diskCol'); mv('uDeep', '_deep'); mv('uShallow', '_shallow'); mv('uCrack', '_crack'); mv('uFoamCol', '_foamCol');
    U.uSun.value.copy(A._sun).lerp(B._sun, t).normalize(); const s = U.uSun.value; U.uKey.value.set(s.x * 1.6, 0.62, 0.42).normalize();
    U.uDisk.value = mixN('disk'); U.uStars.value = mixN('stars'); U.uAurora.value = mixN('aurora'); U.uCloud.value = mixN('cloud'); U.uFog.value = mixN('fog');
    U.uWave.value = mixN('wave'); U.uRefl.value = mixN('refl'); U.uGlit.value = mixN('glit'); U.uFoam.value = mixN('foam'); U.uSolid.value = mixN('solid'); U.uCrackAmt.value = mixN('crackK'); expo = mixN('expo');
    look.foam = U.uFoamCol.value.toArray();
  }

  function setCraft(d) { craft.children[0].geometry.dispose(); craft.children[0].geometry = craftGeo(d); const e = lin(d.engine); mats.craft.uniforms.uEngine.value.copy(e); mats.trail.uniforms.uTint.value.copy(e).multiplyScalar(1.5); }

  function pass(m, src, dst) { quad.material = m; m.uniforms.tSrc.value = src; renderer.setRenderTarget(dst); renderer.render(quadScene, quadCam); }
  function render(fx) {
    cam.updateProjectionMatrix(); cam.updateMatrixWorld(); U.uCam.value.copy(cam.position);
    // 1. the world as the surface sees it
    U.uMirror.value = 1; water.visible = false; pools.foam.m.visible = false;
    renderer.setRenderTarget(rtMirror); renderer.clear(); renderer.render(scene, cam);
    // 2. the world itself
    U.uMirror.value = 0; water.visible = true; pools.foam.m.visible = pools.foam.n > 0; U.tMirror.value = rtMirror.texture;
    renderer.setRenderTarget(rtMain); renderer.clear(); renderer.render(scene, cam); U.tMirror.value = null;
    // 3. bloom
    post.bright.uniforms.uPx.value.set(1 / W, 1 / H); pass(post.bright, rtMain.texture, blooms[0]);
    for (let i = 1; i < blooms.length; i++) { post.down.uniforms.uPx.value.set(0.5 / blooms[i].width, 0.5 / blooms[i].height); pass(post.down, blooms[i - 1].texture, blooms[i]); }
    for (let i = blooms.length - 1; i > 0; i--) { post.up.uniforms.uPx.value.set(0.5 / blooms[i].width, 0.5 / blooms[i].height); post.up.uniforms.uK.value = 0.62; pass(post.up, blooms[i].texture, blooms[i - 1]); }
    // 4. grade
    const f = post.final.uniforms; f.tBloom.value = blooms[0].texture; f.uBlur.value = fx.blur; f.uCA.value = fx.ca; f.uExpo.value = expo * (fx.expo || 1); f.uHurt.value = fx.hurt || 0; f.uSat.value = fx.sat === undefined ? 1.12 : fx.sat;
    pass(post.final, rtMain.texture, null);
  }

  return { init, resize, render, setWorld, setCraft, setScale, put, beginFrame, endFrame, emit, stepParticles, U, look, mats,
    trail: (i, ...a) => stepTrail(trails[i], ...a), trailVis: v => trails.forEach(t => t.m.visible = v), get cam() { return cam; }, get craft() { return craft; }, get scale() { return scale; }, get info() { return renderer.info; }, lin };
})();
