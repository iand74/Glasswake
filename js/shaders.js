// Glasswake: every GLSL program used by the renderer.
// One shared block gives all materials the same sky, fog, course curve and mirror pass.

const GLSL_COMMON = `
precision highp float;
uniform float uTime, uMirror, uScroll, uFog, uStars, uAurora, uCloud, uDisk, uFlash;
uniform vec3 uCam, uSun, uTop, uMid, uHor, uGlow, uDiskCol;
uniform vec2 uBend;
uniform sampler2D tNoise;

vec3 bendIt(vec3 p){
  float d = max(0., -p.z);
  p.x += uBend.x * d * d;
  p.y -= uBend.y * d * d;
  return p;
}
vec3 camPos(){ return uMirror > .5 ? vec3(uCam.x, -uCam.y, uCam.z) : uCam; }

// Smooth sky used for fog and reflections
vec3 skyBase(vec3 d){
  float h = max(d.y, 0.);
  vec3 c = mix(uHor, uMid, smoothstep(0., .2, h));
  c = mix(c, uTop, smoothstep(.1, .52, h));
  float s = max(dot(d, uSun), 0.);
  c += uGlow * (pow(s, 7.) * .13 + pow(s, 50.) * .3);
  return c + uFlash * vec3(.55, .7, .8);
}
vec3 fogIt(vec3 c, vec3 w, vec3 cam){
  vec3 v = w - cam; float d = length(v);
  float f = 1. - exp(-pow(d * uFog, 1.7));
  vec3 dir = v / d; dir.y = max(dir.y, 0.) * .6 + .015;
  return mix(c, skyBase(normalize(dir)), f);
}
`;

const SKY_VS = GLSL_COMMON + `
varying vec3 vD;
void main(){
  vD = position;
  vec4 p = projectionMatrix * viewMatrix * vec4(position * 900. + uCam, 1.);
  gl_Position = vec4(p.xy, p.w * .99999, p.w);
}`;

const SKY_FS = GLSL_COMMON + `
varying vec3 vD;
float hash(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
void main(){
  vec3 d = normalize(vD);
  d.x -= uBend.x * 260.;
  if (uMirror > .5) d.y = -d.y;
  d = normalize(d);
  vec3 c = skyBase(d);
  float h = max(d.y, 0.);
  // sun or moon
  float a = acos(clamp(dot(d, uSun), -1., 1.));
  float disk = smoothstep(uDisk, uDisk * .965, a);
  vec2 dq = (d.xy - uSun.xy) / uDisk;
  float crater = texture2D(tNoise, dq * .22 + .3).b;
  vec3 dc = uDiskCol * mix(1., .55 + .9 * crater, uStars);
  dc *= mix(1., .35 + .65 * smoothstep(-.9, .7, dq.x * .8 + dq.y * .5), uStars);
  // stars
  if (uStars > .01) {
    vec2 g = vec2(atan(d.x, -d.z) * 60., d.y * 85.);
    vec2 id = floor(g); float r = hash(id);
    vec2 o = fract(g) - .5 - (vec2(hash(id + 7.), hash(id + 13.)) - .5) * .7;
    float tw = .6 + .4 * sin(uTime * (1. + r * 3.) + r * 40.);
    c += uStars * step(.86, r) * smoothstep(.12, 0., length(o)) * tw * (r - .84) * 16. * smoothstep(.02, .25, h);
  }
  c = mix(c, dc, disk);
  // clouds: two sheets, lit from the sun side
  vec2 cp = d.xz / (h + .13);
  float n1 = texture2D(tNoise, cp * vec2(.05, .085) + vec2(uTime * .0012, uTime * .002)).b;
  float n2 = texture2D(tNoise, cp * vec2(.13, .24) + vec2(.3, uTime * .004)).b;
  float cl = smoothstep(.5, .82, n1 * .68 + n2 * .42) * smoothstep(.015, .16, h) * uCloud;
  float lit = pow(max(dot(d, uSun), 0.), 3.);
  vec3 cc = mix(mix(uMid, uHor, .55) * (.62 + .5 * n2), uHor + uGlow * .75, lit * .8);
  c = mix(c, cc + uFlash * .6, cl * .82);
  // aurora curtains
  if (uAurora > .01) {
    float w = texture2D(tNoise, vec2(d.x * .22 + uTime * .004, .2)).b;
    float w2 = texture2D(tNoise, vec2(d.x * 1.7 - uTime * .012, .63)).b;
    float base = .1 + w * .34;
    float band = smoothstep(base, base + .035, h) * exp(-(h - base) * 5.2);
    float base2 = .22 + texture2D(tNoise, vec2(d.x * .3 - uTime * .005, .8)).b * .4;
    float band2 = smoothstep(base2, base2 + .05, h) * exp(-(h - base2) * 7.);
    c += uAurora * (band * mix(vec3(.05, 1.05, .55), vec3(.1, .45, .9), smoothstep(0., .45, h - base)) * (.35 + 1.3 * w2)
                  + band2 * vec3(.75, .12, .38) * (.2 + w2) * .6);
  }
  gl_FragColor = vec4(c, 1.);
}`;

