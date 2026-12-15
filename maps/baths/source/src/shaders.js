// ============================================================================
// shaders: an old public baths at golden hour
// ============================================================================
// The hall is a long box: a tiled deck round a pool, a row of columns down each side, tall arched windows in the east
// wall with the low sun behind them, a glass strip in the ceiling and a fan window high in the far wall. Its light is
// worked out in the shaders, not baked: sunlit() follows a ray from any point towards the sun and asks whether it
// leaves through a window's glass without meeting a column, a glazing bar or the pool's own wall. The same test makes
// the patches of sun on the floor, the shafts of light in the dusty air (W_POST) and the caustics under the water.
// The water reflects the hall by finding where a reflected ray meets the hall's walls and shading that spot.
// Colours are linear and can go well over 1 (the sun, the glowing glass); W_POST tone-maps them.

// the hall, in metres (scene.js builds its shapes from the same numbers)
const HX = 12, HZ = 26, CY = 10;          // half width (x), half length (z), ceiling height; the deck is at y = 0
const PX = 6.5, PZ = 19, WL = -0.35;      // the pool: half width, half length, water level
const COLX = 9.5;                          // the two rows of columns, at x = -9.5 and 9.5, every 5 m from z = -22.5
const SUN = (() => { const v = [1, 0.3, -0.28], l = Math.hypot(...v); return v.map((c) => c / l); })(); // towards the sun
const pfyJS = (z) => { const t = Math.min(1, Math.max(0, (z + 8) / 10)); return -3.4 + 2.2 * t * t * (3 - 2 * t); }; // the pool floor: deep far, shallow near
const wf = (x) => (Number.isInteger(x) ? x + '.' : String(x));

