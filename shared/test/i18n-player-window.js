// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Actual sandboxed standalone players with fake media events; no devices or native helpers.
'use strict';
if (!process.versions.electron) {
  console.log('i18n-player-window: run with Electron');
  return;
}
const { app, BrowserWindow, ipcMain } = require('electron');
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const I18n = require('../i18n');
const ROOT = path.resolve(__dirname, '../..');
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'twindesk-player-i18n-'));
app.setPath('userData', temp);
// Keep renderer storage in memory so Chromium cannot recreate the profile after quit.
app.once('quit', () => fs.rmSync(temp, { recursive: true, force: true, maxRetries: 3 }));
app.commandLine.appendSwitch('disable-gpu');
app.on('window-all-closed', () => {});
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
// shared/lang/pick.js loads English (the fallback) and the language the player opened in.
// English must already be there: it is only checked, never injected. A live switch needs
// just the other language's catalog.
const hasCatalog = (read, language) => read(`!!(window.TwinDeskLanguages && window.TwinDeskLanguages[${JSON.stringify(language)}])`);
const ensureCatalog = async (read, language) => {
  if (language === 'en') { assert.equal(await hasCatalog(read, 'en'), true, 'English fallback stays loaded'); return; }
  if (await hasCatalog(read, language)) return;
  await read(fs.readFileSync(path.join(ROOT, 'shared/lang', language + '.js'), 'utf8'));
  assert.equal(await hasCatalog(read, language), true, language + ' catalog is loaded');
};
const literal = 'Mirror {name} $& <script>raw</script>';
const cases = [
  { file: 'mac/pcview.html', preload: 'mac/preload-pcview.js', status: '#overlay', initial: 'Connecting to the PC…', button: '#b-full', label: 'Full screen', channel: 'pcview', offer: { t: 'offer', session: 7, sdp: 'test', volume: 1 } },
  { file: 'mac/phoneview.html', preload: 'mac/preload-phoneview.js', status: '#status', initial: 'Connecting to the phone…', phone: true },
  { file: 'shared/camera-view.html', preload: 'shared/preload-camera.js', status: '#status', initial: 'Asking for the camera…', button: '#again', label: 'Try again', channel: 'cam:in', offer: { t: 'offer', sdp: 'test' } },
];
const watchdog = setTimeout(() => { console.error('Player translation test timed out'); app.exit(1); }, 60000);

// Observe the real preload after the player's own listeners. Only one message
// is in flight per window, including when the same locale is sent twice.
async function sender(win, read) {
  await read(`(() => {
    const ack = () => window.ack();
    window.playerLanguage.onChange(ack);
    window.pcview?.on(ack);
    window.cam?.on(ack);
    window.phoneview?.on('status', ack);
    window.phoneview?.on('opts', ack);
  })()`);
  return async (channel, value) => {
    await read('window.received = new Promise(resolve => { window.ack = resolve; }); void 0');
    win.webContents.send(channel, value);
    await read('window.received');
  };
}

