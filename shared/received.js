// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// General › Received files (Windows, Linux): the folder where files arrive that weren't dropped on
// a folder — Send files from another computer or a phone, the phone's Share, and what's saved from a
// phone's Files and Photos — settings.files.receivedFolder, '' = Downloads. A chosen folder that
// isn't there now (a drive that's unplugged) gives Downloads meanwhile, it isn't made again.
'use strict';

const fs = require('fs');
const path = require('path');

// For a while, another folder: Explorer's Import from phone and Capture from phone (explorer.js)
// put what comes from the phone in the folder that was right-clicked. {dir, until, why} | null
let redirect = null;
function redirectTo(dir, ms, why = '') {
  redirect = dir && path.isAbsolute(dir) ? { dir, until: Date.now() + ms, why } : null;
}
function redirected() {
  if (redirect && (Date.now() > redirect.until || !isDir(redirect.dir))) redirect = null;
  return redirect;
}
const isDir = (d) => { try { return fs.statSync(d).isDirectory(); } catch (_) { return false; } };

// The folder to use now. downloads: app.getPath('downloads').
function receivedDir(settings, downloads) {
  const r = redirected();
  if (r) return r.dir;
  const f = settings && settings.files && settings.files.receivedFolder;
  if (typeof f === 'string' && f && path.isAbsolute(f)) {
    try {
      if (fs.statSync(f).isDirectory()) return f;
    } catch (_) { /* not there now */ }
  }
  return downloads;
}

// settings.js: a saved value as kept ('' = Downloads).
function normalizeFolder(v) {
  return typeof v === 'string' && v.length <= 1000 && path.isAbsolute(v) ? v : '';
}

// A name is taken when anything is there, a link included: existsSync follows links, so a link
// whose target is gone looked free, and a file could replace the link or be written where it pointed.
function taken(p) {
  try { fs.lstatSync(p); return true; } catch (e) { return e.code !== 'ENOENT'; }
}

const WIN = process.platform === 'win32';
// The path as given is the real one (no symlink or junction on the way). Windows: case doesn't matter.
const isReal = (file) => { const r = fs.realpathSync.native(file); return WIN ? r.toLowerCase() === file.toLowerCase() : r === file; };

function fileIdentity(file) {
  try {
    if (typeof file !== 'string' || !path.isAbsolute(file) || !isReal(file)) return null;
    return statIdentity(fs.lstatSync(file));
  } catch { return null; }
}

function statIdentity(stat) {
  if (!stat.isFile() && !stat.isDirectory()) return null;
  return { dev: stat.dev, ino: stat.ino, birthtimeMs: stat.birthtimeMs, size: stat.size, mtime: stat.mtimeMs, folder: stat.isDirectory() };
}

function sameFile(a, b) {
  return !!a && !!b && a.dev === b.dev && a.ino === b.ino && a.birthtimeMs === b.birthtimeMs && a.folder === b.folder && (a.folder || (a.size === b.size && a.mtime === b.mtime));
}

function placedIdentity(file) {
  try { return statIdentity(fs.lstatSync(file)); } catch { return null; }
}

function removePlaced(file, identity) {
  if (!sameFile(identity, placedIdentity(file))) return;
  try { fs.unlinkSync(file); } catch { /* already gone or in use */ }
}

async function* readChunks(file) {
  const buffer = Buffer.allocUnsafe(256 * 1024);
  for (;;) {
    const { bytesRead } = await file.read(buffer);
    if (!bytesRead) return;
    yield buffer.subarray(0, bytesRead);
  }
}

// A hard link keeps the completed source identity. The copy path takes its identity from the
// exclusive destination handle, which stays open through the copy. Never adopt the pathname's inode.
async function placeFile(f, final) {
  let receipt = f.completedIdentity;
  if (!sameFile(receipt, placedIdentity(f.tmp))) throw new Error('The completed file moved before placement');
  try {
    await fs.promises.link(f.tmp, final);
  } catch (error) {
    if (error.code === 'EEXIST') throw error;
    const input = await fs.promises.open(f.tmp, 'r');
    try {
      if (!sameFile(receipt, statIdentity(await input.stat()))) throw new Error('The completed file moved before placement');
      const output = await fs.promises.open(final, 'wx');
      // Retain the descriptor on an I/O error so cleanup can check the actual partial file.
      let writing;
      try {
        writing = await output.stat();
        await output.writeFile(readChunks(input));
        if (!sameFile(receipt, statIdentity(await input.stat()))) throw new Error('The completed file changed during placement');
        receipt = statIdentity(await output.stat());
      } catch (error) {
        const current = placedIdentity(final);
        if (current && writing && current.dev === writing.dev && current.ino === writing.ino &&
            current.birthtimeMs === writing.birthtimeMs) removePlaced(final, current);
        throw error;
      } finally {
        await output.close();
      }
    } finally {
      await input.close();
    }
  }
  await fs.promises.unlink(f.tmp).catch(() => {});
  return receipt;
}

// What a crash or a kill left half written: TwinDesk's own temp files ("*.macshare-part", and with
// plainPart, in TwinDesk's own incoming folder, "*.part") in dir itself, not below it, that nothing has
// written to for a day. By when each was last written, not made: a long transfer cut off a minute ago
// is still being resumed. Plain files only, never what a link points to. → how many went.
const DAY = 24 * 3600 * 1000;
function sweepParts(dir, { plainPart = false, olderMs = DAY, now = Date.now() } = {}) {
  let n = 0;
  let names = [];
  try { names = fs.readdirSync(dir); } catch (_) { return 0; }
  for (const name of names) {
    if (!/\.macshare-part$/.test(name) && !(plainPart && /\.part$/.test(name))) continue;
    const p = path.join(dir, name);
    try {
      const st = fs.lstatSync(p);
      if (!st.isFile() || now - st.mtimeMs < olderMs) continue;
      fs.rmSync(p, { force: true });
      n++;
    } catch (_) { /* gone, or not ours to remove */ }
  }
  return n;
}

// At start, a little later (nothing waits on it): the app's incoming folder and the received folder,
// then `more()` → how many it removed (the Mac's staging folders, mac/drop.js).
function sweepLater(incoming, received, more = null) {
  const t = setTimeout(async () => {
    let n = (incoming ? sweepParts(incoming, { plainPart: true }) : 0) + (received ? sweepParts(received) : 0);
    try { if (more) n += await more(); } catch (_) { /* the next start tries again */ }
    if (n) console.log(`[files] removed ${n} half-received file${n === 1 ? '' : 's'} left from before`);
  }, 30000);
  if (t.unref) t.unref();
}

module.exports = { placeFile, placedIdentity, removePlaced, fileIdentity, statIdentity, sameFile, receivedDir, normalizeFolder, redirectTo, redirected, taken, sweepParts, sweepLater };
