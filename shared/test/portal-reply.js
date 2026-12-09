// TwinDesk — Copyright (C) 2026 pengusto. GPL-3.0, see LICENSE.
// The Windows helper must put the portal version it computes into the
// portalCapabilities reply. windows/kvm.js and windows/mesh/kvm.js enable
// cursor portals only when reply.version === 3; a reply without the field
// reads as an older helper with no portals.
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const src = fs.readFileSync(path.join(__dirname, '..', '..', 'windows-helper', 'src', 'Program.cs'), 'utf8');

// Returns the failure message, or null when the reply builder copies version.
function check(text) {
  // The switch computes the value; that alone is not the reply.
  if (!/case\s+"portalCapabilities"\s*:\s*c\["version"\]\s*=\s*Capture\.PortalVersion\s*;/.test(text)) {
    return 'switch no longer stores Capture.PortalVersion for portalCapabilities';
  }
  // The reply builder in Dispatch: from its reply dictionary to Emit(reply).
  // An earlier reply dictionary (line ~257) belongs to another path.
  const dispatch = text.indexOf('static void Dispatch(');
  if (dispatch < 0) return 'Dispatch not found';
  const start = text.indexOf('Dictionary<string, object> reply = new Dictionary<string, object>();', dispatch);
  if (start < 0) return 'reply builder not found';
  const end = text.indexOf('Emit(reply);', start);
  if (end < 0) return 'Emit(reply) not found after the reply builder';
  const builder = text.slice(start, end);
  const copy = /if\s*\(\s*cmd\s*==\s*"portalCapabilities"\s*&&\s*error\s*==\s*null\s*&&\s*c\.ContainsKey\("version"\)\s*\)\s*reply\["version"\]\s*=\s*c\["version"\]\s*;/;
  if (!copy.test(builder)) return 'reply builder does not copy version for portalCapabilities';
  // Not a hardcoded number anywhere in the builder.
  if (/reply\["version"\]\s*=\s*\d/.test(builder)) return 'reply version is hardcoded';
  return null;
}

assert.strictEqual(check(src), null, check(src) || '');

// A copy without the reply assignment (only the switch line left) must fail.
const broken = src.replace(/^.*reply\["version"\]\s*=\s*c\["version"\].*\r?\n/m, '');
assert.notStrictEqual(broken, src, 'test could not strip the reply assignment');
assert.ok(/c\["version"\]\s*=\s*Capture\.PortalVersion/.test(broken));
assert.strictEqual(check(broken), 'reply builder does not copy version for portalCapabilities');

// A hardcoded 3 must fail too.
const hard = src.replace(/reply\["version"\]\s*=\s*c\["version"\]/, 'reply["version"] = 3');
assert.notStrictEqual(check(hard), null);

console.log('portal-reply: ok');
