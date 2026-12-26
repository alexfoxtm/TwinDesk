// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// File transfer resume (docs/protocol.md, "Waiting to send, Pause and the rest of a batch"):
// the helpers both sides of a continued Send files batch share. A receiver proposes the ranges it
// already holds in file.accept {resume}; a sender checks every one of them against its own file
// before it skips a byte and says file.resume {off}. No Electron, no session.
//
// The unit is a range of the fx2 plan (shared/fx2-engine.js plan(size)), which both sides compute
// from the offered size.
'use strict';

const fs = require('fs');
const crypto = require('crypto');
const { plan } = require('./fx2-engine.js');

const HEX = /^[0-9a-f]{64}$/i;

// What a receiver may propose for one continued file, or null.
// record: what it kept for this rel { size, k, hashes, from, rel? }; ask: the offer's { from, rel, size }.
// Only complete ranges, contiguous from the start, are proposed: a hole stops the list at k. Another
// peer, another rel, another size, or a file with nothing left to get proposes nothing.
function propose(record, { from, rel, size } = {}) {
  if (!record || !Array.isArray(record.hashes)) return null;
  // Another paired peer can never resume into these bytes: a missing device id on either side is
  // no match, never a wildcard.
  if (typeof record.from !== 'string' || !record.from || record.from !== from) return null;
  if (record.rel !== undefined && rel !== undefined && record.rel !== rel) return null;
  if (Number(record.size) !== Number(size)) return null;
  const ranges = plan(size);
  const k = Math.min(Number(record.k) || 0, record.hashes.length);
  if (k < 1 || k >= ranges.length) return null; // nothing complete, or the whole file already here
  const hashes = record.hashes.slice(0, k);
  return hashes.every((h) => typeof h === 'string' && HEX.test(h)) ? hashes : null;
}

// The hashes of the first k ranges of a file, read once from its start. whole: a hash to feed the
// same bytes into (the sender's whole-file hash goes on from where the resume starts).
function hashRanges(path, ranges, k, whole = null, expected = null) {
  return new Promise((resolve, reject) => {
    const out = new Array(k);
    const end = ranges[k - 1].off + ranges[k - 1].len - 1;
    const rs = fs.createReadStream(path, { start: 0, end: Math.max(0, end), highWaterMark: 1024 * 1024 });
    let i = 0;
    let at = 0;
    let hash = crypto.createHash('sha256');
    rs.on('data', (b) => {
      if (whole) whole.update(b);
      let from = 0;
      while (from < b.length && i < k) {
        const room = ranges[i].len - at;
        const take = Math.min(room, b.length - from);
        hash.update(b.subarray(from, from + take));
        from += take;
        at += take;
        if (at === ranges[i].len) {
          out[i] = hash.digest('hex');
          if (expected && out[i] !== expected[i]) return rs.destroy(new Error('range mismatch'));
          i++;
          hash = crypto.createHash('sha256');
          at = 0;
        }
      }
    });
    rs.on('error', reject);
    rs.on('end', () => (i < k ? reject(new Error('short file')) : resolve(out)));
  });
}

// A sender's decision for an accepted file: where to start and the verified hashes (null: from 0).
// resume: file.accept's resume array, if any. It reads the skipped ranges once from disk and checks
// each against the receiver's: one mismatch (the file changed, or the hashes were made up) and the
// file goes from its start. hash: the whole-file hash after the kept ranges, for the fx path.
async function verify(path, size, resume) {
  const ranges = plan(size);
  const from0 = { off: 0, have: null, hash: null };
  if (!Array.isArray(resume) || !resume.length || resume.length >= ranges.length) return from0;
  // Reject malformed proposals before reading, and stop at the first mismatched range.
  const expected = [];
  for (const h of resume) {
    if (typeof h !== 'string' || !HEX.test(h)) return from0;
    expected.push(h.toLowerCase());
  }
  let st;
  try { st = await fs.promises.stat(path); } catch (_) { return from0; }
  if (st.size !== Number(size)) return from0;
  const whole = crypto.createHash('sha256');
  let hashes;
  try { hashes = await hashRanges(path, ranges, expected.length, whole, expected); } catch (_) { return from0; }
  return { off: ranges[hashes.length].off, have: hashes, hash: whole };
}

module.exports = { propose, verify, hashRanges };
