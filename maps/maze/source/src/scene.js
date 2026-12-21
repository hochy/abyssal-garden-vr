// ============================================================================
// the maze: made from a seed, a new one every visit
// ============================================================================
// A grid of N x N cells, C metres across. A depth-first "recursive backtracker" carves one long winding tree of
// passages from the start; then a few walls more are knocked through so there are loops (a perfect maze has exactly
// one way between any two cells, which feels like a puzzle book; loops make it feel like a building), and three 2 x 2
// blocks are opened into rooms with a sunken pool. Some cells get a light well in the ceiling. The way out is the
// border cell farthest from the start by walking, with its outer wall open onto daylight.
// The seed is in the address (?seed=), so a maze can be shared; without one, each visit picks a new seed.
// Materials: 0 floor, 1 wall, 2 ceiling, 3 light-well glass, 4 pool, 5 the daylight outside the way out.
const { sin, cos, sqrt, abs, min, max, floor, PI, atan2, hypot, exp, pow, round } = Math;
const SEED = (() => { const s = +new URLSearchParams(location.search).get('seed'); return s >= 1 && s < 1e9 ? s | 0 : 1 + floor(Math.random() * 999999); })();
let seed = SEED;
// Fever mode (?fever=1): the maze has opinions. A few dead ends get a painted doorway onto daylight (it is a wall), and
// the maze talks to you (fever.js). The layout is the same maze as without it, for the same seed.
const FEVER = new URLSearchParams(location.search).get('fever') === '1';
const rnd = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
for (let i = 0; i < 8; i++) rnd(); // (the first few numbers of this generator follow the seed too closely)
const X0 = -N * C / 2;                                  // the maze's corner (x and z)
const cellOf = (x, z) => [floor((x - X0) / C), floor((z - X0) / C)];

