// TwinDesk — Copyright (C) 2026 inukaasith, Erdoğan Yeşil. GPL-3.0, see LICENSE.
// Small API for the control window: getState/onState plus one call per action in ipc.js.
'use strict';

const { contextBridge, ipcRenderer, webUtils } = require('electron');

const ACTIONS = [
  'setSharing', 'setStreamTarget', 'setStreamInput', 'selectDisplay', 'setDisplayMode', 'setVirtual', 'addVirtual', 'resizeVirtual', 'removeVirtual', 'setStreamMaxHeight',
  'setBitrate', 'setKvm', 'setPortals', 'setApp', 'setAudio', 'camera', 'setRemote', 'deckSave', 'deckTry', 'iosSign', 'iosSignIpa', 'setRezume', 'rezumeDo', 'phoneMedia', 'phoneBtPick', 'setTerminal', 'openSharingSettings', 'setFiles', 'setDrive', 'pickDriveFolder', 'resetDriveFolder', 'openDriveFolder', 'folderShare', 'folderSheet', 'folderAdd', 'folderRemove', 'folderDevices', 'folderAccept', 'folderDecline', 'folderOpen', 'pickDropFolder', 'resetDropFolder', 'revealDrop', 'clearFiles', 'cancelSend', 'pauseSend', 'resumeSend', 'forgetSend', 'setSmb', 'setShareMac', 'chooseShareFolder', 'stopSharingFolder', 'openPcShare', 'openDrive', 'setApps', 'setReceive', 'showPcView', 'closePcView', 'setPcApps', 'listPcApps', 'openPcApp', 'openPcShell', 'setScreenSound', 'setKeys', 'setClipboard', 'copyHistory', 'openClip', 'clearHistory', 'history', 'setTab', 'setLanguage', 'setLook', 'setSharingOpts', 'remoteScreen', 'wakePeer', 'setWakeOnLan',
  'pairRespond', 'forget', 'openSettings', 'openSettingsWindow', 'setSettingsPane', 'showMainWindow', 'tour', 'relaunch', 'setModules', 'setMulti', 'setMesh', 'setProximityLock',
  'keepPcAppInDock', 'sendFiles', 'chooseSendFiles', 'setNotifs', 'setNotifPause', 'muteNotifApp', 'allowFullDisk',
  'connectAddress', 'pairWith', 'iosScreen', 'forgetPeer', 'confirmGuestCode', 'cancelGuestPair', 'forgetHost',
  'refreshDiscovery', 'copyText', 'allowPermission', 'skipSetup', 'connectPhone', 'disconnectPhone', 'setPhone',
  'phonePair', 'phonePick', 'phoneScreen', 'phoneCamera', 'takePhoto', 'scanDocument', 'phoneOpenApp', 'phoneAppInfo', 'phoneCloseView', 'phoneScreenAct', 'phoneRetry', 'phoneInstallFull', 'phoneInstallApps', 'phoneMount',
  'phoneUnmount', 'setMount', 'phoneAppMenu', 'deviceDo', 'setOverview', 'setChats', 'adbQr', 'setUpdates', 'skipUpdate', 'unskipUpdate', 'checkUpdates', 'openUpdate',
  'showFileShelf',
  'pinHistory', 'removeHistory',
  'openLink', 'setLayoutCell', 'moveOnMap', 'resetMap', 'setMapSkip', 'removeFromLayout', 'disconnect', 'connectAgain', 'setNet', 'netJoinHotspot',
  'netCancel', 'netWifi', 'hub',
  // TwinDesk Web (shared/web/webwire.js)
  'webSet', 'webNewCode', 'webAllow', 'webChooseFolder', 'webForget', 'webDisconnect', 'webRename', 'webSendText', 'webSendFiles', 'webChooseFiles',
  'copyLiteral',
  'webDeleteItem', 'webClearChat', 'webStopScreen', 'webStopCam', 'webOpenItem', 'webSaveItem', 'webCopy', 'webShareSet', 'webShareFolder',
  'lsSet', 'lsRefresh', 'lsAdd', 'lsChoose', 'lsSend', 'lsPin', 'lsAnswer', 'lsCancel', 'lsClear', 'lsReveal', // Files › LocalSend-compatible devices (shared/localsend/wire.js)
  'allowNativeNotifications',
];

