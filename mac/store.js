// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// JSON files in Electron's userData, written atomically (temp file, fsync, rename) and read so a
// bad file is kept, never silently replaced (shared/safefile.js).
'use strict';

const fs = require('fs');
const path = require('path');
const Safe = require('../shared/safefile.js');

let baseDir = null;
let profileName = 'MacShare';
// name -> the list last read or written: it tells a Forget (a list that only lost entries) from a
// list rebuilt after a bad read, for the kept copy's credentials (scrubKept).
const arrays = new Map();

function profilePath(appData) {
  return process.env.MACSHARE_PROFILE || path.join(appData, profileName);
}

function init(dir) {
  baseDir = dir;
  fs.mkdirSync(baseDir, { recursive: true });
}

// The fork keeps its Local API and settings in its own support directory.
profileName = 'io.github.alexfoxtm.twindesk';

function filePath(name) {
  return path.join(baseDir, name);
}

// The fallback's shape, so "{} where a list belongs" counts as a bad file, not as data.
function sameShape(v, fallback) {
  if (Array.isArray(fallback)) return Array.isArray(v);
  if (fallback && typeof fallback === 'object') return !!v && typeof v === 'object' && !Array.isArray(v);
  return true;
}

// Missing: the fallback. Unparseable or the wrong type: kept as <name>.kept, then the fallback.
// Unreadable: the fallback now, and a later write keeps the file aside instead of replacing it
// (shared/safefile.js).
function read(name, fallback) {
  const { value } = Safe.readJson(filePath(name), fallback, { label: name, valid: (v) => sameShape(v, fallback) });
  if (Array.isArray(value)) arrays.set(name, value);
  return value;
}

function write(name, data) {
  const target = filePath(name);
  Safe.writeText(target, JSON.stringify(data, null, 2), { label: name });
  const before = arrays.get(name);
  if (Array.isArray(data)) {
    scrubKept(target, before, data);
    arrays.set(name, data);
  }
}

// A list that only lost entries is a Forget (pairing.js filters the device out, then saves): the
// kept copy of the same file loses those entries too, so a forgotten device's credential does not
// live on in it. A list rebuilt after a bad read is longer, or holds new ids, and the kept copy
// stays whole for recovery.
function scrubKept(file, before, after) {
  if (!Array.isArray(before) || after.length >= before.length) return;
  const idOf = (e) => (e && typeof e.id === 'string' ? e.id : '');
  if (!before.every((e) => idOf(e)) || !after.every((e) => idOf(e))) return; // not a list of devices
  const old = new Set(before.map(idOf));
  const left = new Set(after.map(idOf));
  if (!after.every((e) => old.has(idOf(e)))) return; // not a removal
  const gone = new Set([...old].filter((id) => !left.has(id)));
  const kept = Safe.keptName(file);
  let text, list, mode;
  try {
    mode = fs.statSync(kept).mode & 0o777;
    text = fs.readFileSync(kept, 'utf8');
  } catch (_) { return; }
  try { list = JSON.parse(text); } catch (_) { /* a cut-off file: below */ }
  if (!Array.isArray(list)) {
    // Broken text cannot lose one entry. If it names the forgotten device, the whole copy goes.
    if ([...gone].some((id) => text.includes(id))) try { fs.rmSync(kept, { force: true }); } catch (_) { /* stays */ }
    return;
  }
  const remain = list.filter((e) => !idOf(e) || !gone.has(idOf(e)));
  if (remain.length === list.length) return;
  try {
    if (!remain.length) fs.rmSync(kept, { force: true });
    else Safe.writeText(kept, JSON.stringify(remain), { mode });
  } catch (_) { /* the kept copy stays as it was */ }
}

