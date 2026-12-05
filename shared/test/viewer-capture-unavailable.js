// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
'use strict';
const assert = require('assert');
const { fixture } = require('./viewer-lock-revocation.js');

function captureUnavailableAndRetry() {
  const capture = fixture();
  capture.recv({ t: 'stream.stop', reason: 'capture-unavailable' });
  assert.match(capture.overlay.textContent, /Screen capture is unavailable/);
  capture.recv({ t: 'stream.info' });
  capture.recv({ t: 'screen.state', on: true });
  assert.match(capture.overlay.textContent, /Retrying/,'retry state preserves the actionable failure');
  capture.videoEvents.get('playing')();
  assert.strictEqual(capture.overlay.textContent, '', 'a recovered stream clears its failure');
  capture.recv({ t: 'stream.stop', reason: 'capture-unavailable' });
  capture.recv({ t: 'screen.state', on: false });
  assert.doesNotMatch(capture.overlay.textContent, /Retrying/, 'explicit stop clears retry guidance');
  capture.recv({ t: 'stream.stop' });
  assert.match(capture.overlay.textContent, /isn’t sharing/, 'legacy stop behavior remains available');
}

captureUnavailableAndRetry();
