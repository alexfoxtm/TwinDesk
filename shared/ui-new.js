// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// New (Mac, Windows, Linux, one-to-one and Multi-device): a small New pill on a control inside a
// page, on what this version adds, until it's used (UI.newPill(id), UI.withNew). The sidebar never
// carries one (#263 1.9): a sidebar badge shows a count or status, not marketing. What was seen is
// kept in this window's storage.
'use strict';

(() => {
  if (typeof UI === 'undefined') return;
  const tr = (text) => (window.I18n ? window.I18n.t(text) : text);
  const KEY = 'td.new.seen';
  // This version's features (next version: a new list; old ids are just ignored).
  const FEATURES = new Set([
    'photo-backup', // Photos › settings › Photo backup
    'file-shelf', // Files › Recent › File Shelf
    'file-shelf-tab', // File Sharing › File Shelf (the tab)
    'activity',
    'controller-share', // Camera & Controller › Controller
    'share-map', // Share screen map
  ]);
  let seen;
  try { seen = new Set(JSON.parse(localStorage.getItem(KEY) || '[]')); } catch (_) { seen = new Set(); }
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify([...seen])); } catch (_) { /* kept for this window */ } };
  const pill = () => UI.el('span', { class: 'new-pill', text: tr('New') });

  UI.newPill = (id) => (FEATURES.has(id) && !seen.has(id) ? pill() : null);
  // A button with the pill, seen once it's clicked.
  UI.withNew = (button, id) => {
    const p = UI.newPill(id);
    if (!p) return button;
    button.append(p);
    button.addEventListener('click', () => { p.remove(); UI.newSeen(id); });
    return button;
  };
  UI.newSeen = (id) => {
    if (seen.has(id)) return;
    seen.add(id);
    save();
  };
})();
