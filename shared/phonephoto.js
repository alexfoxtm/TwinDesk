// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Camera › Take a photo with the phone, and Camera › Scan document (Mac, Windows, Linux, one-to-one
// and Multi-device; an Android phone, or an iPhone whose app says 'capture' in phone.info caps). The
// phone's own camera opens (cam.capture: Android's CaptureActivity.kt, the iPhone's Capture.swift,
// which scans with the system's document camera). A photo comes back as a received picture and is put on the clipboard. A scan
// comes back as a received PDF and stays with received files: it is not copied as a picture.
// One photo: the camera closes after it. A scan stays open on the phone until the PDF is sent, or
// until Back or expiry. The reply and Stop belong to the socket that received Start.
//
'use strict';

const path = require('path');
const fs = require('fs');
const { sameFile, statIdentity } = require('./received.js');
const { randomUUID } = require('node:crypto');
const { connectionOf } = require('./asked-send.js');

const WAIT_MS = 5 * 60000; // the camera stays open this long at most
const PICTURE = /\.(jpe?g|png|webp|heic|heif)$/i;
const PDF = /\.pdf$/i;

class PhonePhoto {
  constructor({ send, target, live, popup = () => {}, copy, now = Date.now, wait = setTimeout }) {
    Object.assign(this, { send, target, live, popup, copy, now, wait });
    this.pending = null;
    this.generation = 0;
  }

  get waiting() { return !!this.pending && this.now() < this.pending.until; }

  take() { return this._begin('photo'); }

  scan() { return this._begin('scan'); }

  _begin(mode) {
    const owner = this.target(mode);
    if (!owner) { this.popup('Connect your phone'); return false; }
    this._finish(true);
    const pending = { owner, mode, request: owner.captureBound ? randomUUID() : '',
      legacy: owner.os === 'ios' && !owner.captureBound, until: this.now() + WAIT_MS, generation: ++this.generation };
    this.pending = pending;
    if (this._send(pending, true, mode === 'scan' ? { mode: 'scan' } : { once: true }) === false) {
      this._finish();
      return false;
    }
    pending.timer = this.wait(() => {
      if (this.pending === pending) this._finish(true);
    }, WAIT_MS);
    pending.timer?.unref?.();
    this.popup(mode === 'scan' ? 'Scan the document on your phone' : 'Take the photo on your phone');
    return true;
  }

  arrived(placed, { from, conn, batch, kind, ok, files, count, receipt } = {}) {
    if (!this.waiting) { this._finish(true); return false; }
    const pending = this.pending;
    if (from !== pending.owner.id || conn !== pending.owner.conn || !this.live(pending.owner)) return false;
    if (pending.legacy) return false; // the normal receiver handles files without request ownership
    if (pending.request && (batch !== pending.request || kind !== 'send' || count !== 1)) return false;
    if (ok !== true || !Number.isSafeInteger(files) || files < 1 || (pending.request && files !== 1)) {
      if (!pending.request) return false;
      this._finish(true);
      this.popup('Nothing arrived');
      return true;
    }
    const scan = pending.mode === 'scan';
    const file = (placed || []).find((p) => typeof p === 'string' && (scan ? PDF : PICTURE).test(p));
    if (!file || (pending.request && placed.length !== 1)) {
      if (!pending.request) return false;
      this._finish(true);
      this.popup('Nothing arrived');
      return true;
    }
    this._finish(true);
    if (scan) {
      this.popup('Document scan saved: {name}', { name: path.basename(file) });
      return true;
    }
    Promise.resolve().then(async () => {
      if (this.generation !== pending.generation || this.now() >= pending.until || !this.live(pending.owner)) return;
      if (pending.request && (!receipt || receipt.folder)) throw new Error('The received photo changed before it could be copied');
      await this.copy(file, pending.request ? receipt : undefined);
      this.popup('Photo copied, ready to paste', { name: path.basename(file) });
    })
      .catch((e) => this.popup('Photo saved, not copied: {error}', { error: e.message }));
    return true;
  }

  _send({ owner, request }, on, fields) {
    return this.send(owner, { t: 'cam.capture', on, ...(request ? { request } : {}), ...fields });
  }

  _finish(stop = false) {
    const pending = this.pending;
    if (!pending) return;
    this.pending = null;
    clearTimeout(pending.timer);
    if (stop) this._send(pending, false);
  }

  ended(ctx, ws, request = '', disconnected = false) {
    const p = this.pending;
    if (!p || ctx?.deviceId !== p.owner.id || ws !== p.owner.conn) return;
    if (!disconnected && (request !== p.request || !this.live(p.owner))) return;
    this._finish();
    return true;
  }

  view() { return { waiting: this.waiting, mode: this.waiting ? this.pending.mode : '' }; }
}

// The picture onto the clipboard (electron: {clipboard, nativeImage}).
function copyPicture(electron, file, receipt) {
  const { writeClipImage } = require('./clipimage.js');
  let buf;
  if (receipt) {
    const { O_RDONLY, O_NOFOLLOW, O_NONBLOCK } = fs.constants;
    const fd = fs.openSync(file, O_RDONLY | (O_NOFOLLOW || 0) | (O_NONBLOCK || 0));
    try {
      const verify = () => {
        const live = statIdentity(fs.fstatSync(fd));
        if (!live || live.folder || !sameFile(receipt, live)) throw new Error('The received photo changed before it could be copied');
      };
      verify();
      buf = fs.readFileSync(fd);
      verify();
    } finally {
      fs.closeSync(fd);
    }
  } else buf = fs.readFileSync(file);
  const img = require('./imgsize.js').fromBuffer(electron.nativeImage, buf, require('./imgsize.js').PIXELS.PHOTO);
  if (img.isEmpty()) return Promise.reject(new Error('not a picture this computer reads'));
  return writeClipImage(electron.clipboard, img, /\.png$/i.test(file) ? buf : img.toPNG());
}

// An older iPhone app advertising only "capture" supports both actions.
function captureTarget(ctx, info, mode) {
  const owner = connectionOf(ctx);
  if (!owner || owner.conn.transport === 'embedded-tailnet') return null;
  const caps = Array.isArray(info?.caps) ? info.caps : [];
  if (ctx.os !== 'android') {
    if (ctx.os !== 'ios' || !caps.includes('capture')) return null;
    if ((caps.includes('capture.photo') || caps.includes('capture.scan')) && !caps.includes('capture.' + mode)) return null;
  }
  return { id: owner.deviceId, conn: owner.conn, os: ctx.os, captureBound: ctx.os === 'ios' && caps.includes('capture.bound') };
}

// The raw host route addresses the original phone even after the selected phone changes.
function captureContext(server, owner) {
  const ctx = server.clients ? server.clients.get(owner.id) : server.current;
  const live = connectionOf(ctx);
  return live?.deviceId === owner.id && live.conn === owner.conn && !live.conn.detached ? ctx : null;
}

function sendCapture(server, owner, msg) {
  const ctx = captureContext(server, owner);
  return !!ctx && server.send(ctx, msg) !== false;
}

function watchCapture(server, capture) {
  server.on('message', (m, ctx, ws) => {
    if (m.t === 'cam.capture' && m.on === false && capture.ended(ctx, ws, m.request || '') && m.ok === false) {
      capture.popup('Nothing arrived');
    }
  });
  server.on('closed', (ctx) => capture.ended(ctx, ctx?.ws, '', true));
}

module.exports = { PhonePhoto, copyPicture, captureTarget, captureContext, sendCapture, watchCapture, WAIT_MS };
