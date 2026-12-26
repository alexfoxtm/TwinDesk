# Areas

A lane names one area. Lanes in different areas start at once. Two lanes in one area run one after the other. Run the fast check locally for each pull request. The hosted test workflow starts only on manual dispatch. The full shared suite, the one that reports `pass`, `fail`, and `check_bad`, runs once on the release commit. `tools/build/local-check.py` picks a pull request's checks from its changed paths, adds the plan's check when it is passed as `--plan-check`, runs the whole tree with `--mode release`, and posts `local-check` only with `--post-status`. Its JSON receipt records each step’s outcome (`pass`, `failure`, `environment`, `timeout` or `skip`) and the overall result ([Gate](tests.md#gate)).

| Area | Paths | Fast check |
| --- | --- | --- |
| mac | `mac/`, `mac-helper/`, `native/tdfast` | The plan's check, then `node` or `node --test` on the Mac test it names |
| ios | `ios/` | The plan's check. Received files: `python3 ios/test/run-files-received.py` |
| android | `android/`, `android-tv/` | The plan's check, then the Gradle test it names, offline |
| shared | `shared/`, `network/` | `node shared/test/<file>.js` for the file the plan names |
| docs | `docs/`, `AGENTS.md`, `CHANGELOG.md` | The plan's check command |

## Audit

On 2026-12-17 the audit hunted pairing, reconnect, and notifications, and #90 and #91 landed. The same night, a Mac test pass landed #95 through #100 in 3.3.4 (192).
