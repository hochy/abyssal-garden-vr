// ============================================================================
// the scene's shapes, made once on the CPU
// ============================================================================
// An interpretation in 3D of Katsushika Hokusai's "Under the Wave off Kanagawa" (c. 1831, public domain): the great
// wave curling over three boats, a smaller wave in front, Mount Fuji far off under the curl. Nothing is traced from
// a picture: the shapes below are made from a handful of numbers.
const { sin, cos, sqrt, abs, min, max, floor, PI, atan2, hypot, exp, pow } = Math;
let seed = 7;
const rnd = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
// the swell of the open sea, as in the shaders (S_G)
const swellJS = (x, z, t) => 0.9 * sin(0.045 * x + 0.021 * z - 0.7 * t) + 0.5 * sin(0.08 * x - 0.05 * z - 1.05 * t + 1.3)
  + 0.25 * sin(0.16 * x + 0.12 * z - 1.6 * t + 4.1) + 0.12 * sin(0.31 * x - 0.27 * z - 2.3 * t + 2);

// ---------------------------------------------------------------- the sea: rings round the eye
function seaMesh() {
  const NA = 160, radii = [0];
  for (let r = 0.6; r < 5000; r *= 1.055) radii.push(r);
  const v = [], idx = [];
  for (const r of radii) for (let a = 0; a < NA; a++) v.push(r, (a / NA) * 2 * PI);
  for (let i = 0; i < radii.length - 1; i++) for (let a = 0; a < NA; a++) {
    const b = (a + 1) % NA, p = i * NA, q = (i + 1) * NA;
    idx.push(p + a, q + a, q + b, p + a, q + b, p + b);
  }
  return { v: new Float32Array(v), i: new Uint32Array(idx) };
}

// ---------------------------------------------------------------- a curling wave
// The profile, in units of the wave's height H: x forward (the way the wave runs), y up. From the trough behind,
// up the back to the crest, out over the lip, down to its tip, back under the lip into the curl and down the face.
const PROF = [[-3.4, -0.2], [-2.3, 0.04], [-1.4, 0.28], [-0.7, 0.66], [-0.2, 0.95], [0.3, 1.02], [0.72, 0.9], [0.95, 0.66],
  [0.86, 0.47], [0.64, 0.52], [0.3, 0.63], [0.02, 0.56], [-0.1, 0.33], [0.06, 0.12], [0.45, 0.0], [1.2, -0.2]];
