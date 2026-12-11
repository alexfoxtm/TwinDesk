// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Synthetic output shapes for the provisional parser. Device captures are still required.
'use strict';

function userBlock({ id = 10, key = '12', kind = 'MANAGED', parent = 0, quiet = false,
  state = 'RUNNING_UNLOCKED', restriction = 'none' } = {}) {
  return `  UserInfo{${id}:Example profile:1030} serialNo=${key}
    ${kind ? `Type: android.os.usertype.profile.${kind}` : ''}
    profileGroupId=${parent}
    State: ${state}
    quietMode=${quiet}
    Effective restrictions:
      ${restriction}`;
}

const owner = '  UserInfo{0:Example owner:c13} serialNo=0\n    State: RUNNING_UNLOCKED';
const work = userBlock();
const clone = userBlock({ id: 11, key: '95', kind: 'CLONE' });
const users = (...blocks) => ['Users:', owner, ...blocks].join('\n');
const trust = (user = 10, locked = 0) => `User "Example owner" (id=0, flags=0xc13) (current): deviceLocked=0\nUser "Example profile" (id=${user}, flags=0x1030): deviceLocked=${locked}`;

module.exports = { userBlock, work, clone, users, trust };
