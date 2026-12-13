// ============================================================================
// the hall's shapes, made once on the CPU
// ============================================================================
// Boxes and quads with a material each (the shaders draw every surface from its position and material; there are no
// textures). Materials: 0 deck, 1 wall / column, 2 pool, 4 ceiling and beams, 6 east wall (windows), 7 far wall (fan
// window), 8 rusted iron, 9 old wood, 10 stone, 11 fallen tiles, 12 fallen plaster.
const { sin, cos, sqrt, abs, min, max, floor, PI, atan2, hypot, exp, pow } = Math;
let seed = 11;
const rnd = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
const COLZ = Array.from({ length: 10 }, (_, k) => -22.5 + 5 * k);

function hallMesh() {
  const V = [], I = [];
  const vert = (p, n, m) => { V.push(p[0], p[1], p[2], n[0], n[1], n[2], m); return V.length / 7 - 1; };
  const quad = (a, b, c, d, n, m) => { const i = [a, b, c, d].map((p) => vert(p, n, m)); I.push(i[0], i[1], i[2], i[0], i[2], i[3]); };
  const box = (x0, y0, z0, x1, y1, z1, m) => {
    quad([x0, y0, z0], [x0, y1, z0], [x0, y1, z1], [x0, y0, z1], [-1, 0, 0], m);
    quad([x1, y0, z0], [x1, y0, z1], [x1, y1, z1], [x1, y1, z0], [1, 0, 0], m);
    quad([x0, y0, z0], [x0, y0, z1], [x1, y0, z1], [x1, y0, z0], [0, -1, 0], m);
    quad([x0, y1, z0], [x1, y1, z0], [x1, y1, z1], [x0, y1, z1], [0, 1, 0], m);
    quad([x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0], [0, 0, -1], m);
    quad([x0, y0, z1], [x0, y1, z1], [x1, y1, z1], [x1, y0, z1], [0, 0, 1], m);
  };
  const up = [0, 1, 0];
  // the deck round the pool
  quad([-HX, 0, PZ], [HX, 0, PZ], [HX, 0, HZ], [-HX, 0, HZ], up, 0);
  quad([-HX, 0, -HZ], [HX, 0, -HZ], [HX, 0, -PZ], [-HX, 0, -PZ], up, 0);
  quad([-HX, 0, -PZ], [-PX, 0, -PZ], [-PX, 0, PZ], [-HX, 0, PZ], up, 0);
  quad([PX, 0, -PZ], [HX, 0, -PZ], [HX, 0, PZ], [PX, 0, PZ], up, 0);
  // the pool's stone edge
  const E = 0.32, T = 0.05;
  box(-PX - E, 0, PZ, PX + E, T, PZ + E, 10); box(-PX - E, 0, -PZ - E, PX + E, T, -PZ, 10);
  box(-PX - E, 0, -PZ, -PX, T, PZ, 10); box(PX, 0, -PZ, PX + E, T, PZ, 10);
  // the basin: its floor (deep at the far end) and walls, in strips along z
  const NZ = 48;
  for (let k = 0; k < NZ; k++) {
    const z0 = -PZ + (2 * PZ * k) / NZ, z1 = -PZ + (2 * PZ * (k + 1)) / NZ, y0 = pfyJS(z0), y1 = pfyJS(z1);
    const s = (y1 - y0) / (z1 - z0), l = hypot(1, s);
    quad([-PX, y0, z0], [PX, y0, z0], [PX, y1, z1], [-PX, y1, z1], [0, 1 / l, -s / l], 2);
    quad([-PX, 0, z0], [-PX, 0, z1], [-PX, y1, z1], [-PX, y0, z0], [1, 0, 0], 2);
    quad([PX, 0, z0], [PX, y0, z0], [PX, y1, z1], [PX, 0, z1], [-1, 0, 0], 2);
  }
  quad([-PX, 0, PZ], [PX, 0, PZ], [PX, pfyJS(PZ), PZ], [-PX, pfyJS(PZ), PZ], [0, 0, -1], 2);
  quad([-PX, 0, -PZ], [-PX, pfyJS(-PZ), -PZ], [PX, pfyJS(-PZ), -PZ], [PX, 0, -PZ], [0, 0, 1], 2);
  // the walls (the east one has the windows, the far one the fan window) and the ceiling
  quad([-HX, 0, -HZ], [-HX, 0, HZ], [-HX, CY, HZ], [-HX, CY, -HZ], [1, 0, 0], 1);
  quad([HX, 0, -HZ], [HX, CY, -HZ], [HX, CY, HZ], [HX, 0, HZ], [-1, 0, 0], 6);
  quad([-HX, 0, -HZ], [-HX, CY, -HZ], [HX, CY, -HZ], [HX, 0, -HZ], [0, 0, 1], 7);
  quad([-HX, 0, HZ], [HX, 0, HZ], [HX, CY, HZ], [-HX, CY, HZ], [0, 0, -1], 1);
  quad([-HX, CY, -HZ], [-HX, CY, HZ], [HX, CY, HZ], [HX, CY, -HZ], [0, -1, 0], 4);
  // the columns, their heads and the beams across
  for (const z of COLZ) {
    for (const x of [-COLX, COLX]) { box(x - 0.4, 0, z - 0.4, x + 0.4, CY - 1, z + 0.4, 1); box(x - 0.55, CY - 1, z - 0.55, x + 0.55, CY - 0.6, z + 0.55, 10); }
    box(-HX, CY - 0.6, z - 0.22, HX, CY, z + 0.22, 4);
  }
  // ladders: two rails each, over the edge and down into the water
  for (const sx of [-1, 1]) for (const zc of [PZ - 3, -PZ + 3]) for (const dz of [-0.3, 0.3]) {
    const z = zc + dz, r = 0.025, xo = sx * (PX + 0.3), xi = sx * (PX - 0.18);
    box(min(xo, xo) - r, 0, z - r, xo + r, 0.9, z + r, 8);
    box(min(xo, xi) - r, 0.88, z - r, max(xo, xi) + r, 0.92, z + r, 8);
    box(xi - r, -1.3, z - r, xi + r, 0.9, z + r, 8);
  }
  // the diving board at the deep end
  box(-0.55, 0, -PZ - 2.3, 0.55, 0.95, -PZ - 1, 10);
  box(-0.3, 0.95, -PZ - 2.1, 0.3, 1.03, -PZ + 2.1, 9);
  // the lifeguard's chair, and benches along the west wall
  for (const [x, z] of [[7.9, 2.6], [8.7, 2.6], [7.9, 3.4], [8.7, 3.4]]) box(x - 0.04, 0, z - 0.04, x + 0.04, 1.6, z + 0.04, 8);
  box(7.85, 1.6, 2.55, 8.75, 1.68, 3.45, 9); box(8.68, 1.68, 2.55, 8.75, 2.3, 3.45, 9);
  for (const z of [-15, 0, 15]) {
    box(-11.7, 0.42, z - 1.6, -11.05, 0.48, z + 1.6, 9);
    for (const dz of [-1.4, 1.4]) box(-11.6, 0, z + dz - 0.04, -11.15, 0.42, z + dz + 0.04, 8);
  }
  // what has come down over the years: loose tiles and lumps of plaster on the deck
  for (let n = 0; n < 220; n++) {
    const x = (rnd() * 2 - 1) * (HX - 0.4), z = (rnd() * 2 - 1) * (HZ - 0.4);
    if (abs(x) < PX + 0.4 && abs(z) < PZ + 0.4) continue;
    const big = rnd() < 0.25, s = big ? 0.12 + rnd() * 0.25 : 0.06 + rnd() * 0.05;
    box(x - s, 0, z - s * (0.6 + rnd()), x + s, big ? 0.03 + rnd() * 0.08 : 0.012, z + s * (0.6 + rnd()), big ? 12 : 11);
  }
  return { v: new Float32Array(V), i: new Uint32Array(I) };
}
const waterMesh = () => ({ v: new Float32Array([-PX, WL, -PZ, PX, WL, -PZ, PX, WL, PZ, -PX, WL, PZ]), i: new Uint32Array([0, 1, 2, 0, 2, 3]) });

// Walking: keep inside the hall, out of the water, the columns and the diving board's base
function collide(o) {
  const R = 0.3;
  o.x = min(HX - R, max(-HX + R, o.x)); o.z = min(HZ - R, max(-HZ + R, o.z));
  const push = (x0, z0, x1, z1) => {
    if (o.x <= x0 || o.x >= x1 || o.z <= z0 || o.z >= z1) return;
    const d = [o.x - x0, x1 - o.x, o.z - z0, z1 - o.z], k = d.indexOf(min(...d));
    if (k === 0) o.x = x0; else if (k === 1) o.x = x1; else if (k === 2) o.z = z0; else o.z = z1;
  };
  push(-PX - R + 0.15, -PZ - R + 0.15, PX + R - 0.15, PZ + R - 0.15);
  for (const z of COLZ) for (const x of [-COLX, COLX]) push(x - 0.4 - R, z - 0.4 - R, x + 0.4 + R, z + 0.4 + R);
  push(-0.55 - R, -PZ - 2.3 - R, 0.55 + R, -PZ);
}