// Settings with defaults; missing keys are filled in. Every feature is off until it's turned on:
// a setting the file doesn't hold is off, whatever wrote the file.
const DEFAULT_SETTINGS = {
  macId: null,
  macName: null,
  rev: 9, // settings revision: older files are upgraded once in loadSettings
  // `on` is reset to false at every start. remote: the other computer may start/stop
  // sharing and switch Extend/Mirror (screen.ctl). pace: playback of shared screens, both
  // directions, the same on both computers (pair.sync): 'fast' (shown the moment it arrives) |
  // 'smooth' (about one frame of buffer, even motion).
  sharing: { on: false, displayId: null, audio: false, remote: true, pace: 'fast', codec: 'h264', fps: 0 }, // fps: frame rate cap, 0 = the display's refresh rate (stream.js) // codec: Share screen › Encoder (shared/screencodec.js)
  virtual: { enabled: true, width: 1920, height: 1080, hiDPI: false, hz: 60 },
  virtuals: [], // Multi-device › Share screen › Add virtual display: [{slot, name, width, height, hiDPI}] (displays.js)
  bitrateMbps: 30,
  streamInput: true, // accept mouse/keyboard from Monitor 2
  streamMaxHeight: 1080, // 0 = capture at the display's pixel size; else scale down (GPU) to this height
  kvm: {
    pcSide: 'right',
    along: null, // the other computer's place along that side, points (shared/kvm-geom.js); null: centred
    mouse: false, // Cursor tab
    keyboard: false, // Keyboard tab
    driveOther: true,
    beDriven: true,
    resistancePx: 120,
    crossingModifier: '', // optional modifier held while leaving this Mac at an edge
    stayFullscreen: false, // #373: the pointer stays while an app is fullscreen
    speed: 1.0,
    reverseScroll: false,
    scrollSpeed: 1, // Scrolling speed here: another computer's wheel on this Mac (shared/wheelscale.js, #315)
    linked: true, // mouse and keyboard sharing on (the hotkey's double-tap switches it); synced with the peer
    linkedBy: {}, // The last `linked` per paired device id, restored on connect
    portalsOn: false, // Cursor portals (Mouse › Cursor portals): off by default; on, Hold key to switch steps aside
    portalsByPeer: {}, // opt-in directional display-edge portals, stored per paired device
    gestures: true, // Trackpad gestures work on the other computer (synced per pair)
    shakeHome: false, // shake this Mac's mouse while driving: the pointer comes home (the helper's Shake.swift)
    syncPads: false, // every mouse and trackpad moves the one pointer; off: a computer's own takes it back (synced per pair)
    ble: true, // cursor sharing while the session runs through Bluetooth (synced per pair)
    hotkeySwitch: false, // keyboard only (mouse off): double-tap the hotkey to move the keyboard over and back
  },
  // swap: keys from the PC, Ctrl -> Cmd, Win -> Control. hotkey: double-tap = everything home. lockKeys: cursor lock
  // on/off (shared/cursorlock.js): F14, where a PC keyboard's Scroll Lock lands on a Mac
  keys: { swapCtrlCmd: true, hotkey: 'AltRight', lockKeys: 'F14', emergencyKeys: 'Control+Alt+Command+Escape', modMap: { on: false, keys: {} } }, // modMap: Keyboard › Modifier keys (shared/modmap.js)
  clipboard: {
    enabled: false,
    send: true, // this Mac -> PC
    receive: true, // PC -> this Mac
    mode: 'instant', // 'instant' (whenever you copy, the default) | 'switch' (Monitor 2 focus, crossing)
    skipConcealed: true, // passwords from password managers
    skipApps: [], // bundle ids whose copies stay on this Mac (mac/skip-apps.js)
    maxKB: 256,
    historySize: 20, // memory only
    historyPaused: false, // Pause Recent (mac/clipboard-history.js)
    historyToTop: true, // Move a copied item to the top
    images: false, // pictures too, up to 10 MB (shared/clipimage.js); screenshots put on the clipboard among them
    queue: true, // copies made while the other device is away go to its Recent when it's back (shared/clipqueue.js)
    queueLatest: false, // … and the latest of those it sends lands on this clipboard
  },
  // setupSkipped: the missing items when Setup was skipped; setupDone: Setup has been through once
  // (everything allowed, or skipped), so it never takes over the window again (General shows the rest).
  ui: { tab: 'overview', setupSkipped: '', setupDone: false, language: '', style: 'glass', theme: 'system', accent: '', font: '', bigText: false }, // style/theme/accent/font/bigText: General › Appearance
  app: { openAtLogin: false, keepAwake: true, keepAwakeAlways: false, hud: true, proximityLock: false, inputProtocol: 'udp', keepPinging: false, localApi: false, lockTogether: false }, // proximityLock: lock as the phone leaves (mac/proximity-lock.js) // lockTogether: General › Lock together (shared/locksync.js) // localApi: General › Local API (shared/localapi.js), off // inputProtocol: udp = tdv2 input lane, tcp = tdv1 // hud = popup when switching computers
  updates: { auto: true, notified: '', skipped: '', install: false }, // check GitHub for new releases; notified = last version announced, skipped = version ignored
  audio: { send: false, receive: false, muteLocal: false, engine: 'helper', volume: 1, phoneMedia: false, micSend: false, micReceive: false, micDevice: '', micOut: '', routes: {}, sync: false }, // Independent, both ways; phoneMedia: a phone's media controls on Overview
  rezume: require('../shared/rezume.js').DEFAULTS, // ReZume tab (shared/rezume.js): off until turned on; what goes, which ways, where it shows
  remote: { allow: false }, // Remote tab (shared/phone-remote.js): the phone's Remote page moves the pointer and types here
  camera: { on: false, share: false, device: '', virtual: false, rotate: 0, target: 'obs' }, // Camera tab (shared/camshare.js): this Mac's camera to the other computer, off until turned on; virtual: the running camera's picture also goes to the virtual camera (shared/vcam.js); rotate: its picture turned clockwise; target: the virtual camera it feeds, 'obs' (OBS Virtual Camera, the default) or 'twindesk'
  terminal: { allowPc: false, connectPc: false }, // the other computer -> this Mac shell; this Mac -> the other one (`ssh twindesk`)
  files: { shelf: false, acceptDrops: false, folder: '', reveal: true, dragEdge: false, // '' = Downloads; dragEdge = drag.policy
    clipReceived: false, // Put received files on the clipboard (drop.js), off unless switched on
    outboxHours: 24, // Keep files to send: hours they wait for the other device (shared/outbox.js), 0 = off
    plain: false, // Encrypt file transfers off: plain HTTP for file bytes where both allow it (shared/fastfile.js fxPlain)
    shortcuts: false, copyKeys: 'Control+Alt+C', pasteKeys: 'Control+Alt+V' }, // Copy/paste files
  notifs: { send: false, receive: false, hideText: false, muted: [], style: '', look: 'card', otpCopy: false, otpShortcut: '', takeAll: false, quiet: { on: false, from: '22:00', to: '07:00' }, phoneApps: {}, fromApps: {}, batteryAlerts: false, disconnectAlerts: false, typeKeys: '' }, // style…phoneApps: how a phone's show here (shared/notifrules.js); batteryAlerts: phone battery on this Mac (shared/battery-alerts.js); disconnectAlerts: a phone that drops and stays away (shared/disconnect-alerts.js); typeKeys: the "Type latest code" shortcut, off until set
  apps: { offer: false, onVirtual: false, moveWindows: false, moveKey: 'MetaRight' }, // The PC can list and open this Mac's apps; onVirtual: they open on the virtual display, in Mirror mode too (off: on the shared display, as always); moveWindows: a window dragged past the edge with moveKey held moves there (movewin.js)
  // Notifications › Silence together (shared/silence.js, silence-mac.js): peers {deviceId: {send, follow}},
  // each off until switched on for that phone; on / off / probe: the person's shortcuts {id, name} that set
  // a Focus and read it; dedicated: their word that the Focus is TwinDesk's alone; proof: what the check
  // on the page showed; held: a Focus TwinDesk turned on and hasn't seen off (found again after a restart).
  silence: { peers: {}, on: null, off: null, probe: null, dedicated: false, proof: null, held: null },
  papps: { on: false }, // PC apps on this Mac, each window here with its own Dock icon
  // A phone as the peer: its screen window, apps and setup.
  phone: { sound: false, bitrateMbps: 8, maxSize: 0, wallpaper: true, input: 'adb', inputPicked: false, mirror: 'auto', soundVia: 'auto', enterSends: true, enterAll: false, arrowSwipe: false, hover: true, uhid: false, direct: false, lowLatency: false, keepPanelOff: false }, // keepPanelOff: the phone's own screen stays dark while an app window is open (#247), off until switched on // enterAll: Return sends in every field // mirror, soundVia: 'auto' | 'adb' | 'native' (shared/phonemodes.js) // input: 'adb' | 'phone' (phone-bridge.js ctl), automatic until picked (inputMode)
  mount: { on: false }, // the phone in Finder (phonedrive.js), only when Mount is clicked
  drive: { on: false, folder: '' }, // File Sharing › TwinDesk Drive (shared/drive-host.js): off until turned on; folder '' = ~/TwinDesk Drive
  // Calls, Messages, Photos and Files from a phone (shared/phonehub.js), each off until switched on.
  // callAudio: the calls' sound on this Mac over Bluetooth (btDevices: which paired device each phone is).
  // callPause: pause local media during calls (shared/callmedia.js).
  hub: { calls: false, messages: false, media: false, files: false, callAudio: true, callPause: false, shareMount: false, shareServe: false, shareFolder: '', sharedFolders: [], tether: false, phoneNet: false }, // share*: shared folders (foldershare.js); sharedFolders: the fork's folder list; tether: Internet over USB (tether.js); phoneNet: the phone's internet (shared/phonenet.js)
  // Not on one network: Bluetooth for the session (blepipe.js), Wi-Fi for files and screens
  // (netlink.js). hotspots: {deviceId: {ssid, pass (safeStorage)}}, a phone's hotspot as typed once.
  net: { ble: true, blePc: false, bleWifiOff: true, hotspots: {}, tailscale: true, bleInput: false, fallback: false }, // fallback: General › Network fallback (shared/netlink.js), off by default // ble: with phones, blePc: with computers; bleWifiOff: none on the same Wi-Fi (blepolicy.js wifiQuiet); tailscale: shared/tailnet.js; bleInput: mouse and keyboard over Bluetooth beside Wi-Fi (shared/bleinput.js)

  // The other computer's screen in a window here; framegen: shared/framegen.js.
  receive: { on: false, fullScreen: false, input: true, framegen: false },
  wake: { peers: {} }, // {deviceId: {name, macs, address, at}} from wol.info, for Wake
  pairSync: {}, // {deviceId: {feature: {out, in}}} two-way switches per pair (pairsync.js)
  smb: { connectPc: false, sharing: false, folder: '', secret: '' }, // secret = safeStorage
  // TwinDesk Web (shared/web/webhub.js): this Mac as a page for iPhones and browsers; off until turned on.
  // screen / control / camera: what web devices may do; port: https there, http on port + 1.
  web: { on: false, port: 47870, screen: true, control: true, camera: true, mic: true },
  // Files with LocalSend-compatible apps (shared/localsend): nothing listens or announces until turned on.
  localsend: { on: false },
  // New camera photos from a paired Android phone (shared/photobackup.js). Nothing is copied until
  // this Mac and that phone each turn it on. peers: {deviceId: {on, since, rev, folder}}.
  photoBackup: { peers: {} },
  // One Galaxy folder copied one way into a Mac folder (mac/drop.js). folder: where it lands;
  // peers: {deviceId: {pair, on, sel}} the exact pairing and source selection approved to send it.
  folderSync: { folder: '', peers: {} },
};

