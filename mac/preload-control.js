// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Small API for the control window: getState/onState plus one call per action in ipc.js.
'use strict';

const { contextBridge, ipcRenderer, webUtils } = require('electron');

const ACTIONS = [
  'setSharing', 'setStreamInput', 'selectDisplay', 'setDisplayMode', 'setVirtual', 'setStreamMaxHeight',
  'setBitrate', 'setKvm', 'setPortals', 'moveKvm', 'identifyDisplays', 'setApp', 'setAudio', 'camera', 'phoneMedia', 'phoneBtPick', 'setTerminal', 'setRemote', 'setRezume', 'rezumeDo', 'openSharingSettings', 'setFiles', 'setDrive', 'pickDriveFolder', 'resetDriveFolder', 'openDriveFolder', 'folderShare', 'folderSheet', 'folderAdd', 'folderRemove', 'folderDevices', 'folderAccept', 'folderDecline', 'folderOpen', 'pickDropFolder', 'resetDropFolder', 'folderSync', 'revealDrop', 'clearFiles', 'cancelSend', 'pauseSend', 'resumeSend', 'forgetSend', 'setSmb', 'setShareMac', 'chooseShareFolder', 'stopSharingFolder', 'openPcShare', 'setApps', 'setReceive', 'showPcView', 'closePcView', 'setPcApps', 'listPcApps', 'openPcApp', 'openPcShell', 'setScreenSound', 'setKeys', 'setClipboard', 'copyHistory', 'openClip', 'clearHistory', 'history', 'setTab', 'setLanguage', 'setLook', 'setSharingOpts', 'remoteScreen', 'wakePeer', 'setWakeOnLan',
  'pairRespond', 'forget', 'openSettings', 'openSettingsWindow', 'setSettingsPane', 'showMainWindow', 'tour', 'relaunch', 'setMulti', 'setModules', 'setProximityLock', 'deckSave', 'deckTry',
  'keepPcAppInDock', 'sendFiles', 'chooseSendFiles', 'setNotifs', 'setNotifPause', 'muteNotifApp', 'allowFullDisk',
  'connectAddress', 'pairWith', 'confirmGuestCode', 'cancelGuestPair', 'forgetHost', 'refreshDiscovery', 'copyText', 'allowPermission', 'skipSetup',
  'connectPhone', 'disconnectPhone', 'disconnect', 'connectAgain', 'setPhone', 'phonePair', 'phoneScreen', 'phoneCamera', 'takePhoto', 'scanDocument', 'phoneListCameras', 'phoneOpenApp', 'phoneAppInfo', 'phoneCloseView', 'phoneScreenAct', 'phoneRetry', 'phoneInstallFull', 'phoneInstallApps', 'phoneMount', 'phoneUnmount', 'setMount', 'phoneAppMenu',
  'deviceDo', 'setOverview', 'setChats', 'adbQr', // the redesign: Overview, General › Overview, Messages, QR codes
  'showFileShelf',
  'pinHistory', 'removeHistory',
  'webSet', 'webNewCode', 'webAllow', 'webChooseFolder', 'webForget', 'webDisconnect', 'webRename', 'webSendText', 'webSendFiles', 'webChooseFiles', 'webDeleteItem', 'webClearChat', 'webStopScreen', 'webStopCam', 'webShowScr', 'webAudio', 'webRemotePad', 'webOpenItem', 'webSaveItem', 'webCopy', 'webShareSet', 'webShareFolder', // TwinDesk Web (shared/web/webwire.js)
  'copyLiteral',
  'iosSign', 'iosSignIpa', // TwinDesk iPhone (shared/iossign.js)
  'lsSet', 'lsRefresh', 'lsAdd', 'lsChoose', 'lsSend', 'lsPin', 'lsAnswer', 'lsCancel', 'lsClear', 'lsReveal', // Files › LocalSend-compatible devices (shared/localsend/wire.js)
  'setUpdates', 'skipUpdate', 'unskipUpdate', 'checkUpdates', 'openUpdate', 'openLink', 'setNet', 'netJoinHotspot', 'netCancel', 'netWifi', 'hub', 'photoBackup',
  'allowNativeNotifications', 'setSilence', 'silenceDo',
];

