# Receipt: the first-use introduction must not cover a Screen Recording refusal

Branch `t3/e9c8be09`, base head `739845e5` (changes below are uncommitted in this worktree).

## What was wrong

`mac/ui-start.js` `renderPage()` shows a feature's first-use introduction
(`shared/feature-art.js`) while its page switch is off and hides the whole
`.page-body` while the introduction is shown. On Share screen, a refused Screen
Recording disables that switch (`mac/ui-display.js` master.disabled), so the
introduction was the only thing in view: it hid the permission gate, its plain
words, and its **Open System Settings** button. The page render itself passed;
the shell around it made the recovery unreachable.

## Fix

The introduction now stands in for the settings only while the switch can
actually be turned on. When the switch is disabled, the settings stay in view.
Chosen over adding a second recovery button outside the body because the gate
already says what is wrong and holds the right button, and because the
introduction is a first-use welcome, not a place to explain a blocked
permission. It is not marked seen, so it still appears once the permission is
allowed. No permission is read or changed here: the page's existing
`screenDenied` state decides, and nothing opens System Settings.

## Test

`shared/test/ui-mac-shell-first-run.js` (new): whole shells, not just pages.
It runs the real `mac/ui-start.js` and `mac/mesh/ui-start.js`, the real Share
screen pages, the real `shared/feature-art.js`, `shared/ui-kinds.js`,
`shared/ui-mesh-rest.js` and `mac/page-idle.js` in a fake DOM, with a fake UI
kit, a fake `window.macshare` bridge and a fake permissions object.

Per shell (Direct, Multi-device), first run:

- allowed: Direct shows the introduction and hides the body; Multi-device has
  no introduction there and shows its settings; the switch is enabled.
- denied: recovery asserted - body not hidden, refusal shown and reachable,
  Open System Settings reachable and opening the `screen` pane, switch disabled.
- restricted: the same.
- sharing already on with permission denied: recovery asserted, the switch is
  enabled and stopping it reaches the bridge (`setSharing(false)`).

Red before green: with `mac/ui-start.js` reverted, the two Direct denial tests
fail on the hidden body; with the fix all pass.

## Exits

- `node shared/test/ui-mac-shell-first-run.js` -> exit 0 (8 pass, 0 fail)
- `node shared/test/ui-mac-screen-permission.js` -> exit 0
- `node shared/test/i18n-mac-shell.js` -> exit 0
- `node shared/test/i18n-mac-window.js` -> exit 0
- `node shared/test/i18n-mac-features.js` -> exit 0
- `node shared/test/label-literal-files.js` -> exit 0
- `node shared/test/peer-labels.test.js` -> exit 0
- `node shared/test/sharemap-default.js` -> exit 0
- `node shared/test/phone-want-select.js` -> exit 0
- `node shared/test/ui-away.js` -> exit 0
- `node shared/test/ui-pfiles.js` -> exit 0
- `node mac/test/control-visible.js` -> exit 0
- `node mac/test/page-idle.js` -> exit 0
- `node mac/test/pcs-rtt.js` -> exit 0
- `node mac/mesh/test/sidebar-rest.test.js` -> exit 0

No push, no build, no signing, no install, no device, no network, no version
bump.
