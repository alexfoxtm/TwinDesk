// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// shared/sound-local.js: the mixer's "This computer" row. It reads this computer's sound through
// the Deck's system layer and sets a level only when it has one. With no helper (the Deck's
// computer side not running yet) a call is a quiet null: no throw, and nothing started.
// Run: node shared/test/sound-local.js
'use strict';

const assert = require('assert');
const cp = require('child_process');

function fresh() {
  delete require.cache[require.resolve('../sound-local.js')];
  return require('../sound-local.js');
}

(async () => {
  // ---- with a helper: read its sound, set a clamped level ----
  {
    const seen = [];
    let audio = { volume: 0.42, muted: 1 };
    const helper = {
      request: async (cmd, args) => {
        seen.push([cmd, args]);
        if (cmd === 'deckAudio') return audio;
        if (cmd === 'deckVolume') return {};
        throw new Error('unexpected ' + cmd);
      },
    };
    const { volume } = fresh();
    assert.deepStrictEqual(await volume('darwin', helper), { volume: 0.42, muted: true }, 'read, with muted as a boolean');
    assert.deepStrictEqual(seen.pop(), ['deckAudio', {}]);

    await volume('darwin', helper, 0.7);
    assert.deepStrictEqual(seen.slice(-2), [['deckVolume', { input: false, level: 0.7 }], ['deckAudio', {}]], 'the level is set, then read back');

    await volume('darwin', helper, 1.4);
    assert.deepStrictEqual(seen[seen.length - 2], ['deckVolume', { input: false, level: 1 }], 'clamped to 1');
    await volume('darwin', helper, -0.3);
    assert.deepStrictEqual(seen[seen.length - 2], ['deckVolume', { input: false, level: 0 }], 'clamped to 0');

    const before = seen.length;
    await volume('darwin', helper, NaN);
    assert.strictEqual(seen.length - before, 1, 'a non-finite level sets nothing (only the read)');

    audio = { muted: false };
    assert.deepStrictEqual(await volume('darwin', helper), { volume: null, muted: false }, 'a reading that is not a number is null');
  }

  // ---- a helper that cannot answer: still a quiet null ----
  {
    const helper = { request: async () => { throw new Error('TwinDesk’s helper isn’t running'); } };
    assert.deepStrictEqual(await fresh().volume('darwin', helper), { volume: null, muted: false });
  }

  // ---- no helper: no throw, nothing started ----
  {
    const ran = [];
    const execFile = cp.execFile;
    cp.execFile = (...a) => { ran.push(a[0]); throw new Error('nothing should run'); };
    try {
      const { volume } = fresh();
      assert.deepStrictEqual(await volume('darwin', undefined), { volume: null, muted: false });
      assert.deepStrictEqual(await volume('darwin', undefined, 0.5), { volume: null, muted: false }, 'setting without a helper does not throw');
      assert.deepStrictEqual(ran, [], 'nothing ran');
    } finally {
      cp.execFile = execFile;
    }
  }

  console.log('sound-local: ok');
})().catch((e) => { console.error(e); process.exit(1); });
