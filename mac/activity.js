// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// ReZume here (shared/rezume.js): what is in use in the app in front. One JavaScript for
// Automation run (osascript) a look: the front app from NSWorkspace (nothing to allow); a browser's
// tab from the browser itself (Safari, Chrome, Edge, Brave, Vivaldi, Opera, Arc: macOS asks once per
// browser, "TwinDesk wants to control …"); any other app's document from its window's AXDocument
// through System Events (Accessibility, which TwinDesk has for the mouse and keyboard, and System
// Events' Automation, asked once). Firefox has no scripting: its window's title, then its own
// session file (shared/browsertabs.js). Anything else is at least the app itself (kind 'app'), whose
// window ReZume may send to another computer. Nothing runs before ReZume is on. A browser tab
// showing a local file (a PDF in Safari, Chrome, Edge) offers that file as a document. An app that
// gives no AXDocument (VLC, IINA, mpv) but names a picture, video or PDF in its title: Spotlight finds it,
// the one used most lately (mdfind; shared/docfind.js reads the names).
'use strict';

const { execFile } = require('child_process');
const fs = require('fs');
const path = require('path');
const tabs = require('../shared/browsertabs.js');
const docfind = require('../shared/docfind.js');

const CHROMIUMS = ['com.google.Chrome', 'com.google.Chrome.beta', 'com.microsoft.edgemac', 'com.brave.Browser', 'com.vivaldi.Vivaldi', 'com.operasoftware.Opera', 'company.thebrowser.Browser', 'org.chromium.Chromium'];
const SKIP = /^(com\.apple\.(finder|dock|loginwindow|systemuiserver|controlcenter|notificationcenterui|Spotlight|systempreferences)|io\.github\.alexfoxtm\.twindesk|org\.macshare\.|com\.twindesk\.|com\.github\.Electron)/;

// The body of the script osascript runs, as a plain function. env is what only the Mac has:
// Application, the workspace, ObjC, and the two tables above. It is kept out of the string so a
// node test can run this same text with fakes (shared/test/activity-private.js), never the Mac's
// own front app.
function front(argv, env) {
  const { Application, workspace, ObjC, chromiums, SKIP } = env;
  const docs = argv[0] === '1';
  const fa = workspace.sharedWorkspace.frontmostApplication;
  if (!fa || fa.isNil()) return 'null';
  const id = ObjC.unwrap(fa.bundleIdentifier) || '';
  const out = { id: id, name: ObjC.unwrap(fa.localizedName) || '', pid: fa.processIdentifier, path: fa.bundleURL.isNil() ? '' : ObjC.unwrap(fa.bundleURL.path) || '' };
  if (SKIP.test(id)) { out.skip = true; return JSON.stringify(out); }
  try {
    if (/^com\.apple\.Safari/.test(id)) {
      const t = Application(id).windows[0].currentTab;
      out.url = t.url(); out.title = t.name(); out.browser = true;
    } else if (chromiums.indexOf(id) >= 0) {
      const w = Application(id).windows[0];
      // An incognito window says so before its tab is read: nothing of it is taken (no url, no
      // title, no document). A browser without the property is read as before.
      let mode = '';
      try { mode = String(w.mode ? w.mode() : ''); } catch (e) { mode = ''; }
      if (/incognito|private/i.test(mode)) { out.private = true; return JSON.stringify(out); }
      const t = w.activeTab;
      out.url = t.url(); out.title = t.title(); out.browser = true;
    }
  } catch (e) { out.err = String(e); out.browser = true; }
  if (!out.url && (docs || /firefox|librewolf|zen/i.test(id))) {
    try {
      const p = Application('System Events').processes.whose({ unixId: out.pid })[0];
      const w = p.windows[0];
      out.title = out.title || w.name();
      if (docs) { try { out.doc = w.attributes.byName('AXDocument').value(); } catch (e) {} }
    } catch (e) { out.serr = String(e); }
  }
  return JSON.stringify(out);
}

const SCRIPT = `
ObjC.import('AppKit');
const front = ${front};
function run(argv) {
  return front(argv, { Application, workspace: $.NSWorkspace, ObjC, chromiums: ${JSON.stringify(CHROMIUMS)}, SKIP: ${SKIP} });
}`;

const jxa = (docs) => new Promise((resolve) => {
  execFile('/usr/bin/osascript', ['-l', 'JavaScript', '-e', SCRIPT, docs ? '1' : '0'], { timeout: 5000 }, (err, out) => {
    if (err) return resolve(null);
    try { resolve(JSON.parse(String(out).trim() || 'null')); } catch (_) { resolve(null); }
  });
});

// An app's own icon, 64 px PNG in base64 (as the helper's Apps.icon). Not app.getFileIcon: on macOS
// it goes by the extension alone, so every .app got the blank app icon.
const ICON = `
ObjC.import('AppKit');
function run(argv) {
  let file = argv[0];
  if (file.charAt(0) !== '/') { // a bundle id (an app on ReZume's lists, from before a restart)
    const u = $.NSWorkspace.sharedWorkspace.URLForApplicationWithBundleIdentifier(file);
    if (!u || u.isNil()) return '';
    file = ObjC.unwrap(u.path);
  }
  const img = $.NSWorkspace.sharedWorkspace.iconForFile(file);
  const rep = $.NSBitmapImageRep.alloc.initWithBitmapDataPlanesPixelsWidePixelsHighBitsPerSampleSamplesPerPixelHasAlphaIsPlanarColorSpaceNameBytesPerRowBitsPerPixel(null, 64, 64, 8, 4, true, false, 'NSDeviceRGBColorSpace', 0, 0);
  $.NSGraphicsContext.saveGraphicsState;
  $.NSGraphicsContext.setCurrentContext($.NSGraphicsContext.graphicsContextWithBitmapImageRep(rep));
  img.drawInRectFromRectOperationFraction($.NSMakeRect(0, 0, 64, 64), $.NSMakeRect(0, 0, 0, 0), 2, 1); // the whole image, source-over
  $.NSGraphicsContext.restoreGraphicsState;
  return rep.representationUsingTypeProperties(4, $({})).base64EncodedStringWithOptions(0).js; // PNG
}`;

