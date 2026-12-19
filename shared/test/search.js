// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Search (shared/search-index.js): finds features by what they do, the way the query goes counts,
// every page it names is a page of that app, and the phones' generated copies are up to date.
// Run with: node shared/test/search.js   (to fix those: node android/tools/gen-search.js; node ios/tools/gen-search.js)
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const S = require('../search-index.js');
const ROOT = path.join(__dirname, '../..');

const first = (q, app = 'mac') => (S.match(q, S.forApp(app))[0] || {}).t;
assert.strictEqual(first('share pc audio to phone'), 'Play the computer’s sound on the phone');
assert.strictEqual(first('phone audio on pc'), 'Play the phone’s sound on the computer');
assert.strictEqual(first('laptop sound on my mobile', 'android'), 'Play the computer’s sound on the phone');
assert.strictEqual(first('phone mic'), 'Use the phone as a microphone');
assert.strictEqual(first('webcam'), 'Use the phone as a webcam');
assert.strictEqual(first('dark mode'), 'Dark mode');
assert.strictEqual(first('proximity lock'), 'Lock Mac when the phone disconnects');
assert.strictEqual(first('send file'), 'Send files');
assert.strictEqual(first('mous'), 'One mouse and keyboard for both computers');
assert.strictEqual(first('reorder tabs', 'ios'), 'Arrange the pages');
assert.strictEqual(first('low laptop battery', 'ios'), 'Low laptop battery');
assert.deepStrictEqual(S.match('', S.forApp('mac')), []);
assert.deepStrictEqual(S.match('zzzz qqqq', S.forApp('mac')), []);
assert.strictEqual(S.direction('phone audio on pc'), 'p2c');
assert.strictEqual(S.direction('pc audio to phone'), 'c2p');
assert.strictEqual(S.direction('audio on phone'), 'c2p');

// A loaded Debug page is searchable without a sidebar entry, and keeps the web device picked.
const desktop = {
  UI: { tabs: [], baseOf: (d) => d.id, tab(d) { this.tabs.push(d); }, pageEl: () => null },
  I18n: { t: (s) => s },
  navigator: { platform: 'MacIntel' },
  window: { TDSearch: S, addEventListener() {} },
  document: { readyState: 'loading', addEventListener() {}, querySelectorAll: () => [] },
};
const renderer = (file) => fs.readFileSync(path.join(ROOT, 'shared', file), 'utf8');
vm.createContext(desktop);
vm.runInContext(renderer('ui-search.js').replace('UI.search = show;', 'UI.entries = entries;'), desktop);
assert.ok(!desktop.UI.entries().some((e) => e.id === 'debug'), 'Debug stays absent with its module unloaded');
vm.runInContext(renderer('ui-debug.js'), desktop);
assert.ok(desktop.UI.entries().some((e) => e.id === 'debug' && e.t === 'Debug' && e.isPage), 'Debug is searchable while hidden in the sidebar');
vm.runInContext(renderer('ui-web.js'), desktop);
assert.ok(desktop.UI.WEB_KEEP.includes('general') && desktop.UI.WEB_KEEP.includes('debug'), 'General and Debug keep the same web device');