// mediaAlerts: a notification here for new camera photos and videos on the phone (photoalert.js), with media on.
DEFAULT_SETTINGS.hub.mediaAlerts = false;

// A saved backup peer: a real id, an absolute folder, and a boolean switch. Anything else is dropped.
function cleanPhotoPeers(raw) {
  const peers = Object.create(null);
  if (!raw || typeof raw !== 'object') return peers;
  for (const [id, p] of Object.entries(raw)) {
    if (!/^[0-9A-Za-z._-]{1,64}$/.test(id) || !p || typeof p !== 'object') continue;
    const folder = typeof p.folder === 'string' && path.isAbsolute(p.folder) ? p.folder : '';
    const since = Number.isFinite(p.since) && p.since >= 0 ? p.since : 0;
    const rev = Number.isInteger(p.rev) && p.rev >= 0 && p.rev <= Number.MAX_SAFE_INTEGER ? p.rev : 0;
    if (typeof p.pair !== 'string' || !/^[0-9a-f]{64}$/.test(p.pair)) continue;
    peers[id] = { pair: p.pair, on: p.on === true && folder.length > 0, since, rev, folder };
  }
  return peers;
}

// Folder sync consent: the exact pairing value of this Galaxy, the switch, and the Galaxy's
// source selection it was given for (another folder there needs approval again). No folder
// here: the one destination belongs to the Mac.
function cleanFolderSyncPeers(raw) {
  const peers = Object.create(null);
  if (!raw || typeof raw !== 'object') return peers;
  for (const [id, p] of Object.entries(raw)) {
    if (!/^[0-9A-Za-z._-]{1,64}$/.test(id) || !p || typeof p !== 'object') continue;
    if (typeof p.pair !== 'string' || !/^[0-9a-f]{64}$/.test(p.pair)) continue;
    const sel = require('./folder-sync.js').validSel(p.sel) ? p.sel : null;
    peers[id] = { pair: p.pair, on: p.on === true && !!sel, sel };
  }
  return peers;
}

