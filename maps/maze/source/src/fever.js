// ============================================================================
// Fever mode: the maze talks (?fever=1)
// ============================================================================
// The maze keeps an eye on you and says so: when you walk up to one of its painted doorways (scene.js), go round the
// same pool again, keep walking into walls, or take your time. Everything it says is written here. On a screen the
// lines appear as captions; in VR on a small panel that hangs in the air in front of you where you were looking (fixed
// in the world, not to your head, so it never feels like a screen stuck to your face). Where the browser can speak,
// they are spoken too (recorded lines, voice/).
// Nothing in fever mode moves you or the walls: it only lies to you.
if (FEVER) {
  const pick = (a) => a[floor(Math.random() * a.length)];
  const L = {
    hello: [
      'Welcome. There is one way out. Probably.',
      'Oh good, a visitor. Nobody ever leaves. Kidding. Mostly.',
      'Find the sunlight. Not the other sunlight. The real one.',
    ],
    fake: [
      'That is a painting. Of a door. You walked up to a painting.',
      'Daylight! No. Paint.',
      'The artist thanks you for your interest.',
      'So close. Well, no. Not close at all, actually.',
      'I had that one done specially. For you.',
    ],
    fakeAgain: [
      'Still a painting. It did not turn into a door while you were away.',
      'Back to admire the painting? It is good, isn\u2019t it.',
    ],
    again: [
      'You have been here before. Quite a lot, actually.',
      'This corridor again. It missed you.',
      'Have you considered going a different way? Any different way.',
      'I am starting to think you like it here.',
    ],
    pool: [
      'That is the third time past this pool. It remembers you.',
      'The pool would like you to stop staring at it.',
    ],
    bump: [
      'The walls are not doors. Except the ones painted like doors. Those are also not doors.',
      'Walls: still solid. Thank you for checking.',
    ],
    still: [
      'Take your time. I am not going anywhere. Neither are you.',
      'Are you thinking, or lost? It is fine. Both are fine.',
    ],
    slow: [
      'Most people are out by now. Not saying that to hurt you.',
      'Have you tried going the other way?',
      'I could give you a hint. I won\u2019t. But I could.',
    ],
    crouch: ['Crouching will not help. But I respect the commitment.'],
    torch: ['A torch. In a maze lit by the sun. Bold.'],
    out: [
      'Oh. You found it. I had a whole speech for later.',
      'Fine. Yes. That one is real. Well done, I suppose.',
      'Leaving already? We were just getting to know each other.',
    ],
  };

  // ------------------------------------------------ the panel: text drawn on a canvas, shown on a quad in the scene
  const cv = document.createElement('canvas'); cv.width = 1024; cv.height = 256;
  const c2 = cv.getContext('2d');
  const tTex = device.createTexture({ size: [1024, 256], format: 'rgba8unorm', usage: TU.TEXTURE_BINDING | TU.COPY_DST | TU.RENDER_ATTACHMENT });
  const tUB = new Float32Array(16), tUbo = device.createBuffer({ size: 64, usage: BU.UNIFORM | BU.COPY_DST });
  const tbl = device.createBindGroupLayout({ entries: [{ binding: 0, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: {} },
    { binding: 1, visibility: GPUShaderStage.FRAGMENT, texture: {} }, { binding: 2, visibility: GPUShaderStage.FRAGMENT, sampler: {} }] });
  const tbg = device.createBindGroup({ layout: tbl, entries: [{ binding: 0, resource: { buffer: tUbo } }, { binding: 1, resource: tTex.createView() },
    { binding: 2, resource: device.createSampler({ magFilter: 'linear', minFilter: 'linear' }) }] });
  const mText = mod(S_G + /*wgsl*/`
struct T { c: vec4f, r: vec4f, u: vec4f, k: vec4f };   // centre and alpha, half width along r, half height along u
@group(1) @binding(0) var<uniform> t: T;
@group(1) @binding(1) var tT: texture_2d<f32>;
@group(1) @binding(2) var sT: sampler;
struct O { @builtin(position) cp: vec4f, @location(0) uv: vec2f };
@vertex fn vs(@builtin(vertex_index) i: u32) -> O {
  let q = array(vec2f(-1., -1.), vec2f(1., -1.), vec2f(1., 1.), vec2f(-1., -1.), vec2f(1., 1.), vec2f(-1., 1.))[i];
  var o: O; o.cp = g.vp * vec4f(t.c.xyz + t.r.xyz * q.x + t.u.xyz * q.y, 1.); o.uv = vec2f(q.x * .5 + .5, .5 - q.y * .5); return o;
}
@fragment fn fs(i: O) -> @location(0) vec4f {
  let s = textureSample(tT, sT, i.uv);
  return vec4f(s.rgb * s.rgb * 2.2, s.a * t.c.w);   // (the canvas is sRGB; the scene is linear and tone-mapped later)
}
`);
  const pText = await device.createRenderPipelineAsync({ layout: device.createPipelineLayout({ bindGroupLayouts: [bgl, tbl] }),
    vertex: { module: mText, entryPoint: 'vs' },
    fragment: { module: mText, entryPoint: 'fs', targets: [{ format: COL, blend: { color: { srcFactor: 'src-alpha', dstFactor: 'one-minus-src-alpha' }, alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' } } }] },
    primitive: { topology: 'triangle-list', cullMode: 'none' },
    depthStencil: { format: DEPTH, depthWriteEnabled: false, depthCompare: 'always' } });

  function paint(text) {
    c2.clearRect(0, 0, 1024, 256);
    c2.fillStyle = 'rgba(8,18,17,0.95)'; c2.strokeStyle = 'rgba(127,224,214,0.9)'; c2.lineWidth = 4;
    c2.beginPath(); c2.roundRect(6, 6, 1012, 244, 22); c2.fill(); c2.stroke();
    c2.fillStyle = '#7fe0d6'; c2.font = 'italic 32px Georgia, serif'; c2.textAlign = 'left'; c2.fillText('the maze says', 36, 52);
    c2.fillStyle = '#eef6f4'; c2.textAlign = 'center';
    for (let size = 46; size >= 28; size -= 3) { // wrap into at most three lines, smaller if it has to
      c2.font = `${size}px Georgia, serif`;
      const lines = []; let line = '';
      for (const w of text.split(' ')) { const tr = line ? line + ' ' + w : w; if (c2.measureText(tr).width > 920 && line) { lines.push(line); line = w; } else line = tr; }
      lines.push(line);
      if (lines.length <= 3 || size <= 28) { const y0 = 160 - (lines.length - 1) * size * 0.6; lines.slice(0, 3).forEach((l, k) => c2.fillText(l, 512, y0 + k * size * 1.2)); break; }
    }
    Q.copyExternalImageToTexture({ source: cv }, { texture: tTex }, [1024, 256]);
  }

  // the voice: every line recorded once (ElevenLabs, voice "Daniel"), in ../voice/NN.mp3 numbered in the order the lines
  // first appear in L above. Change or add a line and its recording has to be made again. Played through the page's
  // sound (main.js) so it works in VR; the browser's own speech, if any, is only the fallback.
  const VO = [...new Set(Object.values(L).flat())], vbuf = new Map();
  let vsrc = null;
  const load = (i) => { if (!vbuf.has(i)) vbuf.set(i, fetch(`voice/${String(i).padStart(2, '0')}.mp3`).then((r) => r.arrayBuffer()).then((b) => actx.decodeAudioData(b))); return vbuf.get(i); };
  async function voiceLine(text) {
    const i = VO.indexOf(text);
    try {
      if (i < 0 || !actx) throw 0;
      const b = await load(i);
      try { vsrc?.stop(); } catch {}
      const src = actx.createBufferSource(), gn = actx.createGain(); gn.gain.value = 1.1;
      src.buffer = b; src.connect(gn); gn.connect(actx.destination); src.start(); vsrc = src;
      if (vbuf.size < VO.length) VO.forEach((_, k) => load(k).catch(() => 0)); // the rest, quietly, for next time
    } catch { speak(text); }
  }
  let voice = null;
  const findVoice = () => { const v = speechSynthesis.getVoices().filter((v) => /^en/i.test(v.lang)); voice = v.find((x) => /Daniel|UK English Male|Male|Arthur|Fred/i.test(x.name)) || v[0] || null; };
  try { findVoice(); speechSynthesis.onvoiceschanged = findVoice; } catch {}
  const speak = (text) => { try { speechSynthesis.cancel(); const u = new SpeechSynthesisUtterance(text); if (voice) u.voice = voice; u.rate = 0.95; u.pitch = 0.75; u.volume = 0.9; speechSynthesis.speak(u); } catch {} };

  // ------------------------------------------------ saying something
  const cap = $('say');
  let shown = 0, alpha = 0, quiet = 0, panelOn = false;
  function say(key, force) {
    if (quiet > 0 && !(force && quiet < 6.5)) return false; // (even a forced line lets the last one be read first)
    const text = typeof key === 'string' && L[key] ? pick(L[key]) : key;
    quiet = 9; shown = 5 + text.length * 0.045;
    cap.textContent = text; body.classList.add('says');
    paint(text); voiceLine(text);
    // in VR: the panel 1.3 m ahead of where you are looking, a little below eye level, facing you
    const fx = sin(F.yaw), fz = -cos(F.yaw);
    tUB.set([F.x + fx * 1.3, F.y - 0.12, F.z + fz * 1.3, 0, cos(F.yaw) * 0.56, 0, sin(F.yaw) * 0.56, 0, 0, 0.14, 0, 0]);
    panelOn = true;
    return true;
  }

  // ------------------------------------------------ watching you
  const visits = new Map(), roomIn = new Map(), seenFake = new Set();
  let cellKey = '', room = null, bumps = 0, bumping = false, stillT = 0, played = 0, said = new Set(), lx = F.x, lz = F.z, started = false;
  const once = (k, key) => { if (said.has(k)) return; if (say(key)) said.add(k); };
  FX = {
    draw(r) {
      if (!xs || alpha <= 0.001) return;
      r.setPipeline(pText); r.setBindGroup(1, tbg); r.draw(6);
    },
    tick(dt) {
      quiet -= dt;
      if (shown > 0) { shown -= dt; if (shown <= 0) body.classList.remove('says'); }
      const a = shown > 0 ? min(1, alpha + dt * 3) : max(0, alpha - dt * 2);
      if (a !== alpha || panelOn) { alpha = a; tUB[3] = a; Q.writeBuffer(tUbo, 0, tUB); panelOn = false; }
      if (OUT.done) return;
      played += dt;
      if (!started && played > 1.5) { started = true; say('hello', true); }
      // where you are
      const [i, j] = cellOf(F.x, F.z), k = i + ',' + j;
      if (k !== cellKey) {
        cellKey = k; const n = (visits.get(k) || 0) + 1; visits.set(k, n);
        if (n === 4 && !said.has('again' + floor(played / 60))) { if (say('again')) said.add('again' + floor(played / 60)); }
        const r = MAZE.rooms.find(([a, b]) => i >= a && i <= a + 1 && j >= b && j <= b + 1) || null;
        if (r && r !== room) { const m = (roomIn.get(r) || 0) + 1; roomIn.set(r, m); if (m === 3) once('pool' + r, 'pool'); }
        room = r;
      }
      // the painted doorways
      for (const f of MAZE.fakes) {
        const dx = F.x - (X0 + (f.i + 0.5) * C + f.side[0] * C * 0.3), dz = F.z - (X0 + (f.j + 0.5) * C + f.side[1] * C * 0.3);
        const id = f.i + ',' + f.j;
        if (dx * dx + dz * dz < 1.3) {
          if (!seenFake.has(id)) { if (say(seenFake.size ? L.fake[(seenFake.size + 2) % L.fake.length] : L.fake[0], true)) seenFake.add(id); }
          else once('again-' + id + floor(played / 90), 'fakeAgain');
        }
      }
      // walking into walls: moving on purpose but going nowhere
      const moved = hypot(F.x - lx, F.z - lz) / max(dt, 1e-3), sp = hypot(F.vx, F.vz); lx = F.x; lz = F.z;
      const b = sp > 0.9 && moved < sp * 0.25;
      if (b && !bumping) { bumps++; if (bumps === 6) say('bump'); if (bumps === 18) say(L.bump[1]); }
      bumping = b;
      // standing about, taking a while, crouching, the torch
      stillT = sp < 0.1 ? stillT + dt : 0;
      if (stillT > 25) { stillT = -60; say('still'); }
      for (const [s, n] of [[150, 0], [300, 1], [480, 2]]) if (played > s) once('slow' + s, L.slow[n]);
      if (F.y < EYE - 0.45) once('crouch', 'crouch');
      if (torchOn) once('torch', 'torch');
    },
    out() { say('out', true); },
  };
}