const api = {
  videoHandoff: (request) => ipcRenderer.invoke('videoHandoff', request).catch(() => ({ ok: false })),
  getState: () => ipcRenderer.invoke('getState'),
  sessionCheck: (request) => ipcRenderer.invoke('sessionCheck', request),
  cancelSessionCheck: (token) => ipcRenderer.send('cancelSessionCheck', token),
  selectPeer: (id) => ipcRenderer.invoke('selectPeer', id).catch(() => false),
  notifReply: (arg) => ipcRenderer.invoke('notifReply', arg).then((ok) => ok === true, () => false),
  copyNotif: (arg) => ipcRenderer.invoke('copyNotif', arg).then((ok) => ok === true, () => false),
  copyOtp: (code) => ipcRenderer.invoke('copyOtp', code).then((ok) => ok === true, () => false),
  useOtp: (id) => ipcRenderer.invoke('useOtp', id).catch(() => ({ ok: false, mode: 'refused' })),
  googleMessages: (arg) => ipcRenderer.invoke('googleMessages', arg),
  phoneAssets: () => ipcRenderer.invoke('phoneAssets'),
  phoneRetryApps: (id) => ipcRenderer.invoke('phoneRetryApps', id),
  sysApps: (o) => ipcRenderer.invoke('sysApps', o), // shared/sysapps.js
  textBackup: () => ipcRenderer.invoke('textBackup'), // shared/textbackup.js
  onState: (fn) => ipcRenderer.on('state', (_e, s) => fn(s)),
  onRtt: (fn) => ipcRenderer.on('rtt', (_e, m) => fn(m)), // the ping numbers alone (mac/rtt-send.js)
  pageVisible: (v) => ipcRenderer.send('control-visible', v === true), // covered, hidden or minimized
  onShowUpdate: (fn) => ipcRenderer.on('show-update', () => fn()),
  onHub: (fn) => ipcRenderer.on('hub', (_e, m) => fn(m)), // the phone's answers for Calls, Messages and Photos
  onCamPreview: (fn) => ipcRenderer.on('vcam:preview', (_e, buf) => fn(buf)), // Camera › the picture (a JPEG)
  onGo: (fn) => ipcRenderer.on('go', (_e, tab) => fn(tab)), // show a page (the call window's Calls)
  onMenu: (fn) => ipcRenderer.on('menu', (_e, cmd) => fn(cmd)), // the menu bar's shortcuts (mac/app-menu.js)
  onSettingsPane: (fn) => ipcRenderer.on('settings-pane', (_e, pane) => fn(pane)), // the Settings window: switch to a pane
  onTour: (fn) => ipcRenderer.on('tour', (_e, what) => fn(what)), // start the tour, or show what's new
  pathsOf: (files) => [...files].map((f) => webUtils.getPathForFile(f)).filter(Boolean), // dropped files -> paths
};
for (const name of ACTIONS) api[name] = (arg) => ipcRenderer.send(name, arg);
api.sendFiles = (paths, to) => ipcRenderer.send('sendFiles', to ? { paths, to } : paths); // to: the devices picked (Multi-device)
api.phoneCamera = (open, opts) => ipcRenderer.send('phoneCamera', { open, opts }); // Camera › Start and Window: {facing, show}, sent as one
api.setStreamTarget = (id, choice) => ipcRenderer.send('setStreamTarget', { id, choice }); // two values, sent as one (the loop above sends one)
api.setReZume = api.setRezume; // the shared ReZume page (shared/ui-rezume.js) says it the PC's way
api.setCell = (from, to, feature, on) => ipcRenderer.send('setCell', { from, to, feature, on }); // Notifications › Across devices: any cell
api.termMesh = (o) => ipcRenderer.invoke('termMesh', o); // Terminal: a nickname, or Allow / Decline a computer asking for a shell here
api.setConsent = (id, feature, dir, on) => ipcRenderer.send('setConsent', { id, feature, dir, on }); // the matrix: one of this Mac's own cells
api.setMgr = (o) => ipcRenderer.invoke('setMgr', o); // Mesh managers (shared/mesh-mgr.js)
api.setPads = (o) => ipcRenderer.invoke('setPads', o); // Controllers (shared/pad-share.js)
api.padState = (st) => ipcRenderer.send('padState', st);
api.onSendPick = (fn) => ipcRenderer.on('sendPick', (_e, paths) => fn(paths)); // Finder › Send with TwinDesk: which devices
api.unlocker = (op, arg) => ipcRenderer.send('unlocker', { op, arg }); // Unlock other computers (shared/unlock-client.js)
api.deckApps = () => ipcRenderer.invoke('deckApps'); // the Deck page's app picker
api.deckState = (o) => ipcRenderer.invoke('deckState', o === true || o === 'mix' ? o : false);
api.deckObs = () => ipcRenderer.invoke('deckObs');
api.deckSetObs = (v) => ipcRenderer.invoke('deckSetObs', v);
api.deckGitHub = (v) => ipcRenderer.invoke('deckGitHub', v);
api.drop = (o) => ipcRenderer.invoke('drop', o); // Drop (shared/drop-host.js)
api.soundRoute = (o) => ipcRenderer.invoke('soundRoute', o); // Audio › the mixer
api.soundSpeakers = (l) => ipcRenderer.invoke('soundSpeakers', l); // this Mac's speakers, for every device's mixer
api.soundOwn = (v) => ipcRenderer.invoke('soundOwn', v); // This Mac: System default or Choose devices
api.soundVolume = (level) => ipcRenderer.invoke('soundVolume', level); // its sound, Bluetooth and display pickers
api.deckPick = (o) => ipcRenderer.invoke('deckPick', o); // a file, folder or script for a tile
api.deckRun = (action) => ipcRenderer.invoke('deckRun', action); // Try: {ok, why}
api.debugAsk = (to, op, args) => ipcRenderer.invoke('debugAsk', to, op, args); // Debug: ask a device of the mesh (or 'self')
api.setDebug = (o) => ipcRenderer.invoke('setDebug', o); // Debug › This computer: who may debug it, Allow any command
api.debugShow = (p) => ipcRenderer.invoke('debugShow', p); // Debug: show a kept log or screenshot in its folder
api.embeddedTailnet = (op) => ipcRenderer.invoke('embeddedTailnet', op);
api.manageSharedFolders = (request) => ipcRenderer.invoke('manageSharedFolders', request);
api.qrPair = (route) => ipcRenderer.invoke('qrPair', route); // Connection: pair a phone with a QR code (its link)
api.phoneListCameras = () => ipcRenderer.invoke('phoneListCameras');

contextBridge.exposeInMainWorld('macshare', api);
