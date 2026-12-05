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
// 0 vp, 16 inverse vp, 32 eye + time, 36 right, 40 up, 44 size (w, h, 1/w, 1/h), 48 depth terms + vignette, 52 lens centre + viewport origin
const UB = new Float32Array(56), ubo = device.createBuffer({ size: UB.byteLength, usage: BU.UNIFORM | BU.COPY_DST });
UB[52] = UB[53] = 0.5;
const bgl = device.createBindGroupLayout({ entries: [{ binding: 0, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: {} }] });
const bg = device.createBindGroup({ layout: bgl, entries: [{ binding: 0, resource: { buffer: ubo } }] });
const pl = device.createPipelineLayout({ bindGroupLayouts: [bgl] });
const blPost = device.createBindGroupLayout({ entries: [{ binding: 0, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: {} },
  { binding: 1, visibility: GPUShaderStage.FRAGMENT, texture: {} }, { binding: 2, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'depth' } }] });
const plPost = device.createPipelineLayout({ bindGroupLayouts: [blPost] });

// ---------------------------------------------------------------- pipelines
const COL = 'rgba8unorm', DEPTH = 'depth32float';
const mod = (code) => device.createShaderModule({ code });
const A = (shaderLocation, offset, format) => ({ shaderLocation, offset, format });
const scene = (m, buffers, o = {}) => device.createRenderPipelineAsync({ layout: pl,
  vertex: { module: m, entryPoint: 'vs', buffers }, fragment: { module: m, entryPoint: 'fs', targets: [{ format: COL }] },
  primitive: { topology: o.strip ? 'triangle-strip' : 'triangle-list', cullMode: 'none' },
  depthStencil: { format: DEPTH, depthWriteEnabled: true, depthCompare: 'less' } });
const postPipe = (format) => device.createRenderPipelineAsync({ layout: plPost, vertex: { module: mPost, entryPoint: 'vs' },
  fragment: { module: mPost, entryPoint: 'fs', targets: [{ format }], constants: { SRGB: format.endsWith('-srgb') ? 1 : 0 } } });
const mPost = mod(W_POST), inst4 = (l0) => ({ arrayStride: 32, stepMode: 'instance', attributes: [A(l0, 0, 'float32x4'), A(l0 + 1, 16, 'float32x4')] });
const [pSea, pWave, pSolid, pClaw, pSpray, pPost] = await Promise.all([
  scene(mod(W_SEA), [{ arrayStride: 8, attributes: [A(0, 0, 'float32x2')] }]),
  scene(mod(W_WAVE), [{ arrayStride: 40, attributes: [A(0, 0, 'float32x3'), A(1, 12, 'float32x2'), A(2, 20, 'float32x3'), A(3, 32, 'float32x2')] }]),
  scene(mod(W_SOLID), [{ arrayStride: 36, attributes: [A(0, 0, 'float32x3'), A(1, 12, 'float32x3'), A(2, 24, 'float32x3')] }, { arrayStride: 16, stepMode: 'instance', attributes: [A(3, 0, 'float32x4')] }]),
  scene(mod(W_CLAW), [inst4(0)], { strip: true }),
  scene(mod(W_SPRAY), [inst4(0)], { strip: true }),
  postPipe(FMT)]);

// ---------------------------------------------------------------- buffers
const geo = (m) => ({ vb: buf(m.v, BU.VERTEX), ib: buf(m.i, BU.INDEX), n: m.i.length });
const gSea = geo(seaMesh()), gWaves = WAVES.map(geo), gBoat = geo(boatMesh()), gFuji = geo(fujiMesh());
const bBoats = buf(BOATS, BU.VERTEX), bFuji = buf(FUJII, BU.VERTEX);
const bClaw = buf(FOAMD.claws, BU.VERTEX), nClaw = FOAMD.claws.length / 8, bSpray = buf(FOAMD.spray, BU.VERTEX), nSpray = FOAMD.spray.length / 8;