const WATER_VS = GLSL_COMMON + `
varying vec3 vW;
void main(){
  vec3 w = (modelMatrix * vec4(position, 1.)).xyz;
  vW = w;
  gl_Position = projectionMatrix * viewMatrix * vec4(bendIt(w), 1.);
}`;

const WATER_FS = GLSL_COMMON + `
varying vec3 vW;
uniform sampler2D tMirror;
uniform vec2 uRes;
uniform vec3 uDeep, uShallow, uCrack, uShip;
uniform float uWave, uFoam, uCrackAmt, uRefl, uGlit, uSolid, uSurge;
void main(){
  vec2 q = vec2(vW.x, vW.z - uScroll);
  vec3 toC = uCam - vW; float dist = length(toC); vec3 V = toC / dist;
  float fade = 1. / (1. + dist * .016);
  float flow = uTime * (1. - uSolid);
  vec4 a = texture2D(tNoise, q / 64. + vec2(flow * .006, flow * .004));
  vec4 b = texture2D(tNoise, q.yx / 16. + vec2(-flow * .02, flow * .013));
  vec4 c = texture2D(tNoise, q / 8. + vec2(flow * .03, -flow * .024));
  vec2 g = (a.rg - .5) * 1.2 + (b.gr - .5) * .9 + (c.rg - .5) * .6 * fade;
  // ripples pushed out by the craft
  vec2 rel = vec2(vW.x - uShip.x, vW.z - uShip.z);
  float low = exp(-max(uShip.y - .7, 0.) * 1.6);
  float vline = abs(rel.x) - .5 - max(rel.y, 0.) * .3;
  float wake = exp(-vline * vline * 5.) * smoothstep(-.6, 3., rel.y) * exp(-rel.y * .09) * low;
  g += vec2(sign(rel.x) * wake * 1.4, wake * .5);
  vec3 N = normalize(vec3(-g.x * uWave, 1., -g.y * uWave));

  float ndv = max(dot(N, V), 0.02);
  float F = .03 + .97 * pow(1. - ndv, 4.);
  F = mix(F, 1., uRefl);
  vec2 uv = gl_FragCoord.xy / uRes;
  vec2 off = N.xz * vec2(.085, .13) * (.35 + fade);
  vec3 refl = texture2D(tMirror, clamp(uv + off, .002, .998)).rgb;

  float hgt = a.b * .6 + b.b * .4;
  vec3 body = mix(uDeep, uShallow, smoothstep(.35, .75, hgt) * (.35 + .65 * ndv));
  body += uShallow * pow(max(dot(-V, uSun), 0.), 3.) * .35;
  vec3 col = mix(body, refl, clamp(F, 0., 1.));

  // sun glitter
  vec3 N2 = normalize(vec3(-g.x * uWave * 1.7 - (c.g - .5) * .5 * uWave, 1., -g.y * uWave * 1.4));
  float gl = pow(max(dot(reflect(-V, N2), uSun), 0.), 260.);
  col += uGlow * min(gl * uGlit, 5.);

  // foam flecks and ice scratches give the surface its speed
  float fl = smoothstep(.60, .72, b.b * .55 + c.b * .5) * smoothstep(.45, .62, a.b);
  col = mix(col, mix(uHor, vec3(1.), .5) * (.55 + .5 * a.b), fl * uFoam * (.25 + .75 * fade));
  // cracks: lava seams or fractures in ice
  float cr = texture2D(tNoise, q / 32.).a;
  float cr2 = texture2D(tNoise, q.yx / 16. + .37).a;
  float seam = smoothstep(.11, .0, cr) + .45 * smoothstep(.1, .0, cr2) * smoothstep(.4, .7, a.b);
  float halo = exp(-cr * 8.) * .15;
  float pulse = .75 + .25 * sin(uTime * 1.6 + a.b * 14.);
  col += uCrack * (seam + halo) * uCrackAmt * pulse;

  // wake light, foam and the craft's contact shadow
  float churn = smoothstep(.35, .7, c.b + b.b * .3);
  col += mix(vec3(.75), uGlow, .3) * wake * (.12 + .75 * churn) * .5 * (1. - .75 * uSolid);
  float sh = exp(-dot(rel * vec2(.62, .42), rel * vec2(.62, .42)) * 1.5) * (.35 + .4 * low);
  col *= 1. - sh * .75;
  col += vec3(1., .5, .16) * uSurge * exp(-dot(rel, rel) * .05) * .5;

  gl_FragColor = vec4(clamp(fogIt(col, vW, uCam), 0., 40.), 1.);
}`;

