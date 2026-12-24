// TwinDesk — GPL-3.0, see LICENSE.
'use strict';

const fs = require('fs');
const crypto = require('crypto');
const { statIdentity, placedIdentity, sameFile, placeFile, removePlaced } = require('../shared/received.js');

function destination(folder) {
  const dir = fs.realpathSync.native(folder);
  const directory = placedIdentity(dir);
  if (!directory?.folder) throw new Error('The destination is not a directory');
  return { dir, directory };
}

function checkDirectory(target) {
  if (fs.realpathSync.native(target.dir) !== target.dir ||
      !sameFile(target.directory, placedIdentity(target.dir))) throw new Error('The destination folder changed');
}

async function readBack(file, receipt, size, sha256, live) {
  if (!live() || !sameFile(receipt, placedIdentity(file))) throw new Error('The copy changed');
  const fd = await fs.promises.open(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
  try {
    const before = await fd.stat();
    if (!sameFile(receipt, statIdentity(before)) || before.size !== size) throw new Error('The copy changed');
    let bytes = 0;
    const hash = crypto.createHash('sha256');
    for await (const chunk of fd.createReadStream({ autoClose: false })) {
      bytes += chunk.length;
      if (!live() || bytes > size) throw new Error('The copy changed');
      hash.update(chunk);
    }
    const after = await fd.stat();
    if (!live() || bytes !== size || hash.digest('hex') !== sha256 ||
        before.ctimeMs !== after.ctimeMs || !sameFile(receipt, statIdentity(after)) ||
        !sameFile(receipt, placedIdentity(file))) throw new Error('The copy changed');
  } finally {
    await fd.close();
  }
}

async function publish(t, target, live) {
  const { tmp, final, completedIdentity: receipt, size, sha256 } = t;
  await readBack(tmp, receipt, size, sha256, live);
  checkDirectory(target);
  if (!live() || !sameFile(receipt, placedIdentity(tmp))) throw new Error('The copy changed');
  // The path may have been claimed since staging. Never replace it. On a volume without hard links (exFAT,
  // many network shares) it is an exclusive copy, whose receipt is its own, checked below like a link's.
  const placed = await placeFile(t, final);
  try {
    for (const [name, identity] of [[final, placed], [target.dir, target.directory]]) {
      const fd = await fs.promises.open(name, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
      try {
        if (!live() || !sameFile(identity, statIdentity(await fd.stat()))) throw new Error('The copy changed');
        await fd.sync();
      } finally { await fd.close(); }
    }
    await readBack(final, placed, size, sha256, live);
    checkDirectory(target);
    return { path: final, receipt: placed, size, sha256 };
  } catch (error) {
    removePlaced(final, placed);
    throw error;
  }
}

module.exports = { destination, checkDirectory, publish, readBack };
