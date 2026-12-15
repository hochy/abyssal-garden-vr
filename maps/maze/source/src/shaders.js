// ============================================================================
// shaders: a maze of tiled rooms in daylight
// ============================================================================
// Every surface is small white tiles. Daylight comes in through light wells in the ceiling: sunlit() asks whether the
// sun, high and a little to one side, reaches a point through the well of the cell it is in, which makes the bright
// patches on the floor and walls and (W_POST) the shafts in the damp air. Between the wells the corridors are lit by
// what the maze passes on: each cell's share of light from the wells and the way out, worked out on the CPU by
// walking distance (scene.js) and blended smoothly across the floor. Wet floors and the pools reflect the ceiling.
// Colours are linear and can go well over 1; W_POST tone-maps them.

const N = 12, C = 4, H = 3.2;          // cells along each side, metres per cell, ceiling height
const WT = 0.3;                         // wall thickness
const WI = 0.7, WH = 1.4;               // light wells: inset from the cell's walls, height above the ceiling
const PI0 = 1.3, PD = 1.4, WL = -0.22;  // pools: inset from the room's walls, depth, water level
const SUN = (() => { const v = [0.32, 1, 0.22], l = Math.hypot(...v); return v.map((c) => c / l); })(); // towards the sun
const wf = (x) => (Number.isInteger(x) ? x + '.' : String(x));

