// TwinDesk FileSend offers. A real mac/filesend.js over a fake transport (an EventEmitter with
// current and sendToClient): an offer the transport refuses must not leave a ghost batch, must not
// let a later try deliver the same file twice, and must not make the outbox drop a paused entry.
// A double that returns nothing (undefined) is the old transport shape and still counts as sent.
// No Electron, no socket, no receiver, no real transfer.
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const P = require('../../shared/protocol.js');
const { FileSend } = require('../filesend.js');

const T = P.T;
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-filesend-offer-'));
process.on('exit', () => fs.rmSync(dir, { recursive: true, force: true }));
const a = path.join(dir, 'a.txt');
const b = path.join(dir, 'b.txt');
const c = path.join(dir, 'c.txt');
for (const [f, text] of [[a, 'aa'], [b, 'bbb'], [c, 'cccc']]) fs.writeFileSync(f, text);
const size = (f) => fs.statSync(f).size;

const settings = () => ({ files: { outboxHours: 0, dragEdge: true } });

// A fake peer transport. send(m, n) decides each send; by default everything goes.
function fakeServer(send = () => true) {
  const s = new EventEmitter();
  s.sent = []; // what the transport took
  s.calls = []; // every attempt, taken or refused
  s.current = { deviceId: 'pc1', name: 'Studio', ws: { readyState: 1, OPEN: 1, bufferedAmount: 0 } };
  s.sendToClient = (m) => {
    const r = send(m, s.calls.length);
    s.calls.push(m);
    if (r !== false) s.sent.push(m);
    return r;
  };
  return s;
}

const of = (s, t) => s.sent.filter((m) => m.t === t);
const tried = (s, t) => s.calls.filter((m) => m.t === t);

// 1. A sole offer the transport refuses: 0h Resume keeps the paused entry, and no batch is left.
{
  const s = fakeServer((m) => m.t !== T.FILE_OFFER);
  const sender = new FileSend(s, settings);
  const id = sender.outbox.keep([{ path: a, rel: 'a.txt', size: size(a) }], { why: 'paused', cont: 'first', peer: { id: 'pc1', name: 'Studio' } });
  const at = sender.outbox.view[0].at;
  assert.equal(sender.resume(id), false, 'a refused offer is not a delivery');
  assert.deepEqual(sender.outbox.view.map((e) => [e.state, e.at]), [['paused', at]], 'the paused entry stays as it was');
  assert.equal(sender.batches.size, 0, 'no ghost batch');
  assert.equal(sender.outgoing.size, 0, 'no file left offered');
  assert.equal(tried(s, T.FILE_OFFER).length, 1, 'the sole offer was tried');
  assert.equal(of(s, T.FILE_OFFER).length, 0, 'and the transport took none of it');
}

// 2. The second of three offers fails: the batch is not kept, nothing after it is offered, and the
//    one that went is cancelled so a retry cannot deliver it twice.
{
  let offers = 0;
  const s = fakeServer((m) => m.t !== T.FILE_OFFER || ++offers === 1);
  const sender = new FileSend(s, settings);
  assert.equal(sender.sendBatch([a, b, c], 'send'), null, 'a partly offered batch is not a send');
  assert.equal(sender.batches.size, 0, 'no ghost batch');
  assert.equal(sender.outgoing.size, 0, 'no file left offered');
  const went = of(s, T.FILE_OFFER);
  assert.deepEqual(went.map((m) => m.name), ['a.txt'], 'only the first offer went');
  assert.deepEqual(tried(s, T.FILE_OFFER).map((m) => m.name), ['a.txt', 'b.txt'], 'nothing after the failure is tried');
  assert.deepEqual(of(s, T.FILE_CANCEL), [{ t: T.FILE_CANCEL, id: went[0].id, batch: went[0].batch }], 'the delivered offer is withdrawn');
}

// 3. An old double returns undefined: only an explicit false is a failure.
{
  const s = fakeServer(() => undefined);
  const sender = new FileSend(s, settings);
  const r = sender.sendBatch([a, b], 'send');
  assert.equal(r && r.files, 2);
  assert.equal(sender.batches.size, 1);
  assert.equal(sender.outgoing.size, 2);
}

// 4. Paste keeps its owner on a batch that went, and leaves nothing behind when it did not.
{
  const s = fakeServer();
  const sender = new FileSend(s, settings);
  const r = sender.sendBatch([a], 'paste', 'paste-1');
  assert.equal(r && r.files, 1);
  assert.equal(sender.batches.get('paste-1').owner, s.current, 'a Direct paste batch knows its owner');

  const no = fakeServer((m) => m.t !== T.FILE_OFFER);
  const sender2 = new FileSend(no, settings);
  assert.equal(sender2.sendBatch([a], 'paste', 'paste-2'), null);
  assert.equal(sender2.batches.size, 0);
  assert.equal(sender2.outgoing.size, 0);
}

// 5. A receiver refusal of the only offer still retires the batch (the existing refusal path).
{
  const s = fakeServer();
  const sender = new FileSend(s, settings);
  sender.sendBatch([a], 'send');
  const offer = of(s, T.FILE_OFFER)[0];
  s.emit(`t:${T.FILE_REFUSE}`, { t: T.FILE_REFUSE, id: offer.id, why: 'not_allowed' }, s.current);
  assert.equal(sender.batches.size, 0);
  assert.equal(sender.outgoing.size, 0);
}

// 6. A session replacement in the middle of offering: the delivered offer is not withdrawn through
//    the new session, which never received it.
{
  let offers = 0;
  const s = fakeServer((m) => {
    if (m.t !== T.FILE_OFFER) return true;
    if (++offers === 1) return true;
    s.current = { deviceId: 'pc2', name: 'Other', ws: { readyState: 1, OPEN: 1, bufferedAmount: 0 } };
    return false;
  });
  const sender = new FileSend(s, settings);
  assert.equal(sender.sendBatch([a, b, c], 'send'), null);
  assert.equal(sender.batches.size, 0, 'no ghost batch');
  assert.equal(sender.outgoing.size, 0, 'no file left offered');
  assert.deepEqual(of(s, T.FILE_CANCEL), [], 'no withdrawal goes to the replacement');
}

console.log('filesend offer: ok');