const CREST = 4, TIP = 8, PN = 72; // indices of the crest and the lip's tip in PROF; samples along the profile
// Catmull-Rom through PROF, sampled evenly by length: [x, y] for v in 0..1, and v at the crest and the tip
const profile = (() => {
  const raw = [], at = [];
  for (let i = 0; i < PROF.length - 1; i++) {
    at.push(raw.length);
    const p0 = PROF[max(0, i - 1)], p1 = PROF[i], p2 = PROF[i + 1], p3 = PROF[min(PROF.length - 1, i + 2)];
    for (let k = 0; k < 24; k++) {
      const t = k / 24, t2 = t * t, t3 = t2 * t;
      raw.push([0, 1].map((c) => 0.5 * (2 * p1[c] + (p2[c] - p0[c]) * t + (2 * p0[c] - 5 * p1[c] + 4 * p2[c] - p3[c]) * t2 + (3 * p1[c] - p0[c] - 3 * p2[c] + p3[c]) * t3)));
    }
  }
  raw.push(PROF[PROF.length - 1]);
  const len = [0]; for (let i = 1; i < raw.length; i++) len.push(len[i - 1] + hypot(raw[i][0] - raw[i - 1][0], raw[i][1] - raw[i - 1][1]));
  const L = len[len.length - 1], pts = [];
  for (let k = 0, j = 0; k <= PN; k++) {
    const d = (k / PN) * L; while (j < raw.length - 2 && len[j + 1] < d) j++;
    const f = (d - len[j]) / max(len[j + 1] - len[j], 1e-9);
    pts.push([raw[j][0] + (raw[j + 1][0] - raw[j][0]) * f, raw[j][1] + (raw[j + 1][1] - raw[j][1]) * f]);
  }
  return { pts, vc: len[at[CREST]] / L, vt: len[at[TIP]] / L };
})();
// A wave along z from z0 to z1: its crest at x = cx(z), its height H(z) (tapering to nothing at the ends).
// Returns the mesh (pos, uv, normal, (vc, vt)) and the lip's tip line (for the claws and the spray).
function waveMesh(w) {
  const NZ = w.n, v = [], idx = [], tips = [], crests = [];
  const P = (k, j) => {
    const s = j / NZ, z = w.z0 + (w.z1 - w.z0) * s;
    // the height along the crest: up quickly from the near end to the peak, then down slowly to the far end
    const e = s < w.peak ? w.cap0 + (1 - w.cap0) * sin(PI / 2 * s / w.peak) : cos(PI / 2 * (s - w.peak) / (1 - w.peak)), H = w.H * pow(max(e, 0), w.taper) * (1 + 0.06 * sin(s * 17));
    const lean = w.lean * (s - 0.5) * H, x0 = w.x + w.bend * (s - w.peak) ** 2 * abs(w.z1 - w.z0), p = profile.pts[k];
    return [x0 + p[0] * H + lean * p[1], p[1] * H - 0.3, z, H, z];
  };
  const G = [];
  for (let j = 0; j <= NZ; j++) { const row = []; for (let k = 0; k <= PN; k++) row.push(P(k, j)); G.push(row); }
  for (let j = 0; j <= NZ; j++) for (let k = 0; k <= PN; k++) {
    const a = G[j][k], kx = G[j][min(PN, k + 1)], kp = G[j][max(0, k - 1)], jx = G[min(NZ, j + 1)][k], jp = G[max(0, j - 1)][k];
    const t1 = [kx[0] - kp[0], kx[1] - kp[1], kx[2] - kp[2]], t2 = [jx[0] - jp[0], jx[1] - jp[1], jx[2] - jp[2]];
    let n = [t1[1] * t2[2] - t1[2] * t2[1], t1[2] * t2[0] - t1[0] * t2[2], t1[0] * t2[1] - t1[1] * t2[0]];
    const l = hypot(...n) || 1; n = n.map((c) => c / l);
    v.push(a[0], a[1], a[2], a[4], k / PN, n[0], n[1], n[2], profile.vc, profile.vt);
  }
  for (let j = 0; j < NZ; j++) for (let k = 0; k < PN; k++) {
    const p = j * (PN + 1) + k, q = p + PN + 1;
    idx.push(p, q, q + 1, p, q + 1, p + 1);
  }
  // the near end, cut clean through like a slice of the print: a cap over the wave's cross-section, so you see the
  // curl in profile from the shore side. Ear-clipped from the row-0 outline, closed along the bottom.
  if (w.cap0 > 0.3) {
    const row = G[0], base = v.length / 10, poly = [];
    for (let k = 0; k <= PN; k++) {
      const a = row[k], p = profile.pts[k];
      v.push(a[0], a[1], a[2], a[4], k / PN, 0, 0, 1, -10 + p[0], p[1]);
      poly.push(k);
    }
    const X = (k) => row[k][0], Y = (k) => row[k][1];
    let area = 0; for (let i = 0; i < poly.length; i++) { const a = poly[i], b = poly[(i + 1) % poly.length]; area += X(a) * Y(b) - X(b) * Y(a); }
    const sg = area > 0 ? 1 : -1, cr = (a, b, c) => ((X(b) - X(a)) * (Y(c) - Y(a)) - (Y(b) - Y(a)) * (X(c) - X(a))) * sg;
    const inside = (p, a, b, c) => cr(a, b, p) >= 0 && cr(b, c, p) >= 0 && cr(c, a, p) >= 0;
    let guard = 0;
    while (poly.length > 3 && guard++ < 20000) {
      let cut = false;
      for (let i = 0; i < poly.length; i++) {
        const a = poly[(i + poly.length - 1) % poly.length], b = poly[i], c = poly[(i + 1) % poly.length];
        if (cr(a, b, c) <= 1e-9) continue;
        if (poly.some((p) => p !== a && p !== b && p !== c && inside(p, a, b, c))) continue;
        idx.push(base + a, base + b, base + c); poly.splice(i, 1); cut = true; break;
      }
      if (!cut) break;
    }
    if (poly.length === 3) idx.push(base + poly[0], base + poly[1], base + poly[2]);
  }
  const kt = Math.round(profile.vt * PN), kc = Math.round(profile.vc * PN);
  for (let j = 0; j <= NZ; j++) { tips.push(G[j][kt]); crests.push(G[j].slice(kc, kt + 1)); }
  return { v: new Float32Array(v), i: new Uint32Array(idx), tips, crests };
}
const WAVES = [
  // the great wave, its crest from near you to far off, highest a little way out; a crescent (ends lag behind)
  { x: -30, z0: 22, z1: -240, H: 34, n: 170, taper: 0.6, lean: 0.2, bend: -0.12, peak: 0.12, cap0: 0.92 },
  // the small wave in front, the one shaped like the mountain behind it
  { x: 58, z0: 0, z1: -70, H: 9, n: 50, taper: 0.7, lean: 0, bend: 0.1, peak: 0.4, cap0: 0 },
].map(waveMesh);

