// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// shared/look-early.js: the first frame is already the right style. Glass unless the window's
// ?look= query says simple, so look=simple leaves glass off and any other value (or none) sets it.
// Run with: node shared/test/look-early.js
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const source = fs.readFileSync(path.join(__dirname, '..', 'look-early.js'), 'utf8');

// Run look-early.js against a stub window and report the classes it put on <html>.
const run = (search) => {
  const classes = new Set();
  const ctx = {
    location: { search },
    URLSearchParams,
    addEventListener: () => {},
    document: {
      hidden: false,
      hasFocus: () => false,
      addEventListener: () => {},
      documentElement: {
        classList: {
          add: (c) => classes.add(c),
          toggle: (c, on) => (on ? classes.add(c) : classes.delete(c)),
          contains: (c) => classes.has(c),
        },
      },
    },
  };
  vm.runInNewContext(source, ctx);
  return classes;
};

// look=simple is the only value that leaves glass off.
assert.ok(!run('?look=simple').has('glass'), 'look=simple does not set glass');

// Everything else sets glass, including no query, an empty value, and other values.
for (const search of ['', '?look=glass', '?look=', '?look=Simple', '?look=simple2', '?other=1']) {
  assert.ok(run(search).has('glass'), JSON.stringify(search) + ' sets glass');
}

console.log('look-early: ok');