// Rocks, crystals, basalt, ice and everything else that stands on the surface
const SOLID_VS = GLSL_COMMON + `
attribute vec4 aData;            // seed, glow, fade, style
varying vec3 vW, vL; varying vec4 vData; varying vec3 vCol;
#ifdef USE_VCOL
attribute vec3 color;
#endif
void main(){
  vec4 w = modelMatrix * instanceMatrix * vec4(position, 1.);
  vW = w.xyz; vL = position; vData = aData;
  #ifdef USE_VCOL
  vCol = color;
  #else
  vCol = vec3(1.);
  #endif
  vec3 p = w.xyz; if (uMirror > .5) p.y = -p.y;
  gl_Position = projectionMatrix * viewMatrix * vec4(bendIt(p), 1.);
}`;

const SOLID_FS = GLSL_COMMON + `
varying vec3 vW, vL; varying vec4 vData; varying vec3 vCol;
uniform vec3 uA, uB, uCap, uVein, uKey;
uniform float uCapAmt, uTrans, uVeinAmt, uGrain, uGlossy;
void main(){
  if (uMirror > .5 && vW.y < 0.) discard;
  vec3 cam = uCam;                        // vW stays unmirrored, so mirror the eye instead
  if (uMirror > .5) cam.y = -cam.y;
  // dissolve anything that would block the view of the craft
  if (uMirror < .5 && vW.z > 1.5) {
    float k = smoothstep(1.5, 7., vW.z);
    if (fract(dot(floor(gl_FragCoord.xy), vec2(.5, .25))) < k) discard;
  }
  vec3 V = normalize(cam - vW);
  vec3 N = normalize(cross(dFdx(vW), dFdy(vW)));
  if (dot(N, V) < 0.) N = -N;
  vec2 q = vW.xz - vec2(0., uScroll) + vData.x * 31.;
  vec3 an = abs(N);
  vec4 t1 = texture2D(tNoise, vec2(q.x + q.y, vW.y) * .11);
  vec4 t2 = texture2D(tNoise, vec2(q.x - q.y, vW.y * 2.4) * .031);
  vec4 t3 = texture2D(tNoise, q * .09);
  vec4 tt = mix(t1, t3, smoothstep(.55, .85, an.y));
  N = normalize(N + vec3(tt.r - .5, (tt.g - .5) * .6, tt.g - .5) * uGrain);

  float strata = t2.b * .6 + tt.b * .5;
  vec3 alb = mix(uA, uB, smoothstep(.3, .78, strata)) * vCol;
  float cap = smoothstep(.35, .7, N.y + (tt.b - .5) * .7) * smoothstep(.6, 2.2, vW.y) * uCapAmt;
  alb = mix(alb, uCap * (.75 + .5 * tt.b), cap);
  alb *= .82 + .36 * fract(vData.x * 7.31);

  float dif = max(dot(N, uKey), 0.) * .85 + .15;
  float up = N.y * .5 + .5;
  vec3 amb = mix(uHor, uTop, .35 + .3 * up) * (.32 + .5 * up);
  float ao = smoothstep(-.2, 3.2, vW.y) * .6 + .4;
  vec3 col = alb * (uGlow * dif * 1.05 + amb * ao);

  float ndv = max(dot(N, V), 0.);
  float back = pow(max(dot(-V, uSun), 0.), 2.);
  col += mix(uHor, uGlow, .6) * pow(1. - ndv, 3.) * (.22 + .9 * back) * ao;        // rim light
  col += uB * uGlow * uTrans * (.25 + 1.2 * back) * (.4 + .6 * tt.b);               // light through crystal
  vec3 R = reflect(-V, N);
  col += skyBase(vec3(R.x, abs(R.y), R.z)) * uGlossy * (.12 + .88 * pow(1. - ndv, 4.));
  col += uGlow * uGlossy * pow(max(dot(R, uKey), 0.), 60.) * 1.4;

  float vein = smoothstep(.13, .0, texture2D(tNoise, vec2(q.x + q.y, vW.y) * .07).a);
  col += uVein * uVeinAmt * vein * (.5 + smoothstep(6., 0., vW.y));
  col *= mix(.55, 1., smoothstep(0., .5, vW.y));                                     // wet base
  col += vec3(1., .42, .1) * vData.y;
  gl_FragColor = vec4(fogIt(col, vW, cam), 1.);
}`;

