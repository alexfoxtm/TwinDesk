// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A message on the socket (shared/ios-links.js): a link or cable message is taken only off the
// session's outbound socket. A message with no socket is still taken; one carried on another
// socket is not, so a stale socket cannot move a link or a cable.
// Run with: node --test shared/test/ios-links-socket.test.js
'use strict';

const assert = require('assert');
const { test } = require('node:test');

const P = require('../protocol.js');
const { IosLinks } = require('../ios-links.js');

const T = P.T;
const UDID = '00008030-000969E80ABB802E';
const PHONE = 'ed082165e4aa7048fba4daaac2953133';
const live = { readyState: 1 };
const other = { readyState: 1 };

function rig() {
  const handlers = new Map();
  const bus = {
    on: (t, fn) => handlers.set(t, fn),
    onPeer: () => {},
    connectedIds: () => [],
    send: () => true,
  };
  const sessions = new Map();
  const links = new IosLinks({
    hub: { bus, device: { id: 'mac' }, sessions },
    store: { get: () => ({}), set: () => {} },
    ask: () => Promise.resolve(null),
  });
  sessions.set('win', { outbound: () => live });
  return { handlers, links };
}

const linksMsg = () => ({ t: T.IOS_LINKS, links: { [UDID]: { phone: PHONE, name: 'iPhone', at: 10 } } });
const cableMsg = () => ({ t: T.IOS_CABLE, phones: [{ phone: PHONE, udid: UDID, control: true }] });

test('ios.links: the outbound socket and no socket are taken, another socket is not', () => {
  let r = rig();
  r.handlers.get(T.IOS_LINKS)(linksMsg(), 'win', null, other);
  assert.strictEqual(r.links.phoneOf(UDID), '', 'a stale socket changes nothing');
  r = rig();
  r.handlers.get(T.IOS_LINKS)(linksMsg(), 'win');
  assert.strictEqual(r.links.phoneOf(UDID), PHONE, 'no socket is taken as before');
  r = rig();
  r.handlers.get(T.IOS_LINKS)(linksMsg(), 'win', null, live);
  assert.strictEqual(r.links.phoneOf(UDID), PHONE, 'the outbound socket is taken');
});

test('ios.cable: the outbound socket and no socket are taken, another socket is not', () => {
  const cable = [{ phone: PHONE, udid: '00008030000969E80ABB802E', control: true }];
  let r = rig();
  r.handlers.get(T.IOS_CABLE)(cableMsg(), 'win', null, other);
  assert.strictEqual(r.links.cables.has('win'), false, 'a stale socket changes nothing');
  r = rig();
  r.handlers.get(T.IOS_CABLE)(cableMsg(), 'win');
  assert.deepStrictEqual(r.links.cables.get('win'), cable, 'no socket is taken as before');
  r = rig();
  r.handlers.get(T.IOS_CABLE)(cableMsg(), 'win', null, live);
  assert.deepStrictEqual(r.links.cables.get('win'), cable, 'the outbound socket is taken');
});
