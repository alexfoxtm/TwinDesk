// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The native notification's Reply placeholder and its "Not sent" subtitle follow the
// host language through the same translation the OTP buttons use, and the English key
// stays the fallback. The reply offer and its routing are unchanged: a refused reply
// still comes back with the typed words, an accepted one shows nothing extra.
// Run with: node --test mac/test/notif-native-labels.test.js
'use strict';

const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const Module = require('node:module');
const { test } = require('node:test');
const P = require('../../shared/protocol.js');

const T = P.T;

// Fake system notifications: capture each one and its options.
const shown = [];
class FakeNotification extends EventEmitter {
  static isSupported() { return true; }
  constructor(opts) {
    super();
    this.opts = opts;
    shown.push(this);
  }
  show() { this.shown = true; }
  close() { this.emit('close'); }
}

const electron = {
  Notification: FakeNotification,
  nativeImage: {},
  globalShortcut: {},
  app: Object.assign(new EventEmitter(), { getLocale: () => 'en' }),
};
const load = Module._load;
Module._load = function (id, ...args) {
  return id === 'electron' ? electron : load.call(this, id, ...args);
};
test.after(() => { Module._load = load; });

const { Notifs } = require('../notifs.js');

const PEER = { deviceId: 'phone-1', name: 'Pixel', os: P.OS.ANDROID, authed: true, pairId: 'pair-1' };

function fixture(language = 'en') {
  shown.length = 0;
  const socket = {};
  const server = new EventEmitter();
  server.current = { ...PEER };
  server.outbound = () => socket;
  let accept = false;
  const sent = [];
  server.sendToClient = (m) => { sent.push(m); return accept; };
  const helper = new EventEmitter();
  helper.running = false;
  const settings = { notifs: { receive: true }, ui: { language } };
  const notifs = new Notifs({ server, helper, getSettings: () => settings, saveSettings: () => {} });
  const post = (extra = {}) => server.emit(`t:${T.NOTIF}`, {
    id: 'fixture-1', app: 'com.google.android.apps.messaging', appName: 'Messages',
    title: 'Fixture', body: 'Fixture body', at: Date.now(), user: 'own',
    reply: true, replyVersion: 'fixture-version', ...extra,
  }, server.current, socket);
  return { notifs, server, post, sent, accept: (v) => { accept = v; } };
}

test('the native Reply placeholder follows the host language', () => {
  const en = fixture('en');
  en.post();
  assert.equal(shown.length, 1, 'the phone notification shows as a system notification');
  assert.equal(shown[0].opts.hasReply, true, 'the reply offer is still passed through');
  assert.equal(shown[0].opts.replyPlaceholder, 'Reply');

  const ru = fixture('ru');
  ru.post();
  assert.equal(shown.length, 1);
  assert.equal(shown[0].opts.replyPlaceholder, 'Ответить', 'the host language translates the placeholder');
});

test('a notification with no reply offer gets no Reply row', () => {
  const f = fixture('en');
  f.post({ reply: false });
  assert.equal(shown.length, 1);
  assert.equal(shown[0].opts.hasReply, undefined);
  assert.equal(shown[0].opts.replyPlaceholder, undefined);
});

test('a refused native reply says Not sent in the host language', () => {
  const f = fixture('ru');
  f.post();
  shown[0].emit('reply', {}, 'Synthetic draft');
  assert.equal(f.sent.length, 1, 'the reply was tried on the same route');
  assert.equal(f.sent[0].t, 'notif.reply', 'the same reply message is sent');
  assert.equal(shown.length, 2, 'the refused words come back in a notification');
  assert.equal(shown[1].opts.subtitle, 'Не отправлено', 'the host language translates the subtitle');
  assert.equal(shown[1].opts.body, 'Synthetic draft', 'the typed words are kept');
});

test('an accepted native reply shows no Not sent notification', () => {
  const f = fixture('en');
  f.accept(true);
  f.post();
  shown[0].emit('reply', {}, 'Synthetic draft');
  assert.equal(f.sent.length, 1);
  assert.equal(shown.length, 1, 'nothing comes back when the reply was sent');
});

test('the English key is the fallback when the translation runtime fails', () => {
  const f = fixture('ru');
  const stub = Module._load;
  Module._load = function (id, ...args) {
    if (id === '../shared/i18n.js') throw new Error('fixture: no translation runtime');
    return stub.call(this, id, ...args);
  };
  try {
    assert.equal(f.notifs._tr('Reply'), 'Reply');
    assert.equal(f.notifs._tr('Copy {code}', { code: '123456' }), 'Copy 123456', 'the fallback still fills its data');
  } finally {
    Module._load = stub;
  }
});
