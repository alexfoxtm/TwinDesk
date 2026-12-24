// TwinDesk — GPL-3.0, see LICENSE.
'use strict';

const fs = require('fs');
const path = require('path');

// What link() says on a volume without hard links (exFAT, many network shares).
const NO_LINKS = new Set(['ENOTSUP', 'EOPNOTSUPP', 'EPERM', 'EXDEV']);

function suggestedName(name) {
  const base = typeof name === 'string' ? name.split(/[\\/]/).pop() : '';
  const clean = base.replace(/[\x00-\x1f\x7f:]/g, '_').trim().replace(/^\.+/, '');
  return clean && Buffer.byteLength(clean) <= 255 ? clean : 'Photo';
}

function entry(file) {
  try { return fs.lstatSync(file, { bigint: true }); }
  catch (e) { if (e.code === 'ENOENT') return null; throw e; }
}

function destination(file) {
  const dir = fs.realpathSync(path.dirname(file));
  const final = path.join(dir, path.basename(file));
  const previous = entry(final);
  if (previous && !previous.isFile()) throw new Error('The destination is not a regular file');
  return { dir, final, previous, directory: entry(dir) };
}

function checkDirectory({ dir, directory }) {
  if (!sameObject(directory, entry(dir))) throw new Error('The destination folder changed');
}

function sameObject(a, b) {
  return !!a && !!b && a.dev === b.dev && a.ino === b.ino;
}

function pathKey(file) {
  // Two receivers can name the same folder through different paths.
  let dir = path.dirname(file);
  try { dir = fs.realpathSync.native(dir); } catch { /* it hasn't been created yet */ }
  return path.join(dir, path.basename(file)).normalize('NFC').toLowerCase();
}

function publish(target, tmp) {
  const { final, previous } = target;
  checkDirectory(target);
  if (!previous) {
    try {
      fs.linkSync(tmp, final); // atomic no-clobber even if a file appeared during the transfer
    } catch (e) {
      if (!NO_LINKS.has(e.code)) throw e;
      // The copy is exclusive too: it never replaces a file, and one cut short removes only what it made.
      fs.copyFileSync(tmp, final, fs.constants.COPYFILE_EXCL);
    }
    return;
  }
  const now = entry(final);
  if (!sameObject(previous, now) || previous.ctimeNs !== now.ctimeNs || previous.mtimeNs !== now.mtimeNs) {
    throw new Error('The file chosen for replacement changed');
  }
  fs.renameSync(tmp, final); // replace the approved name atomically after the bytes have been verified
}

function discard(tmp) {
  try { fs.unlinkSync(tmp); }
  catch (e) { if (e.code !== 'ENOENT') console.warn('[drop] staging cleanup:', e.code); }
}

function action(drop, getWindow, t) {
  return (id, name, route, live) => drop.savePhotoAs({ id, route, live, choose: async () => {
    const { app, dialog } = require('electron');
    const win = getWindow();
    if (!win || win.isDestroyed()) return null;
    const { canceled, filePath } = await dialog.showSaveDialog(win, {
      title: t('Save As…'),
      defaultPath: path.join(drop.cfg.folder || app.getPath('downloads'), suggestedName(name)),
      properties: ['createDirectory'],
    });
    if (canceled || !filePath || !live() || win.isDestroyed()) return null;
    const target = destination(filePath);
    if (target.previous) {
      // The panel doesn't report which entry was approved. Confirm the observed file before requesting bytes.
      const { response } = await dialog.showMessageBox(win, {
        type: 'warning', message: t('Replace the existing file?'), detail: path.basename(filePath),
        buttons: [t('Cancel'), t('Replace')], defaultId: 0, cancelId: 0,
      });
      if (response !== 1 || win.isDestroyed()) return null;
    }
    return target;
  } });
}

module.exports = { action, checkDirectory, publish, discard, pathKey };