// Craft: glossy painted hull that reflects the live sky
const CRAFT_VS = GLSL_COMMON + `
attribute vec3 color; attribute float aGlow;
varying vec3 vW, vN, vC; varying float vG;
void main(){
  vec4 w = modelMatrix * vec4(position, 1.);
  vW = w.xyz; vN = mat3(modelMatrix) * normal; vC = color; vG = aGlow;
  vec3 p = w.xyz; if (uMirror > .5) p.y = -p.y;
  gl_Position = projectionMatrix * viewMatrix * vec4(bendIt(p), 1.);
}`;
const CRAFT_FS = GLSL_COMMON + `
varying vec3 vW, vN, vC; varying float vG;
uniform vec3 uKey, uEngine; uniform float uPower, uGhost, uHull;
void main(){
  if (uGhost > .5 && fract(uTime * 9.) < .4) discard;
  vec3 cam = uCam; if (uMirror > .5) cam.y = -cam.y;
  vec3 V = normalize(cam - vW), N = normalize(vN);
  if (dot(N, V) < 0.) N = -N;
  float ndv = max(dot(N, V), 0.);
  vec3 R = reflect(-V, N);
  float dif = max(dot(N, uKey), 0.);
  vec3 amb = mix(mix(uHor, uTop, .5), uHor, .5 - N.y * .5) * .62;
  vec3 col = vC * (uGlow * dif * .95 + amb + .06);
  float F = .05 + .75 * pow(1. - ndv, 4.);
  col = mix(col, skyBase(vec3(R.x, abs(R.y), R.z)), F);
  col += uGlow * pow(max(dot(R, uKey), 0.), 90.) * 2.2;
  col = mix(col, uEngine * (1.6 + 5. * uPower), vG);
  col += uEngine * uHull * (.25 + pow(1. - ndv, 2.)) * (1. - vG);
  gl_FragColor = vec4(col, 1.);
}`;

