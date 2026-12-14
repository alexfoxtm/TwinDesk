// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// shared/selfupdate.js _macCheck: the actual inspection seam, driven with fake codesign/plutil
// and disposable bundles. An official fork asset is exactly the release tag's marketing version
// and build, canonically spelled; a malformed, unreadable or missing piece refuses, never passes.
'use strict';
const fs = require('fs');
const Module = require('module');
const os = require('os');
const path = require('path');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'selfupdate-mac-check-'));
process.on('exit', () => fs.rmSync(root, { recursive: true, force: true }));
const shared = path.join(__dirname, '..');
const file = path.join(shared, 'selfupdate.js');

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
        r = { code: 0, out: args[0] === '-d' ? 'designated => identifier "io.github.alexfoxtm.twindesk" and anchor apple generic\n' : '', err: '' };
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
const ID = 'io.github.alexfoxtm.twindesk';
// A TwinDesk.app with Share and Broadcast extensions, all at the release's fields unless changed.
function makeApp(dir, { short = '3.3.4', build = '173', extensions = ['Share', 'Broadcast'] } = {}) {
  bundle(dir, { CFBundleIdentifier: ID, CFBundleShortVersionString: short, CFBundleVersion: build });
  for (const name of extensions) {
    bundle(path.join(dir, 'Contents', 'PlugIns', `${name}.appex`), {
      CFBundleIdentifier: `${ID}.${name.toLowerCase()}`,
      CFBundleShortVersionString: short,
      CFBundleVersion: build,
    });
  }
}
function setField(dir, name, key, value) {
  const plist = path.join(name ? path.join(dir, 'Contents', 'PlugIns', `${name}.appex`) : dir, 'Contents', 'Info.plist');
  const info = JSON.parse(fs.readFileSync(plist, 'utf8'));
  info[key] = value;
  fs.writeFileSync(plist, JSON.stringify(info));
}

const cases = [
  { name: 'exact marketing version and build', tag: '3.3.4-173', expect: null },
  { name: 'a higher build is another release', tag: '3.3.4-173',
    change: (staged) => setField(staged, '', 'CFBundleVersion', '174'), expect: /has build 174, not 173/ },
  { name: 'a leading-zero build is not canonical', tag: '3.3.4-173',
    change: (staged) => setField(staged, '', 'CFBundleVersion', '0173'), expect: /has build 0173, not 173/ },
  { name: 'a build above 9999 is out of range', tag: '3.3.4-173',
    change: (staged) => setField(staged, '', 'CFBundleVersion', '10000'), expect: /has build 10000, not 173/ },
  { name: 'a malformed app plist refuses', tag: '3.3.4-173',
    change: (staged) => fs.writeFileSync(path.join(staged, 'Contents', 'Info.plist'), '{ not a plist'),
    expect: /Staged TwinDesk Info\.plist can’t be read \(CFBundleIdentifier\)/ },
  { name: 'a malformed extension plist refuses', tag: '3.3.4-173',
    change: (staged) => fs.writeFileSync(path.join(staged, 'Contents', 'PlugIns', 'Share.appex', 'Contents', 'Info.plist'), '{ not a plist'),
    expect: /Share Info\.plist can’t be read/ },
  { name: 'an unreadable extension plist refuses', tag: '3.3.4-173',
    change: (staged) => {
      const plist = path.join(staged, 'Contents', 'PlugIns', 'Broadcast.appex', 'Contents', 'Info.plist');
      fs.rmSync(plist);
      fs.symlinkSync('missing', plist);
    },
    expect: /Broadcast Info\.plist can’t be read/ },
  { name: 'an extension list that cannot be read refuses', tag: '3.3.4-173',
    change: (staged) => { fs.rmSync(path.join(staged, 'Contents', 'PlugIns'), { recursive: true }); fs.writeFileSync(path.join(staged, 'Contents', 'PlugIns'), ''); },
    expect: /extensions can’t be read/ },
  { name: 'a missing required extension refuses', tag: '3.3.4-173',
    change: (staged) => fs.rmSync(path.join(staged, 'Contents', 'PlugIns', 'Broadcast.appex'), { recursive: true }),
    expect: /missing the Broadcast extension/ },
];

async function runCase(c) {
  const dir = fs.mkdtempSync(path.join(root, 'case-'));
  const app = path.join(dir, 'TwinDesk Fork.app');
  const staged = path.join(dir, 'Staged TwinDesk.app');
  makeApp(app);
  makeApp(staged);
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
