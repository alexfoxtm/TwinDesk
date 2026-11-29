// TwinDesk — GPL-3.0, see LICENSE.
'use strict';

const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { test } = require('node:test');
const { Hub } = require('../hub');
const { OS } = require('../../../shared/protocol.js');

test('Computers exposes only bounded status to the current authenticated iPad socket', () => {
  const sent = [];
  const host = Object.assign(new EventEmitter(), {
    clients: new Map(), https: new EventEmitter(), socketFor: c => c.ws, setPrimary() {},
    send(c, m) { sent.push([c, m]); return true; },
  });
  const links = Object.assign(new EventEmitter(), { list: () => [], get: () => null, bindServer() {} });
  const hub = new Hub({ device: { id: 'studio', name: 'Mac Studio' }, links, mesh: null, server: host });
  const ws = () => ({ readyState: 1 });
  const add = (id, os) => {
    const c = { authed: true, deviceId: id, name: id, os, transport: 'ip', ws: ws(), address: '192.0.2.2' };
    host.clients.set(id, c);
    host.emit('client', c);
    return c;
  };
  const pad = add('ipad', OS.IOS);
  const galaxy = add('galaxy', OS.ANDROID);
  const mac = add('mini', OS.MAC);
  pad.alt = ws();
  host.emit('message', { t: 'mesh.ask' }, pad, pad.alt);
  host.emit('message', { t: 'mesh.ask' }, galaxy, galaxy.ws);
  host.emit('message', { t: 'mesh.ask' }, mac, mac.ws);
  assert.equal(sent.filter(([, m]) => m.t === 'mesh.view').length, 0);
  host.emit('message', { t: 'mesh.ask' }, pad, pad.ws);
  const [[recipient, view]] = sent.filter(([, m]) => m.t === 'mesh.view');
  assert.equal(recipient, pad);
  assert.deepEqual(view, { t: 'mesh.view', devices: [
    { id: 'studio', name: 'Mac Studio', os: 'mac', self: true, online: true, on: true },
    { id: 'mini', name: 'mini', os: 'mac', online: true, on: true },
  ] });
  assert.equal(hub.selectedId, pad.deviceId);

  const asked = [];
  hub.bus.on('mesh.ask', (_m, from) => asked.push(from));
  host.emit('message', { t: 'mesh.ask' }, pad, pad.alt);
  host.emit('message', { t: 'mesh.ask' }, pad, pad.ws);
  host.emit('message', { t: 'mesh.ask' }, galaxy, galaxy.ws);
  host.emit('message', { t: 'mesh.ask' }, mac, mac.ws);
  assert.deepEqual(asked, ['ipad', 'galaxy', 'mini']);
  assert.equal(sent.filter(([, m]) => m.t === 'mesh.view').length, 1, 'the manager handles the live request once');
});

test('Mac Mesh Chats can initialize before the phone services exist', (t) => {
  const { readFileSync, mkdtempSync, rmSync } = require('node:fs');
  const { tmpdir } = require('node:os');
  const { join } = require('node:path');
  const { runInNewContext } = require('node:vm');
  const { Chats } = require('../../../shared/chats.js');
  const dir = mkdtempSync(join(tmpdir(), 'td-chats-start-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const source = readFileSync(join(__dirname, '../main.js'), 'utf8');
  const adapter = source.match(/^const phonesLink = \{[\s\S]*?^\};/m)[0];
  const context = { svc: undefined };
  const phones = runInNewContext(adapter + '\nphonesLink;', context);
  const bus = Object.assign(new EventEmitter(), { connectedIds: () => [], onPeer() {} });
  const chats = new Chats({
    mesh: { bus, isPhone: () => true }, who: () => phones.current?.deviceId || '',
    socket: () => phones.current?.conn || null, dir, want: () => true,
  });
  assert.equal(chats.chatSocket, null);
  const conn = { readyState: 1 };
  context.svc = { phone: { active: { link: { current: { deviceId: 'galaxy', conn } } } } };
  chats.sync();
  assert.equal(chats.chatSocket, conn);
});
