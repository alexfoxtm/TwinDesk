// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Run with: node shared/test/devadb.js
'use strict';

const assert = require('assert');
const { viaAdb } = require('../devadb.js');

const OK = { code: 0 };

// A fake adb that records every shell(serial, line, opts) call and returns `result`
// (throwing it instead when it is an Error). A fresh calls list per case.
function fakeAdb(result) {
  const calls = [];
  const adb = {
    shell(serial, line, opts) {
      calls.push({ serial, line, opts });
      if (result instanceof Error) throw result;
      return result;
    },
  };
  return { adb, calls };
}

// One shell call with this exact line, and done.
async function expectShell(cmd, line) {
  const { adb, calls } = fakeAdb(OK);
  assert.strictEqual(await viaAdb(adb, 'SER', cmd), true);
  assert.deepStrictEqual(calls, [{ serial: 'SER', line, opts: { timeout: 8000 } }]);
}

async function main() {
  // Nothing to talk to: false, and adb is never called.
  {
    const { adb, calls } = fakeAdb(OK);
    assert.strictEqual(await viaAdb(null, 'SER', { do: 'qs', id: 'wifi', on: true }), false);
    assert.deepStrictEqual(calls, []);
    assert.strictEqual(await viaAdb(adb, '', { do: 'qs', id: 'wifi', on: true }), false);
    assert.deepStrictEqual(calls, []);
    assert.strictEqual(await viaAdb(adb, 'SER', null), false);
    assert.deepStrictEqual(calls, []);
  }

  // The quick settings Android doesn't let an app switch.
  await expectShell({ do: 'qs', id: 'wifi', on: true }, 'svc wifi enable');
  await expectShell({ do: 'qs', id: 'wifi', on: false }, 'svc wifi disable');
  await expectShell({ do: 'qs', id: 'wifi' }, 'svc wifi disable');
  await expectShell({ do: 'qs', id: 'data', on: 1 }, 'svc data enable');
  await expectShell(
    { do: 'qs', id: 'bluetooth', on: 'yes' },
    'svc bluetooth enable 2>/dev/null || cmd bluetooth_manager enable'
  );
  await expectShell(
    { do: 'qs', id: 'bluetooth', on: 0 },
    'svc bluetooth disable 2>/dev/null || cmd bluetooth_manager disable'
  );
  await expectShell(
    { do: 'qs', id: 'saver', on: true },
    'cmd power set-mode 1 2>/dev/null || settings put global low_power 1'
  );
  await expectShell(
    { do: 'qs', id: 'saver', on: false },
    'cmd power set-mode 0 2>/dev/null || settings put global low_power 0'
  );
  await expectShell({ do: 'qs', id: 'rotate', on: true }, 'settings put system accelerometer_rotation 1');
  await expectShell({ do: 'qs', id: 'rotate', on: false }, 'settings put system accelerometer_rotation 0');

  // Lock without the Accessibility service.
  await expectShell({ do: 'lock' }, 'input keyevent 223');

  // What adb can't do here: false, and adb is never called.
  {
    const { adb, calls } = fakeAdb(OK);
    assert.strictEqual(await viaAdb(adb, 'SER', { do: 'qs', id: 'torch', on: true }), false);
    assert.deepStrictEqual(calls, []);
    assert.strictEqual(await viaAdb(adb, 'SER', { do: 'home' }), false);
    assert.deepStrictEqual(calls, []);
  }

  // The result of the shell call decides, and a throw is just false.
  {
    const { adb } = fakeAdb(new Error('adb went away'));
    assert.strictEqual(await viaAdb(adb, 'SER', { do: 'lock' }), false);
  }
  {
    const { adb } = fakeAdb({ code: 1 });
    assert.strictEqual(await viaAdb(adb, 'SER', { do: 'lock' }), false);
  }
  {
    const { adb } = fakeAdb({});
    assert.strictEqual(await viaAdb(adb, 'SER', { do: 'lock' }), true);
  }
  {
    const { adb } = fakeAdb(undefined);
    assert.strictEqual(await viaAdb(adb, 'SER', { do: 'lock' }), false);
  }

  console.log('devadb: ok');
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