const MAZE = (() => {
  // E[i][j]: wall between (i, j) and (i + 1, j); S[i][j]: wall between (i, j) and (i, j + 1)
  const E = Array.from({ length: N }, () => Array(N).fill(true)), S = Array.from({ length: N }, () => Array(N).fill(true));
  const seen = Array.from({ length: N }, () => Array(N).fill(false));
  const DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1]];
  const open = (i, j, di, dj) => { if (di === 1) E[i][j] = false; else if (di === -1) E[i - 1][j] = false; else if (dj === 1) S[i][j] = false; else S[i][j - 1] = false; };
  const isOpen = (i, j, di, dj) => (di === 1 ? !E[i][j] : di === -1 ? !E[i - 1][j] : dj === 1 ? !S[i][j] : !S[i][j - 1]);
  const inside = (i, j) => i >= 0 && j >= 0 && i < N && j < N;
  // the backtracker
  const stack = [[0, 0]]; seen[0][0] = true;
  while (stack.length) {
    const [i, j] = stack[stack.length - 1];
    const next = DIRS.filter(([a, b]) => inside(i + a, j + b) && !seen[i + a][j + b]);
    if (!next.length) { stack.pop(); continue; }
    const [a, b] = next[floor(rnd() * next.length)];
    open(i, j, a, b); seen[i + a][j + b] = true; stack.push([i + a, j + b]);
  }
  // loops
  for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) {
    if (i < N - 1 && E[i][j] && rnd() < 0.12) E[i][j] = false;
    if (j < N - 1 && S[i][j] && rnd() < 0.12) S[i][j] = false;
  }
  // pool rooms (not at the start)
  const pool = Array.from({ length: N }, () => Array(N).fill(0)), rooms = [];
  for (let tries = 0; rooms.length < 3 && tries < 200; tries++) {
    const i = 1 + floor(rnd() * (N - 3)), j = 1 + floor(rnd() * (N - 3));
    if (i + j < 4 || pool[i][j] || pool[i + 1][j] || pool[i][j + 1] || pool[i + 1][j + 1]) continue;
    if (rooms.some((r) => abs(r[0] - i) < 3 && abs(r[1] - j) < 3)) continue;
    E[i][j] = E[i][j + 1] = S[i][j] = S[i + 1][j] = false;
    pool[i][j] = pool[i + 1][j] = pool[i][j + 1] = pool[i + 1][j + 1] = 1;
    rooms.push([i, j]);
  }
  // walking distance from the start; the way out: the farthest border cell
  const dist = Array.from({ length: N }, () => Array(N).fill(-1)), q = [[0, 0]]; dist[0][0] = 0;
  while (q.length) {
    const [i, j] = q.shift();
    for (const [a, b] of DIRS) if (inside(i + a, j + b) && dist[i + a][j + b] < 0 && isOpen(i, j, a, b)) { dist[i + a][j + b] = dist[i][j] + 1; q.push([i + a, j + b]); }
  }
  let exit = null;
  for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) {
    if (pool[i][j] || (i > 0 && j > 0 && i < N - 1 && j < N - 1)) continue;
    if (!exit || dist[i][j] > dist[exit[0]][exit[1]]) exit = [i, j];
  }
  const [ei, ej] = exit, side = ei === N - 1 ? [1, 0] : ej === N - 1 ? [0, 1] : ei === 0 ? [-1, 0] : [0, -1];
  // light wells: about one cell in six, always one at the start, none over the pools
  const well = Array.from({ length: N }, (_, i) => Array.from({ length: N }, (_, j) => !pool[i][j] && (i + j === 0 || rnd() < 0.17)));
  // light reaching each cell from the wells and the way out, falling off with walking distance (it is what lights
  // the corridors between the wells; the shaders blend it smoothly across the floor)
  const L = Array.from({ length: N }, () => Array(N).fill(0));
  const spread = (si, sj, k, fall) => {
    const d = Array.from({ length: N }, () => Array(N).fill(-1)), qq = [[si, sj]]; d[si][sj] = 0;
    while (qq.length) {
      const [i, j] = qq.shift(); L[i][j] += k * exp(-d[i][j] / fall);
      if (d[i][j] > 6) continue;
      for (const [a, b] of DIRS) if (inside(i + a, j + b) && d[i + a][j + b] < 0 && isOpen(i, j, a, b)) { d[i + a][j + b] = d[i][j] + 1; qq.push([i + a, j + b]); }
    }
  };
  // fever mode's painted doorways: up to three dead ends away from the start, each on the wall facing the way in.
  // (their own random numbers, so the maze itself stays the same as without fever mode)
  const fakes = [];
  if (FEVER) {
    let fs = SEED * 7 + 13; const frnd = () => ((fs = (fs * 48271) % 2147483647) - 1) / 2147483646;
    for (let k = 0; k < 5; k++) frnd();
    const ends = [];
    for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) {
      if (pool[i][j] || (i === ei && j === ej) || dist[i][j] < 4) continue;
      const opens = DIRS.filter(([a, b]) => inside(i + a, j + b) && isOpen(i, j, a, b));
      if (opens.length === 1) ends.push([i, j, -opens[0][0], -opens[0][1]]);
    }
    while (ends.length && fakes.length < 3) {
      const [i, j, sx, sz] = ends.splice(floor(frnd() * ends.length), 1)[0];
      if (fakes.some((f) => abs(f.i - i) + abs(f.j - j) < 4)) continue;
      fakes.push({ i, j, side: [sx, sz] });
    }
  }
  for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) if (well[i][j]) spread(i, j, 1, 1.1);
  for (const f of fakes) spread(f.i, f.j, 1.2, 1.2); // they glow like the real one
  spread(ei, ej, 1.6, 1.4);
  return { E, S, pool, rooms, well, L, exit, side, fakes, len: dist[ei][ej] };
})();

// the cells for the shaders: light (0..1 of 3), light well, pool, way out
function mazeTex() {
  const d = new Uint8Array(N * N * 4);
  for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) {
    const k = (j * N + i) * 4;
    d[k] = min(255, round(MAZE.L[i][j] / 3 * 255)); d[k + 1] = MAZE.well[i][j] ? 255 : 0; d[k + 2] = MAZE.pool[i][j] ? 255 : 0;
    d[k + 3] = MAZE.exit[0] === i && MAZE.exit[1] === j ? 255 : 0;
  }
  return d;
}

