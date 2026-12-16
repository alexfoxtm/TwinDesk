// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Glass: a danger answer (Forget) stays red. Glass repaints every primary button with the accent,
// so the danger fill must win the cascade in the window that loads these sheets.
// Run: node shared/test/ui-glass-danger.js
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');

const ROOT = path.join(__dirname, '../..');
// The sheets that style the Mesh control window's buttons, in mac/mesh/control.html's order.
const SHEETS = ['mac/mesh/control.css', 'shared/ui-device.css', 'shared/ui-glass.css'];

const rules = [];
for (const sheet of SHEETS) {
  const css = fs.readFileSync(path.join(ROOT, sheet), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  for (const m of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    for (const sel of m[1].split(',').map((s) => s.trim()).filter(Boolean)) rules.push({ sel, body: m[2], sheet, order: rules.length });
  }
}

// Enough of a selector engine for these sheets: tag, .class and :not(.class), descendant only.
const compounds = (sel) => sel.split(/\s+/).map((part) => {
  const not = [];
  const rest = part.replace(/:not\(\.([\w-]+)\)/g, (_, c) => { not.push(c); return ''; });
  return { tag: /^[a-z][\w-]*/i.exec(rest)?.[0] || null, classes: [...rest.matchAll(/\.([\w-]+)/g)].map((m) => m[1]), not };
});
const matchesCompound = (c, node) => (!c.tag || c.tag === node.tag)
  && c.classes.every((x) => node.classes.includes(x)) && c.not.every((x) => !node.classes.includes(x));
function matches(sel, ancestors, node) {
  const parts = compounds(sel);
  if (!matchesCompound(parts[parts.length - 1], node)) return false;
  let at = ancestors.length - 1;
  for (let i = parts.length - 2; i >= 0; i--) {
    while (at >= 0 && !matchesCompound(parts[i], ancestors[at])) at--;
    if (at < 0) return false;
    at--;
  }
  return true;
}
const specificity = (sel) => compounds(sel).reduce((n, c) => n + c.classes.length + c.not.length, 0);

test('Glass keeps a danger answer red', () => {
  const ancestors = [{ tag: 'html', classes: ['glass'] }, { tag: 'div', classes: ['pair-pop'] }];
  const node = { tag: 'button', classes: ['btn', 'danger', 'primary'] };
  let winner = null;
  for (const r of rules) {
    if (!matches(r.sel, ancestors, node)) continue;
    const bg = /(?:^|;)\s*background(?:-color)?:\s*([^;]+)/.exec(r.body);
    if (!bg) continue;
    const n = specificity(r.sel);
    if (!winner || n > winner.n || (n === winner.n && r.order > winner.order)) winner = { ...r, n, bg: bg[1].trim() };
  }
  assert.ok(winner, 'a rule paints the question’s answer');
  assert.equal(winner.bg, 'var(--bad)', `the red fill wins (${winner.sheet}: ${winner.sel})`);
});