const iconOf = (p) => new Promise((resolve) => {
  execFile('/usr/bin/osascript', ['-l', 'JavaScript', '-e', ICON, p], { timeout: 5000 }, (err, out) => {
    const b64 = err ? '' : String(out).trim();
    resolve(/^[A-Za-z0-9+/=]{100,}$/.test(b64) ? 'data:image/png;base64,' + b64 : '');
  });
});

// A file of this name Spotlight knows, the one used most lately (several: the newest by use, then by change).
const mdfind = (name) => new Promise((resolve) => {
  const q = 'kMDItemFSName == "' + name.replace(/["\\*]/g, '\\$&') + '"c';
  execFile('/usr/bin/mdfind', [q], { timeout: 3000, maxBuffer: 1 << 20 }, (err, out) => {
    if (err) return resolve(null);
    const hits = [];
    for (const [, p] of String(out).matchAll(/(?:^|\n)(\/[^\n]*)/g)) {
      hits.push(p);
      if (hits.length === 20) break;
    }
    if (hits.length <= 1) return resolve(hits[0] || null);
    execFile('/usr/bin/mdls', ['-raw', '-name', 'kMDItemLastUsedDate', ...hits], { timeout: 3000 }, (e2, o2) => {
      const used = e2 ? [] : String(o2).split('\0');
      const at = (i) => Date.parse(String(used[i] || '').replace(/ \+0000$/, ' GMT')) || 0;
      const mt = (p) => { try { return fs.statSync(p).mtimeMs; } catch (_) { return 0; } };
      // Once a file exists, only ties on last use can beat it. Keep Spotlight order on equal mtimes.
      const order = hits.map((p, i) => ({ p, u: at(i) })).sort((a, b) => b.u - a.u);
      let best = null;
      for (const { p, u } of order) {
        if (best && u < best.u) break;
        const m = mt(p);
        if (m && (!best || m > best.m)) best = { p, u, m };
      }
      resolve(best && best.p);
    });
  });
});

// "Not authorized to send Apple events" (-1743): Automation was refused for that app.
const refused = (e) => /-1743|not authori[sz]ed|not allowed assistive/i.test(String(e || ''));

// What a script's answer means for ReZume, or null for nothing to offer. A private window is never
// offered, in any form: not as a page, an app, a window or a document (it carries none of them, and
// nothing here reads a tab for it). tabOf, exists and byTitle are the outside world, passed in for
// the test.
async function fromFront(r, { docs, tabOf = tabs.tabOf, exists = (p) => fs.existsSync(p), byTitle = async () => null }) {
  if (!r || r.skip || !r.id || r.private) return null;
  const app = r.id;
  const appName = r.name;
  if (r.browser || /firefox|librewolf|zen/i.test(app)) {
    if (refused(r.err)) return { why: 'Let TwinDesk control ' + appName + ' to offer its tabs: System Settings › Privacy & Security › Automation › TwinDesk' };
    const url = r.url || (tabOf(app, r.title || '') || {}).url;
    const local = docfind.fileUrlPath(url, 'darwin');
    if (local) return exists(local) ? { kind: 'doc', path: local, title: path.basename(local), app, appName } : null; // a PDF in the browser
    return url ? { kind: 'web', url, title: tabs.splitTitle(r.title || '').page || r.title || url, app, appName } : null; // a browser: its link only
  }
  if (refused(r.serr)) return { why: 'Let TwinDesk control System Events to offer documents: System Settings › Privacy & Security › Automation › TwinDesk' };
  if (typeof r.doc === 'string' && r.doc.startsWith('file://')) {
    let p;
    try { p = decodeURIComponent(new URL(r.doc).pathname); } catch (_) { p = ''; }
    if (p) return { kind: 'doc', path: p, title: path.basename(p), app, appName };
  }
  if (docs && r.title) {
    const f = await byTitle(app, docfind.clean(r.title));
    if (f) return { kind: 'doc', path: f, title: path.basename(f), app, appName };
  }
  return { kind: 'app', title: r.title || appName, app, appName };
}

function create({ cfg }) {
  const paths = new Map(); // bundle id → its .app, for its icon
  let named = { key: '', file: null }; // the last title Spotlight was asked about
  async function byTitle(app, title) {
    const key = app + '\n' + title;
    if (named.key === key) return named.file && fs.existsSync(named.file) ? named.file : null;
    let file = null;
    for (const n of docfind.titleNames(title).filter((x) => docfind.MEDIA.test(x))) if ((file = await mdfind(n))) break;
    named = { key, file };
    return file;
  }
  return {
    async detect() {
      const r = await jxa(!!cfg().docs);
      if (r && !r.skip && r.id && r.path) paths.set(r.id, r.path);
      return fromFront(r, { docs: !!cfg().docs, byTitle });
    },
    async appIcon(app) {
      const p = paths.get(app) || (/^[A-Za-z0-9.-]{1,200}$/.test(app) ? app : '');
      return p ? iconOf(p) : '';
    },
    stop() {},
  };
}

module.exports = { create, SKIP, CHROMIUMS, SCRIPT, front, fromFront };
