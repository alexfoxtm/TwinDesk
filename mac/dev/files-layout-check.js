#!/usr/bin/env node
// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Rendered regression for the Mac Files page: mac/dev/files-rendered.html builds the page with the
// real mac/ui-files.js builder and the real UI kit, and this check loads the window's own stylesheet
// list (mac/control.html for Direct, mac/mesh/control.html for Multi-device) in headless Chrome and
// asserts that a long folder path and the transfer progress text stay inside their columns instead
// of painting over the controls beside them, at 760 px (the window minimum) and a wide width.
// Overlap is the text's real line rectangles against each control's own box (not the .controls
// wrapper), and a control counts as visible only when its whole ancestor chain is, opacity included.
// English runs at both widths; German (the real shared/lang/de.js, loaded by the page's own
// shared/lang/pick.js) runs at 760 px in both windows. The check loads the shipping catalogs
// itself and every rendered control label must equal its catalog text, with at least one
// translated label among the measured controls per German run: a page that asked for German but
// never got de.js still reports locale "de" and paints English, and that must fail. In each run
// the controls, card titles, notes, hints and row text of every tab are scanned for a cut label,
// beside the target measurements above. The native <select> in the outbox is not measured: its
// closed box carries no text label and its popup belongs to Chrome, not the page.
//
// The shipping styles include the wrap fix from df500649. To reproduce the old failures,
// override the two Files stylesheets with copies from d1327193.
//   mkdir -p "$HOME/orca/tmp/files-css/mac/mesh"
//   git show d1327193:mac/control-pages.css > "$HOME/orca/tmp/files-css/mac/control-pages.css"
//   git show d1327193:mac/mesh/control-pages.css > "$HOME/orca/tmp/files-css/mac/mesh/control-pages.css"
//   FILES_CSS_DIRECT="$HOME/orca/tmp/files-css/mac/control-pages.css" \
//   FILES_CSS_MESH="$HOME/orca/tmp/files-css/mac/mesh/control-pages.css" \
//     node mac/dev/files-layout-check.js
// Nothing is installed, signed or committed, and the page uses synthetic state only.
//
// CHROME overrides the browser path. Exit: 0 every required measurement passed; 1 an assertion
// failed; 2 no Chrome, so nothing was checked.
'use strict';

const { spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { fileURLToPath, pathToFileURL } = require('url');
const ROOT = path.join(__dirname, '../..');
const FIXTURE = path.join(__dirname, 'files-rendered.html');
const SHELL = { direct: path.join(ROOT, 'mac/control.html'), mesh: path.join(ROOT, 'mac/mesh/control.html') };
const TARGET = { direct: path.join(ROOT, 'mac/control-pages.css'), mesh: path.join(ROOT, 'mac/mesh/control-pages.css') };
// The window minimum and a wide window above #pages' 980 px cap.
const WIDTHS = [760, 1200];
// German is the longest catalog the Files page ships and the one a translated window may clip,
// so it is measured at the window minimum in both windows, beside the English runs at both widths.
// The catalog is the real shared/lang/de.js, loaded by the page's own shared/lang/pick.js.
const RUNS = [{ language: 'en', widths: WIDTHS }, { language: 'de', widths: [760] }];

// The shipping catalogs, read here and not through the page. The page's own I18n keeps its locale
// ("de") even when shared/lang/de.js never loads, so only an independent copy can tell a real
// German render from an English one that calls itself German.
function catalog(lang) {
  const file = path.join(ROOT, 'shared/lang', `${lang}.js`);
  if (!fs.existsSync(file)) {
    console.error(`fail: the shipping ${lang} catalog is missing (${file}); nothing was checked.`);
    process.exit(1);
  }
  return require(file);
}
const CATALOGS = { en: catalog('en'), de: catalog('de') };

const CANDIDATES = [
  process.env.CHROME,
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  path.join(os.homedir(), 'Applications', 'Google Chrome.app', 'Contents', 'MacOS', 'Google Chrome'),
].filter(Boolean);
const chrome = process.env.CHROME || CANDIDATES.find((p) => fs.existsSync(p));
if (!chrome || !fs.existsSync(chrome)) {
  console.log(`skip: no Chrome at ${chrome || CANDIDATES.join(', ')}; set CHROME=<path>. Nothing was checked.`);
  process.exit(2);
}

// The shell's own stylesheet list, resolved the way the page resolves it (its <base>, if any).
function shippingCss(shell) {
  const html = fs.readFileSync(shell, 'utf8');
  const baseHref = (/<base\s+href="([^"]+)"/i.exec(html) || [])[1] || '';
  const base = new URL(baseHref || '.', pathToFileURL(shell));
  return [...html.matchAll(/<link\b[^>]*\brel="stylesheet"[^>]*>/gi)].map(([tag]) => {
    const href = (/\bhref="([^"]+)"/i.exec(tag) || [])[1];
    return href ? fileURLToPath(new URL(href, base)) : null;
  }).filter(Boolean);
}

