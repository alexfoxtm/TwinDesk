// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The native half of mac/keychain.js: twindesk-keychain (mac-helper/Sources/twindesk-keychain),
// which uses SecItem with kSecUseDataProtectionKeychain. The item is the app's own, and no
// kSecAttrAccessGroup is passed: macOS puts it in the access group this app's signature gives it,
// so TwinDesk never names, or reads, another app's group.
//
// The secret goes in on stdin and comes out on stdout; argv carries only the operation and the
// fixed item names from OWN_ITEMS, so nothing secret is ever in a process listing or a log line.
'use strict';

const { spawnSync } = require('child_process');
const { ownItem } = require('./keychain.js');

const TIMEOUT_MS = 10000;
const MAX_OUT = 1024 * 1024;

// helper: the signed binary's path. run: child_process.spawnSync, for the test.
function create({ helper, run = spawnSync, timeout = TIMEOUT_MS } = {}) {
  if (typeof helper !== 'string' || !helper) throw new Error('the keychain helper path is missing');

  function call(op, name, input) {
    const item = ownItem(name); // refuses a name this app does not own before any process starts
    const result = run(helper, [op, item.service, item.account], {
      input: input ?? Buffer.alloc(0),
      timeout,
      maxBuffer: MAX_OUT,
      encoding: 'buffer',
    });
    if (result.error) throw result.error;
    // 3 is "no such item", the only non-zero exit that is an answer rather than a failure.
    if (result.status === 3) return null;
    if (result.status !== 0) throw new Error(`the keychain helper failed (${result.status})`);
    return Buffer.from(result.stdout || '');
  }

  return {
    get: (name) => call('get', name),
    set: (name, data) => { call('set', name, Buffer.from(data)); },
    remove: (name) => { call('delete', name); },
  };
}

module.exports = { create, TIMEOUT_MS };
