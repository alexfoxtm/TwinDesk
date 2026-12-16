// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// shared/ui-ios-sign.js builds and updates through every state without throwing (a stand-in DOM and
// UI kit), sends the password once and clears the field, and asks before Keep a copy.
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');

class El {
  constructor(tag) { this.tag = tag; this.children = []; this.dataset = {}; this.hidden = false; this.value = ''; this.textContent = ''; this.className = ''; this.attrs = {}; this.style = {}; this.parent = null; }
  append(...c) { for (const x of c) { if (x instanceof El) x.parent = this; this.children.push(x); } }
  focus() { document.activeElement = this; }
  remove() { if (this.parent) this.parent.children.splice(this.parent.children.indexOf(this), 1); this.parent = null; }
  showModal() { this.open = true; this.opener = document.activeElement; }
  close() { this.open = false; this.opener?.focus(); }
  replaceChildren(...c) { this.children = []; this.append(...c); }
  insertBefore(n, ref) {
    if (n.parent) n.parent.children.splice(n.parent.children.indexOf(n), 1);
    n.parent = this;
    this.children.splice(this.children.indexOf(ref), 0, n);
  }
  get nextSibling() { return this.parent ? this.parent.children[this.parent.children.indexOf(this) + 1] || null : null; }
  get firstChild() { return this.children[0]; }
  setAttribute(k, v) { this.attrs[k] = v; }
  getAttribute(k) { return Object.prototype.hasOwnProperty.call(this.attrs, k) ? this.attrs[k] : null; }
  get classList() { const e = this; return { add: (c) => { e.className += ` ${c}`; }, toggle: (c, on) => { e.className = e.className.split(' ').filter((x) => x !== c).concat(on ? [c] : []).join(' '); } }; }
  querySelector(sel) { return sel === '.card-title span' ? this.titleSpan : null; }
  get text() { return [this.textContent, ...this.children.map((c) => (c instanceof El ? c.text : ''))].join(' '); }
}
const el = (tag, props = {}, children = []) => {
  const e = new El(tag);
  for (const [k, v] of Object.entries(props)) { if (k === 'class') e.className = v; else if (k === 'text') e.textContent = v; else if (k === 'attrs') Object.assign(e.attrs, v); else e[k] = v; }
  for (const c of [].concat(children)) if (c) e.append(c);
  return e;
};
const sent = [];
const tabs = [];
global.window = {};
global.document = { addEventListener() {}, removeEventListener() {}, querySelector: () => null, createElementNS: (ns, tag) => new El(tag) };
Object.defineProperty(global, 'navigator', { value: { platform: 'MacIntel' }, configurable: true });
const went = [];
global.UI = {
  el, tab: (d) => tabs.push(d), go: (id) => went.push(id),
  api: { iosSign: (o) => sent.push(o), iosSignIpa: () => sent.push({ a: 'pick' }) },
  note: (kind, text) => { const n = el('div', { class: `note ${kind}`, text }); n.set = (t) => { n.textContent = t || ''; n.hidden = !t; }; return n; },
  button: (label, onClick) => { const b = el('button', { text: label }); b.click = onClick; return b; },
  row: (label, hint, controls = [], o = {}) => { const r = el('div', { text: label }, controls); r.hintText = hint; r.setHint = (h) => { r.hintText = h; }; r.label = el('span'); r.click = o.onClick; return r; },
  card: (title, rows, o = {}) => { const span = el('span', { text: title }); const c = el('section', { text: title }, [...(o.actions || []), ...rows]); c.titleSpan = span; return c; },
  switch: (onChange) => { const e = el('input', { change: onChange }); return { el: e, on: onChange, set: (v) => { e.checked = !!v; } }; },
  select: (options, onChange) => { const e = el('select'); e.change = (v) => { e.value = v; onChange(v); }; return { el: e, on: onChange, options: (o) => { e.opts = o; }, set: (v) => { e.value = v; } }; },
  segmented: (options, onChange) => { const e = el('div'); return { el: e, on: onChange, set: (v) => { e.value = v; } }; },
};
require('../ui-ios-sign.js');

