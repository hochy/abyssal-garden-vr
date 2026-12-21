// ============================================================================
// device, pipelines, the camera, the frame loop and the menu
// ============================================================================
const $ = (id) => document.getElementById(id);
const canvas = $('c'), body = document.body;
const keep = (k, v) => { try { localStorage[k] = v; } catch {} };
const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
const fail = (m) => { throw new Error(m, { cause: 1 }); };
if (!navigator.gpu) fail('This scene needs WebGPU. Try a current Chrome or Edge, or the Quest Browser.');
// xrCompatible: the same device has to drive a headset later (xr.js)
const adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance', xrCompatible: !!navigator.xr });
if (!adapter) fail('No WebGPU adapter found.');
const hasTS = false;
const device = await adapter.requestDevice();
device.lost.then((l) => { if (l.reason !== 'destroyed') { body.className = 'l e'; $('s').textContent = 'The graphics device was lost. Reload the page to try again.'; } });
const ctx = canvas.getContext('webgpu'), FMT = navigator.gpu.getPreferredCanvasFormat(), Q = device.queue;
const BU = GPUBufferUsage, TU = GPUTextureUsage;
const quest = /OculusBrowser|Quest/.test(navigator.userAgent);
const buf = (data, usage) => { const b = device.createBuffer({ size: (data.byteLength + 3) & ~3, usage: usage | BU.COPY_DST }); Q.writeBuffer(b, 0, data); return b; };

// ---------------------------------------------------------------- uniforms (struct G in shaders.js)
// 0 vp, 16 inverse vp, 32 eye + time, 36 right, 40 up, 44 size (w, h, 1/w, 1/h), 48 depth terms, vignette, light-shaft
// steps, 52 lens centre + viewport origin, 56 torch (on)
const UB = new Float32Array(60), ubo = device.createBuffer({ size: UB.byteLength, usage: BU.UNIFORM | BU.COPY_DST });
UB[52] = UB[53] = 0.5; UB[51] = quest ? 8 : 24;
// the maze's cells for the shaders (scene.js mazeTex): bindings 3 and 4 in every pass
const tMaze = device.createTexture({ size: [N, N], format: 'rgba8unorm', usage: TU.TEXTURE_BINDING | TU.COPY_DST });
Q.writeTexture({ texture: tMaze }, mazeTex(), { bytesPerRow: N * 4 }, [N, N]);
const sMaze = device.createSampler({ magFilter: 'linear', minFilter: 'linear', addressModeU: 'clamp-to-edge', addressModeV: 'clamp-to-edge' });
const MZL = [{ binding: 3, visibility: GPUShaderStage.FRAGMENT, texture: {} }, { binding: 4, visibility: GPUShaderStage.FRAGMENT, sampler: {} }];
const MZ = [{ binding: 3, resource: tMaze.createView() }, { binding: 4, resource: sMaze }];
const bgl = device.createBindGroupLayout({ entries: [{ binding: 0, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: {} }, ...MZL] });
const bg = device.createBindGroup({ layout: bgl, entries: [{ binding: 0, resource: { buffer: ubo } }, ...MZ] });
const pl = device.createPipelineLayout({ bindGroupLayouts: [bgl] });
const blPost = device.createBindGroupLayout({ entries: [{ binding: 0, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: {} },
  { binding: 1, visibility: GPUShaderStage.FRAGMENT, texture: {} }, { binding: 2, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'depth' } }, ...MZL] });
const plPost = device.createPipelineLayout({ bindGroupLayouts: [blPost] });

// ---------------------------------------------------------------- pipelines
const COL = 'rgba16float', DEPTH = 'depth32float';
const mod = (code) => device.createShaderModule({ code });
const A = (shaderLocation, offset, format) => ({ shaderLocation, offset, format });
const scene = (m, buffers, o = {}) => device.createRenderPipelineAsync({ layout: pl,
  vertex: { module: m, entryPoint: 'vs', buffers }, fragment: { module: m, entryPoint: 'fs', targets: [{ format: COL }] },
  primitive: { topology: o.strip ? 'triangle-strip' : 'triangle-list', cullMode: 'none' },
  depthStencil: { format: DEPTH, depthWriteEnabled: true, depthCompare: 'less' } });
const postPipe = (format) => device.createRenderPipelineAsync({ layout: plPost, vertex: { module: mPost, entryPoint: 'vs' },
  fragment: { module: mPost, entryPoint: 'fs', targets: [{ format }], constants: { SRGB: format.endsWith('-srgb') ? 1 : 0 } } });
