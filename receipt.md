# Receipt

| Area | Rule | Cases | Files | Kind | Coverage |
|---|---|---|---|---|---|
| Mac Share screen without Screen Recording | A refused Screen Recording says why, points at its Settings pane, and disables sharing | Denied or restricted: the Share screen page (Direct and Mesh) says in plain words that the screen can't be shared and where the switch is, the header sharing switch is disabled (while sharing is on it stays usable, to stop), every other control on the page is inert, and Open System Settings opens the Screen Recording pane without asking for a prompt. Not decided yet is not a refusal: controls stay usable so macOS may still ask. Allowed: no message, nothing disabled. Both Mac main processes map `screen` to `x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture` | `mac/ui-display.js` · `mac/mesh/ui-display.js` · `shared/test/ui-mac-screen-permission.js` | unit (renderer stub, fake bridge and fake permission) | new |

Command, exit code read from the log:

    node shared/test/ui-mac-screen-permission.js   # exit 0

Related checks run, all exit 0: `node shared/test/i18n-mac-general.js`, `node shared/test/i18n-mac-features.js`
`node shared/test/sharemap-default.js`, `node shared/test/connection-doctor.js`, `node shared/test/i18n-mac-shell.js`,
`node shared/test/i18n-mac.js`, and `node --check` on each changed script.