const tab = tabs[0];
assert.strictEqual(tab.id, 'iossign');
assert.strictEqual(tab.hidden({}), true);
const body = el('div');
const update = tab.build(body);
const find = (node, pred, out = []) => { if (node instanceof El) { if (pred(node)) out.push(node); node.children.forEach((c) => find(c, pred, out)); } return out; };
const visible = (n) => !(n.tag === 'dialog' && !n.open) && !n.hidden && (!n.parent || visible(n.parent));
const button = (label) => find(body, (n) => n.tag === 'button' && n.textContent === label && visible(n))[0];
const base = { on: true, available: true, anyIpa: true, anisette: 'https://a.example', auto: true, days: 3, how: 'self', which: 'all', retry: 6, retries: [1, 3, 6, 12, 24], keep: false, canKeep: true, devices: [{ udid: 'U1', name: 'An iPhone', usb: false, wifi: true }], udid: 'U1', near: [], session: null, apps: [], phone: null, kept: null, pending: false, ipa: '', run: null, last: null };
const soon = Math.floor(Date.now() / 1000) + 3600;
const td = { bundleId: 'io.github.alexfoxtm.twindesk.ios.ABCDEF1234', name: 'TwinDesk', version: '3', teamName: 'T', expires: soon, twindesk: true };
const states = [
  {}, { iosSign: { available: false } }, { iosSign: { ...base, on: false } }, { iosSign: base },
  { iosSign: { ...base, devices: [], udid: '' } },
  { iosSign: { ...base, devices: [...base.devices, { udid: 'U2', name: 'An iPad', usb: true }], udid: '' } },
  { iosSign: { ...base, devices: [], udid: '', near: [{ id: 'P', name: 'Near iPhone' }] } },
  { iosSign: { ...base, devices: [], udid: '', session: { id: 'P', name: 'In session' } } },
  { iosSign: { ...base, apps: [td, { bundleId: 'x', name: 'Other', version: '', teamName: '', expires: 0 }] } },
  { iosSign: { ...base, phone: { signedIn: true, email: 'a@b.c', until: 1, auto: true } } },
  { iosSign: { ...base, run: { from: 'here', step: 'signin', percent: 0, seen: ['signin'], need: { what: 'code', numbers: [], error: 'Wrong code' } } } },
  { iosSign: { ...base, run: { from: 'here', step: 'cert', percent: 0, seen: ['signin', 'register', 'cert'], need: { what: 'cert', certs: [{ serial: 'S1', name: 'iOS Development', machine: 'AltStore', expires: soon, ours: false }, { serial: 'S2', name: 'iOS Development', machine: 'TwinDesk', expires: soon, ours: true }] } } } },
  { iosSign: { ...base, run: { from: 'phone', step: 'install', percent: 40, seen: ['session', 'register', 'cert', 'appid', 'profile', 'sign', 'install'], need: { what: 'code' } } } },
  { iosSign: { ...base, last: { error: { kind: 'auth', code: -80045, message: 'Apple didn’t accept the sign-in', detail: 'This action cannot be completed' } } } },
  { iosSign: { ...base, last: { done: { expires: soon } }, pending: true } },
  { iosSign: { ...base, last: { info: 'Waking TwinDesk on the iPhone over Bluetooth…' } } },
  { iosSign: { ...base, keep: true, kept: { email: 'a@b.c', until: 1, signedIn: true }, ipa: 'App.ipa' } },
];
for (const s of states) update(s);

const card = (title) => find(body, (n) => n.tag === 'section' && n.titleSpan && n.titleSpan.textContent === title)[0];
const order = () => body.children.map((c) => (c.titleSpan ? c.titleSpan.textContent : c.className));
// TwinDesk not on the device: Install right under the devices; there: Reinstall after the options
update({ iosSign: base });
assert.ok(order().indexOf('Devices') < order().indexOf('Install TwinDesk'), order().join());
assert.ok(order().indexOf('Install TwinDesk') < order().indexOf('Automatic refresh'), order().join());
update(states[8]);
assert.ok(order().indexOf('Reinstall') > order().indexOf('Apple developer account'), order().join());
// While off: the picture, the warning and TwinDesk Web under the switch; gone once on
const warnEl = find(body, (n) => n.className === 'ios-warn')[0];
const heroEl = find(body, (n) => n.className === 'ios-hero')[0];
const webEl = find(body, (n) => n.className === 'ios-alt')[0];
assert.deepStrictEqual([heroEl, warnEl, webEl].map((n) => body.children.indexOf(n)), [3, 4, 5]);
assert.ok(warnEl.hidden && heroEl.hidden && webEl.hidden);
update({ iosSign: { ...base, on: false } });
assert.ok(!warnEl.hidden && !heroEl.hidden && !webEl.hidden);
button('Open TwinDesk Web').click();
assert.strictEqual(went.pop(), 'web');
// A run: Progress at the top, above the devices
update(states[11]);
assert.ok(order().indexOf('Progress') < order().indexOf('Devices'), order().join());