const mPost = mod(W_POST);
const [pWorld, pWater, pPost] = await Promise.all([
  scene(mod(W_WORLD), [{ arrayStride: 28, attributes: [A(0, 0, 'float32x3'), A(1, 12, 'float32x3'), A(2, 24, 'float32')] }]),
  scene(mod(W_WATER), [{ arrayStride: 12, attributes: [A(0, 0, 'float32x3')] }]),
  postPipe(FMT)]);

// ---------------------------------------------------------------- buffers
const geo = (m) => ({ vb: buf(m.v, BU.VERTEX), ib: buf(m.i, BU.INDEX), n: m.i.length });
const gHall = geo(mazeMesh()), gWater = geo(waterMesh());

// ---------------------------------------------------------------- targets (the window's, or one eye's in VR)
let W = 0, TH = 0, tCol, tDep, passScene, bgPost, xs = null;
const passPost = { colorAttachments: [{ view: null, loadOp: 'clear', storeOp: 'store', clearValue: [0, 0, 0, 1] }] };
function makeTargets(w, h) {
  W = w; TH = h;
  if (tCol) { tCol.destroy(); tDep.destroy(); }
  tCol = device.createTexture({ size: [w, h], format: COL, usage: TU.RENDER_ATTACHMENT | TU.TEXTURE_BINDING });
  tDep = device.createTexture({ size: [w, h], format: DEPTH, usage: TU.RENDER_ATTACHMENT | TU.TEXTURE_BINDING });
  passScene = { colorAttachments: [{ view: tCol.createView(), loadOp: 'clear', storeOp: 'store', clearValue: [0, 0, 0, 1] }],
    depthStencilAttachment: { view: tDep.createView(), depthClearValue: 1, depthLoadOp: 'clear', depthStoreOp: 'store' } };
  bgPost = device.createBindGroup({ layout: blPost, entries: [{ binding: 0, resource: { buffer: ubo } }, { binding: 1, resource: tCol.createView() }, { binding: 2, resource: tDep.createView() }, ...MZ] });
  UB[44] = w; UB[45] = h; UB[46] = 1 / w; UB[47] = 1 / h;
}
const SCALE = quest ? 0.75 : 1;
function resize() {
  if (xs) return; // in VR the headset sets the size
  const w = max(2, round(canvas.clientWidth * devicePixelRatio * SCALE)), h = max(2, round(canvas.clientHeight * devicePixelRatio * SCALE));
  if (w === W && h === TH) return;
  canvas.width = w; canvas.height = h; ctx.configure({ device, format: FMT, alphaMode: 'opaque' });
  makeTargets(w, h);
}
resize(); addEventListener('resize', resize);