const S_G = /*wgsl*/`
struct G { vp: mat4x4f, ivp: mat4x4f, cam: vec4f, right: vec4f, up: vec4f, res: vec4f, dz: vec4f, xr: vec4f, fl: vec4f };
@group(0) @binding(0) var<uniform> g: G;
@group(0) @binding(3) var tM: texture_2d<f32>;   // the cells: light, well, pool, way out (scene.js mazeTex)
@group(0) @binding(4) var sM: sampler;
const N = ${wf(N)}; const C = ${wf(C)}; const H = ${wf(H)}; const WI = ${wf(WI)}; const WH = ${wf(WH)}; const WL = ${wf(WL)};
const X0 = ${wf(-N * C / 2)};
const SUN = vec3f(${SUN.map(wf).join(', ')});
const SUNC = vec3f(7.5, 6.6, 5.4);        // daylight, a little warm
const SKY = vec3f(2.2, 2.6, 3.2);
fn hash(p: vec2f) -> f32 { return fract(sin(dot(p, vec2f(127.1, 311.7))) * 43758.5453); }
fn vnoise(p: vec2f) -> f32 {
  let i = floor(p); let f = fract(p); let u = f * f * (3. - 2. * f);
  return mix(mix(hash(i), hash(i + vec2f(1., 0.)), u.x), mix(hash(i + vec2f(0., 1.)), hash(i + vec2f(1., 1.)), u.x), u.y);
}
fn fbm(p: vec2f) -> f32 { return .55 * vnoise(p) + .3 * vnoise(p * 2.3 + 5.1) + .15 * vnoise(p * 5.7 + 1.7); }
fn cellAt(p: vec2f) -> vec2i { return vec2i(floor((p - vec2f(X0)) / C)); }
fn cell(c: vec2i) -> vec4f {
  if (any(c < vec2i(0)) || any(c >= vec2i(i32(N)))) { return vec4f(0.); }
  return textureLoad(tM, c, 0);
}
// the light the maze passes on at p (smooth from cell to cell)
fn field(p: vec2f) -> f32 { return textureSampleLevel(tM, sM, (p - vec2f(X0)) / (N * C), 0.).r * 3.; }
// How much sun reaches p (0..1): only through the light well of p's own cell, its glass at the top
fn sunlit(p: vec3f) -> f32 {
  if (p.y > H + WH) { return 0.; }
  let c = cellAt(p.xz);
  if (cell(c).g < .5) { return 0.; }
  let lo = vec2f(X0) + vec2f(c) * C + WI; let hi = lo + C - 2. * WI;
  var l = 1.;
  for (var k = 0; k < 2; k++) {
    let y = select(H, H + WH, k == 1);
    if (p.y > y) { continue; }
    let q = p.xz + SUN.xz * (y - p.y) / SUN.y;
    let s = .02 + .03 * (y - p.y);
    let d = max(lo - q, q - hi);
    l *= 1. - smoothstep(-s, s, max(d.x, d.y));
  }
  return l;
}
fn torch(p: vec3f, n: vec3f) -> vec3f {
  if (g.fl.x < .5) { return vec3f(0.); }
  let fw = normalize(cross(g.up.xyz, g.right.xyz));
  let to = p - g.cam.xyz; let d = max(length(to), .05); let v = to / d;
  return vec3f(1., .94, .82) * 2.5 * smoothstep(.87, .965, dot(v, fw)) * max(dot(n, -v), 0.) / (1. + d * d * .08);
}
fn light(p: vec3f, n: vec3f, a: vec3f) -> vec3f {
  let f = field(p.xz + n.xz * .4);
  // the corridors' light: soft from above and bounced off the white tiles, a touch of cyan from the tiles and water
  let amb = vec3f(.035, .045, .05) + f * mix(vec3f(.42, .5, .52), vec3f(.6, .62, .6), n.y * .5 + .5) * (.55 + .45 * smoothstep(0., H, p.y + 1.));
  return a * (amb + SUNC * sunlit(p) * max(dot(n, SUN), 0.) + torch(p, n));
}
fn tile(u: vec2f, s: f32, fp: f32) -> vec2f {
  let q = u / s; let f = fract(q);
  let e = min(min(f.x, 1. - f.x), min(f.y, 1. - f.y)) * s;
  return vec2f(mix(smoothstep(.004, .01, e), .86, smoothstep(.08, .35, fp / s)), hash(floor(q)));
}
// what the ceiling looks like straight above a point (for the wet floor's and the pools' reflections)
fn ceilingAt(q: vec2f) -> vec3f {
  let c = cellAt(q);
  let m = cell(c);
  let lo = vec2f(X0) + vec2f(c) * C + WI; let hi = lo + C - 2. * WI;
  let d = max(lo - q, q - hi);
  if (m.g > .5 && max(d.x, d.y) < 0.) { return SKY * 1.3; }
  return vec3f(.8, .82, .8) * (.05 + field(q) * .5);
}
fn surface(p: vec3f, n: vec3f, m: u32, fp: f32) -> vec3f {
  var a = vec3f(.7); var e = vec3f(0.); var wet = 0.;
  let v = normalize(p - g.cam.xyz);
  let u = select(p.x, p.z, abs(n.x) > .5);
  switch m {
    case 0u: { // the floor: small grey-white tiles, damp in places
      let t = tile(p.xz + .05, .16, fp);
      a = mix(vec3f(.32, .34, .34), vec3f(.66, .7, .7) * (.92 + .1 * t.y), t.x);
      a *= .85 + .2 * fbm(p.xz * .4);
      wet = smoothstep(.55, .62, fbm(p.xz * .23 + 7.));
      a *= 1. - .35 * wet;
    }
    case 1u: { // walls: white tiles, a cyan band at the skirting, grime low down
      let t = tile(vec2f(u, p.y) + .05, .15, fp);
      var c = vec3f(.74, .77, .76) * (.94 + .08 * t.y);
      c = select(c, vec3f(.12, .45, .48), p.y < .3);
      c = select(c, vec3f(.2, .55, .58), abs(p.y - 1.2) < .04);
      a = mix(vec3f(.5, .52, .52), c, t.x) * (1. - .25 * (1. - smoothstep(0., .8, p.y)) * fbm(vec2f(u, p.y) * 2.));
    }
    case 2u: { // the ceiling: tiles too
      let t = tile(p.xz + .05, .3, fp);
      a = mix(vec3f(.5, .52, .52), vec3f(.7, .72, .72), t.x);
    }
    case 3u: { e = SKY * (1.1 + .2 * vnoise(p.xz * 2.)); a = vec3f(0.); }   // the glass over a well: daylight
    case 4u: { // the pools: turquoise tiles
      let t = tile(select(vec2f(u, p.y), p.xz, n.y > .5), .16, fp);
      a = mix(vec3f(.1, .3, .32), vec3f(.18, .6, .62) * (.9 + .15 * t.y), t.x);
    }
    default: { // the way out: a doorway onto a sunny meadow under a blue sky
      let y = p.y - .95 + .08 * (fbm(vec2f(u * 1.3, 0.)) - .5);
      let sky = mix(vec3f(1.5, 1.7, 1.9), vec3f(.45, .75, 1.5), smoothstep(0., 2., y));
      let grass = vec3f(.28, .5, .14) * (1.3 + .6 * fbm(vec2f(u * 6., p.y * 14.))) * (.7 + .3 * smoothstep(-1., 0., y));
      e = select(grass, sky, y > 0.); a = vec3f(0.);
    }
  }
  var c = light(p, n, a) + e;
  if (wet > 0. && n.y > .5) {
    let r = reflect(v, n);
    let q = p.xz + r.xz * (H - p.y) / max(r.y, .05);
    let fr = .04 + .5 * pow(1. - max(-v.y, 0.), 5.);
    c = mix(c, ceilingAt(q), wet * fr);
  }
  return c;
}
`;

const W_WORLD = S_G + /*wgsl*/`
struct O { @builtin(position) cp: vec4f, @location(0) w: vec3f, @location(1) n: vec3f, @location(2) @interpolate(flat) m: u32 };
@vertex fn vs(@location(0) p: vec3f, @location(1) n: vec3f, @location(2) m: f32) -> O {
  var o: O; o.w = p; o.n = n; o.m = u32(m + .5); o.cp = g.vp * vec4f(p, 1.); return o;
}
@fragment fn fs(i: O) -> @location(0) vec4f {
  let fp = max(length(dpdx(i.w)), length(dpdy(i.w)));
  var n = normalize(i.n); if (dot(n, g.cam.xyz - i.w) < 0.) { n = -n; }
  return vec4f(surface(i.w, n, i.m, fp), 1.);
}
`;

