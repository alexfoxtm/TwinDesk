// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// shared/selfupdate.js _macCheck against the real Mac bundle layout, driven with fake
// codesign/plutil and disposable bundles: TwinDesk Fork.app, its MacShareShare extension under
// Contents/PlugIns and, only on a Camera profile, the Camera system extension under
// Contents/Library/SystemExtensions. The canonical Mac build always ships MacShareShare, even when
// the installed app predates it; the Camera system extension is optional and checked only when it
// is there; Broadcast is not a Mac extension. An official fork asset is exactly the release tag's
// marketing version and build, canonically spelled; a malformed or unreadable plist refuses, never
// passes, and a tag without a build accepts a bundle whose CFBundleVersion is absent.
'use strict';
const fs = require('fs');
const Module = require('module');
const os = require('os');
const path = require('path');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'selfupdate-mac-check-'));
process.on('exit', () => fs.rmSync(root, { recursive: true, force: true }));
const shared = path.join(__dirname, '..');
const file = path.join(shared, 'selfupdate.js');

const ID = 'io.github.alexfoxtm.twindesk';
const SHARE = 'MacShareShare';
const CAMERA = `${ID}.camera`;
const shareDir = (app) => path.join(app, 'Contents', 'PlugIns', `${SHARE}.appex`);
const cameraDir = (app) => path.join(app, 'Contents', 'Library', 'SystemExtensions', `${CAMERA}.systemextension`);

// The fake /usr/bin/plutil: reads the fixture's JSON Info.plist, and fails like plutil on a
// missing file, invalid JSON or an absent key.
function plutil([flag, key, type, plist]) {
  try {
    const info = JSON.parse(fs.readFileSync(plist, 'utf8'));
    if (info[key] == null) return { code: 1, out: '', err: `${key} not found` };
    return { code: 0, out: String(info[key]), err: '' };
  } catch (e) {
    return { code: 1, out: '', err: e.message };
  }
}

// The fake child_process behind selfupdate.js's `run`: codesign always verifies, plutil reads
// the fixture. Nothing touches a real app or a real tool.
let tools;
function fakeTools() {
  return {
    execFile(cmd, args, opts, cb) {
      if (typeof opts === 'function') { cb = opts; opts = {}; }
      let r;
      if (cmd === '/usr/bin/codesign') {
        r = { code: 0, out: args[0] === '-d' ? `designated => identifier "${ID}" and anchor apple generic\n` : '', err: '' };
      } else if (cmd === '/usr/bin/plutil') {
        r = plutil(args);
      } else {
        r = { code: 127, out: '', err: `unexpected command ${cmd}` };
      }
      process.nextTick(() => cb(r.code === 0 ? null : Object.assign(new Error(`${cmd} exited ${r.code}`), { code: r.code }), r.out, r.err));
    },
    spawn() { throw new Error('spawn is not used by _macCheck'); },
  };
}

// The module under test, loaded with the fake child_process above. SELFUPDATE_JS loads an older
// selfupdate.js for the red run; its relative requires still resolve against shared/.
function load() {
  const source = fs.readFileSync(process.env.SELFUPDATE_JS || file, 'utf8');
  const m = new Module(file, module);
  m.filename = file;
  m.paths = Module._nodeModulePaths(shared);
  const real = m.require.bind(m);
  m.require = (id) => (id === 'child_process' ? tools : real(id));
  m._compile(source, file);
  return m.exports;
}

function bundle(dir, info) {
  fs.mkdirSync(path.join(dir, 'Contents'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'Contents', 'Info.plist'), JSON.stringify(info));
}

// A TwinDesk Fork.app as the Mac build makes it: the fork's app id, its MacShareShare extension,
// and (only on a Camera profile) the Camera system extension, all at the release's fields unless
// changed. There is no Broadcast extension on the Mac.
function makeApp(dir, { short = '3.3.4', build = '173', share = true, camera = false,
  cameraID = CAMERA, cameraShort = short, cameraBuild = build } = {}) {
  bundle(dir, { CFBundleIdentifier: ID, CFBundleName: 'TwinDesk Fork', CFBundlePackageType: 'APPL', CFBundleShortVersionString: short, CFBundleVersion: build });
  if (share) {
    bundle(shareDir(dir), { CFBundleIdentifier: `${ID}.share`, CFBundleName: 'TwinDesk Fork', CFBundlePackageType: 'XPC!', CFBundleShortVersionString: short, CFBundleVersion: build });
  }
  if (camera) {
    bundle(cameraDir(dir), { CFBundleIdentifier: cameraID, CFBundleName: 'TwinDesk Camera', CFBundlePackageType: 'SYSX', CFBundleShortVersionString: cameraShort, CFBundleVersion: cameraBuild });
  }
}

