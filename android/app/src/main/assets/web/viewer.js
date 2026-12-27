// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The Mac's screen on the phone (like windows/monitor.js): answers the Mac's WebRTC offer and
// plays the picture (and its sound), and sends input back as in.* (normalized 0–1):
//   touch   touchpad (opts.touch 'pad', the default): slide = move the pointer (never clicks) ·
//           tap = left click ("Tap to click", on unless switched off) · hold = right click (the
//           right button stays down: a slide after it right-drags) ·
//           Android/Mac: two fingers scroll, pinch zooms, three fingers pan the view
//           a two-finger tap = right click, a three-finger tap = middle click (as on the Remote page)
//           non-Mac touchpad: pinch zooms without a detail tier; while zoomed, hold then slide to drag
//           direct ('direct'): tap = click · drag = drag · hold = right click, and a slide after
//           the hold right-drags (the button stays down until the lift)
//           (the Mac's pointer follows the finger, so it is a touch screen for the Mac)
//   mouse   and a hardware keyboard work as on a computer
//   stylus  a pen on the computer: where it points, with its pressure, tilt, eraser and side button
//           (opts.pen; off: a mouse). A stroke's samples go each in its own in.mm, paced as the pen
//           made them (Fast writing, opts.penFast: once per pointer event, in.mm `pts`), and the
//           stroke is drawn here at once (the ink preview, opts.ink) until the picture
//           shows the computer's own ink
//   soft keyboard: what is typed goes as the US keys that type it, and the rest as text (the app's
//           Keyboard button shows it)
// The app talks to it through window.TD (send, ready, …) and window.tdRecv(message).
// Written for WebView 72 and later (no ?., ??, Array.at): TwinDesk TV runs it on TVs whose WebView is old (android-tv/).
'use strict';