function mazeMesh() {
  const V = [], I = [];
  const vert = (p, n, m) => { V.push(p[0], p[1], p[2], n[0], n[1], n[2], m); return V.length / 7 - 1; };
  const quad = (a, b, c, d, n, m) => { const i = [a, b, c, d].map((p) => vert(p, n, m)); I.push(i[0], i[1], i[2], i[0], i[2], i[3]); };
  const box = (x0, y0, z0, x1, y1, z1, m, skip = '') => {
    if (!skip.includes('x')) quad([x0, y0, z0], [x0, y1, z0], [x0, y1, z1], [x0, y0, z1], [-1, 0, 0], m);
    if (!skip.includes('X')) quad([x1, y0, z0], [x1, y0, z1], [x1, y1, z1], [x1, y1, z0], [1, 0, 0], m);
    if (!skip.includes('y')) quad([x0, y0, z0], [x0, y0, z1], [x1, y0, z1], [x1, y0, z0], [0, -1, 0], m);
    if (!skip.includes('Y')) quad([x0, y1, z0], [x1, y1, z0], [x1, y1, z1], [x0, y1, z1], [0, 1, 0], m);
    if (!skip.includes('z')) quad([x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0], [0, 0, -1], m);
    if (!skip.includes('Z')) quad([x0, y0, z1], [x0, y1, z1], [x1, y1, z1], [x1, y0, z1], [0, 0, 1], m);
  };
  const T = WT / 2, { E, S, pool, rooms, well, exit, side } = MAZE;
  // rectangles of floor (y = 0) and ceiling (y = H), cut round the pools and the light wells
  const rect = (x0, z0, x1, z1, y, n, m, hole) => {
    const xs = [...new Set([x0, x1, ...(hole ? [hole[0], hole[2]] : [])])].filter((x) => x >= x0 && x <= x1).sort((a, b) => a - b);
    const zs = [...new Set([z0, z1, ...(hole ? [hole[1], hole[3]] : [])])].filter((z) => z >= z0 && z <= z1).sort((a, b) => a - b);
    for (let a = 0; a < xs.length - 1; a++) for (let b = 0; b < zs.length - 1; b++) {
      const cx = (xs[a] + xs[a + 1]) / 2, cz = (zs[b] + zs[b + 1]) / 2;
      if (hole && cx > hole[0] && cx < hole[2] && cz > hole[1] && cz < hole[3]) continue;
      quad([xs[a], y, zs[b]], [xs[a + 1], y, zs[b]], [xs[a + 1], y, zs[b + 1]], [xs[a], y, zs[b + 1]], n, m);
    }
  };
  const basin = (i, j) => { const x = X0 + i * C, z = X0 + j * C; return [x + PI0, z + PI0, x + 2 * C - PI0, z + 2 * C - PI0]; };
  const roomOf = (i, j) => rooms.find(([a, b]) => i >= a && i <= a + 1 && j >= b && j <= b + 1);
  for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) {
    const x0 = X0 + i * C, z0 = X0 + j * C, x1 = x0 + C, z1 = z0 + C, r = roomOf(i, j);
    rect(x0, z0, x1, z1, 0, [0, 1, 0], 0, r && basin(...r));
    const w = well[i][j] ? [x0 + WI, z0 + WI, x1 - WI, z1 - WI] : null;
    rect(x0, z0, x1, z1, H, [0, -1, 0], 2, w);
    if (w) { // the well: four short walls up to the glass
      box(w[0] - 0.05, H, w[1], w[0], H + WH, w[3], 2, 'xyYzZ'); box(w[2], H, w[1], w[2] + 0.05, H + WH, w[3], 2, 'XyYzZ');
      box(w[0], H, w[1] - 0.05, w[2], H + WH, w[1], 2, 'xXyYz'); box(w[0], H, w[3], w[2], H + WH, w[3] + 0.05, 2, 'xXyYZ');
      quad([w[0], H + WH, w[1]], [w[0], H + WH, w[3]], [w[2], H + WH, w[3]], [w[2], H + WH, w[1]], [0, -1, 0], 3);
    }
  }
  // the pools: walls and floor, tiled
  for (const r of rooms) {
    const [a, b, c, d] = basin(...r);
    quad([a, 0, b], [a, -PD, b], [a, -PD, d], [a, 0, d], [1, 0, 0], 4); quad([c, 0, b], [c, 0, d], [c, -PD, d], [c, -PD, b], [-1, 0, 0], 4);
    quad([a, 0, b], [c, 0, b], [c, -PD, b], [a, -PD, b], [0, 0, 1], 4); quad([a, 0, d], [a, -PD, d], [c, -PD, d], [c, 0, d], [0, 0, -1], 4);
    quad([a, -PD, b], [c, -PD, b], [c, -PD, d], [a, -PD, d], [0, 1, 0], 4);
  }
  // the walls: one box per wall between cells, and the border (open at the way out)
  for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) {
    const x0 = X0 + i * C, z0 = X0 + j * C;
    if (i < N - 1 && E[i][j]) box(x0 + C - T, 0, z0 - T, x0 + C + T, H, z0 + C + T, 1);
    if (j < N - 1 && S[i][j]) box(x0 - T, 0, z0 + C - T, x0 + C + T, H, z0 + C + T, 1);
  }
  const [ei, ej] = exit, B = X0 + N * C;
  for (let k = 0; k < N; k++) {
    const a = X0 + k * C;
    if (!(side[0] === -1 && ej === k)) box(X0 - T, 0, a - T, X0 + T, H, a + C + T, 1);
    if (!(side[0] === 1 && ej === k)) box(B - T, 0, a - T, B + T, H, a + C + T, 1);
    if (!(side[1] === -1 && ei === k)) box(a - T, 0, X0 - T, a + C + T, H, X0 + T, 1);
    if (!(side[1] === 1 && ei === k)) box(a - T, 0, B - T, a + C + T, H, B + T, 1);
  }
  // fever mode: the painted doorways (a picture of the way out, on a wall)
  for (const f of MAZE.fakes) {
    const cx = X0 + (f.i + 0.5) * C, cz = X0 + (f.j + 0.5) * C, [sx, sz] = f.side, d = C / 2 - T - 0.004, hw = 0.85, ht = 2.5;
    if (sx) { const x = cx + sx * d; quad([x, 0, cz - hw], [x, ht, cz - hw], [x, ht, cz + hw], [x, 0, cz + hw], [-sx, 0, 0], 5); }
    else { const z = cz + sz * d; quad([cx - hw, 0, z], [cx + hw, 0, z], [cx + hw, ht, z], [cx - hw, ht, z], [0, 0, -sz], 5); }
  }
  // the way out: a short passage through the outer wall into daylight
  {
    const cx = X0 + (ei + 0.5) * C, cz = X0 + (ej + 0.5) * C, [sx, sz] = side, ox = cx + sx * C * 0.5, oz = cz + sz * C * 0.5;
    const hw = C / 2 - T, L = 3; // the passage: as wide as a cell, 3 m long
    const p0 = [ox - (sz ? hw : 0), oz - (sx ? hw : 0)], p1 = [ox + (sz ? hw : 0) + sx * L, oz + (sx ? hw : 0) + sz * L];
    const xa = min(p0[0], p1[0]), xb = max(p0[0], p1[0]), za = min(p0[1], p1[1]), zb = max(p0[1], p1[1]);
    rect(xa, za, xb, zb, 0, [0, 1, 0], 0); rect(xa, za, xb, zb, H, [0, -1, 0], 2);
    if (sx) { box(xa, 0, za - WT, xb, H, za, 1); box(xa, 0, zb, xb, H, zb + WT, 1); const x = sx > 0 ? xb : xa; quad([x, 0, za], [x, H, za], [x, H, zb], [x, 0, zb], [-sx, 0, 0], 5); }
    else { box(xa - WT, 0, za, xa, H, zb, 1); box(xb, 0, za, xb + WT, H, zb, 1); const z = sz > 0 ? zb : za; quad([xa, 0, z], [xb, 0, z], [xb, H, z], [xa, H, z], [0, 0, -sz], 5); }
  }
  return { v: new Float32Array(V), i: new Uint32Array(I) };
}
function waterMesh() {
  const v = [], i = [];
  for (const r of MAZE.rooms) {
    const x = X0 + r[0] * C + PI0, z = X0 + r[1] * C + PI0, w = 2 * C - 2 * PI0, k = v.length / 3;
    v.push(x, WL, z, x + w, WL, z, x + w, WL, z + w, x, WL, z + w); i.push(k, k + 1, k + 2, k, k + 2, k + 3);
  }
  return { v: new Float32Array(v), i: new Uint32Array(i) };
}

