// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// mac/audio.js setRoute: the mixer's owner reaches every Routes branch, so a delayed edit is still
// refused by the receiver when another device is behind the route by then. Dropping it from the
// route branch or from System default (clearRemote) would let a stale edit apply. The method is
// called on the prototype with a recording routes, no device or sound.
// Run: node mac/test/audio-route-owner.js
'use strict';

const assert = require('assert');
const Module = require('module');
const { EventEmitter } = require('events');

const load = Module._load;
Module._load = function (id, ...args) {
  if (id === 'electron') return { BrowserWindow: class {}, ipcMain: new EventEmitter() };
  return load.call(this, id, ...args);
};
const { Audio } = require('../audio.js');
Module._load = load;

const calls = [];
const audio = Object.create(Audio.prototype);
audio.routes = {
  setRemote(outs, owner) { calls.push(['setRemote', outs, owner]); return true; },
  clearRemote(owner) { calls.push(['clearRemote', owner]); return true; },
  setLocal(outs, owner) { calls.push(['setLocal', outs, owner]); return true; },
  clear(owner) { calls.push(['clear', owner]); return true; },
};

const outs = [{ id: 'spk1', vol: 1 }];
audio.setRoute('out', outs, 'peer-a');
assert.deepStrictEqual(calls.pop(), ['setRemote', outs, 'peer-a'], 'a route names the device it was made on');
audio.setRoute('out', null, 'peer-a');
assert.deepStrictEqual(calls.pop(), ['clearRemote', 'peer-a'], 'and so does System default');
audio.setRoute('in', outs, 'peer-a');
assert.deepStrictEqual(calls.pop(), ['setLocal', outs, 'peer-a'], 'the same both ways');
audio.setRoute('in', null, 'peer-a');
assert.deepStrictEqual(calls.pop(), ['clear', 'peer-a'], 'including System default');

console.log('audio route owner: every Routes branch gets the mixer’s device name');