// An explicit override replaces only that window's Files stylesheet; every other sheet stays the
// shipping one. A wrong override path fails loudly instead of silently measuring the base.
function cssList(mode) {
  const override = mode === 'direct' ? process.env.FILES_CSS_DIRECT : process.env.FILES_CSS_MESH;
  if (override && !fs.existsSync(override)) throw new Error(`${mode}: FILES_CSS override does not exist: ${override}`);
  const sheets = shippingCss(SHELL[mode]);
  if (!override) return sheets;
  const matches = sheets.filter((file) => file === TARGET[mode]);
  if (matches.length !== 1) throw new Error(`${mode}: expected one Files stylesheet, found ${matches.length}`);
  return sheets.map((file) => file === TARGET[mode] ? path.resolve(override) : file);
}

const template = fs.readFileSync(FIXTURE, 'utf8');
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'twindesk-files-rendered.'));
const base = pathToFileURL(__dirname + path.sep).href;

function read(mode, width, language) {
  const links = cssList(mode).map((file) => `  <link rel="stylesheet" href="${pathToFileURL(file).href}">`).join('\n');
  let html = template
    .replace('<head>', `<head>\n  <base href="${base}">`)
    .replace(/<!-- CSS:BEGIN[\s\S]*?CSS:END -->/, `<!-- CSS:BEGIN -->\n${links}\n  <!-- CSS:END -->`);
  // Negative control: FILES_LANG_OMIT=de withholds the page's catalog script for that language,
  // which is exactly what an absent shared/lang/de.js looks like (locale "de", English text).
  // The check's own catalog comparison must then fail; the shipping page is not touched.
  if (process.env.FILES_LANG_OMIT === language) {
    const pick = /<script src="[^"]*lang\/pick\.js"><\/script>/;
    if (!pick.test(html)) throw new Error(`FILES_LANG_OMIT=${language}: the fixture loads no pick.js`);
    html = html.replace(pick, '<script>/* FILES_LANG_OMIT: the page never loads its catalog */</script>');
  }
  const file = path.join(profile, `${mode}-${language}-${width}.html`);
  fs.writeFileSync(file, html);
  const run = spawnSync(chrome, [
    '--headless=new', '--use-mock-keychain', '--password-store=basic',
    '--disable-gpu', '--hide-scrollbars', '--allow-file-access-from-files',
    '--no-first-run', '--no-default-browser-check', '--disable-extensions',
    // One profile per run: the Files page remembers its open tab in localStorage, and a shared
    // profile would start the next width or language on the tab the previous run left open.
    `--user-data-dir=${profile}/chrome-${mode}-${language}-${width}`, `--window-size=${width},1400`, '--dump-dom',
    `${pathToFileURL(file).href}?mode=${mode}&language=${language}`,
  ], { encoding: 'utf8', timeout: 120000 });
  if (run.error) throw run.error;
  if (run.status !== 0) throw new Error(`${mode} ${language} ${width}: Chrome exited ${run.status}\n${run.stderr}`);
  const m = /<pre id="layout-check">([\s\S]*?)<\/pre>/.exec(run.stdout);
  if (!m) throw new Error(`${mode} ${language} ${width}: the fixture wrote no #layout-check`);
  const json = m[1].replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"');
  const out = JSON.parse(json);
  // The fixture reports its own harness error instead of leaving a missing <pre> to guess from.
  if (out.error) throw new Error(`${mode} ${language} ${width}: the fixture failed: ${out.error}\n${out.stack || ''}`);
  return out;
}

// The contract this check owns: each of these is measured exactly once per run, and only Network
// folders may be unsupported (in Multi-device, where the page hides it). A target that vanishes
// from the build must fail the run instead of silently shrinking it to zero checks.
const TARGETS = ['network-folder-path', 'recent-path', 'progress-pause', 'progress-note', 'shared-folder-path'];
// The controls each target must really show: a button or switch can be hidden, or stick out of
// its row or card, while the .controls wrapper around it still measures fine.
const CONTROLS = {
  'network-folder-path': { button: ['Choose…'], switch: ['Share a folder'] },
  'recent-path': { button: ['Show'] },
  'progress-pause': { button: ['Pause'] },
  'shared-folder-path': { button: ['Devices…', 'Stop sharing'] },
};

