// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// JSON files that survive a bad read. A missing file is a default, as always. A file that cannot
// be parsed (or has the wrong type) is kept beside itself as "<file>.kept" before anything may
// replace it, so the app starts from defaults and the old bytes are still there. A file that
// cannot be read (permission, I/O) is not proof of anything: it is left where it is, marked, and
// a later write keeps it aside first instead of overwriting what was never read.
// Writes go into "<file>.<random>.tmp" beside it, are fsynced, then renamed over it, so a power cut
// cannot leave a short or empty file.
'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const KEPT = '.kept'; // the one kept copy of a file: <file>.kept, replaced, never a pile
const unreadable = new Set(); // files this process could not read: a write must not replace them
const said = new Set(); // what was already said in the log, once each

function keptName(file) {
  return file + KEPT;
}

function say(file, what) {
  const key = file + '\n' + what;
  if (said.has(key)) return;
  said.add(key);
  console.error(`[${path.basename(file)}] ${what}`);
}

// Move the file to its one kept name. A rename keeps its bytes and its mode (a token file stays
// as private as it was) and a second kept copy replaces the first. true when the path is free now.
function keepAside(file) {
  try {
    fs.renameSync(file, keptName(file));
    return true;
  } catch (_) {
    return false;
  }
}

// Read JSON.
//   valid(value) -> boolean: an optional shape check; a false is handled like a parse error.
//   label: the file's name in the log.
// Returns { value, state }: state is 'ok' | 'missing' | 'corrupt' | 'unreadable' (the last also
// when the file is bad but could not be kept aside: it must not be replaced then).
function readJson(file, fallback, { valid = null, label = null, quiet = false } = {}) {
  const name = label || path.basename(file);
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch (e) {
    if (e.code === 'ENOENT') {
      unreadable.delete(file);
      return { value: fallback, state: 'missing' };
    }
    unreadable.add(file);
    if (!quiet) say(file, `cannot be read (${e.code || e.message}): using the default, and it will not be replaced`);
    return { value: fallback, state: 'unreadable' };
  }
  let value;
  try {
    value = JSON.parse(text);
    if (valid && !valid(value)) throw new Error('wrong type');
  } catch (_) {
    if (keepAside(file)) {
      unreadable.delete(file);
      if (!quiet) say(file, `could not be used: kept as ${path.basename(keptName(file))}, starting from the default`);
      return { value: fallback, state: 'corrupt' };
    }
    unreadable.add(file);
    if (!quiet) say(file, 'could not be used and could not be kept aside: it will not be replaced');
    return { value: fallback, state: 'unreadable' };
  }
  unreadable.delete(file);
  return { value, state: 'ok' };
}

function fsyncDir(dir) {
  let fd = null;
  try {
    fd = fs.openSync(dir, 'r');
    fs.fsyncSync(fd);
  } catch (_) {
    // not every system lets a folder be fsynced; the file itself is already on disk
  } finally {
    if (fd !== null) try { fs.closeSync(fd); } catch (_) { /* closed */ }
  }
}

// Write text whole: temp file, fsync, rename, folder fsync. If this process failed to read the
// file, it is kept aside first: the new data is saved and the old bytes are not overwritten.
//   mode: the file mode (0o600 for anything holding a token), as fs.writeFileSync's.
function writeText(file, text, { mode = null, label = null } = {}) {
  const name = label || path.basename(file);
  if (unreadable.has(file)) {
    if (!keepAside(file)) {
      throw Object.assign(new Error(`${name} could not be read, so it is not replaced`), { code: 'EUNREADABLE' });
    }
    unreadable.delete(file);
    say(file, `could not be read earlier: kept as ${path.basename(keptName(file))}, and the new data saved`);
  }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  let fd = null;
  try {
    fd = fs.openSync(tmp, 'wx', mode === null ? 0o666 : mode);
    fs.writeFileSync(fd, text);
    fs.fsyncSync(fd);
    fs.closeSync(fd);
    fd = null;
    fs.renameSync(tmp, file);
    fsyncDir(path.dirname(file));
  } catch (e) {
    if (fd !== null) try { fs.closeSync(fd); } catch (_) { /* closed */ }
    try { fs.rmSync(tmp, { force: true }); } catch (_) { /* not made */ }
    throw e;
  }
}

function writeJson(file, value, options) {
  writeText(file, JSON.stringify(value), options);
}

module.exports = { readJson, writeJson, writeText, keepAside, keptName };