// shared: the uniforms (one view: a desktop window or one eye), the light and the materials
const S_G = /*wgsl*/`
struct G { vp: mat4x4f, ivp: mat4x4f, cam: vec4f, right: vec4f, up: vec4f, res: vec4f, dz: vec4f, xr: vec4f, fl: vec4f };
@group(0) @binding(0) var<uniform> g: G;
const HX = ${wf(HX)}; const HZ = ${wf(HZ)}; const CY = ${wf(CY)}; const PX = ${wf(PX)}; const PZ = ${wf(PZ)}; const WL = ${wf(WL)}; const COLX = ${wf(COLX)};
const SUN = vec3f(${SUN.map(wf).join(', ')});
const SUNC = vec3f(6.2, 3.9, 1.9);         // the low sun: deep gold
fn hash(p: vec2f) -> f32 { return fract(sin(dot(p, vec2f(127.1, 311.7))) * 43758.5453); }
fn vnoise(p: vec2f) -> f32 {
  let i = floor(p); let f = fract(p); let u = f * f * (3. - 2. * f);
  return mix(mix(hash(i), hash(i + vec2f(1., 0.)), u.x), mix(hash(i + vec2f(0., 1.)), hash(i + vec2f(1., 1.)), u.x), u.y);
}
fn fbm(p: vec2f) -> f32 { return .55 * vnoise(p) + .3 * vnoise(p * 2.3 + 5.1) + .15 * vnoise(p * 5.7 + 1.7); }
fn pfy(z: f32) -> f32 { return -3.4 + 2.2 * smoothstep(-8., 2., z); }

// The east windows, on the plane x = HX, at q = (z, y): one every 5 m between the columns, 3.2 m wide from a sill at
// 1 m, arched at the top. x: inside the opening (0..1, soft by s), y: on a glazing bar, z: the pane's id
fn win(q0: vec2f, s: f32) -> vec3f {
  let zc = clamp(round(q0.x / 5.), -4., 4.) * 5.;
  let q = vec2f(q0.x - zc, q0.y);
  let d = min(max(abs(q.x) - 1.6, max(1. - q.y, q.y - 6.2)), length(q - vec2f(0., 6.2)) - 1.6);
  let o = 1. - smoothstep(-s, s, d);
  let bar = min(min(abs(q.x), abs(fract(q.y / .9 + .5) - .5) * .9), abs(d));
  let b = 1. - smoothstep(.035, .035 + s, bar);
  return vec3f(o, b, hash(vec2f(zc + sign(q.x) * .5, floor(q.y / .9 + .5))));
}
// How much of the sun reaches p (0..1): through a window's glass, past the columns and the pool's east wall
fn sunlit(p: vec3f) -> f32 {
  if (p.x > HX - .02 || p.y > CY) { return 0.; }
  let t = (HX - p.x) / SUN.x;
  let s = .012 + .012 * t;                 // the penumbra widens with the distance to the window
  let w = win((p + SUN * t).zy, s);
  var l = w.x * (1. - w.y);
  if (p.x < COLX - .4) {
    let c = p + SUN * ((COLX - p.x) / SUN.x);
    let cz = abs(fract((c.z + 22.5) / 5. + .5) - .5) * 5.;
    l *= smoothstep(.42 - s, .42 + s, cz);
  }
  if (p.y < -.01 && abs(p.x) < PX && abs(p.z) < PZ) {
    let y = p.y + SUN.y * (PX - p.x) / SUN.x;
    l *= smoothstep(-s, s, y);
  }
  return l;
}
// the evening sky, seen through broken panes, the far window and the roof
fn sky(d: vec3f) -> vec3f {
  let h = max(d.y, 0.);
  var c = mix(vec3f(2.6, 1.35, .62), vec3f(.55, .62, .85), pow(h, .45));
  let m = max(dot(d, SUN), 0.);
  c += SUNC * (.25 * pow(m, 6.) + 8. * pow(m, 900.));
  return c;
}
// the hand torch: a cone from the eye along its forward direction
fn torch(p: vec3f, n: vec3f) -> vec3f {
  if (g.fl.x < .5) { return vec3f(0.); }
  let fw = normalize(cross(g.up.xyz, g.right.xyz));
  let to = p - g.cam.xyz; let d = max(length(to), .05); let v = to / d;
  return vec3f(1., .92, .78) * 3. * smoothstep(.87, .965, dot(v, fw)) * max(dot(n, -v), 0.) / (1. + d * d * .05);
}
fn light(p: vec3f, n: vec3f, a: vec3f) -> vec3f {
  let sl = sunlit(p);
  // bounce: the sunlit floor in front of a wall (or under the ceiling) lights it warmly
  var bq = p + vec3f(n.x, 0., n.z) * 2.5; bq.y = .02;
  let bn = select(0., sunlit(bq), n.y < .7) * (1. - smoothstep(0., 9., p.y));
  let amb = mix(vec3f(.045, .04, .036), vec3f(.12, .095, .07), n.y * .5 + .5);
  return a * (amb + SUNC * (sl * max(dot(n, SUN), 0.) + bn * .07) + torch(p, n));
}
// Square tiles of size s at u: 1 on a tile, 0 in the grout; filtered to an average where a pixel covers several (fp)
fn tile(u: vec2f, s: f32, fp: f32) -> vec2f {
  let q = u / s; let f = fract(q);
  let e = min(min(f.x, 1. - f.x), min(f.y, 1. - f.y)) * s;
  return vec2f(mix(smoothstep(.006, .014, e), .82, smoothstep(.08, .35, fp / s)), hash(floor(q)));
}

// A surface: m is its material (see scene.js), fp the size of the pixel on it. Returns the lit colour, and in w 0
// where there is nothing (a broken pane: the sky behind)
fn surface(p: vec3f, n: vec3f, m: u32, fp: f32) -> vec4f {
  var a = vec3f(.5); var e = vec3f(0.); var gloss = 0.;
  let v = normalize(p - g.cam.xyz);
  let u = select(p.x, p.z, abs(n.x) > .5);
  let grime = fbm(vec2f(u, p.y) * .35 + p.xz * .2);
  switch m {
    case 0u, 11u: { // the deck: small cream tiles, grime, puddles that still hold the light
      let t = tile(p.xz + .07, .24, fp);
      a = mix(vec3f(.16, .15, .13), vec3f(.55, .52, .45) * (.85 + .25 * t.y), t.x);
      if (m == 11u) { a = select(a, vec3f(.05, .14, .3), t.y > .6); }
      a *= .55 + .5 * smoothstep(.2, .75, fbm(p.xz * .3));
      let pud = smoothstep(.6, .66, fbm(p.xz * .17 + 3.));
      a *= 1. - .45 * pud; gloss = pud;
    }
    case 1u, 6u, 7u: { // walls and columns: tiles to 2.1 m with a band of blue, peeling plaster above
      let t = tile(vec2f(u, p.y), .15, fp);
      var tc = vec3f(.6, .58, .51) * (.9 + .15 * t.y);
      tc = select(tc, vec3f(.04, .1, .24), p.y > 1.74 && p.y < 1.96);
      tc = select(tc, vec3f(.06, .22, .22), p.y > .12 && p.y < .27);
      let tl = mix(vec3f(.14, .13, .11), tc, t.x);
      let peel = smoothstep(.66, .69, fbm(vec2f(u * 1.3, p.y * 1.1) + 9.)) * smoothstep(2.3, 3.5, p.y);
      let br = tile(vec2f(u + floor(p.y / .07) * .11, p.y) * vec2f(.5, 1.), .07, fp);
      var pl = mix(vec3f(.5, .43, .32), mix(vec3f(.1, .07, .05), vec3f(.24, .14, .1), br.x), peel);
      pl *= .75 + .35 * vnoise(vec2f(u * 2.5, p.y * .15)); // stains run down from the roof
      a = select(pl, tl, p.y < 2.1) * (.7 + .4 * grime);
      if (m == 6u) { // the east wall's windows: frosted glass lit by the sun outside, some panes long gone
        let w = win(p.zy, fp * 1.5);
        if (w.x > .5 && w.y < .5 && w.z < .2) { return vec4f(sky(v), 0.); }
        let glass = SUNC * (.42 + .2 * vnoise(p.zy * 3.)) * (.6 + .4 * smoothstep(.2, .8, fbm(p.zy * .8)));
        let iron = vec3f(.035, .03, .028);
        a = mix(a, iron, w.x * w.y);
        e = glass * w.x * (1. - w.y);
        a *= 1. - w.x * (1. - w.y);
      }
      if (m == 7u) { // the far wall: a fan window high up, the evening sky behind it
        let q = vec2f(p.x, p.y - 6.4); let r = length(q);
        if (q.y > 0. && r < 4.8) {
          let ang = atan2(q.y, q.x);
          let bar = min(min(abs(fract(ang / .2618 + .5) - .5) * .2618 * r, abs(r - 2.4)), min(r - 1., 4.8 - r));
          let b = 1. - smoothstep(.04, .04 + fp * 1.5, abs(bar));
          a = mix(a, vec3f(.03), select(b, 1., r < 1.));
          e = vec3f(1.5, .95, .7) * (.7 + .3 * fbm(q * 2.)) * (1. - b) * step(1., r);
          a *= b + step(r, 1.);
        }
      }
    }
    case 2u: { // the pool: small turquoise tiles, a dark lane line down the floor, green low down
      let t = tile(select(vec2f(u, p.y), p.xz, n.y > .5), .2, fp);
      var c = vec3f(.16, .4, .42) * (.85 + .25 * t.y);
      let lane = abs(abs(abs(p.x) - 3.2) - 1.6);
      c = select(c, vec3f(.02, .06, .16), n.y > .5 && lane < .13 && abs(p.z) < PZ - 1.5);
      a = mix(vec3f(.08, .13, .12), c, t.x) * mix(vec3f(.55, .75, .4), vec3f(1.), smoothstep(-2.5, -.3, p.y));
    }
    case 4u: { // the ceiling: dark boards, and down the middle a strip of glass with the sky over it
      a = vec3f(.2, .15, .11) * (.7 + .5 * vnoise(vec2f(p.x * 9., p.z * .3)));
      if (n.y < -.5 && p.y > CY - .01 && abs(p.x) < 5.) {
        let q = vec2f(p.x / 1.25, p.z / 1.);
        let b = 1. - smoothstep(.04, .04 + fp, (.5 - max(abs(fract(q.x) - .5), abs(fract(q.y) - .5))));
        if (b < .5 && hash(floor(q) + 3.) < .12) { return vec4f(sky(v), 0.); }
        e = vec3f(1.1, .8, .65) * (.5 + .5 * fbm(q * 1.7)) * (1. - b);
        a = mix(vec3f(0.), vec3f(.03), b);
      }
    }
    case 8u: { a = mix(vec3f(.3, .3, .32), vec3f(.28, .11, .05), smoothstep(.35, .7, fbm(p.xz * 3. + p.y * 4.))); gloss = .6; }
    case 9u: { a = vec3f(.3, .2, .12) * (.75 + .4 * vnoise(vec2f(u * 2., p.y * 30.))); }
    case 12u: { a = vec3f(.5, .4, .29) * (.8 + .3 * vnoise(p.xz * 9.)); }
    default: { a = vec3f(.52, .49, .44) * (.8 + .3 * grime); } // stone: the pool's edge, the column heads
  }
  var c = light(p, n, a) + e;
  if (gloss > 0.) { c += gloss * SUNC * 3. * sunlit(p) * pow(max(dot(reflect(v, n), SUN), 0.), 120.); }
  return vec4f(c, 1.);
}
`;

