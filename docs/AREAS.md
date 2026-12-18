# Areas

A lane names one area. Lanes in different areas start at once. Two lanes in one area run one after the other. A pull request runs that area's fast check. The full shared suite, the one that reports `pass`, `fail`, and `check_bad`, runs once on the release commit.

| Area | Paths | Fast check |
| --- | --- | --- |
| mac | `mac/`, `mac-helper/`, `native/tdfast` | The plan's check, then `node` or `node --test` on the Mac test it names |
| ios | `ios/` | The plan's check. Received files: `python3 ios/test/run-files-received.py` |
| android | `android/`, `android-tv/` | The plan's check, then the Gradle test it names, offline |
| shared | `shared/`, `network/` | `node shared/test/<file>.js` for the file the plan names |
| docs | `docs/`, `AGENTS.md`, `COORDINATOR.md`, `CHANGELOG.md` | The plan's check command |

## Audit

The 2026-12-17 audit did not cover pairing, reconnect, or notifications. Those are the stalest areas.