// Revoke: every certificate offers it, TwinDesk's own first (another tool's is confirmed by the app's dialog)
update(states[11]);
const revokes = find(body, (n) => n.tag === 'button' && n.textContent === 'Revoke');
assert.strictEqual(revokes.length, 2);
revokes[0].click();
assert.deepStrictEqual(sent.pop(), { a: 'answer', revoke: ['S2'] });
revokes[1].click();
assert.deepStrictEqual(sent.pop(), { a: 'answer', revoke: ['S1'] });
// Progress lists the steps seen and the ones to come
assert.ok(/Getting the certificate/.test(card('Progress').text) && /Installing/.test(card('Progress').text));

// Several devices: a row picks one
update(states[5]);
const ipad = find(body, (n) => n.textContent === 'An iPad')[0];
ipad.click();
assert.deepStrictEqual(sent.pop(), { a: 'set', udid: 'U2' });

// The password: sent once, then gone from the field
update({ iosSign: base });
const inst = () => card('Install TwinDesk') || card('Reinstall');
const inputs = find(inst(), (n) => n.tag === 'input' && (n.type === 'email' || n.type === 'password'));
inputs[0].value = ' a@b.c ';
inputs[1].value = 'pw';
button('Install TwinDesk').click();
assert.deepStrictEqual(sent.pop(), { a: 'signin', email: 'a@b.c', password: 'pw' });
assert.strictEqual(inputs[1].value, '');
button('Install TwinDesk').click();
assert.strictEqual(sent.length, 0, 'nothing without a password');

// A session saved on this computer: offered first, installed with it (nothing typed); the other choice
// brings the Apple ID and password back
const sessSel = () => find(body, (n) => n.tag === 'select' && n.opts && n.opts.some((o) => o.value === 'saved'))[0];
const credHidden = () => find(inst(), (n) => n.tag === 'input' && n.type === 'password')[0].parent.hidden;
update({ iosSign: { ...base, keep: true, saved: { email: 'a@b.c', other: true } } });
assert.strictEqual(sessSel().value, 'saved');
assert.match(sessSel().opts[0].label, /a@b\.c/);
assert.strictEqual(sessSel().parent.hidden, false);
assert.strictEqual(credHidden(), true, 'saved: no Apple ID or password fields');
button('Install TwinDesk').click();
assert.deepStrictEqual(sent.pop(), { a: 'installSaved' });
sessSel().change('typed');
assert.strictEqual(credHidden(), false, 'another Apple ID: the fields');
const pw = find(inst(), (n) => n.tag === 'input' && n.type === 'password')[0];
find(inst(), (n) => n.tag === 'input' && n.type === 'email')[0].value = 'x@y.z';
pw.value = 'pw2';
button('Install TwinDesk').click();
assert.deepStrictEqual(sent.pop(), { a: 'signin', email: 'x@y.z', password: 'pw2' });
sessSel().change('saved');
update({ iosSign: { ...base, saved: null } });
assert.strictEqual(sessSel().parent.hidden, true, 'nothing saved: no choice');
assert.strictEqual(credHidden(), false, 'nothing saved: the fields');

