# Receipt — Mac package helper/locale exact-set fixture

- Branch: `t3/f2a084e7`
- Head: `4a457da24a41`
- Changed: `mac/test/build-app-stale.js` only (+36 lines). No version bump, no push, no device, no install, no docs edit.

## What `mac/build-app.sh` must package

`Contents/Resources/app/mac-helper/.build/release/` (fixed list):
`libtwindesk-nowplaying.dylib`, `macshare-calls`, `macshare-dockstub`, `macshare-helper`, `macshare-helper-multi`, `macshare-iosusb`, `twindesk-gmessages`, `twindesk-gmessages-transport`, `twindesk-network`.
Plus `notification-permission.node` only when the helper build produced it (line 107); this fixture's helper stub does not, so it is asserted absent. `twindesk-vcam`, `twindesk-camera` and `macshare-share` go elsewhere in the bundle (MacOS, system extension, appex), never into that release directory.

App locales (`Contents/Resources/*.lproj`): `de`, `es`, `he`, `pt-BR`, `ru`, `tr`, `zh-Hans`, `zh-Hant`.
Electron locales kept after filtering (`.../Electron Framework.framework/Versions/A/Resources`): `Base`, `de`, `en`, `es`, `he`, `pt_BR`, `ru`, `tr`, `zh_CN`, `zh_TW`; the core eight (`en ru tr pt_BR zh_CN zh_TW de es`) are also required by the build.

## Asserted

Exact `deepEqual` sets for all three directories (no extra, no missing). Mutation checks against the real build script, each restored afterwards: adding `macshare-share` to the release copy → `exactly the helper binaries this build staged`, exit 1; dropping `macshare-calls` → same assertion, exit 1.

## Exits

- Before: `exit=1` at `the intermediate app was cleaned` (pre-existing on this base; the merge kept the new `dist/TwinDesk Fork.app` layout while the fixture still expects the old `dist/TwinDesk.app`/`dist/stage` cleanup).
- After: `exit=1` at the same assertion; the new exact-set assertions pass before it.
- The known fix for that stale assertion is `0ab4871c` on `local/twindesk-build` (asserts the `.build.*` work directory is cleaned). Left untouched here per the brief to keep the existing stale-output assertions.

## Docs row for `docs/tests.md` (not edited, per brief)

| Mac packaging inputs | Only this build's output is packaged | The real build script runs in a disposable checkout with stub tools. A helper binary, a stage file, an intermediate app and a previous-before copy planted from an earlier build are all kept out of the new app. The optional helper builds exit successfully without output when cargo is missing, so their stale binaries are cleared before staging. The packaged app holds exactly the staged helper binaries (the fixed list, plus `notification-permission.node` only when the helper build made it) and exactly the app and Electron locale directories, so one dropped or unexpected entry fails | `mac/test/build-app-stale.js` | shell (disposable checkout and stubs) | new |
