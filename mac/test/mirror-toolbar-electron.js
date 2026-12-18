// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
'use strict';

const assert = require('node:assert/strict');
const path = require('node:path');

if (process.versions.electron) {
  const { app, BrowserWindow } = require('electron');
  app.setPath('userData', process.argv[2]);

  app.whenReady().then(async () => {
    const win = new BrowserWindow({
      width: 412, height: 480, titleBarStyle: 'hiddenInset',
      webPreferences: { preload: path.join(__dirname, '../preload-phoneview.js') },
    });
    const run = (js) => win.webContents.executeJavaScript(js);
    const input = (event) => win.webContents.sendInputEvent(event);
    // Input goes to this disposable Electron viewer, which has no phone connection.
    const click = async (selector, fromRight) => {
      const point = await run(`(() => {
        const bounds = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();
        return { x: Math.floor(bounds.right - (${fromRight} ? 10 : bounds.width / 2)), y: Math.floor(bounds.top + bounds.height / 2) };
      })()`);
      input({ type: 'mouseDown', button: 'left', clickCount: 1, ...point });
      input({ type: 'mouseUp', button: 'left', clickCount: 1, ...point });
      await run('new Promise(resolve => requestAnimationFrame(() => setTimeout(resolve, 0)))');
    };
    const choose = async (position, parent) => {
      await click('#toolbar-position', true);
      assert.equal(await run("document.querySelector('#toolbar-position').matches(':open')"), true,
        'the dropdown stays open after the click');
      await click(`#toolbar-position option[value="${position}"]`, false);
      // The viewer has more than one .tools (the toolbar's and the rail's): read the toolbar's own.
      assert.deepEqual(await run('[document.body.dataset.toolbar, document.getElementById("b-back").closest(".tools").parentElement.id]'),
        [position, parent]);
    };
    await win.loadFile(path.join(__dirname, '../phoneview.html'), { query: { kind: 'app', deviceId: 'test-phone', title: 'Alex Z8U' } });
    win.webContents.send('phoneview:status', { ready: true, via: 'wifi' });
    win.focus();
    await run('new Promise(resolve => requestAnimationFrame(resolve))');
    // The toolbar names the device, and the window carries that name too.
    assert.equal(await run('document.title'), 'Alex Z8U');
    assert.equal(win.getTitle(), 'Alex Z8U');
    assert.deepEqual(await run(`[...document.querySelectorAll('#bar button, #rail button')]
      .filter((b) => !b.title || !b.getAttribute('aria-label')).map((b) => b.id || b.dataset.k)`), []);
    assert.equal(await run(`(() => { const s = document.getElementById('toolbar-position');
      return !!s.title && !!s.getAttribute('aria-label'); })()`), true);
    await choose('above', 'toolbar-dock');
    await choose('below', 'toolbar-dock');
    await choose('window', 'bar');
    win.setSize(220, 480);
    await run('new Promise(resolve => requestAnimationFrame(resolve))');
    await choose('above', 'toolbar-dock');
    await choose('window', 'bar');
    app.exit(0);
  }).catch((error) => { console.error(error); app.exit(1); });
} else {
  const { mkdtempSync, rmSync } = require('node:fs');
  const { tmpdir } = require('node:os');
  const { spawnSync } = require('node:child_process');
  const test = require('node:test');

  test('clicking the Mac viewer dropdown opens it and moves the toolbar in all three positions',
    { skip: process.platform !== 'darwin' }, () => {
      const profile = mkdtempSync(path.join(tmpdir(), 'twindesk-toolbar-'));
      try {
        const result = spawnSync(require('electron'), [__filename, profile], { encoding: 'utf8', timeout: 15000 });
        if (result.error) throw result.error;
        assert.equal(result.status, 0, result.stderr);
      } finally {
        rmSync(profile, { recursive: true, force: true });
      }
    });
}