// ---------------------------------------------------------------- the claws of foam and the spray
// claws: (x, y, z, size) (turn, kind, plane normal x, z); spray: (x, y, z, fall) (drift x, drift z, phase, speed)
function foam() {
  const claws = [], spray = [];
  for (const w of WAVES) {
    for (let j = 0; j < w.tips.length; j++) {
      const t = w.tips[j], H = t[3]; if (H < 2.5) continue;
      // a fringe of claws hanging from the lip's tip, reaching forward and down
      for (let c = 0; c < 2; c++) {
        const s = H * (0.06 + 0.1 * rnd());
        claws.push(t[0] + s * 0.5, t[1] - s * 0.55, t[2] + (rnd() - 0.5) * 1.5, s, -0.9 + rnd() * 1.1, rnd(), 0, 1);
      }
      // smaller ones along the top of the lip, curling ahead
      const cr = w.crests[j];
      if (j % 2) {
        const p = cr[floor(cr.length * (0.5 + 0.5 * rnd()))], s = H * (0.05 + 0.04 * rnd());
        claws.push(p[0], p[1] + s * 0.3, p[2] + (rnd() - 0.5) * 1.5, s, 0.2 + rnd() * 0.8, rnd(), 0, 1);
      }
      for (let c = 0; c < 8; c++) spray.push(t[0] + rnd() * H * 0.3, t[1] + rnd() * H * 0.2, t[2] + (rnd() - 0.5) * 2, H / 30, 0.4 + rnd(), rnd() - 0.5, rnd(), 0.08 + 0.1 * rnd());
    }
  }
  return { claws: new Float32Array(claws), spray: new Float32Array(spray) };
}
const FOAMD = foam();

// ---------------------------------------------------------------- the boats and the mountain
// vertices: position, colour, normal (colour.r > 1 marks the mountain, whose snow the shader draws)
function boatMesh() {
  const v = [], idx = [], L = 10, NS = 28, NA = 10, Y = [0.86, 0.77, 0.52];
  const add = (p, c, n) => { v.push(...p, ...c, ...n); return v.length / 9 - 1; };
  // the hull: a long half-shell, its prow swept up
  const ring = [];
  for (let i = 0; i <= NS; i++) {
    const s = i / NS * 2 - 1, z = s * L, w = 1.25 * pow(max(0, 1 - s * s), 0.45), top = 0.55 + 0.9 * pow(max(0, -s), 5);
    const r = [];
    for (let a = 0; a <= NA; a++) {
      const ang = PI * a / NA, x = -cos(ang) * w, y = top - sin(ang) * 0.75 * pow(max(0, 1 - s * s), 0.3);
      r.push(add([x, y, z], Y, [-cos(ang), -sin(ang) * 0.6, 0]));
    }
    ring.push(r);
  }
  for (let i = 0; i < NS; i++) for (let a = 0; a < NA; a++) idx.push(ring[i][a], ring[i + 1][a], ring[i + 1][a + 1], ring[i][a], ring[i + 1][a + 1], ring[i][a + 1]);
  // the rowers, bowed low over their oars: rows of indigo backs
  for (let k = 0; k < 8; k++) {
    const z = -6.5 + k * 1.75, side = k % 2 ? 0.35 : -0.35, h = 0.42, c = [0.13, 0.2, 0.33];
    const b = v.length / 9;
    for (const [x, y, zz] of [[-0.3, 0, -0.3], [0.3, 0, -0.3], [0.3, 0, 0.3], [-0.3, 0, 0.3], [0, h, 0]]) add([side + x, 0.5 + y, z + zz], c, [x, 1, zz]);
    idx.push(b, b + 1, b + 4, b + 1, b + 2, b + 4, b + 2, b + 3, b + 4, b + 3, b, b + 4);
  }
  return { v: new Float32Array(v), i: new Uint32Array(idx) };
}
function fujiMesh() {
  const v = [], idx = [], NA = 72, NR = 14, R = 1100, H = FUJI[2];
  for (let r = 0; r <= NR; r++) for (let a = 0; a <= NA; a++) {
    const f = r / NR, ang = (a / NA) * 2 * PI, h = H * (1 - pow(f, 0.55)) * (r === 0 ? 0.97 : 1) + (r ? 6 * sin(ang * 13 + r) : 0);
    const rad = R * f + 18;
    v.push(cos(ang) * rad, h, sin(ang) * rad, 2, 0, 0, cos(ang) * 0.5, 0.8, sin(ang) * 0.5);
  }
  for (let r = 0; r < NR; r++) for (let a = 0; a < NA; a++) {
    const p = r * (NA + 1) + a, q = p + NA + 1;
    idx.push(p, q, q + 1, p, q + 1, p + 1);
  }
  return { v: new Float32Array(v), i: new Uint32Array(idx) };
}
// boats: (x, z, heading, rides the swell); the mountain: (x, z, 0, 0)
const BOATS = new Float32Array([22, -28, 0.3, 1, 30, -100, -0.15, 1, 31, 4, 0.55, 1]);
const FUJII = new Float32Array([FUJI[0], FUJI[1], 0, 0]);