// One field of a named bundle's Info.plist; undefined removes the key.
function setField(dir, key, value) {
  const plist = path.join(dir, 'Contents', 'Info.plist');
  const info = JSON.parse(fs.readFileSync(plist, 'utf8'));
  if (value === undefined) delete info[key];
  else info[key] = value;
  fs.writeFileSync(plist, JSON.stringify(info));
}
const malformed = (dir) => fs.writeFileSync(path.join(dir, 'Contents', 'Info.plist'), '{ not a plist');
const unreadable = (dir) => {
  const plist = path.join(dir, 'Contents', 'Info.plist');
  fs.rmSync(plist);
  fs.symlinkSync('missing', plist);
};

const cases = [
  // The tag's own fields, and the ways a bundle can differ.
  { name: 'the canonical Mac app at the release tag', tag: '3.3.4-173', expect: null },
  { name: 'a higher build is another release', tag: '3.3.4-173',
    change: (staged) => setField(staged, 'CFBundleVersion', '174'), expect: /has build 174, not 173/ },
  { name: 'a leading-zero build is not canonical', tag: '3.3.4-173',
    change: (staged) => setField(staged, 'CFBundleVersion', '0173'), expect: /has build 0173, not 173/ },
  { name: 'a build above 9999 is out of range', tag: '3.3.4-173',
    change: (staged) => setField(staged, 'CFBundleVersion', '10000'), expect: /has build 10000, not 173/ },
  { name: 'a different marketing version refuses', tag: '3.3.4-173',
    change: (staged) => setField(staged, 'CFBundleShortVersionString', '3.3.5'), expect: /has version 3\.3\.5, not 3\.3\.4/ },
  { name: 'the MacShareShare build is checked too', tag: '3.3.4-173',
    change: (staged) => setField(shareDir(staged), 'CFBundleVersion', '172'), expect: /MacShareShare has build 172, not 173/ },

  // A malformed or unreadable plist is a refusal naming the bundle, never a skip.
  { name: 'a malformed app plist refuses', tag: '3.3.4-173',
    change: (staged) => malformed(staged), expect: /Staged TwinDesk Info\.plist can’t be read \(CFBundleIdentifier\)/ },
  { name: 'a malformed MacShareShare plist refuses', tag: '3.3.4-173',
    change: (staged) => malformed(shareDir(staged)), expect: /MacShareShare Info\.plist can’t be read/ },
  { name: 'an unreadable MacShareShare plist refuses', tag: '3.3.4-173',
    change: (staged) => unreadable(shareDir(staged)), expect: /MacShareShare Info\.plist can’t be read/ },
  { name: 'an extension list that cannot be read refuses', tag: '3.3.4-173',
    change: (staged) => { fs.rmSync(path.join(staged, 'Contents', 'PlugIns'), { recursive: true }); fs.writeFileSync(path.join(staged, 'Contents', 'PlugIns'), ''); },
    expect: /extensions can’t be read/ },
  { name: 'a system extension list that cannot be read refuses', tag: '3.3.4-173',
    change: (staged) => { fs.mkdirSync(path.join(staged, 'Contents', 'Library'), { recursive: true }); fs.writeFileSync(path.join(staged, 'Contents', 'Library', 'SystemExtensions'), ''); },
    expect: /system extensions can’t be read/ },

  // The canonical Mac build always has MacShareShare, even if the installed app predates it.
  { name: 'an old app without MacShareShare still updates to one', tag: '3.3.4-173', app: { share: false }, expect: null },
  { name: 'the canonical build needs MacShareShare even when the old app lacks it', tag: '3.3.4-173',
    app: { share: false }, staged: { share: false }, expect: /missing the MacShareShare extension/ },
  { name: 'an installed MacShareShare cannot be dropped', tag: '3.3.4-173',
    staged: { share: false }, expect: /missing the MacShareShare extension/ },

  // The Camera system extension is optional: never required where it is absent, and when it is
  // there it must be TwinDesk Camera with the release's version fields.
  { name: 'a Camera profile app is accepted with its system extension', tag: '3.3.4-173', staged: { camera: true }, expect: null },
  { name: 'a Camera system extension with another identity refuses', tag: '3.3.4-173',
    staged: { camera: true, cameraID: 'com.example.camera' }, expect: /system extension is com\.example\.camera, not TwinDesk Camera/ },
  { name: 'a malformed Camera system extension plist refuses', tag: '3.3.4-173',
    staged: { camera: true }, change: (staged) => malformed(cameraDir(staged)), expect: /io\.github\.alexfoxtm\.twindesk\.camera Info\.plist can’t be read/ },
  { name: 'a Camera system extension build is checked', tag: '3.3.4-173',
    staged: { camera: true, cameraBuild: '172' }, expect: /io\.github\.alexfoxtm\.twindesk\.camera has build 172, not 173/ },
  { name: 'a Camera system extension marketing version is checked', tag: '3.3.4-173',
    staged: { camera: true, cameraShort: '3.3.5' }, expect: /io\.github\.alexfoxtm\.twindesk\.camera has version 3\.3\.5, not 3\.3\.4/ },
  { name: 'an installed Camera system extension cannot be dropped', tag: '3.3.4-173',
    app: { camera: true }, expect: /missing the io\.github\.alexfoxtm\.twindesk\.camera system extension/ },

  // The no-fork-tag / marketing-only debug flow ignores the build and never reads CFBundleVersion,
  // so a genuinely absent key is accepted there; the marketing field is still read and checked,
  // and the canonical extension is still required.
  { name: 'a marketing-only tag leaves the build alone', tag: '3.3.4',
    change: (staged) => setField(shareDir(staged), 'CFBundleVersion', '172'), expect: null },
  { name: 'a marketing-only tag accepts an empty build', tag: '3.3.4',
    change: (staged) => setField(shareDir(staged), 'CFBundleVersion', ''), expect: null },
  { name: 'a marketing-only tag accepts an empty app build', tag: '3.3.4',
    change: (staged) => setField(staged, 'CFBundleVersion', ''), expect: null },
  { name: 'a marketing-only tag accepts an app with no build', tag: '3.3.4',
    change: (staged) => setField(staged, 'CFBundleVersion', undefined), expect: null },
  { name: 'a marketing-only tag accepts a MacShareShare with no build', tag: '3.3.4',
    change: (staged) => setField(shareDir(staged), 'CFBundleVersion', undefined), expect: null },
  { name: 'a marketing-only tag still refuses a malformed MacShareShare plist', tag: '3.3.4',
    change: (staged) => malformed(shareDir(staged)), expect: /MacShareShare Info\.plist can’t be read/ },
  { name: 'no tag leaves the build alone', tag: '',
    change: (staged) => setField(shareDir(staged), 'CFBundleVersion', '172'), expect: null },
  { name: 'no tag accepts an empty app build', tag: '',
    change: (staged) => setField(staged, 'CFBundleVersion', ''), expect: null },
  { name: 'no tag accepts an app with no build', tag: '',
    change: (staged) => setField(staged, 'CFBundleVersion', undefined), expect: null },
  { name: 'no tag accepts a MacShareShare with no build', tag: '',
    change: (staged) => setField(shareDir(staged), 'CFBundleVersion', undefined), expect: null },
  { name: 'no tag still refuses a malformed MacShareShare plist', tag: '',
    change: (staged) => malformed(shareDir(staged)), expect: /MacShareShare Info\.plist can’t be read/ },
  { name: 'no tag still needs the canonical MacShareShare', tag: '',
    app: { share: false }, staged: { share: false }, expect: /missing the MacShareShare extension/ },
  { name: 'a fork tag still refuses an empty build', tag: '3.3.4-173',
    change: (staged) => setField(shareDir(staged), 'CFBundleVersion', ''), expect: /MacShareShare has build none, not 173/ },
];

async function runCase(c) {
  const dir = fs.mkdtempSync(path.join(root, 'case-'));
  const app = path.join(dir, 'TwinDesk Fork.app');
  const staged = path.join(dir, 'Staged TwinDesk.app');
  makeApp(app, c.app);
  makeApp(staged, c.staged);
  if (c.change) c.change(staged, app);
  tools = fakeTools();
  const { SelfUpdate } = load();
  const su = new SelfUpdate({ platform: 'mac', dir: path.join(dir, 'updates'), app: null, log: () => {} });
  try {
    await su._macCheck(app, staged, c.tag);
    return c.expect ? 'accepted, expected a refusal' : '';
  } catch (e) {
    if (!c.expect) return `refused: ${e.message}`;
    return c.expect.test(e.message) ? '' : `refused with “${e.message}”, not ${c.expect}`;
  }
}

(async () => {
  const failures = [];
  for (const c of cases) {
    const why = await runCase(c);
    if (why) failures.push(`${c.name}: ${why}`);
    else console.log(`ok: ${c.name}`);
  }
  if (failures.length) {
    console.error(failures.join('\n'));
    process.exit(1);
  }
  console.log('selfupdate-mac-check: ok');
})();
