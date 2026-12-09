// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { menuBarTitle } = require('../menu-bar-title.js');

const track = { title: 'A song', artist: 'An artist' };
const transfer = ' ↓37% ↑12%';

test('a ringing call name takes precedence over transfer progress and the track', () => {
  const call = { state: 'ringing', name: 'Morgan', number: '5550100' };
  assert.equal(menuBarTitle({ call, track, transfer }), 'Morgan');
});

test('an offhook call without a name uses its number before transfer progress and the track', () => {
  const call = { state: 'offhook', name: '', number: '5550100' };
  assert.equal(menuBarTitle({ call, track, transfer }), '5550100');
});

test('transfer progress is returned unchanged when there is no call', () => {
  assert.equal(menuBarTitle({ track, transfer }), transfer);
});

test('the track title is used when there is no call or transfer', () => {
  assert.equal(menuBarTitle({ track, transfer: '' }), track.title);
});

test('empty sources give an empty menu bar title', () => {
  assert.equal(menuBarTitle({ call: null, track: null, transfer: '' }), '');
});

test('a long caller name is capped at 40 characters', () => {
  const call = { state: 'ringing', name: 'a'.repeat(39) + '🎵z' };
  assert.equal(menuBarTitle({ call }), 'a'.repeat(39) + '🎵');
});
