// ============================================================================
// shaders: a woodblock print in 3D
// ============================================================================
// Everything is flat colour from the print's few inks (Prussian blue, indigo, pale blue, the cream of the paper,
// the boats' yellow), banded into the lines a carver would cut. The composite (W_POST) adds the ink outline from the
// depth, the sky, and the grain of the paper.

const FUJI = [60, -1700, 330]; // Mount Fuji: x, z, height in metres (far off, under the curl from the start)

// shared: the uniforms (one view: a desktop window or one eye) and the sea
const S_G = /*wgsl*/`
struct G { vp: mat4x4f, ivp: mat4x4f, cam: vec4f, right: vec4f, up: vec4f, res: vec4f, dz: vec4f, xr: vec4f };
@group(0) @binding(0) var<uniform> g: G;
const PRU = vec3f(.075, .17, .30);   // Prussian blue, the darkest water
const MID = vec3f(.22, .40, .56);    // the middle blue
const PAL = vec3f(.56, .69, .74);    // pale blue
const FOAM = vec3f(.95, .92, .83);   // the paper left uncut: foam and snow
const INK = vec3f(.06, .10, .16);    // the key block's line
const HAZE = vec3f(.86, .83, .73);   // far off, everything fades into the paper
const FUJI = vec3f(${FUJI[0]}, ${FUJI[1]}, ${FUJI[2]}); // the mountain: x, z, height (scene.js)
fn hash(p: vec2f) -> f32 { return fract(sin(dot(p, vec2f(127.1, 311.7))) * 43758.5453); }
fn vnoise(p: vec2f) -> f32 {
  let i = floor(p); let f = fract(p); let u = f * f * (3. - 2. * f);
  return mix(mix(hash(i), hash(i + vec2f(1., 0.)), u.x), mix(hash(i + vec2f(0., 1.)), hash(i + vec2f(1., 1.)), u.x), u.y);
}
// the swell of the open sea (scene.js has the same in swellJS, for the boats and the floor of the flight)
fn swell(p: vec2f, t: f32) -> f32 {
  return .9 * sin(.045 * p.x + .021 * p.y - .7 * t) + .5 * sin(.08 * p.x - .05 * p.y - 1.05 * t + 1.3)
    + .25 * sin(.16 * p.x + .12 * p.y - 1.6 * t + 4.1) + .12 * sin(.31 * p.x - .27 * p.y - 2.3 * t + 2.);
}
fn fog(c: vec3f, d: f32) -> vec3f { return mix(c, HAZE, 1. - exp(-d * d * 1.6e-7)); }
// two tones, as a print has: a little darker where the surface turns from the light
fn tone(c: vec3f, n: vec3f) -> vec3f { return c * (.82 + .18 * step(.15, dot(n, normalize(vec3f(-.3, .8, .5))))); }
`;

// ---------------------------------------------------------------- the sea: rings round the eye, out to the horizon
const W_SEA = S_G + /*wgsl*/`
struct O { @builtin(position) cp: vec4f, @location(0) w: vec3f };
@vertex fn vs(@location(0) a: vec2f) -> O {
  // a: (ring radius, angle); the rings follow the eye, the swell stays put in the world
  var o: O; let xz = g.cam.xz + a.x * vec2f(cos(a.y), sin(a.y));
  let y = swell(xz, g.cam.w) * min(1., 900. / max(a.x, 1.));
  o.w = vec3f(xz.x, y, xz.y); o.cp = g.vp * vec4f(o.w, 1.); return o;
}
@fragment fn fs(i: O) -> @location(0) vec4f {
  let n = normalize(cross(dpdx(i.w), dpdy(i.w)));
  let t = g.cam.w; let h = i.w.y;
  // bands by height: dark in the troughs, the middle blue on the slopes, pale near the tops
  var c = mix(PRU, MID, smoothstep(-.9, .2, h));
  c = mix(c, PAL, smoothstep(.55, 1.1, h) * .7);
  // the carver's lines: thin pale ribs that follow the swell, and break up far away
  let ph = .045 * i.w.x + .021 * i.w.z - .7 * t + .25 * sin(.07 * i.w.z + .03 * i.w.x);
  let d = distance(i.w, g.cam.xyz);
  let rib = smoothstep(.9, .95, fract(ph * 5.)) * (1. - smoothstep(25., 160., d));
  c = mix(c, PAL, rib * .55);
  // a little foam on the higher crests
  let crest = smoothstep(1.62, 1.78, h + .3 * (vnoise(i.w.xz * .35) - .5));
  c = mix(c, FOAM, crest);
  return vec4f(fog(tone(c, n), d), 1.);
}
`;

