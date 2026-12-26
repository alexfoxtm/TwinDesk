// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Finder's Quick Actions (mac/finder.js) pass absolute paths as hex in a TwinDesk URL.
'use strict';

const fs = require('fs');
const path = require('path');

const MAX_PATH = 1000; // as the settings keep it

const isDir = (p) => { try { return fs.statSync(p).isDirectory(); } catch { return false; } };

// alexfoxtm-twindesk://share-folder?h=…: the folder ('' when it isn't one), or null when it isn't ours.
function fromUrl(url) {
  let u;
  try { u = new URL(String(url)); } catch { return null; }
  if (u.protocol !== 'alexfoxtm-twindesk:') return null;
  if (u.host !== 'share-folder' && u.pathname.replace(/^\/+/, '') !== 'share-folder') return null;
  const h = u.searchParams.get('h') || '';
  if (!/^(?:[0-9a-fA-F]{2}){1,1000}$/.test(h)) return '';
  const dir = Buffer.from(h, 'hex').toString('utf8');
  return path.isAbsolute(dir) && dir.length <= MAX_PATH && isDir(dir) ? path.resolve(dir) : '';
}

// alexfoxtm-twindesk://send-files?h=… (Finder › Send with TwinDesk): the file or folder ('' when it isn't one), or null.
function sendFromUrl(url) {
  let u;
  try { u = new URL(String(url)); } catch { return null; }
  if (u.protocol !== 'alexfoxtm-twindesk:') return null;
  if (u.host !== 'send-files' && u.pathname.replace(/^\/+/, '') !== 'send-files') return null;
  const h = u.searchParams.get('h') || '';
  if (!/^(?:[0-9a-fA-F]{2}){1,1000}$/.test(h)) return '';
  const p = Buffer.from(h, 'hex').toString('utf8');
  let ok = false;
  try { fs.statSync(p); ok = true; } catch { /* gone */ }
  return path.isAbsolute(p) && p.length <= MAX_PATH && ok ? path.resolve(p) : '';
}

module.exports = { fromUrl, sendFromUrl };
