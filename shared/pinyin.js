// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Pinyin search for a name: a Chinese name is found by its pinyin initials (张伟 → zw) and by its
// syllables (张伟 → zhangwei), as well as by the letters it already has. The table below is the
// handful of characters we cover, written here, not a dictionary: a character it lacks matches by
// its own text only.
//   match('张伟', 'zw') → true   match('张伟', 'zhangwei') → true
//   match('Alice', 'ali') → true match('张伟', '') → false
// CommonJS in tests, a plain <script> in renderers (window.Pinyin).
'use strict';

(function () {
  // A character's pinyin without the tone (ü written v). Only the names we expect, not a word list.
  const SYLLABLES = {
    张: 'zhang', 王: 'wang', 李: 'li', 刘: 'liu', 陈: 'chen', 杨: 'yang', 黄: 'huang',
    赵: 'zhao', 吴: 'wu', 周: 'zhou', 徐: 'xu', 孙: 'sun', 马: 'ma', 朱: 'zhu',
    胡: 'hu', 郭: 'guo', 何: 'he', 高: 'gao', 林: 'lin', 罗: 'luo',
    伟: 'wei', 芳: 'fang', 娜: 'na', 明: 'ming', 华: 'hua', 小: 'xiao', 红: 'hong',
    军: 'jun', 强: 'qiang', 磊: 'lei', 静: 'jing', 丽: 'li', 敏: 'min', 杰: 'jie',
    涛: 'tao', 超: 'chao', 英: 'ying', 三: 'san', 四: 'si',
  };

  // The name as syllable tokens: a covered Chinese character is its syllable. Anything else, including
  // Latin letters, breaks the run so a query cannot match across it. Spaces are skipped.
  function tokens(name) {
    const out = [];
    for (const ch of String(name == null ? '' : name)) {
      if (/\s/u.test(ch)) continue;
      if (SYLLABLES[ch]) out.push(SYLLABLES[ch]);
      else out.push(null);
    }
    return out;
  }

  // Each run between breaks, written whole and by its initials.
  function forms(name) {
    const runs = [];
    let run = [];
    for (const tk of tokens(name)) {
      if (tk === null) { if (run.length) runs.push(run); run = []; }
      else run.push(tk);
    }
    if (run.length) runs.push(run);
    return runs.map((r) => ({ full: r.join(''), initials: r.map((x) => x[0]).join('') }));
  }

  // Does the query find this name? Plain text first (a Latin name is unchanged), then pinyin.
  // An empty query matches nothing: the caller shows the whole list on its own.
  function match(name, query) {
    const q = String(query == null ? '' : query).trim().toLowerCase();
    if (!q) return false;
    if (String(name == null ? '' : name).toLowerCase().includes(q)) return true;
    return forms(name).some((f) => f.full.includes(q) || f.initials.includes(q));
  }

  const API = { match, forms };
  if (typeof module === 'object' && module.exports) module.exports = API;
  else window.Pinyin = API;
})();
