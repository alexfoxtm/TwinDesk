// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Camera › Take a photo with the phone, and Camera › Scan document (Mac, Windows, Linux, one-to-one
// and Multi-device; an Android phone, or an iPhone whose app says 'capture' in phone.info caps). The
// phone's own camera opens (cam.capture: Android's CaptureActivity.kt, the iPhone's Capture.swift,
// which scans with the system's document camera). A photo comes back as a received picture and is put on the clipboard. A scan
// comes back as a received PDF and stays with received files: it is not copied as a picture.
// One photo: the camera closes after it. A scan stays open on the phone until the PDF is sent, or
// until Back. Nothing runs between: no timer, it's looked at when a batch of files arrives.
//
//   const pp = new PhonePhoto({ send, phoneOn, popup, copy });
//   pp.take(); pp.scan();  on every received batch: pp.arrived(placed) → true when it was the photo or the PDF
//   on the phone's cam.capture {on: false}, or when the phone is gone: pp.ended()
'use strict';

const path = require('path');
const { randomUUID } = require('node:crypto');

const WAIT_MS = 5 * 60000; // the camera stays open this long at most
const PICTURE = /\.(jpe?g|png|webp|heic|heif)$/i;
const PDF = /\.pdf$/i;

class PhonePhoto {
  // send(msg) to the phone; phoneOn() → an Android phone is connected; popup(key, vars);
  // copy(file) → Promise: the picture on the clipboard. A scan never calls copy.
  constructor({ send, phoneOn, target, popup = () => {}, copy, now = Date.now }) {
    Object.assign(this, { send, phoneOn, target, popup, copy, now });
    this.until = 0;
    this.mode = ''; // 'photo' | 'scan' while waiting, '' otherwise
  }

  get waiting() { return !!this.until && this.now() < this.until; }

  take() { return this._begin('photo'); }

  scan() { return this._begin('scan'); }

  // A new request replaces one that is still waiting, and tells the phone to close the camera it had open.
  _begin(mode) {
    const target = this.target?.(mode);
    const can = this.target ? !!target : this.phoneOn();
    if (!can) { this.popup('Connect your phone'); return false; }
    if (this.waiting) this._stop();
    this.owner = target || null;
    this.request = target?.bound ? randomUUID() : '';
    this.mode = mode;
    this.until = this.now() + WAIT_MS;
    const ask = { t: 'cam.capture', on: true, ...(this.request ? { request: this.request } : {}) };
    if (mode === 'scan') {
      this.send({ ...ask, mode: 'scan' }); // older Android apps take an ordinary photo
      this.popup('Scan the document on your phone');
    } else {
      this.send({ ...ask, once: true });
      this.popup('Take the photo on your phone');
    }
    return true;
  }

  // A batch of received files. While waiting for a photo, the first picture is it. While waiting for
  // a scan, the first PDF is it (a picture is left for the normal received-files notice). The file
  // already went through received files; true only skips that generic notice.
  arrived(placed, { from, batch } = {}) {
    if (!this.waiting) { this.ended(); return false; }
    if (from && this.owner && from !== this.owner.id) return false;
    if (this.request && this.request !== batch) return false;
    const scan = this.mode === 'scan';
    const file = (placed || []).find((p) => typeof p === 'string' && (scan ? PDF : PICTURE).test(p));
    if (!file) return false;
    this._stop();
    this.ended();
    if (scan) {
      this.popup('Document scan saved: {name}', { name: path.basename(file) });
      return true;
    }
    Promise.resolve().then(() => this.copy(file))
      .then(() => this.popup('Photo copied, ready to paste', { name: path.basename(file) }))
      .catch((e) => this.popup('Photo saved, not copied: {error}', { error: e.message }));
    return true;
  }

  _stop() {
    const target = this.target?.(this.mode);
    const current = this.owner ? target?.id === this.owner.id && target.conn === this.owner.conn : this.phoneOn?.();
    if (current) this.send({ t: 'cam.capture', on: false, ...(this.request ? { request: this.request } : {}) });
  }

  // The camera closed, or its phone disconnected. Unrelated phones cannot end its wait.
  ended(from, request) {
    if (from && this.owner && from !== this.owner.id) return;
    if (request !== undefined && this.request && request !== this.request) return;
    this.until = 0;
    this.mode = '';
    this.owner = null;
    this.request = '';
  }

  view() { return { waiting: this.waiting, mode: this.waiting ? this.mode : '' }; }
}

// The picture onto the clipboard (electron: {clipboard, nativeImage}).
function copyPicture(electron, file) {
  const fs = require('fs');
  const { writeClipImage } = require('./clipimage.js');
  const buf = fs.readFileSync(file);
  const img = electron.nativeImage.createFromBuffer(buf);
  if (img.isEmpty()) return Promise.reject(new Error('not a picture this computer reads'));
  return writeClipImage(electron.clipboard, img, /\.png$/i.test(file) ? buf : img.toPNG());
}

// An older iPhone app advertising only "capture" supports both actions.
function captureTarget(ctx, info, mode) {
  if (!ctx) return null;
  const caps = Array.isArray(info?.caps) ? info.caps : [];
  if (ctx.os !== 'android') {
    if (ctx.os !== 'ios' || !caps.includes('capture')) return null;
    if ((caps.includes('capture.photo') || caps.includes('capture.scan')) && !caps.includes('capture.' + mode)) return null;
  }
  return { id: ctx.deviceId, conn: ctx.conn || ctx.ws, bound: ctx.os === 'ios' && caps.includes('capture.bound') };
}

module.exports = { PhonePhoto, copyPicture, captureTarget, WAIT_MS };