// Glow meshes: sparks, rings, fences, pickups
const GLOW_FS = GLSL_COMMON + `
varying vec3 vW, vL; varying vec4 vData; varying vec3 vCol;
uniform vec3 uTint; uniform float uCore;
void main(){
  if (uMirror > .5 && vW.y < 0.) discard;
  vec3 cam = uCam; if (uMirror > .5) cam.y = -cam.y;
  if (vW.z > 5.) discard;
  vec3 V = normalize(cam - vW);
  vec3 N = normalize(cross(dFdx(vW), dFdy(vW))); if (dot(N, V) < 0.) N = -N;
  float f = pow(1. - max(dot(N, V), 0.), 1.5);
  vec3 col = uTint * vCol * (uCore + f * 1.6 + max(dot(N, normalize(vec3(-.4, .8, .5))), 0.) * .7) + vData.y * uTint * vCol * 2.;
  gl_FragColor = vec4(mix(col, fogIt(col, vW, cam), .4), 1.);
}`;

const RING_FS = GLSL_COMMON + `
varying vec3 vW, vL; varying vec4 vData;
uniform vec3 uFoamCol;
void main(){
  float r = length(vL.xz);
  float n = texture2D(tNoise, vec2(atan(vL.x, vL.z) * .32, r * .3 - uTime * .12) + vData.x).b;
  float a = smoothstep(1., .72, r + (n - .5) * .5) * smoothstep(.35, .62, r);
  a *= .85 * smoothstep(5., 1., vW.z);
  vec3 c = fogIt(uFoamCol + vData.y * vec3(1., .35, .08), vW, uCam);
  gl_FragColor = vec4(c, a);
}`;

const PART_VS = GLSL_COMMON + `
attribute vec3 aPos; attribute vec4 aCol; attribute vec3 aSz;
varying vec2 vQ; varying vec4 vC;
void main(){
  vQ = position.xy; vC = aCol;
  vec3 p = aPos; if (uMirror > .5) p.y = -p.y;
  if (aSz.y > 0.) {
    vec3 side = normalize(cross(vec3(0., 0., 1.), p - camPos()) + vec3(1e-4, 0., 0.));
    p += side * position.x * aSz.x; p.z += position.y * aSz.y;
    gl_Position = projectionMatrix * viewMatrix * vec4(bendIt(p), 1.);
  } else {
    vec4 v = viewMatrix * vec4(bendIt(p), 1.);
    v.xy += position.xy * aSz.x;
    gl_Position = projectionMatrix * v;
  }
}`;
const PART_FS = `
precision highp float; varying vec2 vQ; varying vec4 vC;
void main(){ float d = dot(vQ, vQ); if (d > 1.) discard; float k = 1. - d; gl_FragColor = vec4(vC.rgb * vC.a * k * k, 1.); }`;

const TRAIL_VS = GLSL_COMMON + `
attribute float aA; varying float vA; varying float vE;
void main(){ vA = aA; vE = uv.x; vec3 p = position; if (uMirror > .5) p.y = -p.y;
  gl_Position = projectionMatrix * viewMatrix * vec4(bendIt(p), 1.); }`;
const TRAIL_FS = `
precision highp float; varying float vA, vE; uniform vec3 uTint;
void main(){ float e = 1. - abs(vE * 2. - 1.); gl_FragColor = vec4(uTint * vA * vA * e, 1.); }`;

const QUAD_VS = `varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0., 1.); }`;

