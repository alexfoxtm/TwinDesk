// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Login hides the viewer's chrome, the Dock with it. The desktop pictures a locked Mac used to revoke are
// gone (IdleWiringTest theViewerNeitherAsksForNorTakesDesktopPictures, shared/test/no-desktop-pictures.js).
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '../..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
assert.match(read('android/app/src/main/java/com/twindesk/android/ViewerLoginSurface.kt'), /if \(showLogin\) \{[\s\S]*?^        \} else \{[\s\S]*?ViewerChrome\(/m);
