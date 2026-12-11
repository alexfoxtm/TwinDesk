// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A clicked phone notification on Windows and Linux Direct mode opens its app
// here (openNotified for the posting package), the same way the Mac line in
// mac/main.js does: each Direct main assigns notifs.onClick, and the click
// carries that notification's app package and name. A non-Android peer and no
// peer call nothing. Run with:
// node --test shared/test/notif-click-desk.test.js
'use strict';

const assert = require('node:assert/strict');
const Module = require('node:module');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const P = require('../protocol.js');

const DESKS = [
  { name: 'windows', file: path.join(__dirname, '..', '..', 'windows', 'main.js') },
  { name: 'linux', file: path.join(__dirname, '..', '..', 'linux', 'main.js') },
];

// The Direct onClick registration in windows/main.js and linux/main.js, run as
// written: the whole line, not a copy and not the text after its arrow. Two
// compile probes pin where the line sits, then the line itself runs against a
// stub notifs holder. A registration that is commented out, switched off by
// `false &&` or `if (false)`, or made on another object assigns no onClick, and
// the tests that wire it fail. Not seen from one line: a statement elsewhere in
// main.js that stops control reaching this line (an early return, an enclosing
// `if (false) {`), or one that removes the handler afterwards. Those need
// main.js itself to run.
function productionOnClickStatement(file, desk) {
  const lines = fs.readFileSync(file, 'utf8').split('\n');
  const hits = lines.flatMap((l, i) => (l.includes('notifs.onClick =') ? [i] : []));
  assert.equal(hits.length, 1, `exactly one line of ${desk}/main.js assigns notifs.onClick`);
  const at = hits[0];
  // Compile only, the way node wraps a module; nothing of main.js runs here.
  const compiles = (text) => {
    const probe = lines.slice();
    probe[at] = text;
    try {
      new vm.Script(Module.wrap(probe.join('\n')), { filename: file });
      return true;
    } catch (e) {
      if (e instanceof SyntaxError) return false;
      throw e;
    }
  };
  assert.ok(compiles(lines[at]), `${desk}/main.js compiles as it stands`);
  assert.ok(!compiles('@@'),
    'the registration line is read as code: no comment or string around it');
  assert.ok(compiles('const notifClickProbe = 0;'),
    'the registration line is whole statements: nothing on the line above or below joins it');
  return lines[at];
}

// Run the production registration against stubs. The line names its scope
// (notifs, pl, phoneViews, P); nothing else of main.js runs.
function wireProductionOnClick(file, desk, peer) {
  const stmt = productionOnClickStatement(file, desk);
  const notifs = {};
  const pl = { current: peer };
  const calls = [];
  const phoneViews = { openNotified: (pkg, name) => calls.push({ pkg, name }) };
  new Function('notifs', 'pl', 'phoneViews', 'P', stmt)(notifs, pl, phoneViews, P);
  assert.equal(typeof notifs.onClick, 'function',
    `the ${desk}/main.js statement assigns notifs.onClick as written`);
  return { notifs, pl, calls };
}

const ANDROID = { deviceId: 'phone-1', name: 'Pixel', os: P.OS.ANDROID };

for (const { name, file } of DESKS) {
  test(`${name} Direct registers the click that reaches openNotified`, () => {
    const f = wireProductionOnClick(file, name, { ...ANDROID });
    f.notifs.onClick({ app: 'com.example.calls', appName: 'Example Calls' });
    assert.deepStrictEqual(f.calls, [{ pkg: 'com.example.calls', name: 'Example Calls' }],
      'the registered handler passes the clicked package to openNotified');
  });

  test(`${name} Direct calls nothing without an Android peer`, () => {
    const other = wireProductionOnClick(file, name, { deviceId: 'pc-2', os: P.OS.WIN });
    other.notifs.onClick({ app: 'com.example.calls', appName: 'Example Calls' });
    assert.equal(other.calls.length, 0, 'a non-Android peer never reaches openNotified');
    const none = wireProductionOnClick(file, name, null);
    none.notifs.onClick({ app: 'com.example.calls', appName: 'Example Calls' });
    assert.equal(none.calls.length, 0, 'no peer never reaches openNotified');
  });
}