const BRIGHT_FS = `
precision highp float; varying vec2 vUv; uniform sampler2D tSrc; uniform vec2 uPx;
void main(){
  vec3 s = vec3(0.); float w = 0.;
  for (int i = 0; i < 4; i++) {
    vec2 o = vec2(i < 2 ? -1. : 1., (i == 0 || i == 2) ? -1. : 1.);
    vec3 c = min(texture2D(tSrc, vUv + o * uPx).rgb, vec3(12.));
    float k = 1. / (1. + max(c.r, max(c.g, c.b))); s += c * k; w += k;
  }
  s /= w; float l = max(s.r, max(s.g, s.b));
  gl_FragColor = vec4(s * smoothstep(.85, 1.7, l), 1.);
}`;
const DOWN_FS = `
precision highp float; varying vec2 vUv; uniform sampler2D tSrc; uniform vec2 uPx;
void main(){
  vec3 c = texture2D(tSrc, vUv).rgb * 4.;
  c += texture2D(tSrc, vUv + uPx).rgb + texture2D(tSrc, vUv - uPx).rgb;
  c += texture2D(tSrc, vUv + vec2(uPx.x, -uPx.y)).rgb + texture2D(tSrc, vUv + vec2(-uPx.x, uPx.y)).rgb;
  gl_FragColor = vec4(c / 8., 1.);
}`;
const UP_FS = `
precision highp float; varying vec2 vUv; uniform sampler2D tSrc; uniform vec2 uPx; uniform float uK;
void main(){
  vec3 c = texture2D(tSrc, vUv + vec2(-uPx.x * 2., 0.)).rgb + texture2D(tSrc, vUv + vec2(uPx.x * 2., 0.)).rgb;
  c += texture2D(tSrc, vUv + vec2(0., uPx.y * 2.)).rgb + texture2D(tSrc, vUv - vec2(0., uPx.y * 2.)).rgb;
  c += 2. * (texture2D(tSrc, vUv + uPx).rgb + texture2D(tSrc, vUv - uPx).rgb);
  c += 2. * (texture2D(tSrc, vUv + vec2(uPx.x, -uPx.y)).rgb + texture2D(tSrc, vUv + vec2(-uPx.x, uPx.y)).rgb);
  gl_FragColor = vec4(c / 12. * uK, 1.);
}`;
const FINAL_FS = `
precision highp float; varying vec2 vUv;
uniform sampler2D tSrc, tBloom; uniform float uBlur, uCA, uTime, uFade, uSat, uExpo, uHurt; uniform vec2 uCentre;
vec3 aces(vec3 x){ return clamp((x * (2.51 * x + .03)) / (x * (2.43 * x + .59) + .14), 0., 1.); }
void main(){
  vec2 d = vUv - uCentre; float r = dot(d, d);
  vec3 c = vec3(0.);
  if (uBlur > .001) {
    float j = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) * .5;
    for (int i = 0; i < 7; i++) {
      float k = 1. - uBlur * r * (float(i) + j) / 7.;
      c += texture2D(tSrc, uCentre + d * k).rgb;
    }
    c /= 7.;
  } else c = texture2D(tSrc, vUv).rgb;
  c.r = mix(c.r, texture2D(tSrc, uCentre + d * (1. + uCA * r)).r, .8);
  c.b = mix(c.b, texture2D(tSrc, uCentre + d * (1. - uCA * r)).b, .8);
  c += texture2D(tBloom, vUv).rgb * .85;
  c *= uExpo;
  c = aces(c);
  c = pow(c, vec3(1. / 2.2));
  float l = dot(c, vec3(.3, .59, .11));
  c = mix(vec3(l), c, uSat);
  c = mix(c, c * c * (3. - 2. * c), .28);
  float v = dot(vUv - .5, vUv - .5);
  c *= 1. - v * .55;
  c = mix(c, vec3(.85, .16, .05), uHurt * v * 1.6);
  c += (fract(sin(dot(gl_FragCoord.xy + uTime, vec2(12.9898, 78.233))) * 43758.5453) - .5) * .018;
  gl_FragColor = vec4(c * uFade, 1.);
}`;
