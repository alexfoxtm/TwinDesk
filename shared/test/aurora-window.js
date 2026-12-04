// TwinDesk — GPL-3.0, see LICENSE.
// Called by kinds-window.js and kinds-mac-window.js against the real shell, preload and IPC.
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

module.exports = async function verifyAurora({ win, mode, settings, setState, initial, ipad, requests }) {
  const mac = mode.startsWith('mac');
  const read = (code) => win.webContents.executeJavaScript(code);
  const active = () => read('document.querySelector("#pages > .page:not([hidden])").id');
  const launch = 'document.querySelector(".au-command")';
  const type = (query) => read(`(() => {
    const input = document.querySelector('.search-input');
    input.value = ${JSON.stringify(query)};
    input.dispatchEvent(new Event('input'));
  })()`);
  const key = (value) => read(`document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: ${JSON.stringify(value)}, bubbles: true }))`);
  const go = async (tab) => { win.webContents.send('go', tab); await delay(80); };
  const screenshot = async (name) => {
    const dir = process.env.TWINDESK_AURORA_SCREENSHOTS;
    if (!dir) return;
    await delay(250);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, `${mode.replace('/', '-')}-${name}.png`), (await win.webContents.capturePage()).toPNG());
  };

  assert.strictEqual(await active(), 'page-connection', `${mode}: first launch retains Connection`);
  assert.ok(await read(`document.getElementById('peer-text').closest('.au-topbar') &&
    document.querySelector('#side-scroll > #nav') && !!${launch}`), `${mode}: linked shell resources`);
  await read(`${launch}.focus(); window.dispatchEvent(new KeyboardEvent('keydown', {
    key: 'k', ${mac ? 'metaKey' : 'ctrlKey'}: true, cancelable: true,
  }))`);
  assert.ok(await read('document.querySelectorAll(".search-item").length > 0'), `${mode}: command suggestions`);
  await type('general');
  await key('Enter');
  await delay(80);
  assert.strictEqual(await active(), 'page-general');
  assert.strictEqual(settings.ui.tab, 'general', `${mode}: command uses the real navigation IPC`);
  assert.ok(await read(`document.activeElement === ${launch}`), `${mode}: command returns focus`);

  await go('connection');
  const nearby = (id) => ({
    ...initial, phone: { ...initial.phone, nearby: [{ id, name: 'Field iPad <safe> {me}', os: 'ios' }] },
  });
  setState(nearby('retired'));
  await delay(100);
  const card = 'document.querySelector("#page-connection button.au-dev")';
  assert.equal(await read(`${card}.querySelector('strong').textContent`), 'Field iPad <safe> {me}');
  await read(`window.staleCard = ${card}`);
  setState(nearby('ph'));
  await delay(100);
  await read('window.staleCard.click()');
  await read(`${launch}.click()`);
  await type('zzzz qqqq');
  await key('Enter');
  assert.strictEqual(await read('document.querySelector(".search-list").children.length'), 0);
  await key('Escape');
  assert.strictEqual(await active(), 'page-connection', `${mode}: retired card and unmatched command leave the route alone`);
  assert.deepStrictEqual(requests, [], `${mode}: retired card does not call the bridge`);

  await read(`${card}.click()`);
  await delay(100);
  assert.deepStrictEqual(requests, mode.endsWith('/mesh') ? [['select-when-connected', 'ph'], ['connect', 'ph']] : [['connect', 'ph']]);
  assert.strictEqual(await active(), 'page-connection', `${mode}: stays on Connection until live state arrives`);
  setState({ ...ipad, phone: { ...ipad.phone, activeId: 'ph' } });
  await delay(150);
  assert.strictEqual(await active(), 'page-ios-overview', `${mode}: opens the iPad's existing Overview`);
  assert.equal(await read('document.querySelector("#page-ios-overview .au-dev.live strong").textContent'), 'My iPad');
  assert.ok(await read('document.querySelector("#page-ios-overview .dv-actions button.primary")'), `${mode}: original iPad actions remain reachable`);
  await screenshot('overview');

  // Check the smallest supported client area and that the dock fits while its page scrolls.
  win.setContentSize(mac ? 760 : 720, mac ? 520 : 480);
  await delay(150);
  const fits = () => read(`(() => {
    const rect = ${launch}.getBoundingClientRect();
    return rect.left >= document.querySelector('#sidebar').getBoundingClientRect().right &&
      rect.right <= innerWidth && rect.top >= 0 && rect.bottom <= innerHeight;
  })()`);
  assert.ok(await fits(), `${mode}: command bar fits at minimum size`);
  await read(`${launch}.click()`);
  await type('General');
  await screenshot('command-minimum');
  await key('Escape');
};
