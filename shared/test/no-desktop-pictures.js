// TwinDesk — GPL-3.0, see LICENSE.
// The Dock shows no desktop pictures: the protocol has no screen.preview messages, and the Mac has no
// module that takes display shots for them (mac/display-shots.js, shared/display-preview.js).
// Android's side: IdleWiringTest theViewerNeitherAsksForNorTakesDesktopPictures.
// Run with: node shared/test/no-desktop-pictures.js
'use strict';

const assert = require('assert');
const P = require('../protocol.js');

const types = Object.entries(P.T);
assert.deepStrictEqual(types.filter(([k, v]) => /PREVIEW/.test(k) || /^screen\.preview/.test(v)), [],
  'no screen.preview or screen.preview.want');

for (const gone of ['../../mac/display-shots.js', '../display-preview.js']) {
  assert.throws(() => require.resolve(gone), { code: 'MODULE_NOT_FOUND' }, gone);
}

console.log('no-desktop-pictures: no preview messages and no display-shot module.');
