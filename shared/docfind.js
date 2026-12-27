// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// ReZume (shared/rezume.js): the file a window shows when the system's recent list alone doesn't
// say it. Used by mac/activity.js.
//   A browser showing a local file (a PDF in Edge, Chrome, Firefox, Safari): its address is
//   file:///…, which is that file, a document, never a link (fileUrlPath).
//   Titles carry invisible marks (Windows' Store apps put U+200E around the name): clean().
'use strict';

// Strip direction marks, zero-width spaces and BOM. Keep joiners within filenames.
const clean = (t) => String(t || '').replace(/[\u200B\u200E\u200F\u202A-\u202E\u2060-\u2069\uFEFF]/g, '').replace(/\s+/g, ' ').trim();

// file:///C:/a%20b.pdf → C:\a b.pdf (Windows), file:///home/me/a.pdf → /home/me/a.pdf. Edge's
// address bar may also show the path itself ("C:/Users/me/a.pdf"). '' for anything else.
function fileUrlPath(u, plat = process.platform) {
  const s = String(u || '').trim();
  if (plat === 'win32' && /^[A-Za-z]:[\\/]/.test(s)) return s.replace(/\//g, '\\');
  if (!/^file:/i.test(s)) return '';
  let x;
  try { x = new URL(s); } catch (_) { return ''; }
  let p;
  try { p = decodeURIComponent(x.pathname); } catch (_) { return ''; }
  if (plat === 'win32') {
    if (x.hostname) return '\\\\' + x.hostname + p.replace(/\//g, '\\');
    if (!/^\/[A-Za-z]:\//.test(p)) return '';
    return p.slice(1).replace(/\//g, '\\');
  }
  if (x.hostname && x.hostname !== 'localhost') return '';
  return p.startsWith('/') ? p : '';
}

// The file names a title shows: "IMG_0042.jpg - Photos", "*notes.txt - Mousepad", "PotPlayer - movie.mkv".
function titleNames(title) {
  const out = [];
  for (let part of clean(title).split(/\s+[-—–|•·]\s+/)) {
    part = part.replace(/^[*•]\s*/, '').replace(/\s*\[[^\]]*\]$/, '').trim();
    if (/^[^\\/:*?"<>|]{1,240}\.[A-Za-z0-9]{2,5}$/.test(part) && !/^[\w-]+\.(com|org|net|io|dev|app)$/i.test(part)) out.push(part);
  }
  return out;
}

// Pictures, video, audio and PDFs: what a viewer or player shows by its file's name.
const MEDIA = /\.(pdf|jpe?g|png|gif|webp|heic|heif|avif|bmp|tiff?|raw|cr2|cr3|nef|arw|dng|svg|mp4|m4v|mkv|webm|mov|avi|wmv|flv|mpe?g|ts|m2ts|3gp|ogv|mp3|m4a|aac|flac|wav|ogg|opus|wma|alac)$/i;

module.exports = { MEDIA, clean, fileUrlPath, titleNames };
