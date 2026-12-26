// TwinDesk — GPL-3.0, see LICENSE.
// Run with node shared/test/web-app-perf.test.js. Count work, not wall time.
'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
if (!process.env.CHROME && fs.existsSync('/usr/bin/google-chrome')) process.env.CHROME = '/usr/bin/google-chrome';
const cdp = require('./deck-browser/cdp');
if (!global.WebSocket || !fs.existsSync(process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome')) {
  console.log('web-app-perf: skipped (needs Chrome and Node with WebSocket)');
  process.exit(0);
}

function exercise() {
  const check = (ok, msg) => { if (!ok) throw new Error(msg); };
  document.body.append(el('div', { id: 'root' }), el('div', { id: 'toast' }));
  window.fetch = async () => { throw new Error('offline'); };
  console.error = (e) => { throw e; };
  S.creds = { id: 'fixture' };
  S.pc = { name: 'Studio', os: 'mac' };
  S.conn = 'online';
  cur = 'drop';
  frame();

  const format = Intl.DateTimeFormat;
  let setups = 0, locale = 'de-DE';
  Intl.DateTimeFormat = class extends format {
    constructor(locales, options) {
      super(options.weekday ? locale : locales, options);
      if (options.weekday) setups++;
    }
  };
  const days = () => [...document.querySelectorAll('.thread .day')].map((d) => d.textContent);
  const times = [1, 2, 3].map((d) => new Date(2020, 0, d, 12).getTime());
  const labels = () => times.map((at) => new Date(at).toLocaleDateString(locale, { weekday: 'short', month: 'short', day: 'numeric' }));
  onMessage({ t: 'chat.all', items: times.map((at, id) => ({ id, at, text: 'note' })) });
  check(setups === 1 && days().join() === labels().join(), 'share one local formatter across historical days');
  const input = document.querySelector('textarea');
  input.value = 'draft';
  input.focus();
  input.setSelectionRange(1, 3);
  locale = 'he-IL';
  S.pc.name = 'Renamed';
  onMessage({ t: 'chat.add', item: { id: 3, at: Date.now(), text: 'new' } });
  check(setups === 2 && days().join() === [...labels(), 'Today'].join(), 'next paint uses the new locale');
  check(document.activeElement === input && input.selectionStart === 1 && input.selectionEnd === 3 &&
    document.querySelector('.meta').textContent.includes('Renamed'), 'keep the draft selection and refresh the sender');
  Intl.DateTimeFormat = format;
  onMessage({ t: 'chat.all', items: [{ id: 4, text: 'missing date' }] });
  check(days()[0] === new Date(NaN).toLocaleDateString(), 'invalid date fallback');
  onMessage({ t: 'chat.all', items: [] });
  check(!days().length, 'empty snapshot clears separators');

  // Exercise the state handlers while a different page is open.
  show('about');
  let reads = 0;
  const first = { get id() { reads++; return 'first'; }, file: {} };
  const old = { id: 'last', file: {} };
  const progress = (got) => onMessage({ t: 'chat.state', id: 'last', got });
  onMessage({ t: 'chat.all', items: [first, old] });
  progress(1);
  progress(2);
  check(reads === 1 && old.file.got === 2, 'consecutive progress avoids rescanning');
  const fresh = { id: 'last', file: {} };
  onMessage({ t: 'chat.all', items: [fresh, old] });
  progress(3);
  onMessage({ t: 'chat.gone', id: 'last' });
  progress(4);
  check(fresh.file.got === 3 && old.file.got === 2, 'snapshot preserves first match and deletion retires it');
  onMessage({ t: 'chat.add', item: fresh });
  progress(5);
  resetPairingData();
  progress(6);
  check(fresh.file.got === 5, 're-added item accepts progress only until pairing reset');

  const items = Array.from({ length: 105 }, (_, id) => ({ id }));
  items[2].id = 0;
  const replacement = { id: 0, title: 'updated' };
  const expected = [replacement, ...items.filter((x) => x.id !== 0)].slice(0, 100);
  items[104] = { get id() { throw new Error('scanned beyond the visible notification history'); } };
  onMessage({ t: 'notifs.all', items });
  onMessage({ t: 'notif', item: replacement });
  check(S.notifs.length === 100 && expected.every((x, i) => S.notifs[i] === x) &&
    items.length === 105 && S.unseen === 1, 'newest first, remove all matches, preserve original snapshot and badge');

  const parse = JSON.parse;
  let parses = 0;
  JSON.parse = (json) => { parses++; return parse(json); };
  const translate = window.TDHost.tr;
  check(translate('context|Play', '{}') === 'Play' && !parses, 'constant frame labels need no JSON parse');
  check(translate('Hello {name}', '{"name":"{other}"}') === 'Hello {other}' &&
    translate('Hello {name}', '{') === 'Hello {name}', 'substitute once and tolerate malformed variables');
  JSON.parse = parse;
}

(async () => {
  const app = fs.readFileSync(path.join(__dirname, '../../web/app.js'), 'utf8');
  const start = app.indexOf('  // ---------------------------------------------------------------- start\n');
  if (start < 0) throw new Error('missing app startup marker');
  const inst = await cdp.launch({ profile: path.join(os.tmpdir(), 'web-app-perf') });
  try {
    const { sessionId } = await cdp.newPage(inst.conn, 'about:blank');
    await cdp.evaluate(inst.conn, sessionId, app.slice(0, start) + '(' + exercise + ')();})();');
    console.log('web-app-perf: ok');
  } finally { await cdp.close(inst); }
})().catch((e) => { console.error(e); process.exitCode = 1; });
