# T9 follow-up receipt: About names the fork as the app source

- Branch: `t3/f68a402a`
- Code commit: `8dd61fbd508d2966af5bb753a902ea0f5c197bd1`
- Head: the commit that adds this receipt on top of the code commit (`git log -1`).

## What was wrong

- `shared/about.js`: `LINKS.github`/`LINKS.releases` were `InukaAsith/TwinDesk`
  (upstream). Mac `mac/ipc.js`/`mac/mesh/ipc.js` overrode both to
  `alexfoxtm/TwinDesk`, so the shared table disagreed with the Mac About buttons.
- TV About (`android-tv/.../MainActivity.kt`): `fact("Source", ...)` named
  `github.com/InukaAsith/TwinDesk` as where the app comes from.
- Mac About UI (`mac/ui-about.js`) already showed `github.com/alexfoxtm/TwinDesk`
  on the Source code row; the `upstream` row ("different app... not installed
  as updates"), portfolio, licence and sponsor links are separate items and
  were left unchanged.

## Fix

- `shared/about.js`: github/releases now `alexfoxtm/TwinDesk` (+`/releases`).
- TV About Source fact now `github.com/alexfoxtm/TwinDesk`.
- `mac/test/fork-isolation.js`: shared-link expectations updated to the fork.
- `mac/test/about-fork-link.js` (new fixture): reads real `shared/about.js`
  LINKS, both Mac ipc override tables, the Mac About Source row, TV About, and
  `ios/ForkBuild.xcconfig`; asserts exactly one fork source value, no upstream
  URL as the app source, fork releases, the separate upstream-releases key, and
  version `168` untouched. It asserts throwing on upstream-URL mutants
  (shared, ipc, TV) and on a version change.

## Tests (logs in ~/orca/tmp, exit read from log/run)

- Red before fix: `node mac/test/about-fork-link.js` exit **1**
  (`about-fork-link-red.log`, "exactly one fork source link value").
- `node mac/test/about-fork-link.js` exit **0** (`about-fork-link-green.log`).
- `node mac/test/fork-isolation.js` exit **0** (`fork-isolation.log`).
- `node --test mac/test/fork-links.js` exit **0** (`fork-links.log`, 2 pass).
- `node --check` on changed JS exit **0**; `git diff ios/ForkBuild.xcconfig` empty.

## Docs row (kept here, not added to docs/tests.md)

| About fork source link | About names exactly one fork source (alexfoxtm/TwinDesk), never upstream as where the app comes from; upstream only as the separate different-app releases row / credited portfolio, licence, sponsor | Shared and both Mac ipc github values are the one fork URL and releases the fork releases URL; Mac Source row and TV Source fact show `github.com/alexfoxtm/TwinDesk` once each, TV has no upstream source text; version stays 168; an upstream github/TV mutant or a version change throws | `shared/about.js` · `mac/ipc.js` · `mac/mesh/ipc.js` · `mac/ui-about.js` · `android-tv/app/src/main/java/com/twindesk/tv/MainActivity.kt` (about) · `mac/test/about-fork-link.js` | unit (node, local) | new |

No push, merge, CI, build, signing, install, device or network use; no version bump.
