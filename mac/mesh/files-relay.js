// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
'use strict';

const { EventEmitter } = require('node:events');
const { FilesRelay: SharedFilesRelay } = require('../../shared/mesh-files-relay.js');
const { Drop } = require('../drop');
const { FileSend } = require('../filesend');

class FilesRelay extends SharedFilesRelay {
  constructor(hub, getSettings, tmp) {
    super(hub, getSettings, tmp, {
      makeReceiver(input, dir, _targetId, onBatch, ingress) {
        const ctx = { deviceId: ingress.deviceId, authed: true, ws: ingress.socket };
        Object.defineProperty(input, 'current', { get: () => ingress.live() ? ctx : null });
        const receiver = new Drop({ server: input, helper: new EventEmitter(),
          getSettings: () => ({ files: { acceptDrops: true, folder: dir } }) });
        receiver.on('batch', onBatch);
        return {
          emit: (type, msg) => input.emit(`t:${type}`, msg, ctx, ctx.ws),
          close() {
            const pending = [...receiver.active.values()].map(file => file.completion || file.q);
            input.emit('closed');
            return Promise.allSettled(pending);
          },
        };
      },
      makeSender(output, onBatch) {
        const sender = new FileSend(output, () => ({ files: { outboxHours: 0 } }));
        sender.on('batchDone', onBatch);
        return {
          sendBatch: (paths, kind, batchId) => sender.sendBatch(paths, kind, batchId),
          has: id => sender.outgoing.has(id),
          emit: (type, msg) => output.emit(`t:${type}`, msg),
          cancel: () => sender.cancelSending(),
        };
      },
    });
  }
}

module.exports = { FilesRelay };