// ---------------------------------------------------------------- the great wave (and its little brother)
// v runs along the profile, from the trough behind over the crest, round the curl and down the face (0..1);
// u is metres along the crest; vc and vt (set per mesh) are where the crest and the lip's tip are.
const W_WAVE = S_G + /*wgsl*/`
struct O { @builtin(position) cp: vec4f, @location(0) w: vec3f, @location(1) uv: vec2f, @location(2) n: vec3f, @location(3) k: vec2f };
@vertex fn vs(@location(0) p: vec3f, @location(1) uv: vec2f, @location(2) n: vec3f, @location(3) k: vec2f) -> O {
  var o: O;
  // the painting's moment, but alive: the curl breathes a little
  let t = g.cam.w; let lift = .012 * sin(t * .6 + uv.x * .05) * smoothstep(.2, .45, uv.y);
  let w = p + vec3f(0., lift * p.y, 0.);
  o.w = w; o.uv = uv; o.n = n; o.k = k; o.cp = g.vp * vec4f(w, 1.); return o;
}
@fragment fn fs(i: O, @builtin(front_facing) ff: bool) -> @location(0) vec4f {
  let u = i.uv.x; let v = i.uv.y; let vc = i.k.x; let vt = i.k.y;
  let d = distance(i.w, g.cam.xyz);
  // flow lines: they run up the face and over the back, as the print's do
  let flow = u * .55 + 2.2 * sin(v * 9.) + .6 * vnoise(vec2f(u * .2, v * 6.));
  let rib = smoothstep(.80, .9, fract(flow)) * (1. - smoothstep(40., 220., d));
  // the back: Prussian blue; up to the crest: lighter; inside the curl and down the face: pale over dark
  if (vc < -5.) {
    // the cut end: the wave's body in section, dark low down, its lines following the outline of the curl
    let q = vec2f(vc + 10., vt);
    var cc = mix(PRU, MID, smoothstep(-.1, .9, q.y));
    let ln = smoothstep(.86, .93, fract(q.y * 7. + .35 * sin(q.x * 3.1) + .3 * vnoise(q * 4.)));
    cc = mix(cc, PAL, ln * .6 * (1. - smoothstep(60., 260., d)));
    var nn = normalize(i.n); if (!ff) { nn = -nn; }
    return vec4f(fog(tone(cc, nn), d), 1.);
  }
  var c = mix(PRU, MID, smoothstep(vc - .25, vc, v));
  let inner = smoothstep(vt, vt + .08, v);
  c = mix(c, mix(PAL, MID, smoothstep(vt + .1, 1., v)), inner);
  c = mix(c, select(PAL, FOAM, inner > .5), rib * .7);
  // foam over the lip: from just behind the crest to the tip, its edge torn into fingers
  let edge = mix(vc, vt, .45) - .05 * vnoise(vec2f(u * .9, 3.)) - .03 * sin(u * 2.3);
  let foam = step(edge, v) * (1. - step(vt + .02 + .03 * vnoise(vec2f(u * 1.3, 9.)), v));
  c = mix(c, FOAM, foam);
  // foam streaks down the face
  let streak = step(.82, vnoise(vec2f(u * 1.1, v * 3.))) * smoothstep(vt + .05, vt + .2, v) * (1. - smoothstep(.85, 1., v));
  c = mix(c, FOAM, streak * .85);
  var n = normalize(i.n); if (!ff) { n = -n; }
  return vec4f(fog(tone(c, n), d), 1.);
}
`;