function validScrollSpeed(v) {
  const n = Number(v);
  if (!Number.isFinite(n)) return DEFAULT_SETTINGS.kvm.scrollSpeed;
  return Math.max(0.25, Math.min(4, n));
}

function loadSettings() {
  const s = read('settings.json', {});
  if (s.sharing) s.sharing.on = false; // screen sharing never starts by itself
  const out = { ...DEFAULT_SETTINGS, ...s };
  for (const k of ['wake', 'sharing', 'virtual', 'kvm', 'keys', 'clipboard', 'ui', 'app', 'audio', 'terminal', 'files', 'smb', 'apps', 'receive', 'papps', 'notifs', 'updates', 'phone', 'mount', 'drive', 'hub', 'camera', 'remote', 'web']) out[k] = { ...DEFAULT_SETTINGS[k], ...(s[k] || {}) };
  out.app.proximityLock = out.app.proximityLock === true;
  if (!['', 'Command', 'Control', 'Alt', 'Shift'].includes(out.kvm.crossingModifier)) out.kvm.crossingModifier = '';
  for (const k of ['localsend', 'silence', 'photoBackup', 'folderSync']) out[k] = { ...DEFAULT_SETTINGS[k], ...(s[k] || {}) };
  out.photoBackup.peers = cleanPhotoPeers(s.photoBackup && s.photoBackup.peers);
  out.folderSync.folder = typeof out.folderSync.folder === 'string' && path.isAbsolute(out.folderSync.folder) ? out.folderSync.folder : '';
  out.folderSync.peers = cleanFolderSyncPeers(s.folderSync && s.folderSync.peers);
  if (!out.silence.peers || typeof out.silence.peers !== 'object') out.silence.peers = {};
  out.kvm.scrollSpeed = validScrollSpeed(out.kvm.scrollSpeed);
  out.rezume = require('../shared/rezume.js').normalize(s.rezume);
  out.modules = require('../shared/modules.js').normalize(s.modules); // General › Modules
  out.ui.language = require('../shared/i18n.js').savedLanguage(out.ui.language);
  out.notifs.otpShortcut = require('./otp-shortcut.js').validOtpShortcut(out.notifs.otpShortcut);
  { const Look = require('../shared/look.js'); out.ui.style = Look.style(out.ui.style); out.ui.theme = Look.theme(out.ui.theme); out.ui.accent = Look.accent(out.ui.accent); }
  { const AppFont = require('../shared/app-font.js'); out.ui.font = AppFont.font(out.ui.font); out.ui.bigText = AppFont.big(out.ui.bigText); }
  if (s.ui && s.ui.setupSkipped && s.ui.setupDone === undefined) out.ui.setupDone = true;
  if ((s.rev || 0) < 7) { // Clipboard instant by default
    out.clipboard.mode = 'instant';
    out.rev = 7;
  }
  // Camera is never turned on by an upgrade: once, off unless this Mac's camera is shared.
  if ((s.rev || 0) < 8) {
    if (!out.camera.share) out.camera.on = false;
    out.rev = 8;
  }
  // Move windows: Right Command, not Right Control (most Mac keyboards have no Right Control).
  if ((s.rev || 0) < 9) {
    if (out.apps.moveKey === 'ControlRight') out.apps.moveKey = 'MetaRight';
    out.rev = 9;
  }
  if (!(typeof s.deckGitHub === 'string' && s.deckGitHub.length < 2048 && /^enc:[A-Za-z0-9+/]+={0,2}$/.test(s.deckGitHub))) delete out.deckGitHub;
  return out;
}

function saveSettings(s) {
  write('settings.json', s);
}

module.exports = { init, filePath, read, write, loadSettings, saveSettings, profilePath, validScrollSpeed };