// Walking: the walls of the cell you are in (and its corners), the pools, and past the way out you are out
const OUT = { done: false };
function collide(o) {
  const R = 0.3, T = WT / 2 + R, { E, S, exit, side } = MAZE;
  const [i, j] = cellOf(o.x, o.z), x0 = X0 + i * C, z0 = X0 + j * C;
  const [ei, ej] = exit;
  // out through the way out: keep to its passage
  if (i < 0 || j < 0 || i >= N || j >= N) {
    const cx = X0 + (ei + 0.5) * C, cz = X0 + (ej + 0.5) * C, hw = C / 2 - WT / 2 - R;
    if (side[0]) { o.z = min(cz + hw, max(cz - hw, o.z)); const lim = X0 + (side[0] > 0 ? N * C + 2.6 : -2.6); o.x = side[0] > 0 ? min(o.x, lim) : max(o.x, lim); }
    else { o.x = min(cx + hw, max(cx - hw, o.x)); const lim = X0 + (side[1] > 0 ? N * C + 2.6 : -2.6); o.z = side[1] > 0 ? min(o.z, lim) : max(o.z, lim); }
    if (!OUT.done) { OUT.done = true; OUT.at = performance.now(); onOut(); }
    return;
  }
  const wallW = i === 0 ? !(side[0] === -1 && ej === j) : E[i - 1][j], wallE = i === N - 1 ? !(side[0] === 1 && ej === j) : E[i][j];
  const wallN = j === 0 ? !(side[1] === -1 && ei === i) : S[i][j - 1], wallS = j === N - 1 ? !(side[1] === 1 && ei === i) : S[i][j];
  if (wallW) o.x = max(o.x, x0 + T); if (wallE) o.x = min(o.x, x0 + C - T);
  if (wallN) o.z = max(o.z, z0 + T); if (wallS) o.z = min(o.z, z0 + C - T);
  // the ends of walls at the cell's corners
  const post = (gi, gj) => {
    if (gi <= 0 || gj <= 0 || gi >= N || gj >= N) return true;
    return E[gi - 1][gj - 1] || E[gi - 1][gj] || S[gi - 1][gj - 1] || S[gi][gj - 1];
  };
  for (const [gi, gj] of [[i, j], [i + 1, j], [i, j + 1], [i + 1, j + 1]]) {
    if (!post(gi, gj)) continue;
    const cx = X0 + gi * C, cz = X0 + gj * C, dx = o.x - cx, dz = o.z - cz;
    if (abs(dx) < T && abs(dz) < T) { if (abs(dx) > abs(dz)) o.x = cx + Math.sign(dx || 1) * T; else o.z = cz + Math.sign(dz || 1) * T; }
  }
  for (const r of MAZE.rooms) {
    const a = X0 + r[0] * C + PI0 - R, b = X0 + r[1] * C + PI0 - R, c = X0 + (r[0] + 2) * C - PI0 + R, d = X0 + (r[1] + 2) * C - PI0 + R;
    if (o.x > a && o.x < c && o.z > b && o.z < d) {
      const k = [o.x - a, c - o.x, o.z - b, d - o.z], m = k.indexOf(min(...k));
      if (m === 0) o.x = a; else if (m === 1) o.x = c; else if (m === 2) o.z = b; else o.z = d;
    }
  }
}
