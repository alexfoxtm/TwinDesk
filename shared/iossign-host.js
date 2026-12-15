// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// shared/iossign.js in an app (Mac, PC and Linux): where the signing helper is, this feature's own
// settings file, and the vault for a kept copy.
//   ios-signing.json  {on, auto, days, how, which, retry, cache, keep, device, alone, told: {udid: "udid expires"}}: plain, nothing secret in it.
//   ios-developer/TwinDesk.ipa  the fork's unsigned TwinDesk build for developer mode, staged by
//                     mac/scripts/stage-ios-ipa.sh; a copy inside the app is only a legacy fallback.
//   ios-signing.bin   the kept copy (Keep a copy, on by default while the feature is on), sealed by the
//                     system through Electron's safeStorage: the Keychain on a Mac (an item only
//                     TwinDesk may read without asking), DPAPI on Windows and the Secret Service on
//                     Linux (both open to any program of the same user). Without one of those there
//                     is no vault and no Keep a copy.
// create({app, safeStorage, link, near, usbSerials, onChange, t, open}) → an IosSign; pickIpa(sign, dialog, win).
// TwinDesk expired on a device (sign 'expired'): a desktop notification, whose click open()s this page.
'use strict';
const AtomicFile = require('./atomicfile.js');

const fs = require('fs');
const path = require('path');
const os = require('os');
const { EventEmitter } = require('events');
const { IosSign } = require('./iossign.js');

const EXE = process.platform === 'win32' ? 'twindesk-ios-signer.exe' : 'twindesk-ios-signer';
const ROOT = path.join(__dirname, '..', 'ios-signer');
// As packaged (bin/<x64|arm64>/, ios-signer/build.sh), then a developer's own build.
const BINS = [path.join(ROOT, 'bin', process.arch, EXE), path.join(ROOT, 'target', 'release', EXE), path.join(ROOT, 'target', 'debug', EXE)];

// This Mac's developer certificate: the stored IPA in userData first, then the one in the app.
function developerFor(userData) {
  const dev = require('../mac/ios-developer-sign.js');
  return dev.create({ ipas: [dev.STORED(userData), dev.IPA], renewer: require('../mac/ios-provision-profiles.js').create() });
}

function create({ app, powerMonitor, safeStorage, link, near, usbSerials, onChange, t, open, developer = process.platform === 'darwin'
  ? developerFor(app.getPath('userData')) : null }) {
  const dir = app.getPath('userData');
  const cfgFile = path.join(dir, 'ios-signing.json');
  const vaultFile = path.join(dir, 'ios-signing.bin');
  let cfg = {};
  try { cfg = JSON.parse(fs.readFileSync(cfgFile, 'utf8')) || {}; } catch {}
  // Only a real system store counts: Linux's "basic_text" fallback is a fixed key, which is no vault.
  // Asked only when the vault is used (Keep a copy on): on a Mac, asking at all is a Keychain prompt,
  // so nothing here touches safeStorage while TwinDesk iPhone is off or keeps no copy.
  const sealed = () => {
    try {
      if (!safeStorage.isEncryptionAvailable()) return false;
      return !(process.platform === 'linux' && safeStorage.getSelectedStorageBackend && safeStorage.getSelectedStorageBackend() === 'basic_text');
    } catch {
      return false;
    }
  };
  // Whether there can be one: a Mac and Windows always have theirs. On Linux, asking at all opens the
  // login keyring (an unlock prompt when it's locked), so it is asked only once TwinDesk iPhone is on
  // and wants the vault (shared/iossign.js reads vault.possible only then), never at start.
  let possibleSeen;
  const vault = {
    get possible() {
      if (process.platform !== 'linux') return true;
      if (possibleSeen === undefined) possibleSeen = sealed();
      return possibleSeen;
    },
    exists: () => fs.existsSync(vaultFile), // no Keychain asked
    load() {
      try { return fs.existsSync(vaultFile) && sealed() ? safeStorage.decryptString(fs.readFileSync(vaultFile)) : ''; } catch { return ''; }
    },
    save(text) {
      try {
        if (!text) return fs.rmSync(vaultFile, { force: true });
        if (sealed()) AtomicFile.write(vaultFile, safeStorage.encryptString(text), { mode: 0o600 });
      } catch {}
    },
  };
  // A developer's test run (ios-signer/try.sh) left its state in a file: the iPhone's app takes it
  // over the first time it is connected, and the file goes. Never there in a packaged app.
  // (Next to the helper's sources, or as ios-signing-seed.json in this app's settings folder.)
  const seedFile = [path.join(ROOT, '.try-state.json'), path.join(dir, 'ios-signing-seed.json')].find((f) => fs.existsSync(f)) || '';
  let seed = null;
  try { seed = JSON.parse(fs.readFileSync(seedFile, 'utf8')); } catch {}
  const sign = new IosSign({
    link, near, bins: BINS, usbSerials, vault, seed, developer, cacheDir: path.join(dir, 'ios-ipas'),
    cfg: () => cfg,
    setCfg: (patch) => {
      cfg = { ...cfg, ...patch };
      try { AtomicFile.write(cfgFile, JSON.stringify(cfg), { mode: 0o600 }); } catch {}
    },
  });
  if (powerMonitor) {
    const wake = () => sign.wake();
    for (const event of ['resume', 'unlock-screen']) powerMonitor.on(event, wake);
    sign.once('close', () => {
      for (const event of ['resume', 'unlock-screen']) powerMonitor.removeListener(event, wake);
    });
  }
  sign.on('change', onChange);
  sign.on('expired', (x) => showExpired(x, { t, open }));
  if (seed) sign.once('handed', () => { try { fs.rmSync(seedFile, { force: true }); } catch {} });
  return sign;
}

