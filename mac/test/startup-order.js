// TwinDesk startup order. The control window starts loading as soon as its inputs exist, and
// the modules only the main-process wiring below it needs are loaded after it, not before.
// Static source scan of mac/main.js: no build, no Electron, no window. The checks run against
// the real file and against mutants, so a check that stops catching its case goes red here.
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const source = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');

// The wiring that follows the window, in its source order. Each must come after createWindow().
const WIRING = [
  'server = new Server(',
  'discovery.start()',
  'svc = startServices(',
  'setupNet();',
  'setupIpc({',
];

// [name, module path] pairs assigned in loadLater(), from either `x = require(p)` or `({x} = require(p))`.
function laterModules(src) {
  const body = src.slice(src.indexOf('function loadLater()'));
  const pairs = [];
  for (const m of body.matchAll(/(?:\(\{\s*([^}]+)\}\s*|(\w+))\s*=\s*require\('([^']+)'\)/g)) {
    const names = m[1] ? m[1].split(',').map((n) => n.trim()) : [m[2]];
    for (const name of names) pairs.push([name, m[3]]);
  }
  return pairs;
}

function check(src) {
  const problems = [];
  const at = (needle, what) => {
    const i = src.indexOf(needle);
    if (i < 0) problems.push(`${what}: ${needle} not found`);
    return i;
  };
  // 1. The window first: createWindow() before loadLater() before every wiring call.
  const windowAt = at('  else createWindow();', 'the window creation');
  const loadAt = at('  loadLater();', 'the later module load');
  if (windowAt >= 0 && loadAt >= 0 && loadAt < windowAt) problems.push('loadLater() runs before createWindow()');
  for (const call of WIRING) {
    const i = at(call, 'wiring');
    if (i >= 0 && windowAt >= 0 && i < windowAt) problems.push(`${call} runs before the window`);
    if (i >= 0 && loadAt >= 0 && i < loadAt) problems.push(`${call} runs before the later modules load`);
  }
  // 2. Every module the later wiring needs is first required after loadLater's definition:
  //    a module-level `const { x } = require(m)` before it would load it eagerly again.
  const laterAt = at('function loadLater()', 'loadLater');
  for (const [name, mod] of laterModules(src)) {
    const first = src.indexOf(`require('${mod}')`);
    if (first >= 0 && first < laterAt) problems.push(`${name}: ${mod} is required before loadLater()`);
  }
  // 3. The declaration and the load list agree: nothing declared that is never assigned.
  const decl = /let wakePace,([\s\S]*?);\nfunction loadLater/.exec(src);
  if (!decl) problems.push('the later-module declaration is not right before loadLater');
  else {
    const declared = ['wakePace', ...decl[1].split(',')].map((n) => n.trim()).filter(Boolean);
    const loaded = new Set(laterModules(src).map(([n]) => n));
    for (const name of declared) if (!loaded.has(name)) problems.push(`${name}: declared but never loaded`);
  }
  return problems;
}

assert.deepEqual(check(source), [], 'mac/main.js keeps the window before the rest of startup');

// Mutants: each is the real source with one regression, and check() must notice it.
const mutants = {
  'the window created after the wiring': source.replace('  else createWindow();', '')
    .replace('  setupNet();', '  setupNet();\n  createWindow();'),
  'a later module required eagerly again': source.replace("const identity = require('./identity');",
    "const identity = require('./identity');\nconst { NetLink } = require('../shared/netlink.js');"),
  'a declared module never loaded': source.replace("  ({ NetLink } = require('../shared/netlink.js'));\n", ''),
};
for (const [what, mutant] of Object.entries(mutants)) {
  assert.notEqual(mutant, source, `${what}: the mutant changed nothing`);
  assert.notDeepEqual(check(mutant), [], `${what}: not caught`);
}

// The Direct sender gets the pairing identity Multi-device's has: a saved `last` is proven by the
// store (or not promised), and files saved by 168 are stamped once.
const servicesSource = fs.readFileSync(path.join(__dirname, '..', 'services.js'), 'utf8');
function wiring(src, svc) {
  const out = [];
  if (!/pairKnown:\s*\(id, pair\)/.test(src)) out.push('mac/main.js does not give pairKnown');
  if (!/legacyPairOf:\s*\(id\)/.test(src)) out.push('mac/main.js does not give legacyPairOf');
  if (!/pairKnown\s*=\s*null/.test(svc)) out.push('startServices does not take pairKnown');
  if (!/legacyPairOf\s*=\s*null/.test(svc)) out.push('startServices does not take legacyPairOf');
  if (!/new FileSend\([^;]*pairKnown/.test(svc)) out.push('the Direct sender is not given pairKnown');
  if (!/stampSaved\(legacyPairOf\)/.test(svc)) out.push('168 entries are not stamped');
  return out;
}
assert.deepEqual(wiring(source, servicesSource), [], 'the Direct sender keeps its pairing identity');
for (const [what, [src, svc]] of Object.entries({
  'pairKnown dropped by the sender': [source, servicesSource.replace('pairOf, pairKnown });', 'pairOf });')],
  'the 168 stamp removed': [source, servicesSource.replace('if (legacyPairOf) fileSend.outbox.stampSaved(legacyPairOf);', '')],
  'legacyPairOf no longer passed': [source.replace(/legacyPairOf: \(id\)/, 'legacyPair: (id)'), servicesSource],
})) {
  assert.notDeepEqual(wiring(src, svc), [], `${what}: not caught`);
}
console.log('startup-order: ok');
