// TwinDesk — GPL-3.0, see LICENSE.
'use strict';

const { randomUUID } = require('crypto');
const P = require('./protocol.js');
const PHOTO = /^i[0-9]{1,18}$/;
const SHA256 = /^[0-9a-f]{64}$/;
const IDLE_MS = 10 * 60_000;

class PhotoMove {
  constructor(drop, emit) {
    this.drop = drop;
    this.emit = emit;
    this.op = null;
  }

  start(ids, phone, route, live, send) {
    if (this.op || !Array.isArray(ids) || !ids.length || ids.length > 300 ||
        [...ids].some((id) => typeof id !== 'string' || !PHOTO.test(id)) || new Set(ids).size !== ids.length) return false;
    let target;
    try { target = this.drop.photoMoveDestination(); } catch {
      this.emit({ t: P.T.MEDIA_MOVE, phone, state: 'destination' });
      return false;
    }
    const op = { id: randomUUID(), ids: [...ids], phone, route, live, send, target, copies: new Map() };
    if (!this.drop.reservePhotoMove(op)) {
      this.emit({ t: P.T.MEDIA_MOVE, phone, state: 'busy' });
      return false;
    }
    this.op = op;
    void this.copy(op);
    return true;
  }

  current(op) {
    return this.op === op && op.live();
  }

  report(op, state) {
    op.state = state;
    this.emit({ t: P.T.MEDIA_MOVE, op: op.id, phone: op.phone, key: op.route.key, state, done: op.copies.size,
      total: op.ids.length, folder: op.target.dir });
  }

  message(op, a, fields = {}) {
    try {
      return op.send({ t: P.T.MEDIA_MOVE, a, op: op.id, ...fields });
    } catch {
      return false;
    }
  }

  timeout(op) {
    clearTimeout(op.timer);
    op.timer = setTimeout(() => this.end(op.state === 'checking' || op.state === 'waiting' ? 'unconfirmed' : 'stale'), IDLE_MS);
    op.timer.unref();
  }

  async copy(op) {
    clearTimeout(op.timer);
    this.report(op, 'copying');
    for (const id of op.ids) {
      if (op.copies.has(id)) continue;
      if (!this.current(op)) return;
      const batch = randomUUID();
      let copy;
      try {
        copy = await this.drop.fetchMoveItem(op, batch, () => this.message(op, 'get', { id, batch, ids: op.ids }), id);
      } catch { copy = null; }
      if (!this.current(op)) return;
      if (copy && Number.isSafeInteger(copy.size) && copy.size > 0 && SHA256.test(copy.sha256)) op.copies.set(id, copy);
      this.report(op, 'copying');
    }
    this.drop.rememberPhotoMove(op);
    this.report(op, op.copies.size === op.ids.length ? 'verified' : 'partial');
    this.timeout(op);
  }

  act(a, id) {
    const op = this.op;
    if (!op || op.id !== id || !this.current(op)) return false;
    if (a === 'end') { this.end('kept'); return true; }
    if (a === 'retry' && op.state === 'partial') { void this.copy(op); return true; }
    if (a !== 'trash') return false;
    if (op.state === 'verified') { this.report(op, 'armed'); return true; }
    if (op.state !== 'armed') return false;
    void this.trash(op);
    return true;
  }

  async trash(op) {
    this.report(op, 'rechecking');
    try {
      await this.drop.recheckPhotoMove(op);
    } catch {
      if (this.current(op)) this.end('changedCopy');
      return;
    }
    if (!this.current(op)) return;
    const items = op.ids.map((id) => {
      const { size, sha256 } = op.copies.get(id);
      return { id, size, sha256 };
    });
    this.report(op, 'checking');
    if (this.message(op, 'trash', { items }) === false) return this.end('stale');
    if (this.current(op)) this.timeout(op);
  }

  answer(m) {
    const op = this.op;
    if (!op || !this.current(op) || m.op !== op.id || m.a !== 'trash') return;
    if (op.state === 'checking' && m.ok === true && m.confirm === op.ids.length) {
      this.report(op, 'waiting');
      this.timeout(op);
    } else if (op.state === 'checking' && m.ok === false) {
      this.end(m.why === 'changed' ? 'changedOriginal' : 'refused');
    } else if (op.state === 'waiting' && m.ok === false) {
      this.end('unconfirmed');
    } else if (op.state === 'waiting' && m.ok === true && m.trashed === op.ids.length) {
      this.end('done');
    }
  }

  check() {
    if (this.op && !this.op.live()) this.end('stale');
  }

  end(state = 'stale') {
    const op = this.op;
    if (!op) return;
    clearTimeout(op.timer);
    this.op = null;
    this.drop.releasePhotoMove(op);
    this.drop.rememberPhotoMove(op);
    this.message(op, 'end');
    // After a request was posted only the phone can establish its outcome.
    if ((state === 'stale' || state === 'kept') && ['checking', 'waiting'].includes(op.state)) state = 'unconfirmed';
    this.report(op, state);
  }
}

module.exports = { PhotoMove, SHA256 };