// ---------------------------------------------------------------- targets (the window's, or one eye's in VR)
let W = 0, H = 0, tCol, tDep, passScene, bgPost, xs = null;
const passPost = { colorAttachments: [{ view: null, loadOp: 'clear', storeOp: 'store', clearValue: [0, 0, 0, 1] }] };
function makeTargets(w, h) {
  W = w; H = h;
  if (tCol) { tCol.destroy(); tDep.destroy(); }
  tCol = device.createTexture({ size: [w, h], format: COL, usage: TU.RENDER_ATTACHMENT | TU.TEXTURE_BINDING });
  tDep = device.createTexture({ size: [w, h], format: DEPTH, usage: TU.RENDER_ATTACHMENT | TU.TEXTURE_BINDING });
  passScene = { colorAttachments: [{ view: tCol.createView(), loadOp: 'clear', storeOp: 'store', clearValue: [0, 0, 0, 1] }],
    depthStencilAttachment: { view: tDep.createView(), depthClearValue: 1, depthLoadOp: 'clear', depthStoreOp: 'store' } };
  bgPost = device.createBindGroup({ layout: blPost, entries: [{ binding: 0, resource: { buffer: ubo } }, { binding: 1, resource: tCol.createView() }, { binding: 2, resource: tDep.createView() }] });
  UB[44] = w; UB[45] = h; UB[46] = 1 / w; UB[47] = 1 / h;
}
const SCALE = quest ? 0.75 : 1;
function resize() {
  if (xs) return; // in VR the headset sets the size
  const w = max(2, round(canvas.clientWidth * devicePixelRatio * SCALE)), h = max(2, round(canvas.clientHeight * devicePixelRatio * SCALE));
  if (w === W && h === H) return;
  canvas.width = w; canvas.height = h; ctx.configure({ device, format: FMT, alphaMode: 'opaque' });
  makeTargets(w, h);
}
const { round } = Math;
resize(); addEventListener('resize', resize);

// ---------------------------------------------------------------- camera
// F: eye position, yaw (0 looks along -z, positive turns right), pitch, velocity
const START = { x: 30, y: 3.5, z: 112, yaw: -0.2, pit: 0.16, vx: 0, vy: 0, vz: 0 }; // low in the trough, as the print sees it
// in a headset the world is life-size, so start nearer: the wave fills the view the way it fills the print
const VR_START = { x: 16, y: 3, z: 74, yaw: -0.22, pit: 0, vx: 0, vy: 0, vz: 0 };
const F = { ...START, t: 0 };
const NEAR = 0.1, FAR = 8000, TANH = 0.62;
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
  r.setPipeline(pSea); r.setVertexBuffer(0, gSea.vb); r.setIndexBuffer(gSea.ib, 'uint32'); r.drawIndexed(gSea.n);
  r.setPipeline(pWave); for (const w of gWaves) { r.setVertexBuffer(0, w.vb); r.setIndexBuffer(w.ib, 'uint32'); r.drawIndexed(w.n); }
  r.setPipeline(pSolid);
  r.setVertexBuffer(0, gFuji.vb); r.setVertexBuffer(1, bFuji); r.setIndexBuffer(gFuji.ib, 'uint32'); r.drawIndexed(gFuji.n, 1);
  r.setVertexBuffer(0, gBoat.vb); r.setVertexBuffer(1, bBoats); r.setIndexBuffer(gBoat.ib, 'uint32'); r.drawIndexed(gBoat.n, BOATS.length / 4);
  r.setPipeline(pClaw); r.setVertexBuffer(0, bClaw); r.draw(4, nClaw);
  r.setPipeline(pSpray); r.setVertexBuffer(0, bSpray); r.draw(4, nSpray);
  r.end();
  r = e.beginRenderPass(outPass); r.setPipeline(post); r.setBindGroup(0, bgPost);
  if (vp) r.setViewport(vp.x, vp.y, vp.width, vp.height, 0, 1);
  r.draw(3); r.end();
}
function render() {
  const d = dirs(F.yaw, F.pit);
  setCam(F.x, F.y, F.z, d.r, d.u, d.f, persp(P, W / H));
  Q.writeBuffer(ubo, 0, UB);
  const e = device.createCommandEncoder();
  passPost.colorAttachments[0].view = ctx.getCurrentTexture().createView();
  draw(e, pPost, passPost, null);
  Q.submit([e.finish()]);
}