// TwinDesk can't open on the device any more: said here, where it can be signed again.
const held = new Set(); // shown notifications stay referenced, or Electron may drop them
function showExpired(x, { Notification, t = (s, v) => s.replace(/\{(\w+)\}/g, (m, k) => (v && k in v ? String(v[k]) : m)), open } = {}) {
  try {
    if (!Notification) ({ Notification } = require('electron'));
    if (!Notification || !Notification.isSupported()) return null;
    const device = (x && x.name) || t('your iPhone or iPad');
    const n = new Notification({
      title: t('TwinDesk has expired on {device}', { device }),
      body: x && x.seen ? t('Click to refresh it and your other apps from this computer. Their data stays.')
        : t('Connect it by cable or Wi-Fi sync, then refresh it from TwinDesk iPhone on this computer.'),
    });
    held.add(n);
    const drop = () => held.delete(n);
    n.on('close', drop);
    n.on('failed', drop);
    n.on('click', () => { drop(); try { if (open) open(); } catch {} });
    n.show();
    return n;
  } catch {
    return null;
  }
}

// Turning it on: said once more, in a dialog of its own, before anything is switched.
async function enable(sign, dialog, win) {
  if (!sign) return;
  if (sign.view.mode === 'developer') return sign.set({ on: true });
  const r = await dialog.showMessageBox(win || undefined, {
    type: 'warning',
    message: 'Not recommended',
    detail: 'TwinDesk will sign in to Apple with your Apple ID to request development certificates and provisioning profiles for your iPhone or iPad. Apple may reject the sign-in, temporarily lock the account, or prevent it from signing apps.\n\nWe recommend AltStore for installing and refreshing TwinDesk.\n\nUse a dedicated Apple ID rather than your primary account.',
    buttons: ['Cancel', 'Turn On'], defaultId: 0, cancelId: 0,
  });
  if (r.response === 1 && sign.view.mode !== 'developer') sign.set({ on: true });
}

// One action from the window ({a: 'enable'} asks first).
function watchWindow(sign, win) {
  const visible = () => sign.setWindowVisible(!win.isDestroyed() && win.isVisible() && !win.isMinimized());
  visible();
  for (const event of ['show', 'hide', 'restore', 'minimize']) win.on(event, visible);
  win.on('focus', () => { visible(); sign.watchNow(true); });
  win.webContents.on('render-process-gone', () => sign.setTabWatching(false));
  win.webContents.on('did-start-loading', () => sign.setTabWatching(false));
  win.on('closed', () => { sign.setTabWatching(false); sign.setWindowVisible(false); });
}

function act(sign, dialog, o, win, t = (text, vars) => text.replace('{name}', vars?.name || '')) {
  if (!sign || !o || typeof o !== 'object') return;
  if (o.a === 'enable') return void enable(sign, dialog, win);
  if (o.a === 'set' && o.on === true) return; // only through the dialog
  if (o.a === 'answer' && Array.isArray(o.revoke)) return void revoke(sign, dialog, o.revoke[0]);
  if (o.a === 'removeDeveloper') {
    const d = sign.view.devices.find((row) => row.udid === o.udid && row.managed);
    if (!d || (o.epoch != null && o.epoch !== d.epoch)) return;
    if (o.confirmed === true) return sign.removeDeveloper(d.udid, d.epoch);
    const options = { type: 'warning', message: t('Remove {name}?', { name: d.name }),
      detail: t('TwinDesk will forget its install record and stop refreshing {name}. Its apps, pairing, and shared signing profiles stay in place.', { name: d.name }),
      buttons: [t('Cancel'), t('Remove')], defaultId: 0, cancelId: 0 };
    return (win ? dialog.showMessageBox(win, options) : dialog.showMessageBox(options)).then(({ response }) => {
      if (response === 1) sign.removeDeveloper(d.udid, d.epoch);
    });
  }
  sign.act(o);
}

