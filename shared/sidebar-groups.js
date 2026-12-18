// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The Mac sidebar's group headings, as data: which section belongs to which named group, and one
// unique heading per group. Pure so a test can check the headings (shared/aurora-shell.js draws
// them). A group with no name, or whose only name is already used above it, gets no heading
// instead of repeating one (#236: INPUT appeared twice).
'use strict';

(function (root) {
  const GROUPS = {
    messages: 'Phone', calls: 'Phone', media: 'Phone', papps: 'Phone',
    mirror: 'Display', 'mac-pc': 'Display', 'pc-mac': 'Display', receive: 'Display', share: 'Display', apps: 'Display',
    cursor: 'Input', keyboard: 'Input', remote: 'Input',
    deck: 'Tools', drop: 'Tools', // not Input: they are their own group, with their own heading
    activity: 'Sharing', clipboard: 'Sharing', notifications: 'Sharing', files: 'Sharing', pfiles: 'Sharing', mount: 'Sharing',
    audio: 'Media', camera: 'Media', rezume: 'Media', terminal: 'Media',
  };

  // groups: one array per sidebar group, of its section base ids in order. Returns one label per
  // group: the first name of that group not used by a group above it, else ''.
  function labelsFor(groups, table = GROUPS) {
    const used = new Set();
    return (groups || []).map((bases) => {
      const names = [];
      for (const base of bases || []) {
        const name = table[base];
        if (name && !names.includes(name)) names.push(name);
      }
      const name = names.find((n) => !used.has(n)) || '';
      if (name) used.add(name);
      return name;
    });
  }

  const api = { GROUPS, labelsFor };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.SidebarGroups = api;
})(typeof window !== 'undefined' ? window : globalThis);