// Keep a copy: a plain switch; App IDs once the session is stored here
const keep = card('Apple developer account');
assert.ok(/Keep a copy of the Apple developer session/.test(keep.text));
update({ iosSign: { ...base, keep: true, kept: { email: 'a@b.c', until: 1, signedIn: true } } });
button('View app IDs').click();
assert.deepStrictEqual(sent.pop(), { a: 'appids' });
update({ iosSign: { ...base, keep: true, kept: { email: 'a@b.c', until: 1, signedIn: true }, ids: { list: [{ id: 'io.github.alexfoxtm.twindesk.ios.ABCDEF1234', name: 'TwinDesk', expires: soon }], available: 9, teamName: 'Me' } } });
assert.ok(/Reload/.test(keep.text) && /TwinDesk/.test(keep.text), keep.text);
const localDevice = { ...base.devices[0], name: 'Tablet', klass: 'iPad', coreId: 'paired', managed: true, connection: 'wifi', developerMode: 'on', recordedExpiry: soon, expires: soon, installed: true };
const localView = { ...base, mode: 'developer', developer: true, bundled: true, stored: { valid: true }, devices: [localDevice] };
assert.strictEqual(tab.titleFor({ iosSign: localView }), 'TwinDesk for iPad');
assert.strictEqual(tab.titleFor({ iosSign: { ...localView, devices: [{ klass: 'iPhone' }] } }), 'TwinDesk for iPhone');
assert.strictEqual(tab.titleFor({ iosSign: { ...localView, devices: [localDevice, { klass: 'iPhone' }] } }), 'TwinDesk for iPhone & iPad');
update({ iosSign: localView });
assert.match(body.text, /Recorded expiry:/);
const localRefresh = button('Refresh');
assert.strictEqual(localRefresh.disabled, false);
localRefresh.click();
assert.deepStrictEqual(sent.pop(), { a: 'installDeveloper', udid: 'U1' });
update({ iosSign: { ...localView, devices: [{ ...localDevice, refreshing: true }] } });
assert.match(body.text, /Refreshing…/);
update({ iosSign: { ...localView, devices: [{ ...localDevice, result: { error: { kind: 'device', message: 'Connect or unlock the iPad' } } }] } });
assert.match(body.text, /Connect or unlock the iPad/);
// Developer mode shows the stored fork build and its checked version, or that none is stored yet.
const storedRow = () => find(body, (n) => n.textContent === 'Stored TwinDesk app')[0];
const banner = () => find(body, (n) => /^note warn/.test(n.className) && visible(n)).map((n) => n.textContent);
update({ iosSign: { ...localView, stored: { kind: 'stored', version: '3.2.1', valid: true } } });
assert.strictEqual(storedRow().hintText, 'TwinDesk 3.2.1');
assert.ok(visible(storedRow()));
assert.deepStrictEqual(banner(), []);
update({ iosSign: { ...localView, stored: { kind: 'bundled', version: '3.2.0', valid: true } } });
assert.strictEqual(storedRow().hintText, 'TwinDesk 3.2.0, included with this Mac build');
update({ iosSign: { ...localView, bundled: false, stored: null } });
assert.strictEqual(storedRow().hintText, 'No TwinDesk iPad build stored yet');
assert.deepStrictEqual(banner(), ['No TwinDesk iPad build stored yet']);
assert.ok(!/include TwinDesk/.test(body.text), 'the old missing-bundle wording is gone');
assert.strictEqual(button('Refresh').disabled, true);
update({ iosSign: { ...localView, stored: { kind: 'stored', version: '', valid: false } } });
assert.deepStrictEqual(banner(), ['The stored TwinDesk iPad build is invalid']);
assert.strictEqual(button('Refresh').disabled, true);
update({ iosSign: { ...localView, stored: { kind: 'stored', version: '3.2.1', valid: true },
  renewal: { state: 'account', message: 'Sign in to Xcode › Settings › Accounts', at: 1 } } });
assert.deepStrictEqual(banner(), ['Sign in to Xcode › Settings › Accounts']);
assert.strictEqual(button('Refresh').disabled, false, 'valid cached profiles can still be installed');
update({ iosSign: { ...localView, accountWarning: 'Sign in to Xcode › Settings › Accounts',
  renewal: { state: 'failed', message: 'Xcode could not renew TwinDesk’s profiles' } } });
