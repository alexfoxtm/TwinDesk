# Receipt: Quick Settings power tile pinned across manifest and Services.kt

- Branch: `t3-tile-pin` (from `af6eaabd`), worktree `~/orca/tmp/t3-tile-pin`
- Head: `83c4f093e416fbbc328b0e2dcbe370bf22ecdf77`
- Port-coverage audit round 1, gap 3: `Services.kt:246` (`PowerTile`) and `AndroidManifest.xml:412-415`, ported by `69088124` from `15195b72`.
- New file only: `shared/test/android-power-tile.js` (192 lines). No push, no Gradle, no devices.
- Named `receipt-tile-pin.md` because `af6eaabd` already tracks an unrelated `receipt.md` (round-3 integration receipt); that file is untouched.

## What the pin asserts

One `check(manifest, services)` over the real files:

- `Services.kt` declares `class PowerTile : TileService()` in package `com.twindesk.android`, overrides `onStartListening()` and `onClick()`, and its tap runs Exit (`exitTwinDesk(this, core)`), starts the service (`startForegroundService(Intent(this, TwinService::class.java))`), and falls back to `startActivityAndCollapse` with `MainActivity::class.java` when Android refuses a tile start.
- `AndroidManifest.xml` declares exactly one `<service>` resolving to `com.twindesk.android.PowerTile`, with `android:exported="true"`, `android:permission="android.permission.BIND_QUICK_SETTINGS_TILE"`, exactly one intent-filter action `android.service.quicksettings.action.QS_TILE`, and `android.service.quicksettings.TOGGLEABLE_TILE=true`.
- Either side alone fails: a renamed component, dropped permission, renamed action, `exported="false"`, removed toggleable meta-data, an unclosed service, a renamed class, a removed `onClick()`, or a tap that stops running Exit / starting `TwinService` / opening the app.

## Exits

| Run | Exit |
|---|---|
| `node shared/test/android-power-tile.js` on the base tree | 0 (`android-power-tile: ok`) |
| Mutant: PowerTile `android:permission` removed from the manifest | 1 (`AndroidManifest.xml:411 tile service permission must be ...`) |
| Restored | 0 |
| Mutant: `PowerTile.onClick()` renamed to `tap()` in Services.kt | 1 (`Services.kt:246 PowerTile does not override onClick()`) |
| Restored | 0 |

The test also carries 12 in-process mutants (7 manifest, 5 Kotlin) and asserts each one produces a problem, so the fixture coverage runs with the suite.

## Notes

- `docs/tests.md:360` still records the tile as manual only for the behavioral checks (tile state, real Quick Settings). The brief limited this round to the test and this receipt, so that row was not edited.
- `.github/workflows/test.yml` runs every `shared/test/*.js` except `movebench.js`, so the pin joins the hosted gate with no workflow change.
