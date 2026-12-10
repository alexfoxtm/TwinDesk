// TwinDesk — GPL-3.0, see LICENSE.
// The one-time code TwinDesk already holds, for the "Type latest code" shortcut. The code comes
// only from the notification view (mac/notifs.js view.otp, cleared by clearOtp): nothing here
// reads a message or notification from the OS, and no code is parsed again. With nothing stored
// the shortcut does nothing.
'use strict';

// The newest stored offer's code, or ''.
function latestCode(otp) {
  return otp && typeof otp.code === 'string' ? otp.code : '';
}

// Type it through the given text-input path. Returns whether anything was typed.
function typeLatest(otp, typer) {
  const code = latestCode(otp);
  if (!code || typeof typer !== 'function') return false;
  typer(code);
  return true;
}

module.exports = { latestCode, typeLatest };
