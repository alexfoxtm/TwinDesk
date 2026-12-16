// TwinDesk — GPL-3.0, see LICENSE.
// A string cut to a length cap without splitting a user-perceived character: an emoji (one code
// point, or several joined), a base letter with its combining marks (right-to-left text too), or
// any other grapheme cluster stays whole or is left out. The cap is in UTF-16 units, as the
// callers' limits are, so a cut string is never longer than asked.
'use strict';

const segmenter = (() => {
  try { return typeof Intl !== 'undefined' && Intl.Segmenter ? new Intl.Segmenter(undefined, { granularity: 'grapheme' }) : null; } catch (_) { return null; }
})();

function cut(v, n = 500) {
  if (typeof v !== 'string') return '';
  if (!(n > 0)) return '';
  if (v.length <= n) return v;
  if (segmenter) {
    let out = '';
    for (const { segment } of segmenter.segment(v)) {
      if (out.length + segment.length > n) break;
      out += segment;
    }
    return out;
  }
  // No segmenter: at least never leave half of a surrogate pair.
  const out = v.slice(0, n);
  const last = out.charCodeAt(out.length - 1);
  return last >= 0xd800 && last <= 0xdbff ? out.slice(0, -1) : out;
}

module.exports = { cut };