// ---------------------------------------------------------------- Fuji, the boats: solid colour per vertex
const W_SOLID = S_G + /*wgsl*/`
struct O { @builtin(position) cp: vec4f, @location(0) w: vec3f, @location(1) c: vec3f, @location(2) n: vec3f, @location(3) h: f32 };
// a: the instance's place (x, z), heading, and whether it rides the swell (boats: 1, the mountain: 0)
@vertex fn vs(@location(0) p: vec3f, @location(1) c: vec3f, @location(2) n: vec3f, @location(3) a: vec4f) -> O {
  var o: O; let t = g.cam.w;
  let ca = cos(a.z); let sa = sin(a.z);
  var q = vec3f(p.x * ca - p.z * sa, p.y, p.x * sa + p.z * ca);
  var m = vec3f(n.x * ca - n.z * sa, n.y, n.x * sa + n.z * ca);
  if (a.w > 0.) {
    // a boat: sits on the swell and pitches with it
    let s0 = swell(a.xy, t); let f = vec2f(sa, -ca) * 6.;
    let pitch = atan2(swell(a.xy + f, t) - swell(a.xy - f, t), 12.);
    let cp = cos(pitch); let sp = sin(pitch); let along = dot(q.xz, vec2f(sa, -ca));
    q.y = q.y * cp + along * sp; q += vec3f(0., s0 - .2, 0.);
  }
  o.w = q + vec3f(a.x, 0., a.y); o.c = c; o.n = m; o.h = p.y; o.cp = g.vp * vec4f(o.w, 1.); return o;
}
@fragment fn fs(i: O) -> @location(0) vec4f {
  var c = i.c;
  // the mountain's snow: a torn line below the summit (marked by colour.r > 1 in scene.js)
  if (c.r > 1.) {
    let a = atan2(i.w.z - FUJI.y, i.w.x - FUJI.x);
    let snow = step(FUJI.z * (.68 + .07 * vnoise(vec2f(a * 9., 1.)) + .05 * sin(a * 23.)), i.h);
    c = mix(vec3f(.30, .38, .47), FOAM, snow);
  }
  return vec4f(fog(tone(c, normalize(i.n)), distance(i.w, g.cam.xyz)), 1.);
}
`;

// ---------------------------------------------------------------- the claws of foam (cards in the wave's plane)
const W_CLAW = S_G + /*wgsl*/`
struct O { @builtin(position) cp: vec4f, @location(0) q: vec2f, @location(1) @interpolate(flat) s: vec2f, @location(2) w: vec3f };
// a: the claw's root (x, y, z) and size; b: its turn in the wave's plane, its kind, the plane's normal (x, z)
@vertex fn vs(@builtin(vertex_index) vi: u32, @location(0) a: vec4f, @location(1) b: vec4f) -> O {
  var o: O; let q = vec2f(f32(vi & 1u), f32(vi >> 1u)) * 2. - 1.;
  let t = g.cam.w; let r = b.x + .05 * sin(t * 1.3 + a.x);
  let e1 = vec3f(cos(r) * b.w, sin(r), cos(r) * -b.z); let e2 = vec3f(-sin(r) * b.w, cos(r), -sin(r) * -b.z);
  let w = a.xyz + (e1 * q.x + e2 * q.y) * a.w;
  o.q = q; o.s = vec2f(b.y, a.w); o.w = w; o.cp = g.vp * vec4f(w, 1.); return o;
}
// a hooked finger: an arc that thins to a point
fn arc(p: vec2f, c: vec2f, rad: f32, a0: f32, a1: f32, w0: f32) -> f32 {
  let d = p - c; var a = atan2(d.y, d.x); a = clamp(a, min(a0, a1), max(a0, a1));
  let t = (a - a0) / (a1 - a0); return length(d - rad * vec2f(cos(a), sin(a))) - mix(w0, .015, t);
}
@fragment fn fs(i: O) -> @location(0) vec4f {
  let p = i.q; let k = i.s.x;
  var d = arc(p, vec2f(-.15, -.1), .62, 1.9, -1.2, .2);
  d = min(d, arc(p, vec2f(.25, .25), .3, 2.2, -.5 - k, .09));
  d = min(d, arc(p, vec2f(-.45, .35), .25, 2.5, .1 + k, .07));
  d = min(d, arc(p, vec2f(.05, -.45), .22, 1.8, -.9, .06));
  let px = fwidth(d) * 1.2;
  if (d > px) { discard; }
  let line = smoothstep(-.03 - px, -.03, d);
  let c = mix(FOAM, INK * 1.6 + PRU * .4, line);
  return vec4f(fog(c, distance(i.w, g.cam.xyz)), 1.);
}
`;