// ---------------------------------------------------------------- camera
// F: eye position, yaw (0 looks along -z, positive turns right), pitch, velocity
// standing in the first cell, under its light well, facing down the longer of its open corridors (east or south)
function startYaw() {
  const run = (di, dj) => { let k = 0, i = 0, j = 0; while (di ? i < N - 1 && !MAZE.E[i][j] : j < N - 1 && !MAZE.S[i][j]) { i += di; j += dj; k++; } return k; };
  return run(1, 0) >= run(0, 1) ? PI / 2 : PI;
}
const EYE = 1.65;
const START = { x: X0 + C / 2, y: EYE, z: X0 + C / 2, yaw: startYaw(), pit: -0.04, vx: 0, vy: 0, vz: 0 };
const VR_START = { ...START, pit: 0 };
// ?at=x,z,yaw,pitch starts somewhere else (yaw and pitch in degrees)
{ const a = (new URLSearchParams(location.search).get('at') || '').split(',').map(Number); if (a.length === 4 && a.every(isFinite)) Object.assign(START, { x: a[0], z: a[1], yaw: a[2] * PI / 180, pit: a[3] * PI / 180 }); }
const F = { ...START, t: 0 };
const NEAR = 0.05, FAR = 200, TANH = 0.6;
const M = new Float32Array(16), V = new Float32Array(16), P = new Float32Array(16);
const mul = (o, a, b) => { for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) { let s = 0; for (let k = 0; k < 4; k++) s += a[k * 4 + r] * b[c * 4 + k]; o[c * 4 + r] = s; } return o; };
function inv(o, m) { // general 4x4 inverse (column-major)
  const a = m, b = new Float64Array(16);
  b[0] = a[5] * a[10] * a[15] - a[5] * a[11] * a[14] - a[9] * a[6] * a[15] + a[9] * a[7] * a[14] + a[13] * a[6] * a[11] - a[13] * a[7] * a[10];
  b[4] = -a[4] * a[10] * a[15] + a[4] * a[11] * a[14] + a[8] * a[6] * a[15] - a[8] * a[7] * a[14] - a[12] * a[6] * a[11] + a[12] * a[7] * a[10];
  b[8] = a[4] * a[9] * a[15] - a[4] * a[11] * a[13] - a[8] * a[5] * a[15] + a[8] * a[7] * a[13] + a[12] * a[5] * a[11] - a[12] * a[7] * a[9];
  b[12] = -a[4] * a[9] * a[14] + a[4] * a[10] * a[13] + a[8] * a[5] * a[14] - a[8] * a[6] * a[13] - a[12] * a[5] * a[10] + a[12] * a[6] * a[9];
  b[1] = -a[1] * a[10] * a[15] + a[1] * a[11] * a[14] + a[9] * a[2] * a[15] - a[9] * a[3] * a[14] - a[13] * a[2] * a[11] + a[13] * a[3] * a[10];
  b[5] = a[0] * a[10] * a[15] - a[0] * a[11] * a[14] - a[8] * a[2] * a[15] + a[8] * a[3] * a[14] + a[12] * a[2] * a[11] - a[12] * a[3] * a[10];
  b[9] = -a[0] * a[9] * a[15] + a[0] * a[11] * a[13] + a[8] * a[1] * a[15] - a[8] * a[3] * a[13] - a[12] * a[1] * a[11] + a[12] * a[3] * a[9];
  b[13] = a[0] * a[9] * a[14] - a[0] * a[10] * a[13] - a[8] * a[1] * a[14] + a[8] * a[2] * a[13] + a[12] * a[1] * a[10] - a[12] * a[2] * a[9];
  b[2] = a[1] * a[6] * a[15] - a[1] * a[7] * a[14] - a[5] * a[2] * a[15] + a[5] * a[3] * a[14] + a[13] * a[2] * a[7] - a[13] * a[3] * a[6];
  b[6] = -a[0] * a[6] * a[15] + a[0] * a[7] * a[14] + a[4] * a[2] * a[15] - a[4] * a[3] * a[14] - a[12] * a[2] * a[7] + a[12] * a[3] * a[6];
  b[10] = a[0] * a[5] * a[15] - a[0] * a[7] * a[13] - a[4] * a[1] * a[15] + a[4] * a[3] * a[13] + a[12] * a[1] * a[7] - a[12] * a[3] * a[5];
  b[14] = -a[0] * a[5] * a[14] + a[0] * a[6] * a[13] + a[4] * a[1] * a[14] - a[4] * a[2] * a[13] - a[12] * a[1] * a[6] + a[12] * a[2] * a[5];
  b[3] = -a[1] * a[6] * a[11] + a[1] * a[7] * a[10] + a[5] * a[2] * a[11] - a[5] * a[3] * a[10] - a[9] * a[2] * a[7] + a[9] * a[3] * a[6];
  b[7] = a[0] * a[6] * a[11] - a[0] * a[7] * a[10] - a[4] * a[2] * a[11] + a[4] * a[3] * a[10] + a[8] * a[2] * a[7] - a[8] * a[3] * a[6];
  b[11] = -a[0] * a[5] * a[11] + a[0] * a[7] * a[9] + a[4] * a[1] * a[11] - a[4] * a[3] * a[9] - a[8] * a[1] * a[7] + a[8] * a[3] * a[5];
  b[15] = a[0] * a[5] * a[10] - a[0] * a[6] * a[9] - a[4] * a[1] * a[10] + a[4] * a[2] * a[9] + a[8] * a[1] * a[6] - a[8] * a[2] * a[5];
  const d = a[0] * b[0] + a[1] * b[4] + a[2] * b[8] + a[3] * b[12];
  for (let i = 0; i < 16; i++) o[i] = b[i] / d;
  return o;
}
// Fills the camera part of UB from an eye at e with right r, up u and forward f, and a projection p (WebGPU depth
// 0..1, column-major): the view-projection, its inverse (the sky's rays), and the terms that turn depth into metres.
function setCam(ex, ey, ez, r, u, f, p) {
  V.fill(0);
  V[0] = r[0]; V[4] = r[1]; V[8] = r[2]; V[12] = -(r[0] * ex + r[1] * ey + r[2] * ez);
  V[1] = u[0]; V[5] = u[1]; V[9] = u[2]; V[13] = -(u[0] * ex + u[1] * ey + u[2] * ez);
  V[2] = -f[0]; V[6] = -f[1]; V[10] = -f[2]; V[14] = f[0] * ex + f[1] * ey + f[2] * ez; V[15] = 1;
  mul(M, p, V); UB.set(M, 0); inv(M, M); UB.set(M, 16);
  UB[32] = ex; UB[33] = ey; UB[34] = ez; UB[35] = F.t;
  UB[36] = r[0]; UB[37] = r[1]; UB[38] = r[2]; UB[40] = u[0]; UB[41] = u[1]; UB[42] = u[2];
  UB[48] = p[10]; UB[49] = p[14];
}
// the desktop's projection (WebGPU depth range)
function persp(o, asp) {
  const fy = 1 / TANH; o.fill(0);
  o[0] = fy / asp; o[5] = fy; o[10] = FAR / (NEAR - FAR); o[11] = -1; o[14] = NEAR * FAR / (NEAR - FAR); return o;
}
// a WebXR (OpenGL-style, depth -1..1) projection into WebGPU's 0..1
function glToGpu(o, p) { for (let c = 0; c < 4; c++) { o[c * 4] = p[c * 4]; o[c * 4 + 1] = p[c * 4 + 1]; o[c * 4 + 2] = 0.5 * p[c * 4 + 2] + 0.5 * p[c * 4 + 3]; o[c * 4 + 3] = p[c * 4 + 3]; } return o; }
const dirs = (yaw, pit) => { const cp = cos(pit); return { f: [sin(yaw) * cp, sin(pit), -cos(yaw) * cp], r: [cos(yaw), 0, sin(yaw)], u: [-sin(yaw) * sin(pit), cp, cos(yaw) * sin(pit)] }; };

