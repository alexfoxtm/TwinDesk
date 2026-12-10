// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The app's font (General › Appearance), separate from the Deck's own text size (shared/ui-deck.js):
//   settings.ui.font    the chosen family; '' is the system font (the default)
//   settings.ui.bigText bigger text everywhere, a size only: it never changes the family
// A local preference, never synchronized to another device. shared/ui-look.css reads what apply()
// puts on the window: html.app-font body uses --app-font, html.big-text scales the shell.
// CommonJS in main and tests, a plain <script> in renderers (window.AppFont).
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.AppFont = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  // Offered by name, in this order. The system font is the default and keeps each shell's own stack.
  const FONTS = ['Arial', 'Verdana', 'Georgia', 'Times New Roman', 'Courier New'];
  const SYSTEM = '';

  const font = (v) => (FONTS.includes(v) ? v : SYSTEM);
  const big = (v) => v === true;

  // The saved choice as the window reads it.
  const view = (ui) => ({ font: font(ui && ui.font), bigText: big(ui && ui.bigText) });

  // Put the choice on the window. The family goes in a variable, and the class that uses it only
  // while it isn't the system font; bigger text is its own class, so the family stays as it is.
  function apply(doc, ui) {
    const v = view(ui);
    const h = doc.documentElement;
    if (v.font) {
      h.style.setProperty('--app-font', v.font);
      h.classList.toggle('app-font', true);
    } else {
      h.style.removeProperty('--app-font');
      h.classList.toggle('app-font', false);
    }
    h.classList.toggle('big-text', v.bigText);
    return v;
  }

  return { FONTS, SYSTEM, font, big, view, apply };
});
