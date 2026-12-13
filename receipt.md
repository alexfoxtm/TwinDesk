# Receipt: one network cache per local build run

| Where | Row |
| --- | --- |
| `tools/build/local-build.sh` | Without an explicit `TWINDESK_NETWORK_CACHE`, a run builds against its own `twindesk-network-cache.<commit>.<pid>.XXXXXX` under the compile slot's scratch root and removes only that directory on exit. An explicit cache is honored as given and never removed. |
| `tools/build/local-build.test.sh` | Two concurrent stubbed candidates keep separate default caches; the first to exit leaves the other's intact; an explicit cache survives. `bash tools/build/local-build.test.sh` exits 0. |

`README.md` still describes `network/build.sh`'s own default (`~/Library/Caches/TwinDesk/network`), which this entrypoint now overrides per run; no README line became false.