// ---------------------------------------------------------------- moving: swim through the air of the print
// the eye stays over the sea (the swell under it, the waves are let through: it is a picture) and near the scene
function move(dt, fx, fy, fz, fast) {
  const sp = fast ? 20 : 6, k = 1 - Math.exp(-dt * 4);
  F.vx += (fx * sp - F.vx) * k; F.vy += (fy * sp - F.vy) * k; F.vz += (fz * sp - F.vz) * k;
  let x = F.x + F.vx * dt, y = F.y + F.vy * dt, z = F.z + F.vz * dt;
  const rx = x - 0, rz = z + 80, rr = hypot(rx, rz); if (rr > 420) { x = rx * 420 / rr; z = rz * 420 / rr - 80; }
  const floorY = swellJS(x, z, F.t) + 1.2; y = clamp(y, floorY, 90);
  F.x = x; F.y = y; F.z = z;
}

// ---------------------------------------------------------------- frame loop and input
let kf = 0, kb = 0, kl = 0, kr = 0, ku = 0, kd = 0, ks = 0, mdx = 0, mdy = 0, last = 0, menu = true;
function frame(now) {
  requestAnimationFrame(frame);
  if (xs) { last = now; return; } // in VR the headset drives the frames (xr.js)
  let dt = last ? (now - last) / 1000 : 0; last = now; if (dt > 0.1) dt = 0.1;
  F.t += dt;
  if (!menu) {
    F.yaw += mdx * 0.0022; F.pit = clamp(F.pit - mdy * 0.0022, -1.5, 1.5); mdx = mdy = 0;
    const d = dirs(F.yaw, F.pit), mf = kf - kb, mr = kr - kl, mu = ku - kd;
    let x = d.f[0] * mf + d.r[0] * mr, y = d.f[1] * mf + mu, z = d.f[2] * mf + d.r[2] * mr; const l = hypot(x, y, z); if (l > 1) { x /= l; y /= l; z /= l; }
    move(dt, x, y, z, ks);
  } else { F.yaw += dt * 0.012 * sin(F.t * 0.1); } // behind the menu the view drifts a little
  resize(); render();
}
const key = (e, v) => {
  switch (e.code) {
    case 'KeyW': case 'ArrowUp': kf = v; break; case 'KeyS': case 'ArrowDown': kb = v; break;
    case 'KeyA': case 'ArrowLeft': kl = v; break; case 'KeyD': case 'ArrowRight': kr = v; break;
    case 'KeyE': case 'Space': ku = v; break; case 'KeyQ': kd = v; break; case 'ShiftLeft': case 'ShiftRight': ks = v; break;
    case 'Escape': if (v) ui(true); break;
  }
};
addEventListener('keydown', (e) => { if (!menu) key(e, 1); });
addEventListener('keyup', (e) => key(e, 0));
addEventListener('blur', () => { kf = kb = kl = kr = ku = kd = ks = 0; });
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
const go = () => { ui(false); if (!matchMedia('(pointer:coarse)').matches) canvas.requestPointerLock()?.catch?.(() => 0); };
$('d').onclick = go;
canvas.addEventListener('click', () => { if (!menu && !document.pointerLockElement && !xs) canvas.requestPointerLock()?.catch?.(() => 0); });

render(); await Q.onSubmittedWorkDone();
ui(true);
requestAnimationFrame((t) => { last = t; requestAnimationFrame(frame); });
