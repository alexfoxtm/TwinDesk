// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

// Use Node's bundled Acorn so these standalone tests need no npm install.
const acornSource = process.binding('natives')['internal/deps/acorn/acorn/dist/acorn'];
const acorn = {};
vm.runInNewContext(acornSource, { exports: acorn, module: { exports: acorn } });

const viewer = fs.readFileSync(path.join(__dirname, '../../android/app/src/main/assets/web/viewer.js'), 'utf8');
acorn.parse(viewer, { ecmaVersion: 2019 });
console.log('viewer-es2019: shared viewer parses as ES2019');
