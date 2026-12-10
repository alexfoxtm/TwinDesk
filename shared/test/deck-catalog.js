// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Run with: node shared/test/deck-catalog.js
'use strict';
const assert = require('assert');
const { GROUPS, ENTRIES, available, entry, name, text } = require('../deck-catalog.js');

// The picker's groups, in the order it shows them.
assert.strictEqual(GROUPS.length, 14);
assert.deepStrictEqual(GROUPS.map((g) => g.id), [
  'keyboard', 'media', 'sound', 'spotify', 'bluetooth', 'display', 'windows', 'system',
  'open', 'files', 'clipboard', 'obs', 'widgets', 'deck',
]);
assert.deepStrictEqual(GROUPS.map((g) => g.name), [
  'Keyboard', 'Media', 'Sound', 'Spotify', 'Bluetooth', 'Display', 'Windows', 'System',
  'Apps and websites', 'Files and scripts', 'Clipboard', 'OBS Studio', 'Widgets', 'Deck navigation',
]);

assert.strictEqual(ENTRIES.length, 94);

// The same action id can appear in more than one group (Spotify repeats the media keys).
const rows = (id) => ENTRIES.filter((x) => x.id === id);
for (const id of ['media.playpause', 'media.next', 'media.prev']) {
  assert.strictEqual(rows(id).length, 2, id + ' appears twice');
}
assert.strictEqual(rows('media.playpause')[0].group, 'media');
assert.strictEqual(rows('media.playpause')[0].name, 'Play or pause');
assert.strictEqual(rows('media.playpause')[1].group, 'spotify');
assert.strictEqual(rows('media.playpause')[1].name, 'Play or pause');
assert.strictEqual(rows('media.next')[0].name, 'Next track');
assert.strictEqual(rows('media.next')[1].name, 'Next song');
assert.strictEqual(rows('media.prev')[0].name, 'Previous track');
assert.strictEqual(rows('media.prev')[1].name, 'Previous song');

// available: a caps key that is exactly false blocks it, with a platform-specific reason.
const top = entry({ k: 'win', what: 'top' });
assert.ok(top);
assert.strictEqual(top.id, 'win.top');
assert.strictEqual(top.needs, 'windows');
assert.deepStrictEqual(available(top, { windows: false }, 'linux'), { ok: false, why: 'Not on Wayland' });
assert.deepStrictEqual(available(top, { windows: false }, 'mac'), { ok: false, why: 'Not on this computer' });
assert.deepStrictEqual(available(top, { windows: false }, 'win'), { ok: false, why: 'Not on this computer' });
assert.deepStrictEqual(available(top, { windows: true }, 'linux'), { ok: true });
assert.deepStrictEqual(available(top, {}, 'linux'), { ok: true });
assert.deepStrictEqual(available(top, null, 'linux'), { ok: true });
assert.deepStrictEqual(available(top, { win: false }, 'linux'), { ok: true });
assert.deepStrictEqual(available(top, { windows: 0 }, 'linux'), { ok: true });

const off = entry({ k: 'sys', what: 'screenoff' });
assert.deepStrictEqual(available(off, { screenoff: false }, 'linux'), { ok: false, why: 'Not on Linux' });
assert.deepStrictEqual(available(off, { screenoff: false }, 'mac'), { ok: false, why: 'Not on this computer' });

const dnd = entry({ k: 'sys', what: 'dnd' });
assert.deepStrictEqual(available(dnd, { dnd: false }, 'mac'), { ok: false, why: 'macOS has no switch for apps' });
assert.deepStrictEqual(available(dnd, { dnd: false }, 'linux'), { ok: false, why: 'Not on this computer' });
assert.deepStrictEqual(available(dnd, { dnd: false }, 'win'), { ok: false, why: 'Not on this computer' });

assert.deepStrictEqual(available(entry({ k: 'volume', what: 'up' }), { audio: false }, 'linux'), { ok: false, why: 'Not on this computer' });