async function run(c, locale) {
  const errors = [];
  const controls = [];
  const win = new BrowserWindow({ show: false, width: 1000, height: 700, webPreferences: { partition: 'player-test', preload: path.join(ROOT, c.preload), contextIsolation: true, nodeIntegration: false, sandbox: true, offscreen: true, backgroundThrottling: false } });
  const controlChannel = c.phone ? 'phoneview:in' : c.file.includes('camera-view') ? 'cam:out' : c.file.includes('pcview') ? 'pcview:ctl' : 'monitor-ctl';
  let onControl;
  const capture = (event, message) => {
    if (event.sender !== win.webContents) return;
    controls.push(message);
    onControl?.();
  };
  ipcMain.on(controlChannel, capture);
  win.webContents.on('console-message', (event) => { if (event.level === 'error') errors.push(event.message); });
  const read = (code) => win.webContents.executeJavaScript(code).catch((error) => { throw new Error(c.file + ': ' + code.slice(0, 100) + ': ' + error.message + '\n' + errors.join('\n')); });
  const click = async (code) => {
    const received = new Promise(resolve => { onControl = resolve; });
    try { await read(code); await received; } finally { onControl = null; }
  };
  const text = (selector) => read(`document.querySelector(${JSON.stringify(selector)}).textContent`);
  const t = I18n.create(locale).t;
  const checkMarkers = async (language) => {
    const markers = await read(`Array.from(document.querySelectorAll('[data-i18n-title], [data-i18n-label], [data-i18n-placeholder]')).flatMap(el => [['title','data-i18n-title'],['aria-label','data-i18n-label'],['placeholder','data-i18n-placeholder']].filter(([,marker])=>el.hasAttribute(marker)).map(([attr,marker])=>({key:el.getAttribute(marker),value:el.getAttribute(attr)})))`);
    for (const marker of markers) assert.equal(marker.value, I18n.create(language).t(marker.key), 'translated tooltip/accessibility text');
    assert.ok(markers.length || c.file.includes('appview'), 'player controls were checked');
  };
  const query = { language: locale };
  if (c.phone) Object.assign(query, { kind: 'screen', title: literal });
  if (c.file === 'mac/pcview.html') query.title = literal;
  if (c.file.includes('camera-view')) query.name = literal;
  try {
    await win.loadFile(path.join(ROOT, c.file), { query });
    const send = await sender(win, read);
    assert.equal(await hasCatalog(read, 'en'), true, c.file + ' English fallback is loaded at startup');
    assert.equal(await read('document.documentElement.lang'), locale, c.file + ' startup locale');
    assert.equal(await text(c.status), t(c.initial), c.file + ' initial status');
    if (locale === 'zh-CN') assert.match(await text(c.status), /[\u3400-\u9fff]/, 'status must have a Chinese translation');
    if (c.button) assert.equal(await text(c.button), t(c.label));
    await checkMarkers(locale);
    if (c.file === 'mac/pcview.html') assert.equal(await read('document.title'), literal, 'remote window title is literal');
    if (c.file.includes('camera-view')) assert.equal(await read('document.title'), t('{name}’s camera', { name: literal }), 'camera title retains device name');
    if (c.phone) {
      assert.equal(await text('#title'), literal, 'phone/app names are literal');
      await send('phoneview:status', { error: literal });
      assert.equal(await text('#status'), literal, 'native phone error is literal');
      await send('phoneview:status', { via: 'usb' });
      assert.equal(await read('document.querySelector("#via").title'), t('Through the USB cable'));
    }
    await read(`window.__testPeers = []; window.RTCPeerConnection = class {
      constructor() { this.connectionState = 'new'; this.localDescription = { sdp: 'answer' }; this.closed = 0; window.__testPeers.push(this); }
      close() { this.closed++; }
      async setRemoteDescription() { if (window.__testOfferError) throw new Error(window.__testOfferError); }
      async setLocalDescription() {}
      async createAnswer() { return { sdp: 'answer' }; }
      async addIceCandidate() {}
      getReceivers() { return []; }
      getTransceivers() { return []; }
      async getStats() { return new Map([['video', { id:'video', type:'inbound-rtp', kind:'video', frameWidth:1920, frameHeight:1080, framesPerSecond:30, codecId:'codec', decoderImplementation:'literal-decoder', powerEfficientDecoder:true }], ['codec',{id:'codec',mimeType:'video/H264'}]]); }
    }; undefined;`);
    if (c.offer) {
      await send(c.channel, c.offer);
      // The mock peer resolves each negotiation step in a microtask.
      await read('new Promise(resolve => requestAnimationFrame(resolve))');
    }
    const count = await read('window.__testPeers.length');
    const other = locale === 'en' ? 'zh-CN' : 'en';
    await ensureCatalog(read, other);
    await send('ui-language', other);
    assert.equal(await read('document.documentElement.lang'), other, 'live locale');
    assert.equal(await read('window.__testPeers.length'), count, 'language switch does not recreate media');
    assert.equal(await read('window.__testPeers.reduce((n, p) => n + p.closed, 0)'), 0, 'language switch does not close media');
    if (c.button) assert.equal(await text(c.button), I18n.create(other).t(c.label));
    await checkMarkers(other);
    if (c.file === 'mac/pcview.html') assert.equal(await read('document.title'), literal, 'remote title survives language change');
    if (c.file.includes('camera-view')) assert.equal(await read('document.title'), I18n.create(other).t('{name}’s camera', { name: literal }), 'camera title updates without changing device name');
    if (c.phone) {
      assert.equal(await text('#status'), literal);
      assert.equal(await text('#title'), literal);
      const errorKey = 'Couldn’t prepare the screen helper ({error})';
      await send('phoneview:status', { error: 'legacy error', errorKey, errorVars: { error: literal } });
      assert.equal(await text('#status'), I18n.create(other).t(errorKey, { error: literal }));
      await send('phoneview:status', { closed: 'the connection closed', closedKey: 'the connection closed' });
      for (const language of [locale, other]) {
        await send('ui-language', language);
        const current = I18n.create(language);
        assert.equal(await text('#status'), current.t('The phone stopped sharing ({reason}).', { reason: current.t('the connection closed') }));
      }
      await send('phoneview:status', { closed: literal });
      assert.equal(await text('#status'), I18n.create(other).t('The phone stopped sharing ({reason}).', { reason: literal }));
      await send('phoneview:opts', { controls: 'none' });
      await send('ui-language', locale);
      await send('phoneview:opts', { controls: 'side' });
      await checkMarkers(locale);
      await click(`Array.from(document.querySelectorAll('[data-i18n-title]')).find(el => el.dataset.i18nTitle.startsWith('Back')).click()`);
      assert.deepEqual(controls.at(-1), { t: 'nav', key: 'back' }, 'translated phone control retains command');
      await send('ui-language', other);
      await send('phoneview:status', { ready: true });
      assert.equal(await text('#status'), I18n.create(other).t('Waiting for the picture…'));
    }
    if (c.file === 'mac/pcview.html') {
      const fallback = 'PC app';
      for (const titleMessage of [{ t: 'title', title: literal, titleKey: fallback }, { t: 'title', title: literal }]) {
        await send(c.channel, titleMessage);
        for (const language of [locale, other]) {
          await send('ui-language', language);
          assert.equal(await read('document.title'), titleMessage.titleKey ? I18n.create(language).t(fallback) : literal, 'updated native title binding');
        }
      }
      await send(c.channel, { t: 'stop', why: literal });
      assert.equal(await text('#overlay'), literal, 'unstructured remote reason is literal');
    }
    if (c.offer) {
      await read(`window.__testOfferError = ${JSON.stringify(literal)}`);
      await send(c.channel, c.offer);
      await read('new Promise(resolve => requestAnimationFrame(resolve))');
      assert.ok((await text(c.status)).includes(literal), 'native diagnostics preserved inside localized failure');
      if (other === 'zh-CN') assert.match(await text(c.status), /[\u3400-\u9fff]/);
    }
    if (c.file.includes('camera-view')) {
      const messages = { starting: 'Asking {name} for its camera…', refused: '{name} doesn’t share its camera: turn on Camera › “Let this computer see the camera” there.', failed: '{name}’s camera didn’t start: {error}', ended: '{name} stopped its camera.' };
      for (const [status, key] of Object.entries(messages)) {
        await send('cam:in', { t: 'status', status, name: literal, error: literal });
        assert.equal(await text('#status'), I18n.create(other).t(key, { name: literal, error: literal }));
      }
      await click('document.querySelector("#again").click()');
      assert.deepEqual(controls.at(-1), { t: 'again' }, 'translated retry retains command');
    }
    if (process.env.TWINDESK_I18N_SCREENSHOTS) {
      fs.mkdirSync(process.env.TWINDESK_I18N_SCREENSHOTS, { recursive: true });
      await delay(100);
      fs.writeFileSync(path.join(process.env.TWINDESK_I18N_SCREENSHOTS, c.file.replace(/[\\/]/g, '-') + '-' + other + '.png'), (await win.webContents.capturePage()).toPNG());
    }
    assert.deepEqual(errors.filter((message) => !/offer failed/.test(message)), [], 'no player JavaScript errors');
  } catch (error) {
    error.message = c.file + ' (' + locale + '): ' + error.message;
    throw error;
  } finally { ipcMain.removeListener(controlChannel, capture); if (!win.isDestroyed()) win.destroy(); }
}