// ---------------------------------------------------------------- drawing one view
// e: the encoder; post / outPass: the composite into the window or the headset; vp: the viewport there (VR)
function draw(e, post, outPass, vp) {
  let r = e.beginRenderPass(passScene);
  r.setBindGroup(0, bg);
  if (gWater.n) { r.setPipeline(pWater); r.setVertexBuffer(0, gWater.vb); r.setIndexBuffer(gWater.ib, 'uint32'); r.drawIndexed(gWater.n); }
  r.setPipeline(pWorld); r.setVertexBuffer(0, gHall.vb); r.setIndexBuffer(gHall.ib, 'uint32'); r.drawIndexed(gHall.n);
  if (FX) FX.draw(r);
  r.end();
  r = e.beginRenderPass(outPass); r.setPipeline(post); r.setBindGroup(0, bgPost);
  if (vp) r.setViewport(vp.x, vp.y, vp.width, vp.height, 0, 1);
  r.draw(3); r.end();
}
function render() {
  const d = dirs(F.yaw, F.pit);
  setCam(F.x, F.y, F.z, d.r, d.u, d.f, persp(P, W / TH));
  Q.writeBuffer(ubo, 0, UB);
  const e = device.createCommandEncoder();
  passPost.colorAttachments[0].view = ctx.getCurrentTexture().createView();
  draw(e, pPost, passPost, null);
  Q.submit([e.finish()]);
}

// ---------------------------------------------------------------- walking
// fx, fz: the way to go (length up to 1); the eye stays at its height over the deck (crouching lowers it)
let crouch = 0, torchOn = false;
function move(dt, fx, fz, fast) {
  const sp = fast ? 3.4 : 1.5, k = 1 - Math.exp(-dt * 8);
  F.vx += (fx * sp - F.vx) * k; F.vz += (fz * sp - F.vz) * k; F.vy = 0;
  F.x += F.vx * dt; F.z += F.vz * dt; collide(F);
}
const setTorch = (on) => { torchOn = on; UB[56] = on ? 1 : 0; };

