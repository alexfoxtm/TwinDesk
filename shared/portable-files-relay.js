// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
'use strict';

const { EventEmitter } = require('node:events');
const path = require('node:path');
const { finished } = require('node:stream/promises');
const { setTimeout: delay } = require('node:timers/promises');
const P = require('./protocol.js');
const { FilesRelay } = require('./mesh-files-relay.js');

// Windows and Linux keep their existing file engines, isolated from their normal receivers,
// the clipboard, file manager and outbox while staging a phone's addressed share.
function portableFilesRelay({ hub, settings, consent, FileRecv, FileDrop, tmp }) {
  const canAccept = session => !!session && consent.get(session.id, 'files', 'in');
  const makeReceiver = (input, dir, targetId, onBatch) => {
    const link = new EventEmitter();
    let stopped = false;
    link.send = msg => !stopped && input.sendToClient(msg);
    const helper = { request: () => Promise.reject(new Error('Private share staging')) };
    // FileRecv's once-per-process cleanup belongs to its normal receiver, never this adapter.
    const cleaned = FileRecv.cleaned;
    let receiver;
    FileRecv.cleaned = true;
    try {
      receiver = new FileRecv({
        link, helper, accepts: () => !stopped, settings: { files: { clipReceived: false } },
        relayDir: id => id === targetId ? dir : '', onChange() {}, onBatch,
      });
    } finally {
      FileRecv.cleaned = cleaned;
    }
    receiver.dir = path.join(dir, '.parts');
    return {
      emit(type, message) {
        if (!stopped) link.emit(type, type === P.T.FILE_OFFER ? { ...message, to: targetId } : message);
      },
      async close() {
        if (stopped) return;
        stopped = true;
        const streams = [...receiver.files.values(), ...receiver.bfiles.values()]
          .map(file => {
            file.error = new Error('Share ended');
            return file.out;
          }).filter(Boolean);
        const writes = streams.map(stream => finished(stream).catch(() => {}));
        link.emit('closed');
        await Promise.allSettled(writes);
        // Windows can be placing a completed file after its stream has closed.
        while (receiver.placements?.size) await delay(10);
      },
    };
  };
  const makeSender = (output, onBatch) => {
    const link = new EventEmitter();
    let stopped = false;
    Object.defineProperties(link, {
      status: { get: () => ({ state: !stopped && output.current ? 'connected' : 'idle' }) },
      bufferedAmount: { get: () => output.current?.ws?.bufferedAmount || 0 },
      ws: { get: () => !stopped && output.current?.ws || null },
    });
    link.send = msg => !stopped && output.sendToClient(msg);
    const sender = new FileDrop({ link, settings: { files: { outboxHours: 0 } },
      sends: () => !stopped && !!output.current, onProgress() {},
      onBatchProgress: batch => { if (batch.done) onBatch(batch); },
    });
    return {
      sendBatch: (...args) => sender.sendBatch(...args),
      has: id => sender.active.has(id),
      emit: (type, message) => { if (!stopped) link.emit(type, message); },
      async cancel() {
        if (stopped) return;
        sender.cancel();
        stopped = true;
        while (sender.sending) await delay(10);
      },
    };
  };
  return new FilesRelay(hub, settings, tmp, { makeReceiver, makeSender, canAccept });
}

module.exports = { portableFilesRelay };