// Pages: each a page of that app.
const deskIds = (os) => {
  const ids = new Set();
  for (const dir of [os, 'shared']) for (const f of fs.readdirSync(path.join(ROOT, dir)).filter((n) => /^ui-.*\.js$/.test(n))) {
    for (const m of fs.readFileSync(path.join(ROOT, dir, f), 'utf8').matchAll(/\bid: '([a-z-]+)'/g)) ids.add(m[1]);
  }
  return ids;
};
for (const os of ['mac']) {
  const ids = deskIds(os);
  for (const e of S.forApp(os)) assert.ok(ids.has(e.id), `${os}: no page ${e.id} (${e.t})`);
}
const kt = fs.readFileSync(path.join(ROOT, 'android/app/src/main/java/com/twindesk/android/MainActivity.kt'), 'utf8');
const tabs = new Set([...kt.matchAll(/^ {4}([A-Z][A-Za-z]+)\("/gm)].map((m) => m[1]));
for (const e of S.forApp('android')) assert.ok(tabs.has(e.id), `android: no Tab ${e.id}`);
const sw = fs.readFileSync(path.join(ROOT, 'ios/TwinDesk/UI/RootView.swift'), 'utf8');
const cases = new Set(sw.match(/enum Page[^{]*\{\s*case ([^\n]+)/)[1].split(',').map((x) => x.trim()));
for (const e of S.forApp('ios')) assert.ok(cases.has(e.id), `ios: no Page .${e.id}`);
assert.strictEqual(S.forApp('ios').find((e) => e.t === 'Biometric unlock').id, 'unlock',
  'iPhone and iPad search follows the availability of Unlock, its actual destination');
// iPhone: Search picks a tab only when the phone bar draws it, so rendering and navigation read one set.
assert.ok(/static func phoneTabs\(_ core: Core, search: Bool\) -> \[Page\]/.test(sw), 'iOS has one phone tab set');
assert.ok(/!core\.peerMode \|\| peerShows\(\$0, core\.peer\)/.test(sw), 'the phone tab set keeps only what the peer can do');
assert.ok(/let tabs = Page\.phoneTabs\(core, search: search\)/.test(sw), 'the phone bar draws that set');
assert.ok(/if Page\.phoneTabs\(core, search: NavOrder\.searchButton\)\.contains\(p\)/.test(sw), 'Search opens a tab only from that set');
assert.ok(!/Page\.bottom\.contains\(p\)/.test(sw), 'Search does not select a tab the bar may not draw');
// The peer filter comes before the saved count, so a page the phone cannot do does not take a slot.
const tabsSource = sw.slice(sw.indexOf('static func phoneTabs'), sw.indexOf('var tabTitle'));
assert.ok(/guard let s = NavOrder\.load\(\) else/.test(tabsSource), 'the phone tab set keeps the default bar order');
// Run the saved branch's own pipeline rather than matching its text. Overview, a saved Unlock the
// phone cannot do, Connection, then two more pages, with a two-slot bar: Connection keeps the
// second slot. Dropping the peer filter, filtering after the saved count, or ignoring the saved
// count each changes the tabs and fails here.
{
  const saved = (tabsSource.match(/return Array\((NavOrder\.ordered\(\)[^\n]*)\)/) || [])[1];
  assert.ok(saved, 'the phone tab set counts from the saved bar order');
  // Only the syntax differs from Swift: the same filter, the same prefix and the same min.
  const js = saved.replace('NavOrder.ordered()', 'pages')
    .replace(/\.filter \{/g, '.filter((p) =>').replace(/\}/g, ')')
    .replace(/\.prefix\(/g, '.slice(0, ').replace(/\bmin\(/g, 'Math.min(').replace(/\$0/g, 'p');
  const pages = ['overview', 'unlock', 'connection', 'receive', 'files'].map((name) => ({ name, shown: () => true }));
  const core = { peerMode: true, peer: {} };
  const peerShows = (p) => p.name !== 'unlock'; // A computer page: a saved opt-in does not give it to a phone.
  const tabs = new Function('pages', 'core', 'peerShows', 's', 'limit', `return ${js};`)(pages, core, peerShows, { bar: 2 }, 5);
  assert.deepStrictEqual(tabs.map((p) => p.name), ['overview', 'connection'],
    'a two-slot bar keeps Connection when a hidden Unlock is saved before it');
}


// Overview and Connection share OverviewPage. A row that renders only when connection is true is
// indexed on Connection, an untitled MacCard does not keep the previous card's group, and Screen
// and Messages stay on Overview as well as Connection.
{
  const generated = require(path.join(ROOT, 'android/tools/gen-search.js')).make();
  const line = (en, k, page) => `        Entry(${JSON.stringify(en)}, { tr(${JSON.stringify(en)}) }, ${JSON.stringify(k)}, ${JSON.stringify(page)}, ""),`;
  for (const [en, k, page] of [
    ['Pair a computer', '', 'Connection'],
    ['Scan a QR code', 'Pair a computer', 'Connection'],
    ['USB cable only', '', 'Connection'],
    ['Switch to', '', 'Connection'],
    ['Screen', '', 'Overview'],
    ['Screen', '', 'Connection'],
    ['Messages', '', 'Overview'],
    ['Messages', '', 'Connection'],
    ['Connected', '', 'Connection'],
    ['Pages', '', 'Connection'],
  ]) assert.ok(generated.includes(line(en, k, page)), `${en}: expected page ${page}, group ${k || '(none)'}`);
  for (const en of ['Connected', 'Pages']) {
    assert.ok(!generated.includes(line(en, 'Pairing with {name}', 'Connection')), `${en} kept Pairing with {name}`);
    assert.ok(!generated.includes(line(en, 'Pairing with {name}', 'Overview')), `${en} kept Pairing with {name}`);
  }
  // A row's hint and a Note are not titles: each is filed on the page that shows it, never Connection.
  for (const [en, page] of [['Connected over USB', 'General'], ['Connected by USB, the fastest connection for games.', 'Remote']]) {
    const pages = generated.split('\n').filter((l) => l.startsWith(`        Entry(${JSON.stringify(en)},`)).map((l) => l.match(/, "([^"]+)", ""\),$/)[1]);
    assert.deepStrictEqual(pages, [page], `${en}: expected only page ${page}`);
  }
  // A Kotlin comment is neither a reached call nor a shown label: naming the USB hint in a comment
  // on OverviewPage must not move it from General to Connection, which draws no such hint.
  {
    const { settings, source } = require(path.join(ROOT, 'android/tools/gen-search.js'));
    const code = source();
    const start = code.indexOf('fun OverviewPage(');
    assert.ok(start >= 0, 'OverviewPage is in the Android sources');
    const brace = code.indexOf('{', start) + 1;
    const commented = code.slice(0, brace) + '\n    // The paired computer row uses tr("Connected over USB")\n' + code.slice(brace);
    const pageOf = (entries) => entries.filter((e) => e.t === 'Connected over USB').map((e) => e.page);
    assert.deepStrictEqual(pageOf(settings([])), ['General']);
    assert.deepStrictEqual(pageOf(settings([], commented)), ['General'], 'a comment moved the USB hint off General');
  }
  // A quoted MIME type inside a valid Kotlin string template is string data, not a comment opener:
  // it must not hide the rest of the page, and the file after it, from the walk.
  {
    const { settings, source } = require(path.join(ROOT, 'android/tools/gen-search.js'));
    const code = source();
    const start = code.indexOf('fun OverviewPage(');
    assert.ok(start >= 0, 'OverviewPage is in the Android sources');
    const brace = code.indexOf('{', start) + 1;
    const templated = code.slice(0, brace) + '\n    val mimeLabel = "Accept: ${if (connection) "image/*" else "text/plain"}"\n' + code.slice(brace) + '\n/* end of file */\n';
    assert.deepStrictEqual(settings([], templated), settings([], code), 'a string template hid the code after it');
  }
  // Kotlin nests block comments, and a raw string's ${...} may hold another raw string: each
  // template must end at its own brace, not at the first delimiter inside it.
  for (const [what, line, tail] of [
    ['a nested block comment', 'val flag = "${connection /* old expression: /* flag */ { */}"', ''],
    ['a nested raw string', 'val mimeLabel = """Accept: ${if (connection) """image/*""" else """text/plain"""}"""', '\n/* end of file */\n'],
    // A $$-prefixed string (Kotlin 2.2+) needs $$ before { for a template: a lone ${ is literal text,
    // and a longer run ends in a real template whose quotes and braces are code.
    ['a literal ${ in a $$ raw string', 'val example = $$"""curl ${URL:-https://localhost}"""', '\n/* end of file */\n'],
    ['a literal ${ in a $$ string', 'val s = $$"Type ${ to start a template"', '\n/* end of file */\n'],
    ['a $$$ template in a $$ string', 'val more = $$"a $$${if (connection) "}" else "{"} b"', '\n/* end of file */\n'],
    // The exact-n run and a longer run in one raw string: both $${...} and $$${...} are templates,
    // so a rule that demands exactly n, or more than n, ends this string in the wrong place.
    ['a $$ and a $$$ template in a $$ raw string', 'val rawBoth = $$"""a $${if (connection) """}""" else "{"} b $$${if (connection) """}""" else "{"} c"""', '\n/* end of file */\n'],
    // A three-dollar prefix: a run of two is shorter than the prefix, so ${ is text. A rule capped
    // at two dollars would open a template here and hide the rest.
    ['a $$$ prefix leaves $$ literal', 'val three = $$$"Type $${ to start a template"', '\n/* end of file */\n'],
  ]) {
    const { settings, source } = require(path.join(ROOT, 'android/tools/gen-search.js'));
    const code = source();
    const start = code.indexOf('fun OverviewPage(');
    assert.ok(start >= 0, 'OverviewPage is in the Android sources');
    const brace = code.indexOf('{', start) + 1;
    const templated = code.slice(0, brace) + '\n    ' + line + '\n' + code.slice(brace) + tail;
    assert.deepStrictEqual(settings([], templated), settings([], code), `${what} hid the code after it`);
  }
  // Every scanner skips the same non-code: a char literal's quote or brace, a backtick identifier's
  // contents, an outer block comment that nests another, and a comment inside a string's ${...}
  // neither end a body early nor run it on, and a comment never names a label or a call, wherever
  // it sits.
  for (const [what, line] of [
    ['a quote char literal', `val parts = "a,b".split('"')`],
    ['an opening brace char literal', "val open = '{'"],
    ['a closing brace char literal', "val shut = '}'"],
    ['an escaped quote before a brace char literal', "val pair = '\\'' to '}'"],
    ['a backtick identifier holding an apostrophe', "val `owner's phone` = true"],
    ['a short template over an escaped name', 'val `a"b}` = 1\n    val probeText = "$`a"b}`"'],
    ['a literal dollar before a backtick', 'val lone = "$`"'],
    ['a raw short template over a name holding quotes', 'val `a"""b` = 1\n    val s = """$`a"""b`"""'],
    ['an outer block comment around a nested one', '/* old card: /* MacCard { */ { */'],
    ['a block comment in a template naming a label', 'val usb = "${connection /* tr("Connected over USB") */}"'],
    ['a line comment in a raw template naming a row and a call', 'val row = """${connection // MacRow(tr("Connected over USB")) PairComputer(\n}"""'],
  ]) {
    const { settings, source } = require(path.join(ROOT, 'android/tools/gen-search.js'));
    const code = source();
    const start = code.indexOf('fun OverviewPage(');
    assert.ok(start >= 0, 'OverviewPage is in the Android sources');
    const brace = code.indexOf('{', start) + 1;
    const injected = code.slice(0, brace) + '\n    ' + line + '\n' + code.slice(brace) + '\n/* end of file */\n';
    assert.deepStrictEqual(settings([], injected), settings([], code), `${what} moved a row`);
  }
  // A parameter list is scanned by the same skips: a backtick identifier holding an apostrophe, a
  // char literal or a comment in it neither ends it early nor runs it on, and a brace char literal
  // inside a card does not close the card that holds a hint.
  {
    const { settings, source } = require(path.join(ROOT, 'android/tools/gen-search.js'));
    const code = source();
    const inParams = (fn, text) => code.replace(`fun ${fn}(`, `fun ${fn}(` + text);
    const lab = code.indexOf('tr("Connected over USB")');
    assert.ok(lab >= 0, 'the USB hint is in the Android sources');
    const open = code.indexOf('{', code.indexOf(')', code.lastIndexOf('MacCard(', lab)));
    assert.ok(open >= 0 && open < lab, 'the USB hint is in a MacCard block');
    for (const [what, edited] of [
      ["a backtick parameter holding an apostrophe", inParams('GeneralPage', "`owner's phone`: Boolean = true, ")],
      ['a char literal in a parameter list', inParams('OverviewPage', "probe: Char = '(', ")],
      ['a comment in a parameter list', inParams('OverviewPage', 'probe: Int /* ( */ = 0, ')],
      ['a brace char literal inside a card', code.slice(0, open + 1) + "\n        val shut = '}'\n" + code.slice(open + 1)],
    ]) {
      assert.notStrictEqual(edited, code, `${what}: the edit did not apply`);
      assert.deepStrictEqual(settings([], edited), settings([], code), `${what} moved a row`);
    }
  }
  // A title that names this phone with {device} stays findable and passes the word the page passes.
  // A title with a device's name in it ({name}) is still not a setting to look for.
  assert.ok(generated.includes('        Entry("Send from this {device}", { tr("Send from this {device}", "device" to "phone") }, "Sharing", "Rezume", ""),'), 'ReZume’s send switch left phone search');
  assert.ok(!/^ {8}Entry\("[^"]*\{(?!device\})/m.test(generated), 'a title with a device’s name was indexed');
  assert.ok([...generated.matchAll(/^ {8}Entry\("[^"]*\{device\}[^"]*", \{ tr\(("[^"]*")(.*?)\) \}/gm)].every((m) => m[2] === ', "device" to "phone"'), 'a {device} title must pass the phone word');
}

// The setting composables are one list in gen-search.js: a group's title, a row's label, a switch
// row. A composable that draws settings and is left out of it drops its rows from Android search
// without a word, so the list must cover every one the sources define.
{
  const { SETTING_COMPOSABLES, settingShapes, source } = require(path.join(ROOT, 'android/tools/gen-search.js'));
  const listed = new Set([...SETTING_COMPOSABLES.groups, ...SETTING_COMPOSABLES.rows, ...SETTING_COMPOSABLES.switchRows]);
  const unlisted = settingShapes().filter((n) => !listed.has(n));
  assert.deepStrictEqual(unlisted, [], `gen-search.js misses setting composables: ${unlisted.join(', ')}`);
  // Prove it catches a rename: the same source with one row called something else is unlisted.
  const renamed = source().replaceAll('SettingsRow(', 'SettingsRowRenamed(');
  assert.notStrictEqual(renamed, source(), 'the rename applies');
  assert.deepStrictEqual(settingShapes(renamed).filter((n) => !listed.has(n)), ['SettingsRowRenamed'], 'a renamed row is caught');
}

// About draws Material 3 rows (AboutPage.kt) instead of the Mac look-alikes, and Search still
// finds every one of them from About, the last row too: the Files page owns the longer LocalSend
// label, so About names its own.
{
  const about = fs.readFileSync(path.join(ROOT, 'android/app/src/main/java/com/twindesk/android/AboutPage.kt'), 'utf8');
  const labels = [...about.matchAll(/\bSettings(?:Switch)?Row\(\s*tr\("((?:[^"\\]|\\.)*)"/g)]
    .map((m) => JSON.parse(`"${m[1]}"`))
    .filter((t) => !t.includes('{')); // a title with a device's name is not a setting
  assert.ok(labels.length >= 10, `About has its rows (${labels.length})`);
  const generated = require(path.join(ROOT, 'android/tools/gen-search.js')).make();
  const lines = generated.split('\n');
  for (const t of labels) {
    const onAbout = lines.filter((l) => l.startsWith(`        Entry(${JSON.stringify(t)},`) && l.endsWith('", "About", ""),'));
    assert.ok(onAbout.length > 0, `About row not in Search on About: ${t}`);
  }
  assert.ok(generated.includes('        Entry("LocalSend-compatible transfers", { tr("LocalSend-compatible transfers") }, "License", "About", ""),'), 'the About page’s last row is in Search under License');
}

// The phones' copies.
for (const g of ['android/tools/gen-search.js', 'ios/tools/gen-search.js']) {
  const { make, OUT } = require(path.join(ROOT, g));
  assert.strictEqual(fs.readFileSync(OUT, 'utf8'), make(), `${path.basename(OUT)} is out of date: run node ${g}`);
}

// The iPhone's rows: a title's every branch, a literal card title and each tr() a title property
// returns are indexed on the page that draws them; a title with a device's name is not.
{
  const ios = require(path.join(ROOT, 'ios/tools/gen-search.js')).make();
  const line = (en) => `        Entry(en: ${JSON.stringify(en)}, title: { tr(${JSON.stringify(en)}) }, k: "", page: "connection", dir: ""),`;
  for (const en of ['Not found on Wi-Fi yet', 'Not plugged in', 'Connected through the cable', 'Tailscale', 'Sign in required',
    'Disconnecting from Tailscale…', 'Off', 'Starting Tailscale…', 'Waiting for Tailscale device approval',
    'Tailscale is connected', 'Tailscale is unavailable']) assert.ok(ios.includes(line(en)), `${en}: expected page connection`);
  for (const en of ['{computerName} is on the cable', '{name} isn’t paired yet']) {
    assert.ok(!ios.includes(`Entry(en: ${JSON.stringify(en)},`), `${en} was indexed`);
  }
  // Overview can be the phone peer's, which has neither card: a row that needs a computer session
  // is not on every Overview.
  for (const en of ['Nothing copied yet', 'No notifications yet']) {
    assert.ok(!ios.includes(`Entry(en: ${JSON.stringify(en)},`), `${en} is not on every Overview`);
  }
}
console.log('search: ok');