// ---------------------------------------------------------------- spray: drops of foam falling from the lip
const W_SPRAY = S_G + /*wgsl*/`
struct O { @builtin(position) cp: vec4f, @location(0) q: vec2f, @location(1) w: vec3f };
@vertex fn vs(@builtin(vertex_index) vi: u32, @location(0) a: vec4f, @location(1) b: vec4f) -> O {
  var o: O; let q = vec2f(f32(vi & 1u), f32(vi >> 1u)) * 2. - 1.;
  let f = fract(g.cam.w * b.w + b.z);
  let p = a.xyz + vec3f(b.x * f * 6., -f * f * a.w * 14., b.y * f * 3.);
  let w = p + (g.right.xyz * q.x + g.up.xyz * q.y) * (.12 + .25 * fract(b.z * 7.)) * (1. - f * .5);
  o.q = q; o.w = w; o.cp = g.vp * vec4f(w, 1.); return o;
}
@fragment fn fs(i: O) -> @location(0) vec4f {
  let r = length(i.q); if (r > 1.) { discard; }
  return vec4f(fog(mix(FOAM, PAL, step(.75, r)), distance(i.w, g.cam.xyz)), 1.);
}
`;

// ---------------------------------------------------------------- composite: sky, ink outline, paper
const W_POST = S_G + /*wgsl*/`
@group(0) @binding(1) var tC: texture_2d<f32>;
@group(0) @binding(2) var tD: texture_depth_2d;
override SRGB = 0.;
@vertex fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f { return vec4f(f32(i & 1u) * 4. - 1., f32(i >> 1u) * 4. - 1., 0., 1.); }
// metres from the eye, from the depth buffer (dz: the projection's z terms)
fn dist(p: vec2i) -> f32 { let z = textureLoad(tD, p, 0); return select(g.dz.y / (z + g.dz.x), 1e5, z >= 1.); }
fn sky(dir: vec3f, fc: vec2f) -> vec3f {
  // the print's sky: pale near the sea, a band of grey-brown above, a soft cloud or two
  let h = dir.y;
  var c = mix(HAZE, vec3f(.80, .75, .64), smoothstep(.0, .25, h));
  c = mix(c, vec3f(.48, .46, .42), smoothstep(.25, .6, h));
  let az = atan2(dir.x, -dir.z);
  let cl = vnoise(vec2f(az * 3., h * 9.)) * smoothstep(.05, .15, h) * (1. - smoothstep(.3, .45, h));
  c = mix(c, vec3f(.93, .9, .82), smoothstep(.55, .75, cl) * .8);
  return c;
}
@fragment fn fs(@builtin(position) fp: vec4f) -> @location(0) vec4f {
  let fc = fp.xy - g.xr.zw; let p = vec2i(fc);
  let mx = vec2i(g.res.xy) - 1;
  var c = textureLoad(tC, p, 0).rgb;
  let d0 = dist(p);
  if (d0 > 9e4) {
    let ndc = vec2f(fc.x * g.res.z * 2. - 1., 1. - fc.y * g.res.w * 2.);
    let w = g.ivp * vec4f(ndc, 1., 1.);
    c = sky(normalize(w.xyz / w.w - g.cam.xyz), fc);
  }
  // the key block: a line where the depth jumps (an edge seen against something behind it)
  var e = 0.;
  for (var k = 0; k < 4; k++) {
    let o = array<vec2i, 4>(vec2i(1, 0), vec2i(-1, 0), vec2i(0, 1), vec2i(0, -1))[k];
    let d1 = dist(clamp(p + o, vec2i(0), mx));
    e = max(e, (d1 - d0) / max(d0, .5));
  }
  let ink = smoothstep(.06, .14, e) * (1. - smoothstep(250., 900., d0));
  c = mix(c, INK, ink * .9);
  // the paper: fibres and grain, and the print's warm age
  let pn = vnoise(fc * .9) * .5 + vnoise(fc * .23 + 7.) * .5;
  c *= .94 + .08 * pn;
  c = mix(c, c * vec3f(1.03, 1., .9), .5);
  // lens and comfort vignette (VR)
  let uv = fc * g.res.zw - g.xr.xy;
  c *= 1. - dot(uv, uv) * .35;
  c *= 1. - g.dz.z * smoothstep(.1, .36, length(uv));
  // (the inks are given as the print's colours: an sRGB target wants them linear)
  if (SRGB > .5) { c = pow(max(c, vec3f(0.)), vec3f(2.2)); }
  return vec4f(c, 1.);
}
`;
