// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The About page's facts for all three apps: this app (version, Electron, Chrome, Node) and the
// computer it runs on (OS, CPU, memory). Read once at start; nothing here changes while running.
//
// aboutInfo(app) -> { app: {...}, pc: {...} }; LINKS are the only URLs the About page may open.
'use strict';

const os = require('os');
const fs = require('fs');
const path = require('path');

const LINKS = {
  portfolio: 'https://inukaasith.vercel.app',
  github: 'https://github.com/alexfoxtm/TwinDesk',
  releases: 'https://github.com/alexfoxtm/TwinDesk/releases',
  sponsor: 'https://github.com/InukaAsith/TwinDesk/blob/main/SPONSOR.md',
  licence: 'https://github.com/InukaAsith/TwinDesk/blob/main/LICENSE',
  siteDownload: 'https://twin-desk.vercel.app/#download', // the tour (shared/ui-tour.js): installing on the other device
  siteIphone: 'https://twin-desk.vercel.app/#iphone',
  siteAndroid: 'https://twin-desk.vercel.app/#android',
};

const NAME = { darwin: 'TwinDesk for macOS', win32: 'TwinDesk for Windows', linux: 'TwinDesk for Linux' };
const THANKS = { darwin: 'DeskPad (virtual display header, MIT)' };
const ARCH = { x64: '64-bit Intel/AMD (x64)', arm64: 'ARM 64-bit (arm64)', ia32: '32-bit (x86)' };

function systemVersion() {
  try { return process.getSystemVersion(); } catch (_) { return os.release(); } // Electron only
}

// "macOS 14.5", "Windows 11 (build 22631)", "Ubuntu 24.04 LTS".
function osName() {
  const v = systemVersion();
  if (process.platform === 'darwin') return 'macOS ' + v;
  if (process.platform === 'win32') {
    const build = Number(String(v).split('.')[2]) || 0;
    return (build >= 22000 ? 'Windows 11' : 'Windows 10') + (build ? ' (build ' + build + ')' : '');
  }
  try {
    const m = /^PRETTY_NAME="?([^"\n]+)"?/m.exec(fs.readFileSync('/etc/os-release', 'utf8'));
    if (m) return m[1];
  } catch (_) { /* no os-release */ }
  return 'Linux ' + os.release();
}

function gb(bytes) {
  return Math.round(bytes / (1024 ** 3)) + ' GB';
}

// The fork's build number (CURRENT_PROJECT_VERSION in ios/ForkBuild.xcconfig, which the Mac
// packager ships beside shared/), or '' when this bundle has none (an older, upstream-only one).
function forkBuild() {
  try {
    const config = fs.readFileSync(path.join(__dirname, '../ios/ForkBuild.xcconfig'), 'utf8');
    return /^CURRENT_PROJECT_VERSION = ([1-9][0-9]{0,3})$/m.exec(config)?.[1] || '';
  } catch (_) { return ''; }
}

// The About version fact: the marketing version, with the fork build in parentheses only when
// this bundle has a valid one ("3.3.4 (168)"; "3.3.4" on an older or upstream-only bundle). The
// build is never guessed: no marketing version means no fact, and a missing or invalid build
// adds nothing rather than a placeholder.
function versionLine(version, build) {
  const v = String(version == null ? '' : version).trim();
  if (!v) return '';
  const b = String(build == null ? '' : build).trim();
  return /^[1-9][0-9]{0,3}$/.test(b) ? v + ' (' + b.padStart(3, '0') + ')' : v;
}

function aboutInfo(app) {
  const cpus = os.cpus() || [];
  const v = process.versions;
  const version = app.getVersion();
  const build = process.platform === 'darwin' ? forkBuild() : '';
  return {
    app: {
      name: NAME[process.platform] || 'TwinDesk',
      thanks: THANKS[process.platform] || '',
      version: versionLine(version, build),
      electron: v.electron || '',
      chrome: v.chrome || '',
      node: v.node || '',
      arch: ARCH[process.arch] || process.arch,
    },
    pc: {
      host: os.hostname(),
      os: osName(),
      kernel: os.type() + ' ' + os.release(),
      cpu: cpus.length ? cpus[0].model.replace(/\s+/g, ' ').trim() : '',
      cores: cpus.length,
      memory: gb(os.totalmem()),
      arch: ARCH[os.arch()] || os.arch(),
    },
  };
}

module.exports = { aboutInfo, forkBuild, versionLine, LINKS };
