// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Path checks and content digests for one Galaxy folder copied into a Mac folder.
// A relative path from the phone is only ever joined under the approved root, one
// checked segment at a time: no link, alias or parent may lead outside it.
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const SEGMENT_MAX = 255;

// The phone's rel path as checked segments, or null. Empty, absolute, '.', '..',
// backslashes, NUL and other control characters are refused rather than cleaned:
// a name the Mac cannot represent is skipped, not written somewhere else.
function segments(rel) {
  if (typeof rel !== 'string' || !rel || rel.length > 4096) return null;
  if (rel.startsWith('/') || rel.includes('\\') || rel.includes('\0')) return null;
  const out = [];
  for (const part of rel.split('/')) {
    if (!part || part === '.' || part === '..') return null;
    if (/[\u0000-\u001f\u007f]/.test(part)) return null;
    if (Buffer.byteLength(part) > SEGMENT_MAX) return null;
    out.push(part);
  }
  return out.length ? out : null;
}

// Two names are the same entry on a case-insensitive or normalization-insensitive
// volume. Compare that way before creating anything new.
const nameKey = (name) => name.normalize('NFC').toLowerCase();
const sameName = (a, b) => nameKey(a) === nameKey(b);

function collision(dir, name) {
  let entries;
  try { entries = fs.readdirSync(dir); } catch { return null; }
  const key = nameKey(name);
  return entries.find((entry) => entry !== name && nameKey(entry) === key) || null;
}

function identity(stat) {
  return stat && { dev: stat.dev, ino: stat.ino, birthtimeMs: stat.birthtimeMs, size: stat.size, mtimeMs: stat.mtimeMs };
}

// The destination for rel under root, creating only missing real directories.
// Returns { final, parent, previous } (previous: its lstat, or null) or throws with a
// message meant for the log. Every existing ancestor must be a real directory.
function resolve(root, rel) {
  const parts = segments(rel);
  if (!parts) throw new Error('unsafe name');
  const real = fs.realpathSync.native(root);
  if (!fs.statSync(real).isDirectory()) throw new Error('the destination is not a folder');
  let dir = real;
  for (const part of parts.slice(0, -1)) {
    if (collision(dir, part)) throw new Error('name collision');
    const next = path.join(dir, part);
    let stat = null;
    try { stat = fs.lstatSync(next); } catch (e) { if (e.code !== 'ENOENT') throw e; }
    if (stat) {
      if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error('not a real folder');
    } else {
      fs.mkdirSync(next, 0o755);
    }
    const done = fs.realpathSync.native(next);
    if (done !== next || path.dirname(done) !== dir) throw new Error('the folder moved outside the destination');
    dir = done;
  }
  const name = parts.at(-1);
  if (collision(dir, name)) throw new Error('name collision');
  const final = path.join(dir, name);
  let previous = null;
  try { previous = fs.lstatSync(final); } catch (e) { if (e.code !== 'ENOENT') throw e; }
  if (previous && (!previous.isFile() || previous.isSymbolicLink())) throw new Error('the destination is not a regular file');
  return { final, parent: dir, previous, root: real };
}

// SHA-256 of an existing regular file, or null when it is missing, not regular, or
// changed while it was read (a later pass tries again).
function digestOf(file) {
  return new Promise((resolveP) => {
    let before;
    try { before = fs.lstatSync(file); } catch { return resolveP(null); }
    if (!before.isFile() || before.isSymbolicLink()) return resolveP(null);
    const hash = crypto.createHash('sha256');
    const stream = fs.createReadStream(file);
    stream.on('data', (buf) => hash.update(buf));
    stream.on('error', () => resolveP(null));
    stream.on('end', () => {
      let after;
      try { after = fs.lstatSync(file); } catch { return resolveP(null); }
      const a = identity(before);
      const b = identity(after);
      if (!b || a.dev !== b.dev || a.ino !== b.ino || a.size !== b.size || a.mtimeMs !== b.mtimeMs) return resolveP(null);
      resolveP(hash.digest('hex'));
    });
  });
}

// Immediately before publication. resolve() checked the parents when the offer came in;
// a Mac-side move can put a link where one of them was while the bytes arrive, and
// lstat of dir alone follows that link. Every folder from root down to dir must still be
// a real folder at its path, and dir must still resolve to itself.
function checkInside(root, dir) {
  const rel = path.relative(root, dir);
  if (rel === '..' || rel.startsWith('..' + path.sep) || path.isAbsolute(rel)) throw new Error('the folder moved outside the destination');
  let cur = root;
  for (const part of [null, ...(rel ? rel.split(path.sep) : [])]) {
    if (part !== null) cur = path.join(cur, part);
    const stat = fs.lstatSync(cur);
    if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error('the folder moved outside the destination');
  }
  if (fs.realpathSync.native(dir) !== dir) throw new Error('the folder moved outside the destination');
}

// The Galaxy's opaque source selection ID (FolderSync.kt): short, plain characters.
function validSel(value) {
  return typeof value === 'string' && value.length > 0 && value.length <= 128 && /^[0-9A-Za-z._:-]+$/.test(value);
}

function validSha(value) {
  return typeof value === 'string' && /^[0-9a-f]{64}$/i.test(value);
}

module.exports = { segments, resolve, checkInside, digestOf, validSel, validSha, sameName, collision, identity };
