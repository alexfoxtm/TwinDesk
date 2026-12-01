#!/usr/bin/env node
// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
'use strict';

const os = require('node:os');
const path = require('node:path');
const { profilePath } = require('../store');
const { main } = require('../../shared/twindesk-notify');

if (!process.env.TWINDESK_PROFILE && !process.env.MACSHARE_PROFILE) {
  process.env.TWINDESK_PROFILE = profilePath(path.join(os.homedir(), 'Library', 'Application Support'));
}
main();
