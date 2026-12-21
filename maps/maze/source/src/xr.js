// ============================================================================
// VR: "Enter VR" in headset browsers with WebXR and WebGPU
// ============================================================================
// As in Abyssal Garden VR: the WebXR/WebGPU binding where the browser has it (Quest Browser), else a WebGL session
// with one copy per eye. Each eye: its own camera from the headset (setCam), the scene pass at the eye's size, the
// composite into the headset's layer. You walk the deck: a "rig" (the play space) moves over it, your head moves
// freely inside it (and is kept out of the walls, the columns and the water like the desktop's eye).
// Controllers (the stick and buttons follow the VR controls chosen on Abyssal Garden VR's start page):
//   move stick walk where you look  ·  other stick turn  ·  grip faster  ·  trigger walk where the controller points
//   B / Y the torch  ·  A / X back to the start  ·  both grips held a second: leave VR
// Hands: pinch and hold to walk where the hand points
// URL options: ?xrscale= (resolution of the headset's layer, default 0.7)  ?xrgl=1 (force the WebGL path)
{
  const bVR = $('v'), note = $('vn');
  const URLQ = new URLSearchParams(location.search);
  const XSCALE = +URLQ.get('xrscale') || 0.7;
  const VDEF = { move: 'left', point: 0, fast: 1, next: 4 };
  let opt = { snap: true, vig: true, ...VDEF };
  try { opt = { ...opt, ...JSON.parse(localStorage.abyssalVR || '{}') }; } catch {}
  const optB = document.querySelectorAll('.vt');
  const showOpt = () => {
    optB[0].textContent = opt.snap ? 'Snap turn' : 'Smooth turn';
    optB[1].textContent = opt.vig ? 'Vignette on' : 'Vignette off';
    keep('abyssalVR', JSON.stringify(opt));
  };
  optB[0].onclick = () => { opt.snap = !opt.snap; showOpt(); };
  optB[1].onclick = () => { opt.vig = !opt.vig; showOpt(); };
  const BTN = { 0: 'Trigger', 1: 'Grip', 3: 'Stick press', 4: 'A / X', 5: 'B / Y', '-1': 'Off' };
  for (const b of document.querySelectorAll('[data-x]')) {
    const a = b.dataset.x;
    b.textContent = a === 'move' ? (opt.move === 'left' ? 'Left stick' : 'Right stick') : a === 'turn' ? (opt.move === 'left' ? 'Right stick' : 'Left stick') : BTN[opt[a]];
  }
  const say2 = (m) => { note.textContent = m; note.hidden = !m; };
  navigator.xr?.isSessionSupported('immersive-vr').then((ok) => { if (ok) { body.classList.add('vr'); showOpt(); } }).catch(() => 0);

  let xb, layer, xref, pPostXR, passXR, place = true;
  let gl = null, glL = null, xc, xctx, xcW = 0, xcH = 0;
  function glInit() {
    xc = document.createElement('canvas'); xctx = xc.getContext('webgpu');
    gl = document.createElement('canvas').getContext('webgl2', { xrCompatible: true, alpha: false, antialias: false, depth: false });
    const p = gl.createProgram(), sh = (t, src) => { const o = gl.createShader(t); gl.shaderSource(o, src); gl.compileShader(o); gl.attachShader(p, o); };
    sh(gl.VERTEX_SHADER, 'attribute vec2 p;varying vec2 u;void main(){u=vec2(p.x,-p.y)*.5+.5;gl_Position=vec4(p,0,1);}');
    sh(gl.FRAGMENT_SHADER, 'precision mediump float;uniform sampler2D t;varying vec2 u;void main(){gl_FragColor=vec4(texture2D(t,u).rgb,1);}');
    gl.bindAttribLocation(p, 0, 'p'); gl.linkProgram(p); gl.useProgram(p);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
    for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
    gl.enable(gl.SCISSOR_TEST);
  }
  const rig = new Float64Array(4); // the play space's origin in the world and its turn about the vertical
  const held = new Set();
  const R = new Float64Array(3);
  const rot = (x, y, z) => { const c = cos(rig[3]), s = sin(rig[3]); R[0] = x * c - z * s; R[1] = y; R[2] = x * s + z * c; };
  const { sign } = Math;
  const dz = (v) => (abs(v) < 0.15 ? 0 : (v - sign(v) * 0.15) / 0.85);
  const PG = new Float32Array(16);

  async function enter() {
    say2(''); sound(); startClock();
    let s = null;
    if (typeof XRGPUBinding !== 'undefined' && URLQ.get('xrgl') !== '1')
      s = await navigator.xr.requestSession('immersive-vr', { requiredFeatures: ['webgpu'], optionalFeatures: ['hand-tracking'] }).catch(() => null);
    glL = null;
    try {
      if (!s) s = await navigator.xr.requestSession('immersive-vr', { optionalFeatures: ['hand-tracking'] });
    } catch (e) { return say2('VR did not start: ' + e.message); }
    try {
      let fmt;
      if (s.enabledFeatures ? s.enabledFeatures.includes('webgpu') : typeof XRGPUBinding !== 'undefined' && URLQ.get('xrgl') !== '1') {
        xb = new XRGPUBinding(s, device);
        fmt = xb.getPreferredColorFormat();
        layer = xb.createProjectionLayer({ colorFormat: fmt, scaleFactor: XSCALE });
        s.updateRenderState({ layers: [layer] });
      } else {
        if (!gl) glInit();
        await gl.makeXRCompatible();
        glL = new XRWebGLLayer(s, gl, { framebufferScaleFactor: XSCALE, antialias: false, depth: false, alpha: false });
        s.updateRenderState({ baseLayer: glL });
        fmt = navigator.gpu.getPreferredCanvasFormat(); xcW = 0;
      }
      if (!pPostXR || passXR.fmt !== fmt) { pPostXR = await postPipe(fmt); passXR = { fmt, colorAttachments: [{ view: null, loadOp: 'clear', storeOp: 'store', clearValue: [0, 0, 0, 1] }] }; }
      xref = await s.requestReferenceSpace('local');
    } catch (e) { s.end().catch(() => 0); return say2('VR did not start: ' + e.message); }
    console.log('[xr] session through ' + (glL ? 'WebGL (copy per eye)' : 'the WebGPU binding'));
    xs = s; Object.assign(F, VR_START); place = true; held.clear(); xN = xT = 0; UB[51] = 8; UB[57] = 1;
    s.addEventListener('selectstart', (e) => held.add(e.inputSource));
    s.addEventListener('selectend', (e) => held.delete(e.inputSource));
    s.addEventListener('end', () => { xs = null; UB[50] = 0; UB[57] = 0; UB[51] = quest ? 8 : 24; F.y = EYE; UB[52] = UB[53] = 0.5; UB[54] = UB[55] = 0; W = 0; resize(); ui(true); bVR.textContent = 'Enter VR'; });
    ui(false); bVR.textContent = 'Back in VR';
    s.requestAnimationFrame(xrFrame);
  }
  bVR.onclick = enter;

  let xLast = 0, xN = 0, xT = 0, turnHeld = false, btnHeld = false, torchHeld = false, vig = 0;
  function xrFrame(now, xf) {
    const s = xf.session;
    s.requestAnimationFrame(xrFrame);
    let dt = xLast ? (now - xLast) / 1000 : 0; xLast = now; if (dt > 0.1) dt = 0.1;
    const pose = xf.getViewerPose(xref);
    if (!pose || !pose.views.length) return;
    F.t += dt;
    const hm = pose.transform.matrix, hx = hm[12], hy = hm[13], hz = hm[14];
    const hfx = -hm[8], hfy = -hm[9], hfz = -hm[10], hyaw = atan2(hfx, -hfz);
    if (place) { // the head where the desktop eye was, looking the same way
      rig[3] = F.yaw - hyaw; rot(hx, hy, hz); rig[0] = F.x - R[0]; rig[1] = F.y - R[1]; rig[2] = F.z - R[2];
      F.vx = F.vy = F.vz = 0; place = false;
    }
    // the head where the rig puts it, kept out of walls, columns and water (stepping there pushes the play space back)
    rot(hx, hy, hz); F.x = rig[0] + R[0]; F.y = rig[1] + R[1]; F.z = rig[2] + R[2];
    { const x = F.x, z = F.z; collide(F); rig[0] += F.x - x; rig[2] += F.z - z; }

    let mx = 0, my = 0, tx = 0, ty = 0, fast = 0, px = 0, py = 0, pz = 0, btn = false, tb = false;
    for (const src of s.inputSources) {
      // the menu button on the left controller (xr-standard index 7 on Quest Touch) leaves VR
      if (src.handedness === 'left' && src.gamepad?.buttons[7]?.pressed) s.end().catch(() => 0);
      // and, in case the browser keeps that button for itself, squeezing both grips for a second does too
      { const g = (s.__g ||= { l: 0, r: 0, t: 0 }); g[src.handedness[0]] = src.gamepad?.buttons[1]?.pressed ? 1 : 0;
        if (g.l && g.r) { const now = performance.now(); if (!g.t) g.t = now; else if (now - g.t > 1000) { g.t = 0; s.end().catch(() => 0); } } else g.t = 0; }
      const gp = src.gamepad; let point = false;
      if (gp && gp.axes.length >= 4) {
        const ax = dz(gp.axes[2]), ay = dz(gp.axes[3]), b = gp.buttons;
        if (src.handedness === opt.move) { mx = ax; my = ay; } else { tx = ax; ty = ay; }
        if (b[opt.fast]?.pressed) fast = 1;
        if (b[opt.next]?.pressed) btn = true;
        if (b[opt.next === 5 ? 4 : 5]?.pressed) tb = true;
        point = !!b[opt.point]?.pressed;
      } else point = held.has(src);
      if (point) { const p = xf.getPose(src.targetRaySpace, xref); if (p) { const m = p.transform.matrix; px -= m[8]; py -= m[9]; pz -= m[10]; } }
    }
    if (btn && !btnHeld) { Object.assign(F, VR_START); place = true; }
    btnHeld = btn;
    if (tb && !torchHeld) setTorch(!torchOn);
    torchHeld = tb;
    if (place) return;
    let turning = 0;
    if (opt.snap) {
      if (!turnHeld && abs(tx) > 0.7) { rig[3] += sign(tx) * PI / 6; turnHeld = true; }
      else if (abs(tx) < 0.3) turnHeld = false;
    } else { rig[3] += tx * 1.6 * dt; turning = abs(tx); }
    const hl = hypot(hm[0], hm[2]) || 1, hrx = hm[0] / hl, hrz = hm[2] / hl;
    const fl = hypot(hfx, hfz) || 1;
    let dx = hfx / fl * -my + hrx * mx, dzz = hfz / fl * -my + hrz * mx;
    const pl = hypot(px, pz); if (pl > 0) { dx += px / pl; dzz += pz / pl; }
    const dl = hypot(dx, dzz); if (dl > 1) { dx /= dl; dzz /= dl; }
    rot(dx, 0, dzz); move(dt, R[0], R[2], fast);
    rot(hx, hy, hz); rig[0] = F.x - R[0]; rig[1] = F.y - R[1]; rig[2] = F.z - R[2];
    F.yaw = rig[3] + hyaw; F.pit = Math.asin(clamp(hfy, -1, 1));
    if (FX) FX.tick(dt);
    const want = opt.vig ? min(1, hypot(F.vx, F.vz) / 3) * 0.6 + turning * 0.7 : 0;
    vig += (min(want, 0.9) - vig) * (1 - exp(-dt * 6));
    if ((xT += dt, ++xN, xT) > 2) { console.log(`[xr] ${(xN / xT).toFixed(0)} fps  ${W}x${TH} per eye`); xN = xT = 0; }

    const views = pose.views;
    for (let i = 0; i < views.length; i++) {
      const v = views[i], sub = glL ? null : xb.getViewSubImage(layer, v), gvp = glL && glL.getViewport(v);
      const vp = glL ? { x: 0, y: 0, width: gvp.width, height: gvp.height } : sub.viewport;
      if (glL && (xcW !== vp.width || xcH !== vp.height)) { xc.width = xcW = vp.width; xc.height = xcH = vp.height; xctx.configure({ device, format: passXR.fmt, alphaMode: 'opaque' }); }
      if (vp.width !== W || vp.height !== TH) makeTargets(vp.width, vp.height);
      const m = v.transform.matrix, Pm = v.projectionMatrix;
      rot(m[12], m[13], m[14]); const ex = rig[0] + R[0], ey = rig[1] + R[1], ez = rig[2] + R[2];
      rot(m[0], m[1], m[2]); const r = [R[0], R[1], R[2]];
      rot(m[4], m[5], m[6]); const u = [R[0], R[1], R[2]];
      rot(-m[8], -m[9], -m[10]); const f = [R[0], R[1], R[2]];
      setCam(ex, ey, ez, r, u, f, glToGpu(PG, Pm));
      // the lens centre: where the eye's forward lands in its view (an off-centre frustum)
      UB[50] = vig; UB[52] = (1 - Pm[8]) / 2; UB[53] = (1 + Pm[9]) / 2; UB[54] = vp.x; UB[55] = vp.y;
      Q.writeBuffer(ubo, 0, UB);
      const e = device.createCommandEncoder();
      passXR.colorAttachments[0].view = glL ? xctx.getCurrentTexture().createView() : sub.colorTexture.createView(sub.getViewDescriptor());
      draw(e, pPostXR, passXR, vp);
      Q.submit([e.finish()]);
      if (glL) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, glL.framebuffer);
        gl.viewport(gvp.x, gvp.y, gvp.width, gvp.height); gl.scissor(gvp.x, gvp.y, gvp.width, gvp.height);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, xc);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
      }
    }
  }
}