// Revoking a certificate: TwinDesk's own as asked; another tool's after a warning of what it stops.
async function revoke(sign, dialog, serial) {
  const need = sign.run && sign.run.need;
  const cert = need && need.what === 'cert' && need.certs.find((c) => c.serial === serial);
  if (!cert) return;
  if (!cert.ours) {
    const by = cert.machine || cert.name || 'another tool';
    const r = await dialog.showMessageBox({
      type: 'warning',
      message: `Revoke the certificate made by ${by}?`,
      detail: `Apps signed with this certificate, by ${by} or any other tool, stop launching until they are signed again with a new certificate. If ${by} refreshes apps on this device, it has to make a new certificate the next time it runs.\n\nThis cannot be undone.`,
      buttons: ['Cancel', 'Revoke'], defaultId: 0, cancelId: 0,
    });
    if (r.response !== 1 || !sign.run || sign.run.need !== need) return;
  }
  sign.answer({ revoke: [serial] });
}

// Choose an IPA… (builds that install other apps).
async function pickIpa(sign, dialog, win) {
  if (!sign) return;
  const udid = sign.developer ? sign.view.udid : undefined;
  const r = await dialog.showOpenDialog(win || undefined, { title: 'IPA', properties: ['openFile'], filters: [{ name: 'IPA', extensions: ['ipa'] }] });
  if (!r.canceled && r.filePaths[0]) sign.setIpa(r.filePaths[0], udid);
}

// Release acceptance uses the same service and install operation as the two Mac renderers.
// The IPA comes from userData (default: the fork's profile, only read); the settings are a
// disposable copy, so the app's own ios-signing.json is never read or changed.
const FORK_USER_DATA = path.join(os.homedir(), 'Library', 'Application Support', 'io.github.alexfoxtm.twindesk');

async function installFromCommand(udid, { userData = FORK_USER_DATA } = {}) {
  if (process.platform !== 'darwin' || !/^(?:[a-f0-9]{8}-[a-f0-9]{16}|[a-f0-9]{40})$/i.test(udid || '')) {
    throw new Error('Use --install-developer with the exact iPhone or iPad UDID on a Mac');
  }
  udid = udid.toUpperCase();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'twindesk-ios-proof-'));
  let sign;
  const stop = () => sign?.close();
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  try {
    fs.writeFileSync(path.join(dir, 'ios-signing.json'), JSON.stringify({ mode: 'developer', localDevice: udid, auto: false }));
    sign = create({ app: { getPath: () => dir }, link: new EventEmitter(), onChange: () => {}, developer: developerFor(userData) });
    sign.set({ on: true });
    await sign.look();
    if (!sign.view.devices.some((d) => d.udid === udid && d.coreId)) throw new Error('The selected device is not paired with Xcode');
    const receipt = await sign.installDeveloper(udid);
    if (!receipt) throw new Error(sign.view.last?.error?.message || 'TwinDesk was not installed');
    const renewal = sign.renewals.get(udid);
    return renewal ? { ...receipt, renewal: { ...receipt.renewal, message: renewal.message } } : receipt;
  } finally {
    stop();
    process.removeListener('SIGINT', stop);
    process.removeListener('SIGTERM', stop);
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

if (require.main === module) {
  const argv = process.argv.slice(2);
  const ok = argv[0] === '--install-developer' && (argv.length === 2 || (argv.length === 4 && argv[2] === '--user-data' && path.isAbsolute(argv[3])));
  if (!ok) {
    console.error('Usage: node iossign-host.js --install-developer UDID [--user-data /absolute/profile/dir]');
    process.exitCode = 1;
  } else {
    installFromCommand(argv[1], argv[3] ? { userData: argv[3] } : {}).then((receipt) => console.log(JSON.stringify(receipt)), (error) => {
      console.error(error.message);
      process.exitCode = 1;
    });
  }
}

module.exports = { create, pickIpa, watchWindow, act, installFromCommand, developerFor, showExpired, BINS, FORK_USER_DATA };