async function fallbackTitles() {
  const configurations = [
    { file: 'mac/pcview.html', preload: 'mac/preload-pcview.js', key: 'PC', query: {} },
    { file: 'mac/pcview.html', preload: 'mac/preload-pcview.js', key: 'PC app', query: { titleKey: 'PC app' } },
    { file: 'shared/camera-view.html', preload: 'shared/preload-camera.js', key: 'Camera', query: {} },
    { file: 'mac/phoneview.html', preload: 'mac/preload-phoneview.js', key: 'Phone sound', query: { kind: 'audio', titleKey: 'Phone sound' } },
  ];
  const results = await Promise.allSettled(configurations.map(async (c) => {
    const win = new BrowserWindow({ show: false, webPreferences: { partition: 'player-test', preload: path.join(ROOT, c.preload), contextIsolation: true, nodeIntegration: false, sandbox: true } });
    try {
      // No language query: shared pages keep their English default.
      await win.loadFile(path.join(ROOT, c.file), { query: c.query });
      const read = (code) => win.webContents.executeJavaScript(code);
      const send = await sender(win, read);
      assert.equal(await hasCatalog(read, 'en'), true, c.file + ' English fallback is loaded at startup');
      assert.equal(await read('document.title'), I18n.create('en').t(c.key, { name: literal }), c.file + ' English default title before any switch');
      for (const language of ['en', 'zh-CN']) {
        await ensureCatalog(read, language);
        if (language !== 'en') await send('ui-language', language);
        assert.equal(await read('document.title'), I18n.create(language).t(c.key, { name: literal }), c.file + ' fallback title');
      }
      if (c.file.includes('camera-view')) {
        await send('cam:in', { t: 'status', status: 'failed' });
        const t = I18n.create('zh-CN').t;
        assert.equal(await win.webContents.executeJavaScript('document.querySelector("#status").textContent'), t('{name}’s camera didn’t start: {error}', { name: t('the other computer'), error: t('unknown') }));
      }
    } finally { win.destroy(); }
  }));
  for (const result of results) if (result.status === 'rejected') throw result.reason;
}

app.whenReady().then(async () => {
  // One independent window per player. Keep each player's two locales in order.
  const results = await Promise.allSettled(cases.map(async (c) => {
    for (const locale of ['zh-CN', 'en']) await run(c, locale);
  }));
  for (const result of results) if (result.status === 'rejected') throw result.reason;
  await fallbackTitles();
  clearTimeout(watchdog);
  console.log('i18n-player-window: six sandboxed players, both languages, live updates, literal data and retained media sessions passed');
  app.exit(0);
}).catch((error) => { console.error(error); app.exit(1); });