// ---------------------------------------------------------------- the hall: everything solid
const W_WORLD = S_G + /*wgsl*/`
struct O { @builtin(position) cp: vec4f, @location(0) w: vec3f, @location(1) n: vec3f, @location(2) @interpolate(flat) m: u32 };
@vertex fn vs(@location(0) p: vec3f, @location(1) n: vec3f, @location(2) m: f32) -> O {
  var o: O; o.w = p; o.n = n; o.m = u32(m + .5); o.cp = g.vp * vec4f(p, 1.); return o;
}
@fragment fn fs(i: O) -> @location(0) vec4f {
  let fp = max(length(dpdx(i.w)), length(dpdy(i.w)));
  var n = normalize(i.n); if (dot(n, g.cam.xyz - i.w) < 0.) { n = -n; }
  let s = surface(i.w, n, i.m, fp);
  if (s.w < .5) { discard; }
  return vec4f(s.rgb, 1.);
}
`;

// ---------------------------------------------------------------- the water: still, a little scum, the hall in it
const W_WATER = S_G + /*wgsl*/`
struct O { @builtin(position) cp: vec4f, @location(0) w: vec3f };
@vertex fn vs(@location(0) p: vec3f) -> O { var o: O; o.w = p; o.cp = g.vp * vec4f(p, 1.); return o; }
fn ht(p: vec2f, t: f32) -> f32 { return vnoise(p * 1.1 + vec2f(t * .13, t * .07)) * .6 + vnoise(p * 2.7 - vec2f(t * .2, -t * .11)) * .3; }
// where a ray from p (inside the hall) leaves it: the point and the wall's material
fn hall(p: vec3f, r: vec3f) -> vec4f {
  let tx = (sign(r.x) * HX - p.x) / r.x; let tz = (sign(r.z) * HZ - p.z) / r.z; let ty = (CY - p.y) / max(r.y, 1e-4);
  let t = min(tx, min(tz, ty));
  var m = 1.;
  if (t == ty) { m = 4.; } else if (t == tx) { m = select(1., 6., r.x > 0.); } else { m = select(1., 7., r.z < 0.); }
  return vec4f(p + r * t, m);
}
@fragment fn fs(i: O) -> @location(0) vec4f {
  let p = i.w; let t = g.cam.w;
  let d = distance(p, g.cam.xyz); let v = (p - g.cam.xyz) / d;
  // a faint stir on the surface; flatter far off, where it would only shimmer
  let e = .08; let k = .022 * (1. - smoothstep(10., 40., d));
  let h0 = ht(p.xz, t);
  var n = normalize(vec3f(-(ht(p.xz + vec2f(e, 0.), t) - h0) / e * k, 1., -(ht(p.xz + vec2f(0., e), t) - h0) / e * k));
  // reflection: the hall, its windows and their sky
  let r = reflect(v, n);
  let hh = hall(p, r);
  var hn = vec3f(0., -1., 0.);
  if (hh.w == 6.) { hn = vec3f(-1., 0., 0.); } else if (hh.w == 7.) { hn = vec3f(0., 0., 1.); }
  else if (hh.w == 1.) { hn = select(vec3f(0., 0., -1.), vec3f(1., 0., 0.), abs(abs(hh.x) - HX) < 1e-3); }
  let cr = surface(hh.xyz, hn, u32(hh.w), .02 + .004 * distance(hh.xyz, p)).rgb;
  // refraction: down to the pool's floor or a wall, coloured by the water on the way
  let rr = refract(v, n, .75);
  var tf = (pfy(p.z) - p.y) / min(rr.y, -1e-3); tf = (pfy(p.z + rr.z * tf) - p.y) / min(rr.y, -1e-3);
  let twx = (sign(rr.x) * PX - p.x) / rr.x; let twz = (sign(rr.z) * PZ - p.z) / rr.z;
  let tw = min(tf, min(twx, twz));
  let q = p + rr * tw;
  var qn = vec3f(0., 1., 0.);
  if (tw == twx) { qn = vec3f(-sign(rr.x), 0., 0.); } else if (tw == twz) { qn = vec3f(0., 0., -sign(rr.z)); }
  var cb = surface(q, qn, 2u, .01 + .003 * (d + tw)).rgb;
  // caustics where the sun reaches the bottom
  let cs = pow(1. - abs(vnoise(q.xz * 1.6 + t * .15) - vnoise(q.xz * 1.6 - t * .12 + 4.)), 6.);
  cb += SUNC * sunlit(q) * cs * .35;
  cb = mix(cb, vec3f(.006, .03, .032), 1. - exp(-tw * .4));
  // years of leaves and scum, mostly against the walls
  let edge = min(PX - abs(p.x), PZ - abs(p.z));
  let scum = smoothstep(.66, .8, fbm(p.xz * .9) + .3 * (1. - smoothstep(0., 2., edge)));
  let fr = .02 + .98 * pow(1. - max(dot(-v, n), 0.), 5.);
  var c = mix(cb, cr, fr);
  c = mix(c, light(p, vec3f(0., 1., 0.), vec3f(.1, .09, .04)), scum * .85);
  c += SUNC * 18. * sunlit(p) * pow(max(dot(r, SUN), 0.), 500.) * (1. - scum);
  return vec4f(c, 1.);
}
`;

