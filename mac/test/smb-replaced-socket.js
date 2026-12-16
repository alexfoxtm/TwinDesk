// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Direct mode network folders: mac/smb.js listens for smb.offer, smb.revoke and smb.state on the
// server, which delivers them for any authenticated socket. Only the live session's primary
// socket may set or clear the PC's offer, unmount it, or change our share's peer: after a newer
// client replaced an older one, or after a resume left the old socket as a fallback, what it
// still had queued changes nothing. Messages the app sends itself carry no ws and are still
// decided by the live context.
// Offline: a stub server and helper; nothing is mounted and no port is opened.
// Run with: node mac/test/smb-replaced-socket.js
'use strict';

const assert = require('assert');
const Module = require('module');
const { EventEmitter } = require('events');

// smb.js loads electron for safeStorage and shell; stub it before the require.
const load = Module._load;
Module._load = function (id, ...args) {
  if (id === 'electron') {
    return {
      shell: {},
      safeStorage: {
        decryptString: () => '',
        decryptStringAsync: () => Promise.resolve({ result: null }),
        encryptString: (s) => Buffer.from(String(s)),
      },
    };
  }
  return load.call(this, id, ...args);
};
const { Smb } = require('../smb.js');
Module._load = load;

const tick = () => new Promise((r) => setImmediate(r));

function fixture() {
  const server = new EventEmitter();
  server.sendToClient = () => {};
  const unmounts = [];
  const helper = {
    on() {},
    request: async (name, args) => { if (name === 'smbUnmount') unmounts.push(args); return {}; },
  };
  const settings = { smb: { sharing: false, connectPc: false } }; // no mount attempt: nothing to reach
  const smb = new Smb({ server, helper, getSettings: () => settings, saveSettings() {} });
  const ctx = (address, released = false) => ({ address, ws: {}, authed: true, released });
  const send = (t, msg, from, ws = from.ws) => server.emit(`t:${t}`, msg, from, ws);
  const inject = (t, msg, from) => server.emit(`t:${t}`, msg, from); // the app's own send: no ws
  return { server, smb, ctx, send, inject, unmounts };
}

const OFFER = { share: 'pc-share', user: 'u', password: 'p', port: 445 };

(async () => {
  // SMB_OFFER: a replaced or fallback socket sets no offer; the live primary sets its own, and
  // so does a message with no socket for the live context.
  {
    const f = fixture();
    const live = f.ctx('10.0.0.5');
    const replaced = f.ctx('10.0.0.9', true);
    f.server.current = live;

    f.send('smb.offer', OFFER, replaced);
    assert.strictEqual(f.smb.offer, null, 'a replaced socket sets no offer');

    f.send('smb.offer', OFFER, live);
    assert.strictEqual(f.smb.offer?.share, 'pc-share', 'the live session sets its own offer');
    assert.strictEqual(f.smb.offer?.host, '10.0.0.5', 'the offer keeps the live context\'s address');

    f.send('smb.offer', { ...OFFER, share: 'fallback' }, live, {});
    assert.strictEqual(f.smb.offer?.share, 'pc-share', 'the fallback socket sets no offer');

    f.inject('smb.offer', { ...OFFER, share: 'injected' }, live);
    assert.strictEqual(f.smb.offer?.share, 'injected', 'an injected message with no socket still applies');

    // A newer client replaced the one that was live: its queued offer changes nothing either,
    // even though this fixture never marked it released.
    const newer = f.ctx('10.0.0.7');
    f.server.current = newer;
    f.send('smb.offer', { ...OFFER, share: 'old' }, live);
    assert.strictEqual(f.smb.offer?.share, 'injected', 'a context replaced later sets no offer');
    f.send('smb.offer', { ...OFFER, share: 'new' }, newer);
    assert.strictEqual(f.smb.offer?.share, 'new', 'the new live session applies');
  }

  // SMB_REVOKE: a replaced or fallback socket clears no offer and unmounts nothing; the live
  // primary does both.
  {
    const f = fixture();
    const live = f.ctx('10.0.0.5');
    const replaced = f.ctx('10.0.0.9', true);
    f.server.current = live;

    f.send('smb.offer', OFFER, live);
    f.smb.mount = { path: '/Volumes/pc-share', error: null, busy: false };

    f.send('smb.revoke', { share: 'pc-share' }, replaced);
    assert.strictEqual(f.smb.offer?.share, 'pc-share', 'a replaced socket clears no offer');
    assert.strictEqual(f.smb.mount.path, '/Volumes/pc-share', 'a replaced socket unmounts nothing');
    assert.deepStrictEqual(f.unmounts, [], 'a replaced socket asks for no unmount');

    f.send('smb.revoke', { share: 'pc-share' }, live, {});
    assert.strictEqual(f.smb.offer?.share, 'pc-share', 'the fallback socket clears no offer');
    assert.strictEqual(f.smb.mount.path, '/Volumes/pc-share', 'the fallback socket unmounts nothing');
    assert.deepStrictEqual(f.unmounts, [], 'the fallback socket asks for no unmount');

    f.send('smb.revoke', { share: 'pc-share' }, live);
    assert.strictEqual(f.smb.offer, null, 'the live session clears its offer');
    assert.strictEqual(f.smb.mount.path, null, 'the live session unmounts');
    await tick();
    assert.deepStrictEqual(f.unmounts, [{ path: '/Volumes/pc-share' }], 'the live session asks for the unmount');
  }

  // SMB_STATE: a replaced or fallback socket changes no peer; the live primary does.
  {
    const f = fixture();
    const live = f.ctx('10.0.0.5');
    const replaced = f.ctx('10.0.0.9', true);
    f.server.current = live;

    f.send('smb.state', { mounted: true }, replaced);
    assert.strictEqual(f.smb.share.peer, null, 'a replaced socket changes no peer');

    f.send('smb.state', { mounted: true }, live, {});
    assert.strictEqual(f.smb.share.peer, null, 'the fallback socket changes no peer');

    f.send('smb.state', { mounted: true }, live);
    assert.deepStrictEqual(f.smb.share.peer, { mounted: true, error: null }, 'the live session sets the peer');

    f.inject('smb.state', { mounted: false, error: 'gone' }, live);
    assert.deepStrictEqual(f.smb.share.peer, { mounted: false, error: 'gone' }, 'an injected message with no socket still applies');
  }

  // With no tracked session (the SMB tests' stub server), a released context is still refused.
  {
    const f = fixture();
    f.send('smb.offer', OFFER, f.ctx('10.0.0.5'));
    assert.strictEqual(f.smb.offer?.share, 'pc-share', 'a live context applies without a current session');
    f.send('smb.revoke', {}, f.ctx('10.0.0.5', true));
    assert.strictEqual(f.smb.offer?.share, 'pc-share', 'a released context is refused without a current session');
  }

  console.log('mac replaced-socket smb ok');
})().catch((e) => { console.error(e); process.exit(1); });
