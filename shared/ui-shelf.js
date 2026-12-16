// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// File Sharing › File Shelf (the tab) on the Mac: Shake to open (settings.files.shelf, off by
// default) and one button to open the shelf, which is a read-only list of files already received
// (mac/file-shelf.js). The drawing is one static inline SVG styled by shared/ui-shelf.css: the
// shelf's list, a file dragged out of it, and the mark that stays on the right edge while it holds
// something. Nothing in it moves, so there is no Reduce motion variant to keep.
//   const s = UI.shelfTab(api); s.card; s.update(state)
'use strict';
(function () {
  const NS = 'http://www.w3.org/2000/svg';
  function svg(tag, attrs, kids = []) {
    const e = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attrs || {})) e.setAttribute(k, v);
    for (const k of kids) e.append(k);
    return e;
  }
  const file = (cls) => svg('g', { class: cls }, [
    svg('path', { d: 'M0 0h16l8 8v22H0z', class: 'sh-file' }),
    svg('path', { d: 'M16 0v8h8', class: 'sh-fold' }),
  ]);
  const cursor = () => svg('path', { d: 'M0 0v18l5-5 3.5 7.5 3-1.4L8 11.8h7z', class: 'sh-cursor' });
  const bar = (x, y, w, h, cls) => svg('rect', { x, y, width: w, height: h, rx: Math.min(h / 2, 3), class: cls });

  // One received file, drawn like the Mac shelf's row: the extension tile, its name and detail.
  function item(y) {
    return svg('g', { class: 'sh-item' }, [
      svg('rect', { x: 178, y, width: 26, height: 26, rx: 6, class: 'sh-icon' }),
      bar(184, y + 8, 14, 3, 'sh-detail'),
      bar(184, y + 15, 9, 3, 'sh-detail'),
      bar(212, y + 6, 58, 5, 'sh-name'),
      bar(212, y + 16, 38, 4, 'sh-detail'),
      svg('line', { x1: 178, y1: y + 32, x2: 281, y2: y + 32, class: 'sh-sep' }),
    ]);
  }

  function drawing() {
    return svg('svg', { viewBox: '0 0 320 170', class: 'shelf-demo', role: 'img' }, [
      svg('rect', { x: 1, y: 1, width: 318, height: 168, rx: 14, class: 'sh-desk' }),
      // the shelf window where it opens (top-right): a read-only list of what TwinDesk received
      svg('rect', { x: 166, y: 16, width: 127, height: 138, rx: 12, class: 'sh-panel' }),
      bar(178, 28, 52, 7, 'sh-title'),
      bar(178, 41, 86, 5, 'sh-hint'),
      svg('g', { class: 'sh-list' }, [
        item(56),
        item(88),
        // the row that left: its open slot stays in the list
        svg('rect', { x: 178, y: 124, width: 103, height: 26, rx: 6, class: 'sh-slot' }),
      ]),
      // the edge mark: a slim tab on the right edge while the shelf holds something
      svg('g', { class: 'sh-edge' }, [
        svg('path', { d: 'M319 63h-6a5 5 0 0 0-5 5v34a5 5 0 0 0 5 5h6z', class: 'sh-edge-body' }),
        svg('rect', { x: 311, y: 73, width: 5, height: 5, rx: 1, class: 'sh-edge-sheet' }),
        bar(311, 83, 5, 1.5, 'sh-edge-line'),
        bar(311, 87, 5, 1.5, 'sh-edge-line'),
      ]),
      // dragging an item out: the native drag hands the file to another app
      svg('path', { d: 'M176 137C158 137 142 128 130 126', class: 'sh-trail' }),
      svg('g', { transform: 'translate(82 104)' }, [
        file('sh-out'),
        bar(30, 6, 42, 5, 'sh-name'),
        bar(30, 16, 28, 4, 'sh-detail'),
      ]),
      svg('g', { transform: 'translate(108 128)' }, [cursor()]),
    ]);
  }

  UI.shelfTab = function (api) {
    const shake = UI.switch((v) => api.setFiles({ shelf: v }), { label: I18n.t('Shake to open') });
    shake.el.classList.add('local-setting'); // this computer's own: on or off with nothing connected (shared/feature-art.js)
    // The Mac shelf's show() takes no view (mac/file-shelf.js), so a second button would open
    // the same window with the same list. One action opens it.
    const open = UI.button(I18n.t('Open the shelf'), () => api.showFileShelf(), 'small');
    const demo = UI.el('div', { class: 'shelf-demo-wrap' }, [drawing()]);
    const steps = UI.el('ul', { class: 'shelf-steps' }, [
      I18n.t('Shake a file: the shelf opens in the top-right corner'),
      I18n.t('It lists received files newest first, with the latest backed-up photo at the top'),
      I18n.t('Drag an item out to another app, or use Show in Finder'),
      I18n.t('A mark on the right edge stays while the shelf holds a received file'),
    ].map((text) => UI.el('li', { text })));
    const card = UI.card(I18n.t('File Shelf'), [
      demo, steps,
      UI.row(I18n.t('Shake to open'), I18n.t('Off: nothing watches the pointer'), [shake.el]),
      UI.row(I18n.t('The shelf'), '', [open]),
    ], { cls: 'keep-on' });
    return {
      card,
      update(s) { shake.set(!!(s.files && s.files.shelf === true)); },
    };
  };

  // The tab's own New pill (File Sharing's tab bar): gone once the tab is opened.
  UI.shelfTabNew = function (root, title) {
    if (!UI.withNew) return;
    const b = [...root.querySelectorAll('.tab-btn')].find((x) => x.textContent === title);
    if (b) UI.withNew(b, 'file-shelf-tab');
  };
})();