(() => {
  const video = document.getElementById('video');
  const audio = document.getElementById('audio');
  const overlay = document.getElementById('overlay');
  const pointerCue = document.getElementById('pointer-cue');
  const pointerEl = document.getElementById('pointer');
  const VP = window.ViewerPointer || null; // shared/viewer-pointer.js: the Mac's pointer in the view
  const kbd = document.getElementById('kbd');
  document.addEventListener('visibilitychange', () => { if (document.hidden) { hidePointerCue(); hideRemotePointer(); } });
  window.addEventListener('blur', hidePointerCue);
  window.addEventListener('resize', hidePointerCue);
  video.addEventListener('resize', hidePointerCue);
  for (const event of ['waiting', 'stalled', 'emptied', 'ended']) video.addEventListener(event, () => { hidePointerCue(); hideRemotePointer(); });
  // The app's language (I18n.kt through TD.tr): {name} parts filled from vars, English without the app.
  const t = (text, vars = {}) => (typeof TD.tr === 'function' ? TD.tr(text, JSON.stringify(vars))
    : text.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m)));
  const TD = window.TD;
  const lang = typeof TD.lang === 'function' ? TD.lang() : 'en';
  document.documentElement.lang = lang;
  document.documentElement.dir = lang === 'he' ? 'rtl' : 'ltr';
  let scopedInput = null; // stream.input from the iOS host bridge
  const send = (m) => {
    if (scopedInput && m.t.startsWith('in.')) {
      if (!scopedInput.on || scopedInput.session !== session || !videoOwner ||
          (!pc || pc.connectionState !== 'connected') || video.srcObject !== videoOwner.stream ||
          video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA || video.paused) return;
      m.session = session;
      m.inputEpoch = scopedInput.inputEpoch;
      if (videoOwner.offer) m._embeddedOffer = videoOwner.offer; // stripped by the iOS bridge
      if (m.t === 'in.mm') m.engaged = touches.size > 0 || (m.pen && m.pen.c === true);
    }
    TD.send(JSON.stringify(m));
  };
  // in.mm straight to the socket (WebHost's TD.move): no object or JSON per pointer event.
  const sendAt = (x, y) => {
    if (!scopedInput && typeof TD.move === 'function') TD.move(2, x, y, false);
    else send({ t: 'in.mm', x, y });
  };
  const B = { LEFT: 0, RIGHT: 1, MIDDLE: 2 };

  let pc = null;
  let session = null;
  let pending = null;
  let viewerGeneration = 0;
  let videoOwner = null;
  let frameProbe = 0;
  let frameAllowed = true;
  let name = t('the computer'); // the one we're connected to (opts)
  let streamAudio = false;
  let sound = true;
  let pacing = 'fast';
  let captureUnavailable = false;
  let routeError = '';
  let sharingUpdate = null;
  const captureUnavailableMessage = () => t('Screen capture is unavailable on {name}. Check the Mac’s lock and Screen Recording settings. Retrying…', { name });
  let touchMode = 'pad'; // 'pad' | 'direct' (opts.touch)
  let speed = 1; // the touchpad's pointer speed (opts.speed)
  let tapClick = true; // a quick tap left-clicks (opts.tap)
  // opts.tapMark (the iOS app): a deliberate tap's release says so (`tap`), never a drag's or a cancelled
  // touch's, so the app asks the Mac about the field under it (ios/TwinDesk/Core/TextFocus.swift).
  let markTaps = false;
  const tapUp = (x, y) => ({ t: 'in.mu', x, y, b: B.LEFT, ...(markTaps ? { tap: true } : {}) });
  let penOn = true; // a stylus is a pen (opts.pen); off: a mouse
  let penFast = false; // Fast writing (opts.penFast): a stroke's samples in one in.mm (pts); off: each its own, paced
  let realTouch = false; // the computer injects real touch (screen.state touch): Direct sends in.tc
  let zoom = 1, panX = 0, panY = 0;
  const PRESETS = ['fit', 'fill', 'actual'];
  let scalePreset = 'fit', scaleMode = 'fit';
  let viewGestures = false; // Mac controls, a desktop detail offer, or a non-Mac touchpad zoom.
  let macViewGestures = false;
  let touchpadZoom = false; // opts.touchpadZoom: local pinch on the phone touchpad, without a detail tier
  const localGestures = (touch = touchMode) => macViewGestures || !!detail || (touchpadZoom && touch === 'pad');
  let detail = null;
  let detailTimer = null;
  let detailRevision = 0;
  let detailHeight = 0;

  function cancelDetail() {
    clearTimeout(detailTimer);
    detailTimer = null;
    detailRevision++;
  }

  function readDetail(raw) {
    if (!raw || !Number.isInteger(raw.baseline) || raw.baseline < 1 ||
        !Number.isFinite(raw.fps) || raw.fps < 1 || raw.fps > 120 || !Array.isArray(raw.sizes)) return null;
    const sizes = raw.sizes.slice(0, 8).filter(size => size && Number.isInteger(size.width) &&
      Number.isInteger(size.height) && size.width > 0 && size.width <= 4096 &&
      size.height > raw.baseline && size.height <= 2160);
    if (!sizes.length) return null;
    return { baseline: raw.baseline, fps: raw.fps, sizes: sizes.sort((a, b) => a.height - b.height) };
  }

  function scheduleDetail() {
    cancelDetail();
    const owner = videoOwner, revision = detailRevision;
    if (!detail || !viewGestures || typeof TD.detail !== 'function' ||
        typeof TD.canDecodeVideo !== 'function' || !(owner && owner.playing) ||
        (scaleMode !== 'custom' && detailHeight === 0)) return;
    const current = () => revision === detailRevision && owner === videoOwner &&
      owner.pc === pc && owner.playing && frameAllowed && !document.hidden &&
      pc.connectionState === 'connected' && !touches.size;
    detailTimer = setTimeout(async () => {
      detailTimer = null;
      if (!current()) return;
      let height = 0;
      const r = fitRect();
      if (!r) return;
      const need = r.h * zoom * (window.devicePixelRatio || 1) / 1.04;
      if (scaleMode === 'custom' && zoom > 1 && need > detail.baseline) {
        if (!(owner.detailSizes && owner.detailSizes.length)) {
          let codec;
          try {
            const stats = await owner.pc.getStats();
            const inbound = [...stats.values()].find(stat =>
              stat.type === 'inbound-rtp' && (stat.kind === 'video' || stat.mediaType === 'video'));
            const descriptor = inbound && stats.get(inbound.codecId);
            codec = descriptor && descriptor.mimeType;
          } catch { return; }
          if (!current() || typeof codec !== 'string') return;
          owner.detailSizes = detail.sizes.filter(size =>
            TD.canDecodeVideo(codec, size.width, size.height, detail.fps));
        }
        const supported = owner.detailSizes;
        const match = supported.find(size => size.height >= need) || supported[supported.length - 1];
        height = match ? match.height : 0;
      }
      if (!current() || height === detailHeight) return;
      detailHeight = height;
      TD.detail(owner.generation, owner.session, height);
    }, 400);
  }

  function fitRect() {
    const vw = video.videoWidth, vh = video.videoHeight;
    const W = window.innerWidth, H = window.innerHeight;
    if (!vw || !vh || W <= 0 || H <= 0) return null;
    const k = Math.min(W / vw, H / vh);
    return { x: (W - vw * k) / 2, y: (H - vh * k) / 2, w: vw * k, h: vh * k };
  }
  function presetZoom(mode, r) {
    if (!r) return 1;
    if (mode === 'fill') return Math.max(window.innerWidth / r.w, window.innerHeight / r.h);
    if (mode === 'actual') return video.videoWidth / (r.w * (window.devicePixelRatio || 1));
    return 1;
  }

  function reportScale(mode) {
    if (scaleMode === mode) return;
    scaleMode = mode;
    if (macViewGestures && typeof TD.event === 'function') TD.event('viewer.scale.' + mode);
  }

  function selectScale(mode) {
    if (!viewGestures || !PRESETS.includes(mode)) return;
    cancelInput();
    scalePreset = mode;
    reportScale(mode);
    panX = panY = 0;
    applyViewport();
    scheduleDetail();
  }

  function updateTouch(nextRealTouch, nextTouchMode) {
    const wasDirect = real();
    if (nextTouchMode !== touchMode) cancelInput();
    realTouch = nextRealTouch;
    touchMode = nextTouchMode;
    if (macViewGestures || !detail || wasDirect || !real() || zoom === 1) return;
    cancelInput();
    zoom = 1;
    panX = panY = 0;
    applyViewport();
    scheduleDetail();
  }

  function updateSharingOverlay(on) {
    if (!pc) setOverlay(on ? t('Waiting for {name}…', { name })
      : viewGestures ? t('{name} isn’t sharing its screen', { name })
      : t('{name} isn’t sharing its screen. Start it with the button below.', { name }));
  }

  function applyViewport(gestureRect) {
    const r = gestureRect || fitRect();
    if (scaleMode !== 'custom') zoom = presetZoom(scaleMode, r);
    const dx = r ? Math.max(0, (r.w * zoom - window.innerWidth) / 2) : 0;
    const dy = r ? Math.max(0, (r.h * zoom - window.innerHeight) / 2) : 0;
    panX = Math.max(-dx, Math.min(dx, panX));
    panY = Math.max(-dy, Math.min(dy, panY));
    video.style.transform = `translate(${panX}px, ${panY}px) scale(${zoom})`;
    // Pinch and pan already run in the display callback. Move the pointer with
    // the picture, without waiting another refresh or measuring it again.
    if (remotePointer) {
      if (gestureRect) paintRemotePointer(r);
      else scheduleRemotePointer();
    }
  }
  window.addEventListener('resize', () => { if (viewGestures) cancelViewTouch(); else hidePointerCue(); applyViewport(); scheduleDetail(); });

  function setOverlay(t) {
    if (sharingUpdate && sharingUpdate.t === 'stream.stop') {
      captureUnavailable = sharingUpdate.reason === 'capture-unavailable';
      if (captureUnavailable) t = captureUnavailableMessage();
    }
    if (sharingUpdate && sharingUpdate.t === 'screen.state' && captureUnavailable) return;
    const message = routeError || t || '';
    overlay.textContent = message;
    overlay.classList.toggle('hidden', !message);
  }

  // steady: no hints, and the answer leaves out the playout-delay extension, so the computer's
  // "show it now" on every frame never arrives: WebRTC's own pacing, as a web browser plays it.
  function pace(r) {
    const fast = pacing === 'fast';
    if ('jitterBufferTarget' in r) r.jitterBufferTarget = fast ? 0 : pacing === 'steady' ? null : 16;
    if ('playoutDelayHint' in r) r.playoutDelayHint = fast ? 0 : null;
  }
  const steadySdp = (sdp) => (pacing === 'steady' ? sdp.replace(/^a=extmap:[^\r\n]*\/playout-delay\r?\n/gm, '') : sdp);

  let doctorTimer = null, doctorRevision = 0;
  let doctorLast = null;

  function stopDoctor() {
    clearTimeout(doctorTimer);
    doctorTimer = null;
    doctorLast = null;
    doctorRevision++;
  }

  function netemPath(report, inbound, expectedTurn) {
    const transport = report.get(inbound.transportId);
    const nominated = [...report.values()].filter(row =>
      row.type === 'candidate-pair' && row.nominated && row.state === 'succeeded' &&
      inbound.transportId && row.transportId === inbound.transportId);
    const pair = transport && transport.selectedCandidatePairId ? report.get(transport.selectedCandidatePairId)
      : nominated.length === 1 ? nominated[0] : null;
    if (!pair || pair.state !== 'succeeded') return 'unverified';
    const local = report.get(pair.localCandidateId), remote = report.get(pair.remoteCandidateId);
    if (!local || !local.candidateType || !remote || !remote.candidateType) return 'unverified';
    if (local.candidateType !== 'relay') return 'bypass';
    if (!expectedTurn || !local.url) return 'unverified';
    if (local.url !== expectedTurn && local.url !== expectedTurn.split('?')[0]) return 'bypass';
    return local.relayProtocol === 'tcp' && remote.candidateType === 'relay' ? 'proxy-turn-tcp' : 'unverified';
  }

  function reportsNetem(owner) {
    return owner && owner.netem && typeof TD.netemSample === 'function';
  }

  function scheduleDoctor(owner = videoOwner) {
    if (doctorTimer !== null || (typeof TD.videoMetrics !== 'function' && !reportsNetem(owner)) || !(owner && owner.playing) ||
        document.hidden || !frameAllowed) return;
    const revision = doctorRevision;
    const current = () => revision === doctorRevision && owner === videoOwner && owner.pc === pc &&
      owner.playing && frameAllowed && !document.hidden && video.srcObject === owner.stream &&
      pc.connectionState === 'connected';
    doctorTimer = setTimeout(async () => {
      doctorTimer = null;
      if (!current()) return;
      doctorTimer = -1; // Do not overlap getStats calls for this owner.
      try {
        const report = await owner.pc.getStats();
        if (!current()) return;
        const inbound = [...report.values()].find(stat =>
          stat.type === 'inbound-rtp' && (stat.kind === 'video' || stat.mediaType === 'video'));
        if (inbound) {
          const last = doctorLast;
          const elapsed = last && inbound.id === last.id ? inbound.timestamp - last.timestamp : 0;
          const rate = (key, factor) => elapsed >= 250 && elapsed <= 10000 &&
            Number.isFinite(inbound[key]) && Number.isFinite(last[key]) && inbound[key] >= last[key]
            ? Math.round((inbound[key] - last[key]) * factor / elapsed) : -1;
          const dropped = Number.isSafeInteger(inbound.framesDropped) && inbound.framesDropped >= 0
            ? inbound.framesDropped : -1;
          const fps = rate('framesDecoded', 1000), kbps = rate('bytesReceived', 8);
          if (typeof TD.videoMetrics === 'function') TD.videoMetrics(owner.generation, owner.session, video.videoWidth, video.videoHeight, fps, kbps, dropped);
          if (reportsNetem(owner)) TD.netemSample(owner.generation, owner.session, false, fps, kbps,
            netemPath(report, inbound, owner.expectedTurn));
          doctorLast = inbound;
        }
      } catch { /* Statistics can be unavailable while the receiver changes tracks. */ }
      finally {
        if (revision === doctorRevision && doctorTimer === -1) doctorTimer = null;
      }
      if (current()) scheduleDoctor(owner);
    }, 2000);
  }

  function reportVideo(playing, owner = videoOwner) {
    if (!playing) { frameProbe++; cancelDetail(); hidePointerCue(); stopDoctor(); if (owner) owner.playing = false; }
    else if (!frameAllowed) return;
    if (owner && owner === videoOwner && owner.pc === pc && video.srcObject === owner.stream &&
        (!playing || owner.pc.connectionState === 'connected') &&
        (typeof TD.videoState === 'function' || reportsNetem(owner)) &&
        Number.isInteger(owner.generation) && owner.generation > 0 && Number.isInteger(owner.session)) {
      owner.playing = playing;
      if (typeof TD.videoState === 'function') TD.videoState(owner.generation, owner.session, playing, video.videoWidth, video.videoHeight);
      if (playing) scheduleDetail();
      if (playing) scheduleDoctor(owner);
    }
  }

  function requireCurrentFrame(owner = videoOwner) {
    if (typeof TD.videoState !== 'function' && !reportsNetem(owner)) return;
    if (!frameAllowed || !owner || owner !== videoOwner || owner.pc !== pc || video.srcObject !== owner.stream) return;
    const probe = ++frameProbe;
    const current = () => probe === frameProbe && owner === videoOwner && owner.pc === pc && video.srcObject === owner.stream;
    if (typeof video.requestVideoFrameCallback === 'function') {
      video.requestVideoFrameCallback(() => {
        if (!current()) return;
        reportVideo(true, owner);
        if (owner.playing && reportsNetem(owner) && !owner.presented && frameAllowed &&
            owner.pc.connectionState === 'connected' && !document.hidden) {
          owner.presented = true;
          TD.netemSample(owner.generation, owner.session, true, -1, -1, 'unverified');
        }
      });
    } else {
      const started = video.currentTime;
      let left = 60;
      const check = () => {
        if (!current()) return;
        if (video.currentTime > started && video.videoWidth > 0 && video.videoHeight > 0) reportVideo(true, owner);
        else if (--left > 0) requestAnimationFrame(check);
      };
      requestAnimationFrame(check);
    }
  }

  function closePc() {
    reportVideo(false);
    videoOwner = null;
    if (!macViewGestures && (detail || (touchpadZoom && touchMode === 'pad'))) {
      cancelInput();
      reportScale('fit');
      panX = panY = 0;
      applyViewport();
    }
    detail = null;
    detailHeight = 0;
    viewGestures = macViewGestures;
    if (pc) pc.close();
    pc = null;
    session = null;
    pending = null;
    video.srcObject = null;
    audio.srcObject = null;
    hidePointerCue();
    hideRemotePointer();
  }

  function applyAudio() {
    audio.muted = !sound || !streamAudio;
    if (audio.srcObject && !audio.muted) audio.play().catch(() => {});
  }

  async function onOffer(msg) {
    if (viewGestures || scopedInput) cancelInput();
    closePc();
    captureUnavailable = false;
    // On a USB cable the computer sends its relay (msg.ice): the picture goes through adb.
    const netem = typeof TD.netemSample === 'function' && typeof msg._netemTurn === 'string';
    const scopedRelay = netem && msg.ice && msg.ice.netem === true && msg.ice.iceTransportPolicy === 'relay' &&
      Array.isArray(msg.ice.iceServers) &&
      msg.ice.iceServers.find(server => server && server.urls === 'turn:127.0.0.1:43200?transport=tcp');
    const expectedTurn = scopedRelay ? msg._netemTurn : null;
    const ice = expectedTurn ? { iceTransportPolicy: 'relay', iceServers: [{ ...scopedRelay, urls: expectedTurn }] }
      : msg.ice || { iceServers: [] };
    const generation = msg.viewerGeneration || 0;
    const note = (kind) => {
      if (netem && typeof TD.netemStage === 'function') TD.netemStage(generation, msg.session, kind, !!expectedTurn);
    };
    note(0);
    const my = (pc = new RTCPeerConnection(ice));
    session = msg.session;
    detail = readDetail(msg.detail);
    viewGestures = localGestures();
    viewerGeneration = generation;
    frameAllowed = true;
    const queue = (pending = []);
    setOverlay(t('Connecting to {name}…', { name }));
    my.ontrack = (e) => {
      if (my !== pc) return;
      if (e.track.kind === 'audio') {
        if ('jitterBufferTarget' in e.receiver) e.receiver.jitterBufferTarget = 0;
        audio.srcObject = new MediaStream([e.track]);
        applyAudio();
        return;
      }
      hidePointerCue();
      note(5);
      pace(e.receiver);
      const stream = new MediaStream([e.track]);
      videoOwner = { pc: my, stream, generation: viewerGeneration, session: msg.session, offer: msg._embeddedOffer, netem, expectedTurn };
      video.srcObject = stream;
      video.play().catch(() => {});
    };
    let notedRelay = false;
    my.onicecandidate = (e) => {
      if (!e.candidate || my !== pc) return;
      if (netem && !notedRelay && e.candidate.type === 'relay') { notedRelay = true; note(1); }
      send({ t: 'rtc.ice', session: msg.session, _embeddedOffer: msg._embeddedOffer, candidate: e.candidate.toJSON() });
    };
    my.onconnectionstatechange = () => {
      if (my !== pc) return;
      if (my.connectionState !== 'connected') hidePointerCue();
      const connection = my.connectionState;
      if (connection === 'connected') { note(2); requireCurrentFrame(); }
      else if (connection === 'failed') { note(3); reportVideo(false); setOverlay(t('Reconnecting…')); }
      else if (connection === 'disconnected') { reportVideo(false); setOverlay(t('The video connection was interrupted…')); }
    };
    try {
      await my.setRemoteDescription({ type: 'offer', sdp: steadySdp(msg.sdp) });
      if (my !== pc) return;
      // As in the Mac viewer, send the answer before draining trickled ICE.
      // Keep arrivals in this offer's FIFO until the drain completes.
      const answer = await my.createAnswer();
      if (my !== pc) return;
      await my.setLocalDescription(answer);
      if (my !== pc) return;
      send({ t: 'rtc.answer', session: msg.session, _embeddedOffer: msg._embeddedOffer, sdp: my.localDescription.sdp });
      for (const c of queue) {
        if (my !== pc) return;
        await my.addIceCandidate(c).catch(() => {});
      }
      if (my === pc) pending = null;
    } catch (err) {
      if (my === pc) { pending = null; note(4); }
      const error = netem ? 'WebRTC setup failed' : err.message;
      console.log(`viewer offer failed: ${error}`);
      if (my === pc) setOverlay(t('Couldn’t start the video: {error}', { error }));
    }
  }

  video.addEventListener('playing', () => {
    captureUnavailable = false;
    setOverlay('');
    applyViewport();
    TD.playing(video.videoWidth, video.videoHeight);
    requireCurrentFrame();
    scheduleRemotePointer();
  });
  for (const event of ['waiting', 'stalled', 'emptied', 'ended']) video.addEventListener(event, () => {
    reportVideo(false);
    if (event === 'waiting' || event === 'stalled') requireCurrentFrame();
  });
  let videoAspect = 0;
  video.addEventListener('resize', () => {
    const aspect = video.videoHeight ? video.videoWidth / video.videoHeight : 0;
    const nextZoom = scaleMode === 'custom' ? zoom : presetZoom(scaleMode, fitRect());
    if (viewGestures && videoAspect && (Math.abs(aspect - videoAspect) > 0.001 || nextZoom !== zoom)) cancelInput();
    videoAspect = aspect;
    applyViewport(); TD.playing(video.videoWidth, video.videoHeight);
    requireCurrentFrame();
  });

  function receive(msg) {
    if (msg.t !== 'rtc.ice') console.log(`viewer <- ${msg.t}${msg.session != null ? ` #${msg.session}` : ''}`);
    switch (msg.t) {
      case 'viewer.probe':
        if (pc && msg.session === session && Number.isInteger(msg.viewerGeneration) && msg.viewerGeneration > viewerGeneration) {
          reportVideo(false);
          viewerGeneration = msg.viewerGeneration;
          if (videoOwner) videoOwner = { ...videoOwner, generation: viewerGeneration };
          frameAllowed = msg.accept === true;
          if (frameAllowed) requireCurrentFrame();
        }
        break;
      case 'stream.info': // its name is the display shared, not the computer
        streamAudio = msg.audio === true;
        applyAudio();
        if (!pc && !captureUnavailable) setOverlay(t('Waiting for {name}…', { name }));
        break;
      case 'rtc.offer':
        routeError = '';
        setOverlay(t('Waiting for {name}…', { name }));
        onOffer(msg); break;
      case 'rtc.ice':
        if (!pc || msg.session !== session || !msg.candidate) break;
        if (pending) pending.push(msg.candidate);
        else pc.addIceCandidate(msg.candidate).catch(() => {});
        break;
      case 'stream.stop':
        routeError = '';
        if (viewGestures || scopedInput) cancelInput();
        closePc();
        setOverlay(t('{name} isn’t sharing its screen', { name }));
        break;
      case 'viewer.unavailable':
        routeError = typeof msg.reason === 'string' ? msg.reason : '';
        setOverlay(routeError);
        break;
      case 'viewer.input':
        inputAllowsCue = msg.on === true;
        if (!inputAllowsCue) hidePointerCue();
        break;
      case 'stream.input':
        if (Object.prototype.hasOwnProperty.call(msg, 'inputEpoch')) {
          if ((!scopedInput || scopedInput.inputEpoch !== msg.inputEpoch)) cancelInput();
          scopedInput = msg;
        } else if (scopedInput) {
          cancelInput();
          scopedInput = null;
        }
        inputAllowsCue = msg.on === true;
        if (!inputAllowsCue) hidePointerCue();
        break;
      case 'screen.state':
        // A pointer-only update (mac/pointer-feed.js) is the overlay and nothing else: it must not
        // reset the sharing state below. A full state may carry one too; without it the overlay stays
        // as it was (stream.stop, on: false and a lost picture clear it).
        const hasPointer = Object.prototype.hasOwnProperty.call(msg, 'pointer');
        if (hasPointer) {
          remotePointer = VP ? VP.read(msg.pointer) : null;
          scheduleRemotePointer();
        }
        if (msg.on === false) hideRemotePointer();
        if (hasPointer && msg.on === undefined && msg.touch === undefined) break;
        updateTouch('touch' in msg ? msg.touch === true : realTouch, touchMode);
        shareAllowsCue = msg.on === true && !msg.spaceHold;
        if (!shareAllowsCue) hidePointerCue();
        if (msg.on === false) reportVideo(false);
        updateSharingOverlay(msg.on);
        scheduleRemotePointer(); // a full state can make an early pointer drawable
        break;
      case 'viewer.scale':
        selectScale(msg.mode);
        break;
      case 'opts': {
        inputAllowsCue = scopedInput ? scopedInput.on === true : msg.inputOn === true;
        if (!inputAllowsCue) hidePointerCue();
        macViewGestures = msg.viewGestures === true;
        const nextTouch = msg.touch === 'direct' ? 'direct' : 'pad';
        touchpadZoom = msg.touchpadZoom === true;
        const gestures = localGestures(nextTouch);
        if (viewGestures !== gestures) {
          cancelInput();
          viewGestures = gestures;
          scalePreset = 'fit';
          reportScale('fit');
          panX = panY = 0;
          applyViewport();
        }
        if (macViewGestures && msg.viewScale !== scalePreset) selectScale(msg.viewScale);
        if (msg.name) name = msg.name;
        sound = msg.sound !== false;
        pacing = ['smooth', 'steady'].includes(msg.pacing) ? msg.pacing : 'fast';
        updateTouch(realTouch, nextTouch);
        if (Number(msg.speed) > 0) speed = Number(msg.speed);
        tapClick = msg.tap === true;
        markTaps = msg.tapMark === true;
        if (msg.pen === false && penOn) penLeave(); // switched off while it is near
        penOn = msg.pen !== false;
        penFast = msg.penFast === true;
        penPace.flush();
        ink.set(msg.ink !== false);
        document.body.classList.toggle('pad', touchMode === 'pad');
        applyAudio();
        if (pc) for (const r of pc.getReceivers()) if (r.track.kind === 'video') pace(r);
        break;
      }
      case 'keyboard':
        if (msg.on) { kbd.value = ''; sent = ''; kbd.focus(); } else kbd.blur();
        break;
      default: break;
    }
  }

  window.tdRecv = (msg) => {
    if (msg.t !== 'screen.state' && msg.t !== 'stream.stop') return receive(msg);
    if (msg.t === 'screen.state' && msg.on === false) captureUnavailable = false;
    // The overlay uses the stop reason while the normal sharing update runs.
    sharingUpdate = msg;
    try {
      return receive(msg);
    } finally {
      sharingUpdate = null;
    }
  };

  // ---- input ----

  function drawn(r = fitRect()) {
    if (!r) return null;
    const W = window.innerWidth, H = window.innerHeight;
    return { x: (W - r.w * zoom) / 2 + panX, y: (H - r.h * zoom) / 2 + panY, w: r.w * zoom, h: r.h * zoom };
  }
  function norm(cx, cy, clamp) {
    const r = drawn();
    if (!r) return null;
    let x = (cx - r.x) / r.w, y = (cy - r.y) / r.h;
    if (!clamp && (x < 0 || x > 1 || y < 0 || y > 1)) return null;
    x = Math.min(1, Math.max(0, x));
    y = Math.min(1, Math.max(0, y));
    return { x, y };
  }

  // Mac view: one finger controls, two scroll or pinch, three pan locally.
  // Other viewers retain two-finger scrolling.
  const touches = new Map(); // pointerId -> {x, y}
  let one = null; // {start, at, moved, dragging, timer, right}
  let two = null; // {x, y} average of the two fingers
  const SLOP = 10;
  let gesture = null;
  // Let go of what one finger holds: a drag's left button, or the right press a hold left down.
  // A hold that then slides is a right-drag, so its right button stays down until the lift.
  function releaseOne() {
    if (!one) return;
    clearTimeout(one.timer);
    const at = touchMode === 'pad' ? cur : one.p;
    if (one.right) send({ t: 'in.mu', x: at.x, y: at.y, b: B.RIGHT });
    if (one.dragging) send({ t: 'in.mu', x: at.x, y: at.y, b: B.LEFT });
  }
  // A two- or three-finger tap clicks as the Remote page's touchpad does (two fingers: right,
  // three: middle). It is a tap only while every finger stays near where it came down and all
  // lift within MULTI_TAP_MS; a scroll, pinch or pan is not one.
  const MULTI_TAP_MS = 350;
  let multi = null; // {t0, n, moved, starts: Map(pointerId -> {x, y})}
  function multiDown(e) {
    if (touches.size === 1) { multi = null; return; } // a single finger keeps its own tap
    if (touches.size === 2) {
      multi = { t0: performance.now(), n: 2, moved: false, starts: new Map() };
      for (const [id, at] of touches) multi.starts.set(id, { x: at.x, y: at.y });
      return;
    }
    if (!multi) return;
    multi.n = Math.max(multi.n, touches.size);
    multi.starts.set(e.pointerId, { x: e.clientX, y: e.clientY });
  }
  function multiMove(e) {
    if (!multi) return;
    const start = multi.starts.get(e.pointerId);
    if (start && Math.hypot(e.clientX - start.x, e.clientY - start.y) > SLOP) multi.moved = true;
  }
  function multiUp(e) {
    if (!multi || !multi.starts.delete(e.pointerId) || multi.starts.size) return;
    const tap = !multi.moved && performance.now() - multi.t0 < MULTI_TAP_MS;
    const b = multi.n >= 3 ? B.MIDDLE : B.RIGHT;
    multi = null;
    if (!tap) return;
    const p = touchMode === 'pad' ? cur : norm(e.clientX, e.clientY, true);
    if (!p) return;
    send({ t: 'in.md', x: p.x, y: p.y, b });
    send({ t: 'in.mu', x: p.x, y: p.y, b });
  }
  function cancelFinger() {
    hidePointerCue();
    releaseOne();
    one = null; two = null;
  }
  function cancelViewTouch() { cancelFinger(); gesture = null; touches.clear(); multi = null; }
  function fingerGeometry(ids) {
    const p = ids.map((id) => touches.get(id));
    if (p.some((v) => !v)) return null;
    return { x: p.reduce((n, v) => n + v.x, 0) / p.length,
      y: p.reduce((n, v) => n + v.y, 0) / p.length,
      span: Math.hypot(p[0].x - p[1].x, p[0].y - p[1].y) };
  }
  function beginGesture() {
    cancelFinger();
    if (touches.size >= 4) { if (gesture) gesture.frozen = true; return; }
    if (gesture && gesture.frozen) return;
    if (gesture && gesture.latched) {
      if (gesture.ids.length !== 2 || touches.size !== 3 || performance.now() - gesture.started >= 150) return;
      zoom = gesture.zoom; panX = gesture.panX; panY = gesture.panY; reportScale(gesture.scale); applyViewport();
    }
    const ids = [...touches.keys()];
    const at = fingerGeometry(ids);
    gesture = { ids, at, last: at, zoom, panX, panY, scale: scaleMode, started: performance.now(), latched: false, frozen: false, mode: null, queued: false };
  }
  function moveGesture(e) {
    const g = gesture;
    if (g.frozen || !g.ids.includes(e.pointerId)) return;
    // A frame contains both fingers' moves; classifying the first event alone
    // makes parallel scrolling look like a pinch.
    if (g.queued) return;
    g.queued = true;
    requestAnimationFrame(() => { g.queued = false; if (gesture === g) updateGesture(); });
  }
  function updateGesture(ending = false) {
    const g = gesture;
    if (!g || g.frozen) return;
    const at = fingerGeometry(g.ids);
    if (!at) { g.frozen = true; return; }
    if (!g.latched) {
      if (Math.hypot(at.x - g.at.x, at.y - g.at.y) <= SLOP &&
          (g.ids.length !== 2 || Math.abs(at.span - g.at.span) <= SLOP)) return;
      g.latched = true;
      if (multi) multi.moved = true; // a pinch, scroll or pan is not a tap
      g.mode = g.ids.length === 3 ? 'pan' :
        Math.abs(at.span - g.at.span) > Math.hypot(at.x - g.at.x, at.y - g.at.y) * 1.5 ? 'pinch' : 'scroll';
    }
    if (g.mode === 'scroll') {
      // Let a slightly staggered third finger turn the gesture into a local
      // pan before committing any remote scroll. A lift settles two fingers.
      const wait = 150 - (performance.now() - g.started);
      if (!ending && wait > 0) {
        if (!g.scrollTimer) g.scrollTimer = setTimeout(() => {
          g.scrollTimer = null;
          if (gesture === g) updateGesture();
        }, wait);
        return;
      }
      const dx = (g.last.x - at.x) * 2, dy = (g.last.y - at.y) * 2;
      if (Math.abs(dx) + Math.abs(dy) >= 1) {
        const target = scopedInput ? (touchMode === 'pad' ? cur : norm(at.x, at.y, true)) : null;
        send({ t: 'in.wh', dx, dy, ...target });
        g.last = at;
      }
      return;
    }
    const r = fitRect();
    if (!r) return;
    if (g.mode === 'pan') {
      panX = g.panX + at.x - g.at.x;
      panY = g.panY + at.y - g.at.y;
      applyViewport(r);
      return;
    }
    const preset = presetZoom(scalePreset, r);
    const min = Math.min(1, preset, g.zoom);
    const max = Math.max(4, preset, g.zoom);
    const next = Math.max(min, Math.min(max, g.at.span > 0 ? g.zoom * at.span / g.at.span : g.zoom));
    reportScale('custom');
    zoom = Math.abs(next - 1) < 0.05 ? 1 : next;
    panX = at.x - window.innerWidth / 2 - (g.at.x - window.innerWidth / 2 - g.panX) * zoom / g.zoom;
    panY = at.y - window.innerHeight / 2 - (g.at.y - window.innerHeight / 2 - g.panY) * zoom / g.zoom;
    applyViewport(r);
  }
  function followCursor() {
    if (!viewGestures) return;
    const r = drawn();
    if (!r || (r.w <= window.innerWidth && r.h <= window.innerHeight)) return;
    const x = r.x + cur.x * r.w, y = r.y + cur.y * r.h;
    const margin = 32;
    if (x < margin) panX += margin - x;
    else if (x > window.innerWidth - margin) panX += window.innerWidth - margin - x;
    if (y < margin) panY += margin - y;
    else if (y > window.innerHeight - margin) panY += window.innerHeight - margin - y;
    applyViewport();
  }

  // Real touch (Direct, the computer takes in.tc): every finger as a finger on its touch screen, so
  // a swipe scrolls, a pinch zooms, as the computer's own touch screen does. Moves go once a frame.
  const slots = new Map(); // pointerId -> {id 0–9, x, y}
  let tcQueued = false;
  function tcSend() {
    tcQueued = false;
    send({ t: 'in.tc', p: [...slots.values()].map((s) => [s.id, s.x, s.y]) });
  }
  function tcDown(e) {
    if (slots.size >= 10) return;
    const p = norm(e.clientX, e.clientY, false);
    if (!p) return;
    let id = 0;
    while ([...slots.values()].some((s) => s.id === id)) id++;
    slots.set(e.pointerId, { id, ...p });
    tcSend();
  }
  function tcMove(e) {
    const s = slots.get(e.pointerId);
    if (!s) return;
    const p = norm(e.clientX, e.clientY, true);
    if (!p) return;
    s.x = p.x; s.y = p.y;
    if (!tcQueued) { tcQueued = true; requestAnimationFrame(tcSend); }
  }
  function tcUp(e) {
    if (!slots.delete(e.pointerId)) return;
    tcSend();
  }
  const real = () => realTouch && touchMode === 'direct';

  function fingerDown(e) {
    cancelDetail();
    if (penNear || performance.now() - Math.max(penAway, penAt) < PALM_MS) return; // the hand holding the pen
    // The iOS app (tapMark): a new touch drops the Mac's answer for an earlier tap now, as a touch tap's press
    // and release are sent only at the lift (ios/TwinDesk/Core/TextFocus.swift).
    if (markTaps && typeof TD.event === 'function') TD.event('viewer.touch');
    if (real()) return tcDown(e);
    touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
    multiDown(e);
    if (viewGestures && (touches.size > 1 || gesture)) { beginGesture(); return; }
    if (touchMode === 'pad') return padDown(e);
    if (touches.size === 1) {
      const p = norm(e.clientX, e.clientY, false);
      if (!p) return;
      one = { sx: e.clientX, sy: e.clientY, p, moved: false, dragging: false, right: false };
      sendAt(p.x, p.y);
      one.timer = setTimeout(() => { // held still: a right press, kept down for a right-drag
        if (!one || one.moved) return;
        one.right = true;
        send({ t: 'in.md', x: one.p.x, y: one.p.y, b: B.RIGHT });
        TD.haptic();
      }, 550);
    } else if (touches.size === 2) {
      if (one) {
        releaseOne();
        one = null;
      }
      const [a, b] = [...touches.values()];
      two = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    }
  }

  function fingerMove(e) {
    if (slots.size) return tcMove(e);
    if (!touches.has(e.pointerId)) return;
    touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
    multiMove(e);
    if (viewGestures && gesture) return moveGesture(e);
    if (two && touches.size >= 2) {
      const [a, b] = [...touches.values()];
      const c = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      const dx = (two.x - c.x) * 2, dy = (two.y - c.y) * 2;
      if (Math.abs(dx) + Math.abs(dy) >= 1) {
        if (multi) multi.moved = true; // it scrolled: not a tap
        const at = scopedInput ? (touchMode === 'pad' ? cur : norm(c.x, c.y, true)) : null;
        send({ t: 'in.wh', dx, dy, ...at });
        two = c;
      }
      return;
    }
    if (!one) return;
    if (touchMode === 'pad') return padMove(e);
    const p = norm(e.clientX, e.clientY, true);
    if (!p) return;
    if (!one.moved && Math.hypot(e.clientX - one.sx, e.clientY - one.sy) > SLOP) {
      one.moved = true;
      clearTimeout(one.timer);
      if (!one.right) {
        one.dragging = true;
        send({ t: 'in.md', x: one.p.x, y: one.p.y, b: B.LEFT });
      }
    }
    one.p = p;
    if (one.moved) sendAt(p.x, p.y);
  }

  function fingerUp(e) {
    if (slots.has(e.pointerId)) return tcUp(e);
    if (viewGestures && gesture) updateGesture(true);
    touches.delete(e.pointerId);
    multiUp(e);
    if (viewGestures && gesture) {
      if (gesture.ids.includes(e.pointerId)) gesture.frozen = true;
      if (!touches.size) { gesture = null; scheduleDetail(); }
      return;
    }
    if (touches.size === 0) { two = null; scheduleDetail(); }
    if (!one) return;
    if (touchMode === 'pad') return padUp(e);
    clearTimeout(one.timer);
    if (one.right || one.dragging) releaseOne();
    else if (!one.moved) {
      send({ t: 'in.md', x: one.p.x, y: one.p.y, b: B.LEFT });
      send(tapUp(one.p.x, one.p.y));
    }
    one = null;
  }

  // Touchpad: the pointer moves by how far the finger slides (faster flicks go further) and the
  // finger never clicks; held still it presses the right button, and slides after that right-drag.
  // cur is the pointer, normalized like in.mm.
  const cur = { x: 0.5, y: 0.5 };
  let cueFrame = null, cueTimer = null;
  let shareAllowsCue = false, inputAllowsCue = false;

  function hidePointerCue() {
    clearTimeout(cueTimer);
    if (cueFrame !== null) cancelAnimationFrame(cueFrame);
    cueFrame = cueTimer = null;
    if (pointerCue) pointerCue.hidden = true;
  }

  function previewPointer() {
    if (!pointerCue || !shareAllowsCue || !inputAllowsCue || document.hidden ||
        !frameAllowed || !(videoOwner && videoOwner.playing) || (!pc || pc.connectionState !== 'connected')) return;
    clearTimeout(cueTimer);
    cueTimer = setTimeout(hidePointerCue, 160);
    if (cueFrame !== null) return;
    cueFrame = requestAnimationFrame(() => {
      cueFrame = null;
      const r = drawn();
      if (!r) return hidePointerCue();
      pointerCue.style.transform = `translate(${r.x + cur.x * r.w}px, ${r.y + cur.y * r.h}px)`;
      pointerCue.hidden = false;
    });
  }

  // The computer's pointer over its picture, as it sent it (screen.state pointer): shown only in
  // this full-screen viewer, at the place shared/viewer-pointer.js maps into the drawn picture.
  // No position (or one outside the picture) means no overlay, as before.
  let remotePointer = null, pointerFrame = null;

  function hideRemotePointer() {
    remotePointer = null;
    if (pointerFrame !== null && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(pointerFrame);
    pointerFrame = null;
    if (pointerEl) pointerEl.hidden = true;
  }

  function paintRemotePointer(r) {
    if (!pointerEl) return;
    const at = VP ? VP.map(remotePointer, drawn(r)) : null;
    if (!at || document.hidden || !frameAllowed || !shareAllowsCue ||
        !(videoOwner && videoOwner.playing) || !pc || pc.connectionState !== 'connected') {
      pointerEl.hidden = true;
      return;
    }
    pointerEl.style.transform = `translate(${at.x}px, ${at.y}px)`;
    pointerEl.hidden = false;
  }

  function scheduleRemotePointer() {
    if (pointerFrame !== null) return;
    pointerFrame = requestAnimationFrame(() => { pointerFrame = null; paintRemotePointer(); });
  }

  function padDown(e) {
    if (touches.size === 1) {
      // A held finger presses the right button; a slide after it right-drags. A non-Mac touchpad,
      // while zoomed, holds the drag until the finger slides, and clicks the visible point when
      // the cursor is offscreen.
      const zoomed = touchpadZoom && !macViewGestures && zoom > 1;
      const r = zoomed ? drawn() : null;
      const x = e.clientX, y = e.clientY;
      let reposition = null;
      if (r) {
        const cursorX = r.x + cur.x * r.w, cursorY = r.y + cur.y * r.h;
        if (cursorX < 0 || cursorX > window.innerWidth || cursorY < 0 || cursorY > window.innerHeight) reposition = norm(x, y, true);
      } else followCursor();
      one = { id: e.pointerId, sx: x, sy: y, lx: x, ly: y, t0: performance.now(), moved: false, right: false, held: false, reposition };
      one.timer = setTimeout(() => {
        if (!one || one.moved) return;
        if (zoomed) one.held = true;
        else padRightDown(); // kept down: a slide after it right-drags
        TD.haptic();
      }, 550);
    } else if (touches.size === 2) {
      hidePointerCue();
      if (one) {
        releaseOne();
        one = null;
      }
      const [a, b] = [...touches.values()];
      two = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    }
  }
  function placePadPointer() {
    if (!one || !one.reposition) return;
    Object.assign(cur, one.reposition);
    one.reposition = null;
  }
  function padRightDown() {
    one.right = true;
    placePadPointer();
    send({ t: 'in.md', x: cur.x, y: cur.y, b: B.RIGHT });
  }
  function padRightClick() {
    padRightDown();
    send({ t: 'in.mu', x: cur.x, y: cur.y, b: B.RIGHT });
  }
  function padMove(e) {
    if (e.pointerId !== one.id) return;
    const r = drawn();
    if (!r) return;
    if (!one.moved) {
      if (Math.hypot(e.clientX - one.sx, e.clientY - one.sy) <= SLOP) return;
      one.moved = true;
      clearTimeout(one.timer);
      placePadPointer();
      if (one.held) {
        one.dragging = true;
        one.p = cur;
        send({ t: 'in.md', x: cur.x, y: cur.y, b: B.LEFT });
      }
      one.lx = one.sx; // the slide counts from where the finger came down
      one.ly = one.sy;
    }
    const dx = e.clientX - one.lx, dy = e.clientY - one.ly;
    one.lx = e.clientX;
    one.ly = e.clientY;
    const g = speed * (1 + Math.min(1, Math.hypot(dx, dy) / 30));
    cur.x = Math.min(1, Math.max(0, cur.x + (dx * g) / r.w));
    cur.y = Math.min(1, Math.max(0, cur.y + (dy * g) / r.h));
    followCursor();
    sendAt(cur.x, cur.y);
    previewPointer();
  }
  function padUp(e) {
    if (e.pointerId !== one.id) return;
    hidePointerCue();
    if (one.dragging) { cancelFinger(); return; }
    clearTimeout(one.timer);
    if (one.right) send({ t: 'in.mu', x: cur.x, y: cur.y, b: B.RIGHT });
    else if (one.held) padRightClick();
    else if (tapClick && !one.moved && performance.now() - one.t0 < 300) {
      placePadPointer();
      send({ t: 'in.md', x: cur.x, y: cur.y, b: B.LEFT });
      send(tapUp(cur.x, cur.y));
    }
    one = null;
  }

  // A stylus: where it points, as a pen on the computer. in.mm/md/mu carry `pen`: {p pressure 0–1,
  // tx/ty tilt (degrees, −90…90), tw twist (degrees, 0–359), c the tip (or the eraser) touches,
  // er the eraser end, bar the side button held, out it left the screen's range}. The helpers inject
  // a tablet pen; a computer that doesn't know `pen` takes it as a mouse. md/mu: b 0 the tip or the
  // eraser, b 1 the side button (a right click as a mouse). While it is near, fingers do nothing (the
  // hand resting on the screen).
  //
  // An Apple Pencil in Safari (iPadOS), as drawing apps on the web handle it:
  //   - tilt from altitudeAngle/azimuthAngle when the browser has them (Safari's tiltX/tiltY are whole
  //     degrees; the angles are exact), else tiltX/tiltY;
  //   - the first sample of a stroke can come with pressure 0: the stroke's last pressure (or a light
  //     touch) instead, so a line doesn't start with a gap;
  //   - Scribble (iPadOS handwriting) swallows pointer events unless touchmove is cancelled
  //     (WebKit bug 217430): every touchmove here is, and a stylus touchstart too;
  //   - palm rejection: while the pen is near, and for PALM_MS after it last did anything, a finger
  //     is the hand holding it (a Pencil without hover is only "near" while it touches).
  const PEN_BUTTON = { 0: B.LEFT, 5: B.LEFT, 2: B.RIGHT };
  const PALM_MS = 1500;
  let penNear = false;
  let penAway = 0; // when it left (fingers count again a moment later)
  let penAt = 0; // when it last did anything
  let penLast = null; // {x, y, pen} what was sent last
  let strokeP = 0; // the stroke's last pressure
  const penHeld = new Set();
  const DEG = 180 / Math.PI;
  function penTilt(e) {
    const alt = e.altitudeAngle, az = e.azimuthAngle;
    if (typeof alt === 'number' && typeof az === 'number' && alt > 0) {
      if (alt >= Math.PI / 2 - 1e-6) return [0, 0]; // straight up
      const t = Math.tan(alt);
      return [Math.round(Math.atan(Math.cos(az) / t) * DEG * 10) / 10, Math.round(Math.atan(Math.sin(az) / t) * DEG * 10) / 10];
    }
    return [Math.round(e.tiltX || 0), Math.round(e.tiltY || 0)];
  }
  function penState(e) {
    const c = (e.buttons & 33) !== 0; // the tip (1) or the eraser (32)
    let p = c ? Math.min(1, Math.max(0, e.pressure || 0)) : 0;
    if (c && p === 0) p = strokeP || 0.2; // a first sample without pressure
    strokeP = c ? p : 0;
    const [tx, ty] = penTilt(e);
    return {
      p: Math.round(p * 10000) / 10000,
      tx, ty, tw: Math.round(e.twist || 0) % 360,
      c, er: (e.buttons & 32) !== 0 || e.button === 5, bar: (e.buttons & 2) !== 0,
    };
  }
  // Scribble: cancelled touch moves keep Safari from taking the Pencil's strokes for handwriting.
  document.addEventListener('touchmove', (e) => e.preventDefault(), { passive: false });
  document.addEventListener('touchstart', (e) => {
    // Claim multi-touch in WKWebView before a native gesture can cancel the pointer stream.
    const macMultiTouch = macViewGestures && !real() && window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.td && e.touches.length > 1;
    if (macMultiTouch || [...e.changedTouches].some((t) => t.touchType === 'stylus')) e.preventDefault();
  }, { passive: false });
  function penNearNow() {
    penAt = performance.now();
    if (!penNear) { // the hand comes with it: let go of what fingers were doing
      penNear = true;
      hidePointerCue();
      releaseOne();
      one = null;
      two = null;
      gesture = null;
      touches.clear();
      multi = null;
      if (slots.size) { slots.clear(); tcSend(); }
    }
  }
  function penSend(t, e, b) {
    penPace.flush(); // a down, up or hover after the stroke's samples, never before
    const p = norm(e.clientX, e.clientY, penHeld.size > 0 || t !== 'in.mm');
    if (!p) return penOut(); // hovering outside the picture
    penLast = { x: p.x, y: p.y, pen: penState(e) };
    ink.at(e, penLast.pen);
    send(b === undefined ? { t, x: p.x, y: p.y, pen: penLast.pen } : { t, x: p.x, y: p.y, b, pen: penLast.pen });
  }
  // A stroke's samples since the last event (120–240 a second) in one in.mm: the last one as x, y
  // and pen, those before it in `pts` [[x, y, p, tx, ty], …] (P.penPoints; a computer that doesn't
  // know `pts` takes the last). One message instead of several keeps up on a busy link.
  function penSendAll(list) {
    penPace.flush();
    const pts = [];
    let last = null;
    for (const e of list) {
      const p = norm(e.clientX, e.clientY, true);
      if (!p) continue;
      const st = penState(e);
      ink.at(e, st);
      if (last) pts.push([last.x, last.y, last.pen.p, last.pen.tx, last.pen.ty]);
      last = { x: p.x, y: p.y, pen: st };
    }
    if (!last) return;
    penLast = last;
    send(pts.length ? { t: 'in.mm', x: last.x, y: last.y, pen: last.pen, pts } : { t: 'in.mm', x: last.x, y: last.y, pen: last.pen });
  }

  // Precise writing (Fast writing off, the default): every sample its own in.mm, sent as far apart
  // as the pen made them (their timeStamps, at most a frame behind). Samples that arrive together
  // are injected together, and macOS and Windows merge a burst of pen moves into its last one: the
  // line on the computer loses the points between (the ink preview here still has them).
  const penPace = (() => {
    const GAP_MAX = 8; // ms between two samples, at most
    const LAG_MAX = 20; // ms behind the pen, at most: past it the rest go at once
    let q = [], timer = 0, due = 0, prevT = 0;
    function run() {
      timer = 0;
      const now = performance.now();
      while (q.length && q[0].due <= now + 0.5) send(q.shift().m);
      if (q.length) timer = setTimeout(run, Math.max(0, q[0].due - now));
    }
    return {
      add(m, t) {
        const now = performance.now();
        if (!q.length && due <= now) { due = now; prevT = t; send(m); return; }
        due = Math.max(now, due + Math.min(GAP_MAX, Math.max(0, t - prevT)));
        if (due - now > LAG_MAX) due = now;
        prevT = t;
        q.push({ m, due });
        if (!timer) timer = setTimeout(run, Math.max(0, q[0].due - now));
      },
      flush() {
        if (timer) { clearTimeout(timer); timer = 0; }
        for (const x of q) send(x.m);
        q = [];
        due = 0;
      },
    };
  })();
  function penSendEach(list) {
    for (const e of list) {
      const p = norm(e.clientX, e.clientY, true);
      if (!p) continue;
      const st = penState(e);
      ink.at(e, st);
      penLast = { x: p.x, y: p.y, pen: st };
      penPace.add({ t: 'in.mm', x: p.x, y: p.y, pen: st }, e.timeStamp);
    }
  }

  // The ink preview: the stroke drawn under the pen at once, fading once the picture has had time
  // to show the computer's own (the video comes back a frame or several later).
  const ink = (() => {
    const HOLD = 220, FADE = 260;
    const cv = document.createElement('canvas');
    cv.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;pointer-events:none;z-index:1';
    document.body.appendChild(cv);
    const g = cv.getContext('2d');
    let on = true, segs = [], prev = null, queued = false;
    function size() {
      const d = Math.min(window.devicePixelRatio || 1, 3);
      cv.width = Math.round(window.innerWidth * d);
      cv.height = Math.round(window.innerHeight * d);
      g.setTransform(d, 0, 0, d, 0, 0);
      g.lineCap = 'round';
    }
    size();
    window.addEventListener('resize', size);
    function frame() {
      queued = false;
      const now = performance.now();
      segs = segs.filter((s) => now - s.t < HOLD + FADE);
      g.clearRect(0, 0, cv.width, cv.height);
      for (const s of segs) {
        g.globalAlpha = Math.min(1, Math.max(0, 1 - (now - s.t - HOLD) / FADE));
        g.lineWidth = s.w;
        g.strokeStyle = s.er ? 'rgba(255,255,255,0.6)' : 'rgba(90,160,255,0.95)';
        g.beginPath();
        g.moveTo(s.x1, s.y1);
        g.lineTo(s.x2, s.y2);
        g.stroke();
      }
      if (segs.length) { queued = true; requestAnimationFrame(frame); }
    }
    return {
      set(v) { on = v; if (!on) { segs = []; prev = null; g.clearRect(0, 0, cv.width, cv.height); } },
      // A pen sample (client px) in its state: a segment from the last one while it touches.
      at(e, st) {
        if (!on || !st.c) { prev = null; return; }
        const x = e.clientX, y = e.clientY;
        if (prev) segs.push({ x1: prev.x, y1: prev.y, x2: x, y2: y, w: 1.2 + 3 * st.p, er: st.er, t: performance.now() });
        prev = { x, y };
        if (!queued) { queued = true; requestAnimationFrame(frame); }
      },
    };
  })();
  function penOut() {
    penPace.flush();
    ink.at(null, { c: false });
    if (penLast && !penLast.pen.out) {
      for (const b of penHeld) send({ t: 'in.mu', x: penLast.x, y: penLast.y, b, pen: { ...penLast.pen, c: false, p: 0 } });
      penHeld.clear();
      penLast.pen = { ...penLast.pen, c: false, p: 0, bar: false, out: true };
      send({ t: 'in.mm', x: penLast.x, y: penLast.y, pen: penLast.pen });
    }
    penLast = null;
  }
  function penDown(e) {
    e.preventDefault();
    penNearNow();
    const b = PEN_BUTTON[e.button];
    if (b === undefined) return;
    penHeld.add(b);
    penSend('in.md', e, b);
  }
  function penMove(e) {
    penNearNow();
    // Every sample since the last event (a pen reports 120–240 a second): strokes stay smooth.
    // Hovering, only where it is now.
    const all = e.getCoalescedEvents ? e.getCoalescedEvents() : [];
    if (!penHeld.size) return penSend('in.mm', e);
    if (penFast) return all.length ? penSendAll(all) : penSend('in.mm', e);
    penSendEach(all.length ? all : [e]);
  }
  function penUp(e) {
    const b = PEN_BUTTON[e.button];
    if (b === undefined || !penHeld.has(b)) return;
    penHeld.delete(b);
    penSend('in.mu', e, b);
  }
  function penLeave() {
    penOut();
    penNear = false;
    penAway = performance.now();
  }
  // Out of its range: the pen leaves the page (pointerleave doesn't bubble up to window).
  document.documentElement.addEventListener('pointerleave', (e) => { if (e.pointerType === 'pen') penLeave(); });

  // A mouse (or trackpad) on the phone: as on a computer.
  const BUTTONS = { 0: B.LEFT, 1: B.MIDDLE, 2: B.RIGHT, 3: 3, 4: 4 };
  const held = new Set();
  const keyHeld = new Set();
  // The last modifier state a hardware key reported (1 Shift, 2 Control, 4 Alt, 8 Meta): the soft
  // keyboard has no event of its own to read it from. Cleared with the keys on cancel.
  let heldMods = 0;
  // Only the iOS tap-marking bridge probes physical clicks. Swallow click jitter:
  // Swift correctly treats any transmitted move during a press as a drag.
  let mouseClick = null;
  const nearClick = e => mouseClick && mouseClick.id === e.pointerId &&
    Math.hypot(e.clientX - mouseClick.x, e.clientY - mouseClick.y) <= 3;
  let mouseLast = { x: 0.5, y: 0.5 };
  function cancelInput() {
    cancelDetail();
    hidePointerCue();
    releaseOne();
    one = two = null; gesture = null; touches.clear(); multi = null;
    if (slots.size) { slots.clear(); tcSend(); }
    if (penNear || penLast || penHeld.size) penLeave();
    for (const b of held) send({ t: 'in.mu', ...mouseLast, b });
    held.clear();
    mouseClick = null;
    for (const code of keyHeld) send({ t: 'in.ku', code });
    keyHeld.clear();
    heldMods = 0; // the keys were just released: a later soft key must not claim they are still held
  }
  window.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'pen' && penOn) return penDown(e);
    if (e.pointerType === 'touch') return fingerDown(e);
    e.preventDefault();
    const p = norm(e.clientX, e.clientY, false);
    const b = BUTTONS[e.button];
    if (!p || b === undefined) return;
    mouseLast = p;
    mouseClick = markTaps && e.pointerType === 'mouse' && b === B.LEFT && !held.size
      ? { id: e.pointerId, x: e.clientX, y: e.clientY } : null;
    held.add(b);
    send({ t: 'in.md', x: p.x, y: p.y, b });
  });
  // pointerrawupdate comes as soon as the system has the sample, not once a frame (Chromium; Safari
  // has none): the pen goes from there, a frame sooner.
  const RAW = 'onpointerrawupdate' in window;
  if (RAW) window.addEventListener('pointerrawupdate', (e) => { if (e.pointerType === 'pen' && penOn) penMove(e); });
  window.addEventListener('pointermove', (e) => {
    if (e.pointerType === 'pen' && penOn) return RAW ? undefined : penMove(e);
    if (e.pointerType === 'touch') return fingerMove(e);
    if (nearClick(e)) return;
    mouseClick = null;
    const p = norm(e.clientX, e.clientY, held.size > 0);
    if (p) { mouseLast = p; sendAt(p.x, p.y); }
  });
  window.addEventListener('pointerup', (e) => {
    if (e.pointerType === 'pen' && penOn) return penUp(e);
    if (e.pointerType === 'touch') return fingerUp(e);
    const b = BUTTONS[e.button];
    if (!held.has(b)) return;
    held.delete(b);
    const p = norm(e.clientX, e.clientY, true);
    const click = b === B.LEFT && nearClick(e);
    mouseClick = null;
    if (p) send(click ? tapUp(p.x, p.y) : { t: 'in.mu', x: p.x, y: p.y, b });
  });
  window.addEventListener('pointercancel', (e) => {
    if (e.pointerType === 'pen') { if (penOn) penLeave(); }
    else if (e.pointerType === 'touch') {
      // A cancelled touch is not a lift: it never clicks, and it never carries the tap mark (the
      // iOS app would ask this Mac about a field the person never tapped). A drag it began is
      // released. A real touch is the computer's touch screen, which sees the finger go.
      if (real()) fingerUp(e);
      else {
        cancelFinger();
        multi = null;
        touches.delete(e.pointerId);
        if (gesture) gesture.frozen = true;
        if (!touches.size) gesture = null;
      }
    } else if (markTaps && e.pointerType === 'mouse') {
      mouseClick = null;
      for (const b of held) send({ t: 'in.mu', ...mouseLast, b });
      held.clear();
    }
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { stopDoctor(); if (viewGestures || scopedInput) cancelInput(); else hidePointerCue(); reportVideo(false); }
    else requireCurrentFrame();
  });
  window.addEventListener('blur', () => { if (viewGestures || scopedInput) cancelInput(); else hidePointerCue(); });
  window.addEventListener('contextmenu', (e) => e.preventDefault());
  window.addEventListener('wheel', (e) => {
    e.preventDefault();
    const k = e.deltaMode === 1 ? 40 : 1;
    const at = scopedInput ? norm(e.clientX, e.clientY, true) : null;
    send({ t: 'in.wh', dx: e.deltaX * k, dy: e.deltaY * k, ...at });
  }, { passive: false });

  // Keys: a hardware keyboard sends codes; the soft keyboard sends characters (mapped to keys).
  // The soft keyboard's Backspace or Enter on an empty field comes as a key, with no code sometimes.
  const keyCode = (e) => e.code || ({ Backspace: 'Backspace', Enter: 'Enter' })[e.key] || '';
  // mods: the modifiers down here (1 Shift, 2 Control, 4 Alt, 8 Meta), so the computer lets go of one
  // whose key-up never came (a stuck Shift typed symbols for digits and made Enter Shift+Enter).
  const modBits = (e) => (e.shiftKey ? 1 : 0) | (e.ctrlKey ? 2 : 0) | (e.altKey ? 4 : 0) | (e.metaKey ? 8 : 0);
  window.addEventListener('keydown', (e) => {
    if (!keyCode(e) || e.keyCode === 229 || e.isComposing) return; // composing on the soft keyboard: see 'input'
    e.preventDefault();
    keyHeld.add(keyCode(e));
    heldMods = modBits(e);
    send({ t: 'in.kd', code: keyCode(e), mods: heldMods });
  });
  window.addEventListener('keyup', (e) => {
    if (!keyCode(e) || e.keyCode === 229 || e.isComposing) return;
    e.preventDefault();
    keyHeld.delete(keyCode(e));
    heldMods = modBits(e);
    send({ t: 'in.ku', code: keyCode(e) });
  });

  const SHIFTED = '~!@#$%^&*()_+{}|:"<>?';
  const PLAIN = '`1234567890-=[]\\;\',./';
  const CODES = ['Backquote', 'Digit1', 'Digit2', 'Digit3', 'Digit4', 'Digit5', 'Digit6', 'Digit7', 'Digit8', 'Digit9', 'Digit0', 'Minus', 'Equal', 'BracketLeft', 'BracketRight', 'Backslash', 'Semicolon', 'Quote', 'Comma', 'Period', 'Slash'];
  function keyFor(ch) {
    if (/^[a-z]$/.test(ch)) return { code: `Key${ch.toUpperCase()}`, shift: false };
    if (/^[A-Z]$/.test(ch)) return { code: `Key${ch}`, shift: true };
    if (ch === ' ') return { code: 'Space', shift: false };
    if (ch === '\n') return { code: 'Enter', shift: false };
    let i = PLAIN.indexOf(ch);
    if (i >= 0) return { code: CODES[i], shift: false };
    i = SHIFTED.indexOf(ch);
    if (i >= 0) return { code: CODES[i], shift: true };
    return null;
  }
  // A soft-keyboard key: the modifiers held on the hardware keyboard stay held (and stay known to the
  // computer), and Shift is pressed for a shifted character only when it isn't held already.
  function tap(code, shift) {
    const held = heldMods;
    const pressShift = shift && !(held & 1);
    if (pressShift) send({ t: 'in.kd', code: 'ShiftLeft', mods: held | 1 });
    send({ t: 'in.kd', code, mods: held | (shift ? 1 : 0) });
    send({ t: 'in.ku', code });
    if (pressShift) send({ t: 'in.ku', code: 'ShiftLeft' });
  }
  // Text no US key types (another alphabet, an accent, CJK, an emoji): the Mac types it as it is
  // (in.text, mac-helper Inject.type). mac/input.js accepts at most 64 UTF-16 units per message.
  const MAX_TEXT = 64;
  const CONTROL = /^[\u0000-\u001F\u007F-\u009F]$/;
  let pendingText = '';
  function flushText() {
    if (pendingText) send({ t: 'in.text', text: pendingText });
    pendingText = '';
  }
  // One Backspace deletes one extended grapheme cluster on the Mac (Inject.type types one Character per
  // event), so a deletion is counted in clusters, never code points: a combining mark, a skin tone, a
  // variation selector, the tag characters of a flag, what a zero-width joiner joins and a Persian
  // zero-width non-joiner all belong to the cluster before them. Intl.Segmenter has the exact UAX #29
  // tables where the WebView has it (Chrome 87+); older ones (the TV's) get the rules below.
  let segmenter = null;
  if (typeof Intl !== 'undefined' && Intl.Segmenter) {
    try { segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' }); } catch (e) { segmenter = null; }
  }
  const EXTEND = /\p{Grapheme_Extend}/u;
  // GCB=SpacingMark is Mc plus two Lo characters that are spacing marks all the same: Thai SARA AM
  // and Lao AM, the vowels that follow a consonant. They must join it like any spacing mark, or the
  // syllable counts as two clusters and deleting it sends a Backspace that eats the previous one.
  const SPACING = /\p{Mc}|[\u0E33\u0EB3]/u;
  const PICTO = /\p{Extended_Pictographic}/u;
  const CF = /\p{Cf}/u;
  const CC = /\p{Cc}/u;
  const LO = /\p{Lo}/u;
  // GCB=Extend is Grapheme_Extend plus the emoji modifiers (skin tones), which it leaves out.
  const extend = (ch, cp) => EXTEND.test(ch) || (cp >= 0x1F3FB && cp <= 0x1F3FF);
  // GCB=Prepend: joins what follows it.
  const PREPEND = new Set([0x0600, 0x0601, 0x0602, 0x0603, 0x0604, 0x0605, 0x06DD, 0x070F, 0x0890, 0x0891,
    0x08E2, 0x0D4E, 0x110BD, 0x110CD, 0x111C2, 0x111C3, 0x1193F, 0x11941, 0x11A3A, 0x11A84, 0x11A85,
    0x11A86, 0x11A87, 0x11A88, 0x11A89, 0x11D46, 0x11F02]);
  // InCB=Linker (the viramas): after a consonant, a following consonant stays in the cluster (GB9c).
  const LINKER = new Set([0x094D, 0x09CD, 0x0A4D, 0x0ACD, 0x0B4D, 0x0BCD, 0x0C4D, 0x0CCD, 0x0D3B, 0x0D3C,
    0x0D4D, 0x0DCA, 0x0E3A, 0x0EBA, 0x0F84, 0x1039, 0x103A, 0x1714, 0x1734, 0x17D2, 0x1A60, 0x1B44,
    0x1BAA, 0x1BAB, 0x1BF2, 0x1BF3, 0x2D7F, 0xA806, 0xA82C, 0xA8C4, 0xA953, 0xA9C0, 0xAAF6, 0xABED,
    0x10A3A, 0x10A3F, 0x11046, 0x11070, 0x1107F, 0x110B9, 0x11133, 0x11134, 0x111C0, 0x11235,
    0x112EA, 0x1134D, 0x113D0, 0x11442, 0x11446, 0x114C2, 0x115BF, 0x1163F, 0x116B6, 0x1172B,
    0x11839, 0x1193D, 0x1193E, 0x119E0, 0x11A34, 0x11A47, 0x11A99, 0x11C3F, 0x11D44, 0x11D45,
    0x11D97, 0x11F41, 0x11F84]);
  function control(cp) {
    if (cp === 0x200D || PREPEND.has(cp)) return false; // ZWJ is its own class
    if (cp === 0x2028 || cp === 0x2029) return true;
    const ch = String.fromCodePoint(cp);
    if (CC.test(ch)) return true;
    // Cf is Control except where GCB says Extend (ZWNJ, the tag characters of a flag).
    return CF.test(ch) && !EXTEND.test(ch);
  }
  function hangul(cp) {
    if ((cp >= 0x1100 && cp <= 0x115F) || (cp >= 0xA960 && cp <= 0xA97C)) return 'L';
    if ((cp >= 0x1160 && cp <= 0x11A7) || (cp >= 0xD7B0 && cp <= 0xD7C6)) return 'V';
    if ((cp >= 0x11A8 && cp <= 0x11FF) || (cp >= 0xD7CB && cp <= 0xD7FB)) return 'T';
    if (cp >= 0xAC00 && cp <= 0xD7A3) return (cp - 0xAC00) % 28 === 0 ? 'LV' : 'LVT';
    return null;
  }
  // A consonant of an Indic script: GB9c's InCB=Consonant, near enough (a letter in those blocks).
  const indic = (cp) => (cp >= 0x0900 && cp <= 0x0DFF) || (cp >= 0x0F00 && cp <= 0x109F) ||
    (cp >= 0x1700 && cp <= 0x1CFF) || (cp >= 0xA800 && cp <= 0xAAFF) || (cp >= 0x11000 && cp <= 0x11FFF);
  // UAX #29 grapheme clusters, GB3-GB13, in order.
  function gcb(s) {
    const out = [];
    let cur = '', prev = -1, ri = 0, hangulPrev = null, picto = false, afterZwj = false;
    let consonant = false, linker = false;
    for (const ch of s) {
      const cp = ch.codePointAt(0);
      let join = false;
      if (cur) {
        const h = hangul(cp);
        if (prev === 0x0D && cp === 0x0A) join = true; // GB3
        else if (!control(prev) && prev !== 0x0D && prev !== 0x0A && !control(cp) && cp !== 0x0D && cp !== 0x0A) {
          if (hangulPrev === 'L' && (h === 'L' || h === 'V' || h === 'LV' || h === 'LVT')) join = true; // GB6
          else if ((hangulPrev === 'LV' || hangulPrev === 'V') && (h === 'V' || h === 'T')) join = true; // GB7
          else if ((hangulPrev === 'LVT' || hangulPrev === 'T') && h === 'T') join = true; // GB8
          else if (extend(ch, cp) || cp === 0x200D) join = true; // GB9
          else if (SPACING.test(ch)) join = true; // GB9a
          else if (PREPEND.has(prev)) join = true; // GB9b
          else if (consonant && linker && LO.test(ch) && indic(cp)) join = true; // GB9c
          else if (afterZwj && PICTO.test(ch)) join = true; // GB11
          else if (prev >= 0x1F1E6 && prev <= 0x1F1FF && cp >= 0x1F1E6 && cp <= 0x1F1FF && ri % 2 === 1) join = true; // GB12-13
        }
      }
      if (!join) {
        if (cur) out.push(cur);
        cur = ''; ri = 0; hangulPrev = null; picto = false; afterZwj = false; consonant = false; linker = false;
      }
      cur += ch;
      if (cp >= 0x1F1E6 && cp <= 0x1F1FF) ri++; else ri = 0;
      hangulPrev = hangul(cp);
      if (PICTO.test(ch)) { picto = true; afterZwj = false; }
      else if (cp === 0x200D && picto) { afterZwj = true; picto = false; }
      else if (extend(ch, cp) && picto) { /* still Extend* */ }
      else { picto = false; afterZwj = false; }
      if (consonant && LINKER.has(cp)) linker = true;
      else if (consonant && (extend(ch, cp) || cp === 0x200D)) { /* still Extend* Linker* */ }
      else if (LO.test(ch) && indic(cp)) { consonant = true; linker = false; }
      else { consonant = false; linker = false; }
      prev = cp;
    }
    if (cur) out.push(cur);
    return out;
  }
  function clusters(s) {
    if (segmenter) {
      const out = [];
      for (const part of segmenter.segment(s)) out.push(part.segment);
      return out;
    }
    return gcb(s);
  }
  // What a diff that kept the first `from` code points deletes, and where to retype from: every
  // cluster from the one `from` falls in (or inside: an accent deleted from "é" backs up to its
  // start) to the end, minus a cluster of control characters, which is never sent as text.
  function deleted(chars, from) {
    const parts = clusters(chars.join(''));
    let at = 0, count = 0, retype = from;
    for (const part of parts) {
      const len = Array.from(part).length;
      if (at + len > from) {
        if (at < from) retype = at;
        if (!Array.from(part).every((ch) => CONTROL.test(ch))) count++;
      }
      at += len;
    }
    return { count, retype };
  }
  // The soft keyboard composes in the field ("h", "he", "hel", then autocorrect) and that can't be
  // prevented: what's sent is the difference from what was sent before, and the field is emptied
  // once nothing is being composed.
  let sent = '';
  let composing = false;
  function sync() {
    const v = kbd.value;
    const was = Array.from(sent), now = Array.from(v);
    let i = 0;
    while (i < was.length && i < now.length && was[i] === now[i]) i++;
    const gone = deleted(was, i);
    for (let n = gone.count; n > 0; n--) tap('Backspace', false);
    for (let j = gone.retype; j < now.length; j++) {
      const ch = now[j];
      const k = keyFor(ch);
      if (k) { flushText(); tap(k.code, k.shift); }
      else if (!CONTROL.test(ch)) {
        if (pendingText.length + ch.length > MAX_TEXT) flushText();
        pendingText += ch;
      }
    }
    flushText();
    sent = v;
  }
  function settle() {
    setTimeout(() => { if (!composing) { kbd.value = ''; sent = ''; } }, 0);
  }
  kbd.addEventListener('compositionstart', () => { composing = true; });
  kbd.addEventListener('compositionend', () => { composing = false; sync(); settle(); });
  kbd.addEventListener('input', (e) => {
    sync();
    if (!e.isComposing && !composing) settle();
  });

  setOverlay(t('Waiting for the computer…'));
  TD.ready();
})();