const failures = [];
const fail = (msg) => failures.push(msg);
let runs;
try {
  runs = ['direct', 'mesh'].flatMap((mode) => RUNS.flatMap(({ language, widths }) => widths.map((width) => ({ mode, width, language, out: read(mode, width, language) }))));
} finally {
  fs.rmSync(profile, { recursive: true, force: true });
}

for (const { mode, width, language, out } of runs) {
  const where = `${language} ${mode} ${width} px`;
  if (out.width !== width) fail(`${where}: the page is ${out.width} px wide`);
  if (out.language !== language) fail(`${where}: the page loaded the ${out.language} catalog`);
  // The rendered labels are the shipping catalog's, compared with the copy loaded above. A page
  // whose de.js never loaded still says locale "de", so this is what turns that into a failure.
  const shipped = CATALOGS[language];
  for (const [key, label] of Object.entries(out.labels || {})) {
    if (label !== shipped[key]) fail(`${where}: "${key}" renders ${JSON.stringify(label)}, not the catalog's ${JSON.stringify(shipped[key])}`);
  }
  // A translated sentinel: at least one control that is really measured must read differently from
  // English in each German run, so Direct and Multi-device both prove German is on the page.
  if (language !== 'en') {
    const measuredLabels = new Set((out.measured || []).flatMap((m) => (m.controls || []).map((c) => c.label)));
    const translated = Object.keys(out.labels || {}).filter((k) => shipped[k] !== CATALOGS.en[k] && measuredLabels.has(shipped[k]));
    if (!translated.length) fail(`${where}: no measured control shows a translated German label, so English could pass as German`);
  }
  const st = out.states;
  if (st.mesh !== (mode === 'mesh')) fail(`${where}: UI.inMesh() is ${st.mesh}`);
  if (!st.sharedTab) fail(`${where}: the Shared folders tab is not in the built page`);
  // The shipping page hides the direction card that belongs to the other window.
  if (mode === 'direct' && st.networkFolders !== 'shown') fail(`${where}: Network folders is ${st.networkFolders} in Direct`);
  if (mode === 'mesh' && st.networkFolders !== 'hidden') fail(`${where}: Network folders is ${st.networkFolders} in Multi-device`);
  if (mode === 'direct' && st.acrossDevices !== 'hidden') fail(`${where}: Across devices is ${st.acrossDevices} in Direct`);
  if (mode === 'mesh' && st.acrossDevices !== 'shown') fail(`${where}: Across devices is ${st.acrossDevices} in Multi-device`);
  // A state without files or smb has nothing new to paint, but it must leave the page it had
  // exactly as it was: same content, same attributes, still painted with the same box. Each is
  // probed on its own, so hiding #page-files itself is caught even though innerHTML is unchanged.
  for (const name of ['files', 'smb']) {
    const outcome = st.missingState && st.missingState[name];
    if (outcome !== 'unchanged') fail(`${where}: a state without ${name} left the page ${outcome}`);
  }

  for (const id of TARGETS) {
    const hits = out.measured.filter((m) => m.id === id);
    if (hits.length !== 1) {
      fail(`${where} ${id}: expected exactly once, got ${hits.length}`);
      continue;
    }
    const entry = hits[0];
    const detail = JSON.stringify(entry);
    if (entry.unsupported) {
      // The one sanctioned gap: Multi-device hides the Network folders card, and the fixture says so.
      if (id === 'network-folder-path' && mode === 'mesh' && /Network folders is hidden in Multi-device/.test(entry.unsupported)) {
        console.log(`${where} ${id}: unsupported — ${entry.unsupported}`);
      } else {
        fail(`${where} ${id}: unsupported (${entry.unsupported}) ${detail}`);
      }
      continue;
    }
    if (id === 'progress-note') {
      if (entry.textOverflow > 0) fail(`${where} ${id}: the text is cut by ${entry.textOverflow} px ${detail}`);
      if (entry.paintedOutsideCard > 0) fail(`${where} ${id}: the text paints ${entry.paintedOutsideCard} px outside its card ${detail}`);
    } else {
      if (entry.textOverflow > 0) fail(`${where} ${id}: the text overflows its column by ${entry.textOverflow} px ${detail}`);
      if (entry.hintExpected) {
        if (entry.hintOverflow > 0) fail(`${where} ${id}: the hint is cut by ${entry.hintOverflow} px ${detail}`);
        if (!(entry.hintLines > 0)) fail(`${where} ${id}: the hint renders no line ${detail}`);
      }
      if (!(entry.controlsWidth > 0)) fail(`${where} ${id}: there is no controls cell ${detail}`);
      if (entry.paintOverControls > 0) fail(`${where} ${id}: the text paints ${entry.paintOverControls} px over its controls ${detail}`);
      if (entry.controlsOutsideCard > 0) fail(`${where} ${id}: a control is ${entry.controlsOutsideCard} px outside its card ${detail}`);
    }
    for (const [kind, keys] of Object.entries(CONTROLS[id] || {})) {
      for (const key of keys) {
        // The fixture renders each label from the loaded catalog, so the same source key is
        // checked in English and German instead of this check carrying a copy of either catalog.
        const label = out.labels[key];
        if (!label) {
          fail(`${where} ${id}: the fixture reported no label for ${kind} "${key}" ${detail}`);
          continue;
        }
        const found = (entry.controls || []).filter((c) => c.kind === kind && c.label === label);
        if (found.length !== 1) {
          fail(`${where} ${id}: expected ${kind} "${key}" (${label}) exactly once, got ${found.length} ${detail}`);
          continue;
        }
        const c = found[0];
        const cd = JSON.stringify(c);
        if (!c.visible) fail(`${where} ${id}: ${kind} "${label}" is not visible (opacity ${c.opacity}${c.hiddenBy ? `, ${c.hiddenBy}` : ''}) ${cd}`);
        if (c.textOverlap > 0) fail(`${where} ${id}: the text paints ${c.textOverlap} px over ${kind} "${label}" ${cd}`);
        if (c.textClipped > 0) fail(`${where} ${id}: ${kind} "${label}" is cut by ${c.textClipped} px ${cd}`);
        if (c.outsideCard > 0) fail(`${where} ${id}: ${kind} "${label}" is ${c.outsideCard} px outside its card ${cd}`);
        if (c.outsideRow > 0) fail(`${where} ${id}: ${kind} "${label}" is ${c.outsideRow} px outside its row ${cd}`);
      }
    }
  }
  // The page's own text, in the open tab and then in every tab, is fully painted: a longer
  // translation cut inside a tab, a card action, a note or a row's text is the same failure as
  // one cut in a measured target, and German is the catalog most likely to be too long.
  const cut = (s) => `${s.tag}.${s.cls} "${s.text}" is cut by ${s.overflow} x ${s.overflowY} px` +
    (s.overflow ? ` (overflow ${s.overflowX}/${s.textOverflow})` : '') + (s.overflowY ? ` (overflow-y ${s.overflowYS})` : '');
  for (const s of out.scan) fail(`${where}: ${cut(s)}`);
  for (const [tab, items] of Object.entries(out.scanTabs || {})) for (const s of items) fail(`${where} ${tab}: ${cut(s)}`);

  const extra = out.measured.map((m) => m.id).filter((id) => !TARGETS.includes(id));
  if (extra.length) fail(`${where}: unexpected target(s): ${extra.join(', ')}`);
  const paths = out.measured.filter((m) => m.id === 'network-folder-path' || m.id === 'shared-folder-path');
  for (const p of paths) if (!p.unsupported && p.hintLines < 2) fail(`${where} ${p.id}: the long path did not wrap (${p.hintLines} line)`);
  console.log(`${where}: ${out.measured.map((m) => `${m.id} ${m.unsupported ? 'unsupported' : 'measured'}`).join(', ')}`);
  const missing = Object.entries(st.optional || {}).filter(([, v]) => !v).map(([k]) => k);
  if (missing.length) console.log(`${where}: optional modules absent from this fixture: ${missing.join(', ')}`);
}

if (failures.length) {
  console.error(`\n${failures.length} failure(s):`);
  for (const f of failures) console.error(`  - ${f}`);
  process.exit(1);
}
console.log(`\nok: the Files page keeps its long folder paths and progress text inside their columns, beside their controls, and no label is cut, in English at ${WIDTHS.join(' and ')} px and German at 760 px, in Direct and Multi-device (Chrome ${chrome})`);