// ---------------------------------------------------------------- frame loop and input
let kf = 0, kb = 0, kl = 0, kr = 0, ks = 0, mdx = 0, mdy = 0, last = 0, menu = true;
function frame(now) {
  requestAnimationFrame(frame);
  if (xs) { last = now; return; } // in VR the headset drives the frames (xr.js)
  let dt = last ? (now - last) / 1000 : 0; last = now; if (dt > 0.1) dt = 0.1;
  F.t += dt;
  if (!menu) {
    F.yaw += mdx * 0.0022; F.pit = clamp(F.pit - mdy * 0.0022, -1.5, 1.5); mdx = mdy = 0;
    const mf = kf - kb, mr = kr - kl;
    let x = sin(F.yaw) * mf + cos(F.yaw) * mr, z = -cos(F.yaw) * mf + sin(F.yaw) * mr; const l = hypot(x, z); if (l > 1) { x /= l; z /= l; }
    move(dt, x, z, ks);
    if (FX) FX.tick(dt);
    // a slow step's sway, and crouching
    const sw = hypot(F.vx, F.vz);
    F.y += (EYE - crouch * 0.65 + 0.025 * sin(F.t * 7.5) * min(1, sw / 1.5) - F.y) * (1 - Math.exp(-dt * 10));
  } else { F.yaw += dt * 0.01 * sin(F.t * 0.1); } // behind the menu the view drifts a little
  resize(); render();
}
const key = (e, v) => {
  switch (e.code) {
    case 'KeyW': case 'ArrowUp': kf = v; break; case 'KeyS': case 'ArrowDown': kb = v; break;
    case 'KeyA': case 'ArrowLeft': kl = v; break; case 'KeyD': case 'ArrowRight': kr = v; break;
    case 'ShiftLeft': case 'ShiftRight': ks = v; break; case 'KeyC': crouch = v; break;
    case 'KeyF': if (v && !e.repeat) setTorch(!torchOn); break;
    case 'Escape': if (v) ui(true); break;
  }
};
addEventListener('keydown', (e) => { if (!menu) key(e, 1); });
addEventListener('keyup', (e) => key(e, 0));
addEventListener('blur', () => { kf = kb = kl = kr = ks = crouch = 0; });
addEventListener('mousemove', (e) => { if (document.pointerLockElement === canvas) { mdx += e.movementX; mdy += e.movementY; } });
// touch: one finger drags the view and swims ahead while it is down
let tId = -1, tx = 0, ty = 0;
canvas.addEventListener('touchstart', (e) => { e.preventDefault(); const t = e.changedTouches[0]; tId = t.identifier; tx = t.clientX; ty = t.clientY; kf = 1; }, { passive: false });
canvas.addEventListener('touchmove', (e) => { e.preventDefault(); for (const t of e.changedTouches) if (t.identifier === tId) { mdx -= (t.clientX - tx) * 2; mdy -= (t.clientY - ty) * 2; tx = t.clientX; ty = t.clientY; } }, { passive: false });
canvas.addEventListener('touchend', () => { tId = -1; kf = 0; });
const ui = (m) => {
  menu = m; body.classList.remove('l', 'm', 'g'); body.classList.add(m ? 'm' : 'g'); $('s').textContent = '';
  if (m && document.pointerLockElement) document.exitPointerLock();
};
document.addEventListener('pointerlockchange', () => { if (!document.pointerLockElement && !menu && !xs && !matchMedia('(pointer:coarse)').matches) ui(true); });
const go = () => { sound(); startClock(); ui(false); if (!matchMedia('(pointer:coarse)').matches) canvas.requestPointerLock()?.catch?.(() => 0); };
$('d').onclick = go;

// ---------------------------------------------------------------- this maze: its number, a new one, the way out
// The seed goes in the address so the page can be bookmarked or shared and opens the same maze.
{ const u = new URL(location.href); if (u.searchParams.get('seed') !== String(SEED)) { u.searchParams.set('seed', SEED); history.replaceState(null, '', u); } }
$('mi').textContent = `Maze no. ${SEED} · the way out is ${MAZE.len} rooms from the start`;
// fever mode: same maze, with opinions (fever.js); the button reloads with it on or off
$('fv').textContent = FEVER ? 'Fever mode: on' : 'Fever mode: off';
if (FEVER) { body.classList.add('fever'); document.querySelector('h1 small').textContent = 'fever mode: the maze has opinions'; }
$('fv').onclick = () => { const u = new URL(location.href); if (FEVER) u.searchParams.delete('fever'); else u.searchParams.set('fever', '1'); u.searchParams.delete('at'); location.href = u; };
$('nm').onclick = () => { const u = new URL(location.href); u.searchParams.set('seed', 1 + floor(Math.random() * 999999)); u.searchParams.delete('at'); location.href = u; };
let t0 = 0;
function startClock() { if (!t0) t0 = performance.now(); }
const mmss = (s) => `${floor(s / 60)}:${String(floor(s % 60)).padStart(2, '0')}`;
// called by collide() the first time you step out into the daylight
function onOut() {
  const s = t0 ? (performance.now() - t0) / 1000 : 0;
  $('win').textContent = `You found the way out${s ? ' in ' + mmss(s) : ''}`;
  $('mi').textContent = `Maze no. ${SEED} · solved${s ? ' in ' + mmss(s) : ''}. Try a new one?`;
  body.classList.add('won'); setTimeout(() => body.classList.remove('won'), 6000);
  chime(); if (FX) FX.out();
  for (const src of xs?.inputSources || []) src.gamepad?.hapticActuators?.[0]?.pulse?.(0.6, 300);
}
canvas.addEventListener('click', () => { if (!menu && !document.pointerLockElement && !xs) canvas.requestPointerLock()?.catch?.(() => 0); });

