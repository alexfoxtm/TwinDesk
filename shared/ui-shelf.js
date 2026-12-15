// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// File Sharing › File Shelf (the tab) on the Mac: Shake to open (settings.files.shelf, off by
// default) and one button to open the shelf, which is a read-only list of files already received
// (mac/file-shelf.js). The drawing is CSS on an inline SVG: it runs only while this tab is the one
// shown (a hidden tab's animations don't run) and stands still with Reduce motion.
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

  function drawing() {
    return svg('svg', { viewBox: '0 0 320 170', class: 'shelf-demo', role: 'img' }, [
      svg('rect', { x: 1, y: 1, width: 318, height: 168, rx: 14, class: 'sh-desk' }),
      // the shelf, opening where the file was shaken
      svg('g', { class: 'sh-shelf' }, [
        svg('rect', { x: 176, y: 22, width: 118, height: 126, rx: 12, class: 'sh-panel' }),
        svg('rect', { x: 188, y: 34, width: 60, height: 6, rx: 3, class: 'sh-line' }),
        svg('rect', { x: 188, y: 52, width: 94, height: 30, rx: 7, class: 'sh-slot' }),
        // the share corner, opening into devices
        svg('g', { class: 'sh-corner' }, [
          svg('rect', { x: 188, y: 96, width: 94, height: 42, rx: 9, class: 'sh-share' }),
          svg('rect', { x: 196, y: 104, width: 30, height: 20, rx: 3, class: 'sh-device sh-dev1' }),
          svg('rect', { x: 236, y: 104, width: 18, height: 26, rx: 4, class: 'sh-device sh-dev2' }),
          svg('rect', { x: 262, y: 104, width: 12, height: 22, rx: 3, class: 'sh-device sh-dev3' }),
        ]),
      ]),
      // the file kept on the shelf
      svg('g', { class: 'sh-kept' }, [file('sh-small'), svg('rect', { x: 30, y: 10, width: 40, height: 6, rx: 3, class: 'sh-line' })]),
      // the file and the pointer dragging it
      svg('g', { class: 'sh-drag' }, [file('sh-big'), svg('g', { transform: 'translate(16 20)' }, [cursor()])]),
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
      I18n.t('It lists what TwinDesk already received, newest first'),
      I18n.t('Drag an item out to another app, or use Show in Finder'),
      I18n.t('A mark on the right edge stays while the shelf holds something'),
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