const api = {
  videoHandoff: (request) => ipcRenderer.invoke('videoHandoff', request).catch(() => ({ ok: false })),
  recordPresetKey: on => ipcRenderer.invoke('recordPresetKey', !!on),
  getState: () => ipcRenderer.invoke('getState'),
  sessionCheck: (request) => ipcRenderer.invoke('sessionCheck', request),
  cancelSessionCheck: (token) => ipcRenderer.send('cancelSessionCheck', token),
  notifReply: (arg) => ipcRenderer.invoke('notifReply', arg).then((ok) => ok === true, () => false),
  copyNotif: (arg) => ipcRenderer.invoke('copyNotif', arg).then((ok) => ok === true, () => false),
  copyOtp: (code) => ipcRenderer.invoke('copyOtp', code).then((ok) => ok === true, () => false),
  useOtp: (id) => ipcRenderer.invoke('useOtp', id).catch(() => ({ ok: false, mode: 'refused' })),
  googleMessages: (arg) => ipcRenderer.invoke('googleMessages', arg),
  phoneAssets: () => ipcRenderer.invoke('phoneAssets'),
  phoneRetryApps: (id) => ipcRenderer.invoke('phoneRetryApps', id),
  sysApps: (o) => ipcRenderer.invoke('sysApps', o), // shared/sysapps.js
  textBackup: () => ipcRenderer.invoke('textBackup'), // shared/textbackup.js
  deckApps: () => ipcRenderer.invoke('deckApps'), // the Deck page's app picker
  soundRoute: (o) => ipcRenderer.invoke('soundRoute', o), soundSpeakers: (l) => ipcRenderer.invoke('soundSpeakers', l), soundOwn: (v) => ipcRenderer.invoke('soundOwn', v), soundVolume: (level) => ipcRenderer.invoke('soundVolume', level), // Audio › the mixer
  deckState: (obs) => ipcRenderer.invoke('deckState', obs === true || obs === 'mix' ? obs : false), // its sound, Bluetooth and display pickers (OBS's: obs)
  deckGitHub: (v) => ipcRenderer.invoke('deckGitHub', v), // the Build widget's GitHub token ('' / undefined: whether one is kept, null: remove)
  deckObs: () => ipcRenderer.invoke('deckObs'), // OBS Studio's port, and whether a password is kept
  deckSetObs: (v) => ipcRenderer.invoke('deckSetObs', v), // {port, pass} → OBS's state
  deckPick: (o) => ipcRenderer.invoke('deckPick', o), // a file, folder or script for a tile
  deckRun: (action) => ipcRenderer.invoke('deckRun', action), // Try: {ok, why}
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
api.qrPair = (route) => ipcRenderer.invoke('qrPair', route); // Connection: pair a phone with a QR code (its link)
api.unlocker = (op, arg) => ipcRenderer.send('unlocker', { op, arg }); // Unlock other computers (shared/unlock-client.js)
api.drop = (request) => ipcRenderer.invoke('drop', request); // Drop (shared/drop-host.js)
api.embeddedTailnet = (op) => ipcRenderer.invoke('embeddedTailnet', op);
api.manageSharedFolders = (request) => ipcRenderer.invoke('manageSharedFolders', request);
api.setReZume = api.setRezume; // the shared ReZume page (shared/ui-rezume.js) says it the PC's way
// The one action with two arguments (Camera › Start and Window: {facing, show}): sent as one.
api.phoneCamera = (open, opts) => ipcRenderer.send('phoneCamera', { open, opts });

contextBridge.exposeInMainWorld('macshare', api);