render(); await Q.onSubmittedWorkDone();
ui(true);
requestAnimationFrame((t) => { last = t; requestAnimationFrame(frame); });

// ---------------------------------------------------------------- sound: the room's hush and water dripping somewhere
// All made here (no files): filtered noise for the air of a big tiled room, and now and then a drop falling into the
// pool, each through a long echo. Starts with the first click (browsers wait for one).
let actx = null;
function sound() {
  if (actx) { actx.resume(); return; }
  try { actx = new AudioContext(); } catch { return; }
  const a = actx, out = a.createGain(); out.gain.value = 0.5; out.connect(a.destination);
  // the echo of the hall: two delays feeding back through a low-pass
  const wet = a.createGain(), echoes = []; wet.gain.value = 0.6; wet.connect(out);
  for (const [t, fb] of [[0.137, 0.62], [0.211, 0.58]]) {
    const d = a.createDelay(1), g = a.createGain(), lp = a.createBiquadFilter();
    d.delayTime.value = t; g.gain.value = fb; lp.type = 'lowpass'; lp.frequency.value = 2400;
    d.connect(lp); lp.connect(g); g.connect(d); lp.connect(wet); echoes.push(d);
  }
  const send = (node) => { node.connect(out); for (const d of echoes) node.connect(d); };
  // the hush: brown noise, low and slow
  const n = a.sampleRate * 4, b = a.createBuffer(1, n, a.sampleRate), ch = b.getChannelData(0);
  for (let i = 0, last = 0; i < n; i++) { last = (last + 0.02 * (Math.random() * 2 - 1)) / 1.02; ch[i] = last * 3; }
  const ns = a.createBufferSource(), nf = a.createBiquadFilter(), ng = a.createGain();
  ns.buffer = b; ns.loop = true; nf.type = 'lowpass'; nf.frequency.value = 500; ng.gain.value = 0.18;
  ns.connect(nf); nf.connect(ng); ng.connect(out); ns.start();
  // drips: a short falling tone, now here, now there
  const drip = () => {
    const t = a.currentTime + 0.02, o = a.createOscillator(), g = a.createGain(), pn = a.createStereoPanner();
    const f0 = 900 + Math.random() * 1400;
    o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(f0 * 2.2, t + 0.06);
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.05 + Math.random() * 0.06, t + 0.004); g.gain.exponentialRampToValueAtTime(0.0005, t + 0.09);
    pn.pan.value = Math.random() * 1.6 - 0.8;
    o.connect(g); g.connect(pn); send(pn); o.start(t); o.stop(t + 0.12);
    setTimeout(drip, 900 + Math.random() * (Math.random() < 0.3 ? 400 : 4200));
  };
  drip();
}
// a little rising chime for finding the way out
function chime() {
  if (!actx) return;
  const a = actx, t = a.currentTime + 0.02;
  [523.25, 659.25, 783.99, 1046.5].forEach((f, k) => {
    const o = a.createOscillator(), g = a.createGain(); o.type = 'triangle'; o.frequency.value = f;
    g.gain.setValueAtTime(0, t + k * 0.12); g.gain.linearRampToValueAtTime(0.12, t + k * 0.12 + 0.01); g.gain.exponentialRampToValueAtTime(0.0005, t + k * 0.12 + 1.2);
    o.connect(g); g.connect(a.destination); o.start(t + k * 0.12); o.stop(t + k * 0.12 + 1.3);
  });
}