const W_WATER = S_G + /*wgsl*/`
struct O { @builtin(position) cp: vec4f, @location(0) w: vec3f };
@vertex fn vs(@location(0) p: vec3f) -> O { var o: O; o.w = p; o.cp = g.vp * vec4f(p, 1.); return o; }
fn ht(p: vec2f, t: f32) -> f32 { return vnoise(p * 1.4 + vec2f(t * .13, t * .07)) * .6 + vnoise(p * 3.1 - vec2f(t * .2, -t * .11)) * .3; }
@fragment fn fs(i: O) -> @location(0) vec4f {
  let p = i.w; let t = g.cam.w;
  let d = distance(p, g.cam.xyz); let v = (p - g.cam.xyz) / d;
  let e = .06; let k = .02;
  let h0 = ht(p.xz, t);
  let n = normalize(vec3f(-(ht(p.xz + vec2f(e, 0.), t) - h0) / e * k, 1., -(ht(p.xz + vec2f(0., e), t) - h0) / e * k));
  let r = reflect(v, n);
  let cr = ceilingAt(p.xz + r.xz * (H - p.y) / max(r.y, .05));
  let rr = refract(v, n, .75);
  let tb = (-${wf(PD)} - p.y) / min(rr.y, -.05);
  let q = p + rr * tb;
  var cb = surface(q, vec3f(0., 1., 0.), 4u, .01 + .003 * (d + tb));
  let cs = pow(1. - abs(vnoise(q.xz * 1.8 + t * .2) - vnoise(q.xz * 1.8 - t * .17 + 4.)), 7.);
  cb *= 1. + cs * .8;
  cb = mix(cb, vec3f(.01, .05, .06), 1. - exp(-tb * .25));
  let fr = .02 + .98 * pow(1. - max(dot(-v, n), 0.), 5.);
  return vec4f(mix(cb, cr, fr), 1.);
}
`;

const W_POST = S_G + /*wgsl*/`
@group(0) @binding(1) var tC: texture_2d<f32>;
@group(0) @binding(2) var tD: texture_depth_2d;
override SRGB = 0.;
@vertex fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f { return vec4f(f32(i & 1u) * 4. - 1., f32(i >> 1u) * 4. - 1., 0., 1.); }
@fragment fn fs(@builtin(position) fp: vec4f) -> @location(0) vec4f {
  let fc = fp.xy - g.xr.zw; let p = vec2i(fc);
  var c = textureLoad(tC, p, 0).rgb;
  let z = textureLoad(tD, p, 0);
  let ndc = vec2f(fc.x * g.res.z * 2. - 1., 1. - fc.y * g.res.w * 2.);
  let wf = g.ivp * vec4f(ndc, 1., 1.);
  let dir = normalize(wf.xyz / wf.w - g.cam.xyz);
  var dw = 40.;
  if (z >= 1.) { c = SKY; } else { let w = g.ivp * vec4f(ndc, z, 1.); dw = distance(w.xyz / w.w, g.cam.xyz); }
  // the damp air, lit where the sun comes down a well
  let n = max(g.dz.w, 1.); let te = min(dw, 24.);
  // the steps' jitter: per pixel on a screen, but in VR tied to the view direction, since the same pattern in front of
  // both eyes reads as a screen hanging in front of your face that follows your head
  let jk = select(fc * .731, dir.xz * 517. + dir.y * 211., g.fl.y > .5);
  let j = .5 + (hash(jk + 3.1) - .5) * .6;
  var acc = 0.;
  for (var k = 0.; k < n; k += 1.) { acc += sunlit(g.cam.xyz + dir * te * (k + j) / n); }
  c += SUNC * acc * te / n * .012 * (.4 + 1.2 * pow(max(dot(dir, SUN), 0.), 4.));
  // a soft haze in the distance, the colour of the corridors
  c = mix(c, vec3f(.05, .065, .07), (1. - exp(-te * .03)) * .45);
  c *= .9;
  c = clamp(c * (2.51 * c + .03) / (c * (2.43 * c + .59) + .14), vec3f(0.), vec3f(1.));
  if (g.fl.y < .5) { c *= .975 + .05 * hash(fc + fract(g.cam.w) * 91.); } // film grain, not in VR (same reason)
  let uv = fc * g.res.zw - g.xr.xy;
  c *= 1. - dot(uv, uv) * .4;
  c *= 1. - g.dz.z * smoothstep(.1, .36, length(uv));
  if (SRGB < .5) { c = pow(c, vec3f(1. / 2.2)); }
  return vec4f(c, 1.);
}
`;