// entry: the first row whose action matches the key, and whose what is a wildcard when absent.
const keys = entry({ k: 'keys', what: 'nope' });
assert.strictEqual(keys.name, 'Keyboard shortcut');
assert.strictEqual(keys.id, 'keys');
assert.strictEqual(entry({ k: 'keys' }).id, 'keys');

const playpause = entry({ k: 'media', what: 'playpause' });
assert.strictEqual(playpause.group, 'media');
assert.strictEqual(playpause.name, 'Play or pause');
assert.strictEqual(playpause.id, 'media.playpause');

const spotifyPlay = entry({ k: 'spotify', what: 'play' });
assert.strictEqual(spotifyPlay.group, 'spotify');
assert.strictEqual(spotifyPlay.name, 'Play a playlist, album or song');
assert.strictEqual(spotifyPlay.needs, 'spotify');

assert.strictEqual(entry({ k: 'volume' }), null);
assert.strictEqual(entry({ k: 'slider' }), null);
assert.strictEqual(entry(null), null);
assert.strictEqual(entry({ k: 'nope' }), null);
assert.strictEqual(entry({}), null);

const none = entry({ k: 'none' });
assert.strictEqual(none.id, 'none');
assert.strictEqual(none.name, 'Label only');
assert.strictEqual(none.device, true);

const clock = entry({ k: 'widget', what: 'clock' });
assert.strictEqual(clock.id, 'widget.clock');
assert.strictEqual(clock.wide, true);
assert.strictEqual(clock.device, true);
assert.strictEqual(clock.needs, undefined);

const cpu = entry({ k: 'widget', what: 'cpu' });
assert.strictEqual(cpu.needs, 'perf');
assert.strictEqual(cpu.device, true);

// name: an object name picks the platform, falling back to mac.
assert.strictEqual(name({ k: 'sys', what: 'overview' }, 'mac'), 'Mission Control');
assert.strictEqual(name({ k: 'sys', what: 'overview' }, 'win'), 'Task view');
assert.strictEqual(name({ k: 'sys', what: 'overview' }, 'linux'), 'Activities overview');
assert.strictEqual(name({ k: 'sys', what: 'overview' }, 'android'), 'Mission Control');
assert.strictEqual(name({ k: 'sys', what: 'overview' }, ''), 'Mission Control');
assert.strictEqual(name(null, 'mac'), '');
assert.strictEqual(name({ k: 'nope' }, 'mac'), '');

// text: a platform string, a mac fallback for an unknown platform, and a plain value unchanged.
const script = ENTRIES.find((x) => x.action.k === 'script');
assert.ok(script);
assert.strictEqual(text(script.name, 'mac'), 'Run script');
assert.strictEqual(text(script.desc, 'mac'), 'Runs a script file you saved, as a double-click in Finder would: save it as a .command file.');
assert.strictEqual(text(script.desc, 'win'), 'Runs a script file you saved (.bat or .cmd), as a double-click in File Explorer would.');
assert.strictEqual(text(script.desc, 'linux'), 'Runs a script file you saved, as a double-click in the file manager would. Make it executable first.');
assert.strictEqual(text(script.desc, 'android'), text(script.desc, 'mac'));
assert.strictEqual(text(null, 'mac'), null);
assert.strictEqual(text('Hello', 'win'), 'Hello');
assert.strictEqual(text({ mac: '', win: 'W' }, 'mac'), '');
assert.strictEqual(text({ win: 'W' }, 'linux'), undefined);
assert.strictEqual(text(3, 'mac'), 3);
assert.strictEqual(text({ mac: 'A', win: '' }, 'win'), 'A');

assert.deepStrictEqual(ENTRIES.filter((x) => x.wide === true).map((x) => x.id), [
  'slider.volume', 'slider.mic', 'slider.app', 'slider.bright',
  'widget.clock', 'widget.media', 'widget.mixer', 'widget.agents', 'widget.quota', 'widget.build',
]);
assert.deepStrictEqual(ENTRIES.filter((x) => x.local === true).map((x) => x.id), ['open', 'script']);
assert.strictEqual(ENTRIES.filter((x) => x.device === true).length, 16);

console.log('deck-catalog: ok');
