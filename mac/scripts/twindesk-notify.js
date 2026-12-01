#!/usr/bin/env node
// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
'use strict';

const os = require('node:os');
const path = require('node:path');
const { profilePath } = require('../store');
const { main } = require('../../shared/twindesk-notify');

main(process.argv.slice(2), profilePath(path.join(os.homedir(), 'Library', 'Application Support')));
