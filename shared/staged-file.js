// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
'use strict';

const fs = require('fs');
const path = require('path');

function ownsStagedFile(stage, stat) {
  return stat.isFile() && String(stat.dev) === stage.dev && String(stat.ino) === stage.ino;
}

// The same regular file must still be at its canonical path under the approved root.
// Reject hard links too: a second name for this inode could be outside the root.
function checkStagedFile(stage) {
  const rel = path.relative(stage.root, stage.path);
  if (!rel || rel === '..' || rel.startsWith('..' + path.sep) || path.isAbsolute(rel)) {
    throw new Error('The staged file moved outside the destination');
  }
  let real;
  let stat;
  try {
    real = fs.realpathSync.native(stage.path);
    stat = fs.lstatSync(stage.path, { bigint: true });
  } catch {
    // realpath and lstat name the absolute path. The phone is a paired device, and file.done
    // carries this message, so a missing stage stays the same fixed reason.
    throw new Error('The staged file moved outside the destination');
  }
  if (real !== stage.path) throw new Error('The staged file moved outside the destination');
  if (!ownsStagedFile(stage, stat) || stat.nlink !== 1n) throw new Error('The staged file changed');
  return stat;
}

// Check at the actual write, including retries after a short write. Keep the checks
// and write together so neither a queued chunk nor an engine write uses a stale check.
function writeStagedFile(stage, fd, buf, position = null) {
  let offset = 0;
  while (offset < buf.length) {
    checkStagedFile(stage);
    const written = fs.writeSync(fd, buf, offset, buf.length - offset, position === null ? null : position + offset);
    if (!written) throw new Error('The staged file could not be written');
    offset += written;
  }
  checkStagedFile(stage);
}

module.exports = { ownsStagedFile, checkStagedFile, writeStagedFile };
