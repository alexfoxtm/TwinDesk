// TwinDesk — GPL-3.0, see LICENSE.
// One headless Chrome, synthetic canvas video and two relay-only peers on loopback.
// From repo root: node tools/netem/viewer-perf.cjs [viewer-revision]
'use strict';
const { execFileSync } = require('node:child_process');
const { readFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const cdp = require('../../shared/test/deck-browser/cdp.js');
const { Turn } = require('../../shared/turn.js');
const root = 'android/app/src/main/assets/web/';
const asset = file => readFileSync(root + file, 'utf8');
const viewer = process.argv[2] ? execFileSync('git', ['show', process.argv[2] + ':' + root + 'viewer.js'], { encoding: 'utf8' }) : asset('viewer.js');

async function measure(ice) {
  // The viewer ignores fingers during its initial 1.5 s palm rejection window.
  await new Promise(resolve => setTimeout(resolve, 1550));
  const pc = new RTCPeerConnection(ice);
  const canvas = document.createElement('canvas');
  canvas.width = 320;
  canvas.height = 180;
  const ctx = canvas.getContext('2d');
  const stream = canvas.captureStream(15);
  const track = stream.getVideoTracks()[0];
  const timer = setInterval(() => {
    ctx.fillStyle = ctx.fillStyle === '#ffffff' ? '#eeeeee' : '#ffffff';
    ctx.fillRect(0, 0, 320, 180);
  }, 67);
  let timeout;
  const frame = () => new Promise(requestAnimationFrame);
  try {
    pc.addTrack(track, stream);
    const first = new Promise((resolve, reject) => {
      timeout = setTimeout(() => reject(new Error('no current frame')), 8000);
      TD.videoState = (generation, session, playing) => { if (playing) resolve(); };
    });
    const queued = [];
    TD.send = raw => {
      const m = JSON.parse(raw);
      if (m.t === 'rtc.answer') {
        pc.setRemoteDescription({ type: 'answer', sdp: m.sdp }).then(() => {
          for (const c of queued) pc.addIceCandidate(c);
        });
      }
      if (m.t === 'rtc.ice') {
        if (pc.remoteDescription) pc.addIceCandidate(m.candidate);
        else queued.push(m.candidate);
      }
    };
    tdRecv({ t: 'opts', viewGestures: true, touch: 'direct', viewScale: 'fit' });
    const offer = await pc.createOffer();
    pc.onicecandidate = e => {
      if (!e.candidate) return;
      tdRecv({ t: 'rtc.offer', sdp: offer.sdp, session: 1, viewerGeneration: 1, ice });
      tdRecv({ t: 'rtc.ice', session: 1, candidate: e.candidate.toJSON() });
      pc.onicecandidate = null;
    };
    await pc.setLocalDescription(offer);
    await first;
    tdRecv({ t: 'screen.state', on: true, pointer: { x: 0.5, y: 0.5 } });
    await frame();
    const pointer = document.getElementById('pointer'), video = document.getElementById('video');
    const touch = (type, id, dx) => dispatchEvent(new PointerEvent(type, { pointerType: 'touch',
      pointerId: id, clientX: innerWidth / 2 + dx, clientY: innerHeight / 2 }));
    touch('pointerdown', 1, -50);
    touch('pointerdown', 2, 50);
    let aligned = 0;
    for (let i = 0; i < 20; i++) {
      touch('pointermove', 2, 80 + i * 4);
      await frame();
      const r = video.getBoundingClientRect();
      if (r.width <= innerWidth || pointer.hidden) throw new Error('pinch or pointer inactive');
      if (Math.abs(pointer.getBoundingClientRect().left - r.left - r.width / 2) < 0.1) aligned++;
    }
    return { width: innerWidth, height: innerHeight, aligned, steps: 20 };
  } finally {
    clearTimeout(timeout);
    clearInterval(timer);
    track.stop();
    pc.close();
    tdRecv({ t: 'stream.stop' });
  }
}

async function main() {
  const turn = new Turn({ port: 0, allocationsOnly: true });
  await turn.start();
  turn.port = turn.server.address().port;
  try {
    const browser = await cdp.launch({ profile: tmpdir() + '/tw-stream' });
    try {
      for (const [width, height] of [[390, 844], [1024, 768]]) {
        const { sessionId, targetId } = await cdp.newPage(browser.conn, 'about:blank');
        await browser.conn.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false }, sessionId);
        const body = asset('viewer.html').split('<body>')[1].split('<script')[0];
        const html = '<style>' + asset('viewer.css') + '</style>' + body;
        await cdp.evaluate(browser.conn, sessionId, `document.body.innerHTML = ${JSON.stringify(html)};
          window.TD = { ready() {}, playing() {} };
          ${asset('viewer-pointer.js')}
          ${viewer}`);
        const result = await cdp.evaluate(browser.conn, sessionId, `(${measure})(${JSON.stringify(turn.ice())})`);
        console.log(result);
        if (!process.argv[2] && result.aligned !== result.steps) throw new Error('pointer missed a pinch frame');
        await browser.conn.send('Target.closeTarget', { targetId });
      }
    } finally { await cdp.close(browser); }
  } finally { turn.stop(); }
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
