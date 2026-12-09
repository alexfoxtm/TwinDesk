// TwinDesk — GPL-3.0, see LICENSE.
'use strict';

const { GlobalLockKey, validKeys } = require('../shared/cursorlock.js');

function validOtpShortcut(value) {
  // Mac global shortcuts require Control, Option (Alt), or Command plus a key.
  const keys = validKeys(value, '');
  return /(?:^|\+)(?:Control|Alt|Command)\+/.test(keys) ? keys : '';
}

function createOtpShortcut(otp) {
  return new GlobalLockKey(require('electron').globalShortcut, () => {
    const id = otp.view?.id;
    if (id) return otp.use(id).catch(() => {});
  });
}

module.exports = { validOtpShortcut, createOtpShortcut };