assert.match(banner().join(' '), /Sign in to Xcode › Settings › Accounts.*Xcode could not renew TwinDesk’s profiles/);
update({ iosSign: { ...localView, stored: { kind: 'stored', version: '3.2.1', valid: true }, renewal: { state: 'current', message: '', at: 1 } } });
assert.deepStrictEqual(banner(), []);
update({ iosSign: { ...localView, stored: { kind: 'stored', version: '3.2.1', valid: true },
  renewal: { state: 'renewed', message: '', command: 'xcodebuild build failed (exit 65): error: No profiles for io.github.alexfoxtm.twindesk.ios', at: 1 } } });
assert.match(banner().join('\n'), /xcodebuild build failed \(exit 65\): error: No profiles for io\.github\.alexfoxtm\.twindesk\.ios/);
update({ iosSign: { ...localView, stored: { kind: 'stored', version: '3.2.1', valid: true },
  renewal: { state: 'failed', message: 'Xcode could not renew TwinDesk’s profiles', command: 'xcodebuild build failed (exit 65): error: No profiles for io.github.alexfoxtm.twindesk.ios', at: 1 } } });
assert.match(banner().join('\n'), /Xcode could not renew TwinDesk’s profiles/);
assert.match(banner().join('\n'), /xcodebuild build failed \(exit 65\)/);
update({ iosSign: { ...localView, mode: 'apple', renewal: { state: 'account', message: 'Sign in to Xcode › Settings › Accounts', at: 1 } } });
assert.ok(!banner().includes('Sign in to Xcode › Settings › Accounts'), 'Apple ID mode never shows the Xcode renewal state');
assert.ok(!visible(storedRow()));
for (const mode of ['apple', 'developer']) {
  const device = { ...localDevice, installed: false, muxUdid: 'U1' };
  update({ iosSign: { ...localView, mode, devices: [device] } });
  assert.equal(button(mode === 'developer' ? 'Install' : 'Install TwinDesk').disabled, false);
  const row = find(body, (n) => n.textContent === 'Tablet' && visible(n))[0];
  if (mode === 'developer') {
    row.click();
    assert.deepStrictEqual(sent.pop(), { a: 'focusDeveloper', udid: 'U1' });
    continue;
  }
  assert.equal(row.tabIndex, 0, 'a sole eligible Mac row remains selectable');
  row.onkeydown({ key: 'Enter', preventDefault() {} });
  assert.deepStrictEqual(sent.pop(), { a: 'set', udid: 'U1' });
}
update({ iosSign: { ...localView, mode: 'apple', devices: [{ ...localDevice, muxUdid: 'U1' }],
  session: { id: 'Peer', name: 'My iPhone', udid: '', boundUdid: 'U2', auto: false } } });