// ---------------------------------------------------------------- the composite: sky, shafts of light, film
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
  var dw = 60.;
  if (z >= 1.) { c = sky(dir); } else { let w = g.ivp * vec4f(ndc, z, 1.); dw = distance(w.xyz / w.w, g.cam.xyz); }
  // dust in the air, lit where the sun comes through: marched from the eye to the surface
  let n = max(g.dz.w, 1.); let te = min(dw, 45.);
  // the steps' jitter: per pixel on a screen, but in VR tied to the view direction, since the same pattern in front of
  // both eyes reads as a screen hanging in front of your face that follows your head
  let jk = select(fc * .731, dir.xz * 517. + dir.y * 211., g.fl.y > .5);
  let j = .5 + (hash(jk + 3.1) - .5) * .6;
  var acc = 0.;
  for (var k = 0.; k < n; k += 1.) {
    let q = g.cam.xyz + dir * te * (k + j) / n;
    acc += sunlit(q) * (.5 + vnoise(q.xz * .45 + q.y * .3 + g.cam.w * .03));
  }
  let ph = .25 + 1.6 * pow(max(dot(dir, SUN), 0.), 5.);
  c += SUNC * acc * te / n * .0045 * ph;
  c = mix(c, vec3f(.09, .07, .05), (1. - exp(-te * .012)) * .2);
  // exposure and a filmic curve
  c *= .85;
  c = clamp(c * (2.51 * c + .03) / (c * (2.43 * c + .59) + .14), vec3f(0.), vec3f(1.));
  // grain, lens and comfort vignette (VR)
  if (g.fl.y < .5) { c *= .97 + .06 * hash(fc + fract(g.cam.w) * 91.); } // film grain, not in VR (same reason)
  let uv = fc * g.res.zw - g.xr.xy;
  c *= 1. - dot(uv, uv) * .45;
  c *= 1. - g.dz.z * smoothstep(.1, .36, length(uv));
  if (SRGB < .5) { c = pow(c, vec3f(1. / 2.2)); }
  return vec4f(c, 1.);
}
`;