const offline = find(body, (n) => n.label?.textContent === 'Refresh My iPhone automatically' && visible(n))[0];
assert.equal(offline.firstChild.checked, false);
offline.firstChild.change(true);
assert.deepStrictEqual(sent.pop(), { a: 'set', udid: 'U2', deviceAuto: true });
// The update hint, the bind label and the automatic-refresh label name the selected device, and go
// back once it is cleared.
{
  const updRow = find(body, (n) => n.textContent === 'Update TwinDesk automatically')[0];
  const bindRow = find(body, (n) => n.textContent === 'Refresh from the device')[0];
  const autoDevRow = find(body, (n) => n.textContent === 'Refresh this device automatically')[0];
  const autoDevSwitch = autoDevRow.firstChild;
  const picked = { ...localView, mode: 'apple', devices: [{ ...localDevice, name: 'Pad {me}', muxUdid: 'U1' }], udid: 'U1', session: { id: 'Peer', name: 'My iPhone', udid: 'U2' } };
  update({ iosSign: picked });
  assert.strictEqual(updRow.hintText, 'When a new release is out, This Mac signs and installs it on Pad {me} the same way as a refresh. The app and its data stay.');
  assert.ok(visible(bindRow));
  assert.strictEqual(bindRow.label.textContent, 'Refresh from Pad {me}');
  assert.strictEqual(bindRow.label.dataset.literal, '');
  assert.strictEqual(bindRow.label.dataset.peer, undefined);
  assert.strictEqual(bindRow.dataset.literal, undefined, 'only the label is literal');
  assert.strictEqual(bindRow.hintText, 'Use the selected device for refresh requests from My iPhone.');
  // Apple ID mode (local false) names the selected device too; the label and the switch that
  // repeats it are literal, the row is not.
  assert.ok(visible(autoDevRow));
  assert.strictEqual(autoDevRow.label.textContent, 'Refresh Pad {me} automatically');
  assert.strictEqual(autoDevSwitch.attrs['aria-label'], 'Refresh Pad {me} automatically');
  assert.strictEqual(autoDevRow.label.dataset.literal, '');
  assert.strictEqual(autoDevSwitch.dataset.literal, '');
  assert.strictEqual(autoDevRow.label.dataset.peer, undefined);
  assert.strictEqual(autoDevRow.dataset.literal, undefined, 'only the label and the switch are literal');
  update({ iosSign: { ...picked, udid: '' } });
  assert.strictEqual(autoDevRow.label.textContent, 'Refresh this device automatically');
  assert.strictEqual(autoDevSwitch.attrs['aria-label'], 'Refresh this device automatically');
  assert.strictEqual(autoDevRow.label.dataset.literal, undefined);
  assert.strictEqual(autoDevSwitch.dataset.literal, undefined);
  assert.strictEqual(updRow.hintText, 'When a new release is out, This Mac signs and installs it on the device the same way as a refresh. The app and its data stay.');
  assert.strictEqual(bindRow.label.textContent, 'Refresh from the device');
  assert.strictEqual(bindRow.label.dataset.literal, undefined);
}
// In developer mode the automatic-refresh hint names the device Xcode refreshes, and goes back to
// the general sentence once the selection is cleared.
{
  const autoRow = find(body, (n) => n.textContent === 'Refresh automatically')[0];
  const picked = { ...localView, devices: [{ ...localDevice, name: 'Pad {me}' }], udid: 'U1' };
  update({ iosSign: picked });
  assert.strictEqual(autoRow.hintText, 'Renews the profiles through Xcode when they run out within the chosen time, then refreshes Pad {me}.');
  update({ iosSign: { ...picked, udid: '' } });
  assert.strictEqual(autoRow.hintText, 'Renews the profiles through Xcode when they run out within the chosen time, then refreshes the device.');
}
// Polling reuses interactive nodes and a removal stays bound to the membership that opened it.
const available = { udid: 'U2', name: 'Phone', managed: false, developerMode: 'off', connection: 'usb' };
const roster = { ...localView, devices: [localDevice, available] };
update({ iosSign: roster });
const trigger = button('Remove');
trigger.focus(); trigger.click();
const confirmDialog = find(body, (n) => n.attrs.role === 'alertdialog')[0];
assert.ok(confirmDialog.open && confirmDialog.text.includes('Tablet'));
// The detail names the device being removed, the same one the title names.
const removeDetail = find(confirmDialog, (n) => n.id === confirmDialog.attrs['aria-describedby'])[0];
assert.equal(removeDetail.textContent, 'TwinDesk will forget its install record and stop refreshing Tablet. Its apps, pairing, and shared signing profiles stay in place.');
assert.equal(document.activeElement.textContent, 'Cancel');
document.activeElement.click();
assert.equal(document.activeElement, trigger);
update({ iosSign: { ...roster, devices: [{ ...localDevice, developerMode: 'unknown' }, available] } });
assert.equal(button('Remove'), trigger);
assert.ok(body.text.includes('Developer Mode unknown'));
trigger.click();
find(confirmDialog, (n) => n.tag === 'button' && n.textContent === 'Remove')[0].click();
assert.deepEqual(sent.pop(), { a: 'removeDeveloper', udid: 'U1', epoch: localDevice.epoch, confirmed: true });
button('Add').click(); assert.deepEqual(sent.pop(), { a: 'addDeveloper', udid: 'U2' });
button('Refresh all').click(); assert.deepEqual(sent.pop(), { a: 'refreshAllDeveloper' });
tab.onShow(); tab.onHide(); assert.deepEqual(sent.splice(-2), [{ a: 'watch', on: true }, { a: 'watch', on: false }]);
// Expired: a card at the top; a saved session refreshes with one click, without one the Apple ID is
// typed there (the password once); not seen now: how to connect it, no button to press
const gone = Math.floor(Date.now() / 1000) - 60;
const tdGone = { ...td, expires: gone };
const exp = (o) => ({ iosSign: { ...base, ready: true, apps: [tdGone], expired: { udid: 'U1', name: 'An iPhone', seen: true, apps: [{ ...tdGone }] }, ...o } });
update({ iosSign: base });
assert.strictEqual(card('Expired').hidden, true);
update(exp({ saved: { email: 'a@b.c', other: false } }));
assert.strictEqual(card('Expired').hidden, false);
// Marked for the styling that wraps its rows instead of clipping them at a narrow width.
assert.match(card('Expired').className, /(^|\s)ios-expired(\s|$)/);
// That styling must live in the layout sheet both the Direct and the Mesh window load; in the
// Direct-only sheet it never reaches Mesh. An empty controls cell takes no width from the hint.
const root = path.resolve(__dirname, '..', '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
const layoutCss = read('mac/control-layout.css');
assert.match(layoutCss, /\.ios-expired \.row \{/);
assert.match(layoutCss, /\.ios-expired \.row \.controls:empty \{ display: none; \}/);
assert.doesNotMatch(read('mac/control.css'), /\.ios-expired/);
for (const page of ['mac/control.html', 'mac/mesh/control.html']) {
  assert.match(read(page), /control-layout\.css/, `${page} loads the layout sheet`);
}
assert.ok(order().indexOf('Expired') < order().indexOf('Devices'), order().join());
assert.match(card('Expired').children.find((c) => c.label).label.textContent, /TwinDesk has expired on An iPhone/);
const expInputs = () => find(card('Expired'), (n) => n.tag === 'input');
assert.ok(expInputs().every((i) => i.parent.hidden), 'saved: no fields');
find(card('Expired'), (n) => n.tag === 'button' && n.textContent === 'Refresh all')[0].click();
assert.deepStrictEqual(sent.pop(), { a: 'revive', udid: 'U1' });
update(exp({ saved: null }));
const signBtn = find(card('Expired'), (n) => n.tag === 'button' && n.textContent === 'Sign in and refresh all')[0];
assert.ok(signBtn && !signBtn.disabled);
signBtn.click();
assert.strictEqual(sent.length, 0, 'nothing typed: nothing sent');
expInputs()[0].value = ' a@b.c ';
expInputs()[1].value = 'pw';
signBtn.click();
assert.deepStrictEqual(sent.pop(), { a: 'revive', udid: 'U1', email: 'a@b.c', password: 'pw' });
assert.strictEqual(expInputs()[1].value, '');
update(exp({ run: { from: 'here', step: 'signin', percent: 0, seen: [], need: null } }));
assert.strictEqual(signBtn.disabled, true, 'not while a run goes');
update(exp({ devices: [], udid: '', apps: [], expired: { udid: 'U1', name: '', seen: false, apps: [{ ...tdGone }, { bundleId: 'x', name: 'Other', expires: gone }] } }));
assert.strictEqual(signBtn.hidden, true);
assert.match(card('Expired').children.find((c) => c.label).label.textContent, /your iPhone or iPad/);
// The expired Apple ID is only for the form on screen. A device switch, signing off, developer
// mode, or retiring the form drops both fields.
const pad = [{ udid: 'U2', name: 'An iPad', usb: true, wifi: false }];
const expiredOn = (udid, name) => ({ udid, name, seen: true, apps: [{ ...tdGone }] });
update(exp({ saved: null }));
const expEmail = expInputs()[0];
const expPass = expInputs()[1];
const typeExpired = () => { expEmail.value = 'a@b.c'; expPass.value = 'stay'; };
const cleared = (why) => assert.deepStrictEqual([expEmail.value, expPass.value], ['', ''], why);
typeExpired();
update(exp({ saved: null, udid: 'U2', devices: pad, expired: expiredOn('U2', 'An iPad') }));
cleared('device switch');
typeExpired();
update(exp({ saved: null, on: false, udid: 'U2', devices: pad, expired: expiredOn('U2', 'An iPad') }));
cleared('signing off');
typeExpired();
update(exp({ saved: null, mode: 'developer', udid: 'U2', devices: pad, expired: expiredOn('U2', 'An iPad') }));
cleared('developer mode');
typeExpired();
update(exp({ saved: null, udid: 'U2', devices: pad, expired: null }));
cleared('form retired');
console.log('ui-ios-sign: ok');
