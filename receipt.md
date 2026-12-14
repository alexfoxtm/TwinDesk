# Receipt — T6 static CI trigger matrix

- Branch: `t3/5577d9a9`
- Base: `9b06abbca0786e43c7541bbecde54b382649d3a8` (`9b06abbc`)
- Head: the commit containing this receipt and `shared/test/ci-trigger-matrix.js` (`git rev-parse HEAD`)
- Remote check: `alexfoxtm`/`origin` = `github.com/alexfoxtm/TwinDesk`; `upstream`/`duodesk` push disabled. No push, merge, workflow dispatch/run, release build, signing, install, device, network/pairing change, or version bump was done.

## Outcome

New static test `shared/test/ci-trigger-matrix.js` (no YAML dependency; parses the four
`.github/workflows/*.yml` files as text) pins each workflow's exact name, triggers
(push branches/paths, pull_request, workflow_dispatch incl. input names) and job names, and
asserts the reachable-job matrix for single-area changes on push to main, pull request, plus
`ios-native`/feature-branch push probes and a dispatch probe. It fails if a workflow loses a
trigger or a path filter/branch changes unexpectedly.

Workflows parsed: `build-android.yml` [build], `build-ios.yml` [build], `build-mac.yml` [build],
`test.yml` [shared, android, network].

## Matrix summary

Representative paths: docs=`docs/example.md`, shared=`shared/example.js`, ios=`ios/Example.swift`,
android=`android/app/src/main/java/com/example/Example.kt`, android-web=`android/app/src/main/assets/web/example.js`,
network=`network/example.go`, github-own=`.github/workflows/build-ios.yml`, github-other=`.github/workflows/test.yml`.

| Only this changes | Push to main | Pull request |
|---|---|---|
| docs | `test.yml` shared+android+network | `test.yml` shared+android+network |
| shared/** | `test.yml` shared+android+network | `test.yml` shared+android+network |
| ios/** | `test.yml`:* + `build-ios.yml` build | `test.yml`:* only |
| android/** (outside web assets) | `test.yml`:* only | `test.yml`:* |
| android/app/src/main/assets/web/** | `test.yml`:* + `build-ios.yml` build | `test.yml`:* only |
| network/** | `test.yml`:* + `build-ios.yml` build | `test.yml`:* only |
| .github/workflows/build-ios.yml | `test.yml`:* + `build-ios.yml` build | `test.yml`:* only |
| .github/** (other) | `test.yml`:* only | `test.yml`:* |

`*` = shared, android, network. `build-android.yml`/`build-mac.yml` run in no push/PR row
(workflow_dispatch only); the dispatch probe reaches all four workflows' jobs. Direct push to a
feature branch runs nothing; push to `ios-native` runs only `build-ios.yml[build]` (not `test.yml`,
whose push branches are `[main]` only).

## Findings (flagged, not changed)

1. `build-ios.yml` has no `pull_request` trigger: ios/**, network/** and android web-asset PRs get
   `test.yml` (shared/android/network) but no xcodebuild job until push to main/ios-native or manual dispatch.
2. `build-android.yml` and `build-mac.yml` are workflow_dispatch-only: android/**, android-tv/**,
   mac/**, shared/** and network/** changes never auto-run their `build` jobs; `test.yml` covers only
   part (android: DiagnosticFilesTest only; shared: node tests/syntax, no dist build).
3. `build-ios.yml` push paths omit other inputs its build job reads on tag/manual runs
   (`tools/build/release-guard.sh`, `mac/ios-developer-sign.js`, `mac/scripts/fork-build.sh`, `.node-version`):
   a main push touching only those does not re-run the iOS build.
4. `test.yml` has no paths filter on push:main or pull_request, so docs-only/.github-only changes
   still run all three jobs (over-trigger, not a miss).
5. `build-ios.yml` .github coverage is the single exact file `.github/workflows/build-ios.yml`,
   not `.github/**` generically. Generic android/** correctly does not trigger it; iOS reads only
   `android/app/src/main/assets/web` (`ios/project.yml:33`) plus `ios/**` and `network/**` (`ios/build.sh:20`).

No workflow file was changed.

## Verification

- `node shared/test/ci-trigger-matrix.js` → exit 0 (`ci-trigger-matrix: passed (4 workflows, 19 cases)`), prints the matrix and the findings above.
- `node --check shared/test/ci-trigger-matrix.js` → OK (also covered by test.yml's hosted syntax check, which runs every `shared/test/*.js` except movebench.js).
- Negative checks (each restored with `git checkout`): removing `'network/**'` from build-ios.yml paths → exit 1; removing `pull_request:` from test.yml → exit 1; restored tree → exit 0.

## Docs row (for docs/tests.md — deliberately NOT edited here)

Proposed row for the owner to add to the Existing coverage table in `docs/tests.md`:

| CI trigger matrix | Workflow triggers and path filters stay as pinned | A lost trigger, changed branch list or changed path filter in any `.github/workflows/*.yml` fails the test; the matrix covers single-area push-to-main and pull-request cases for docs, shared, ios, android (incl. web assets), network and .github, plus ios-native/feature-branch and dispatch probes. Path-filter misses (no-PR iOS build; dispatch-only Android/macOS builds) are findings in the test output, not fixed by the test | `shared/test/ci-trigger-matrix.js` · `.github/workflows/test.yml` · `.github/workflows/build-ios.yml` · `.github/workflows/build-android.yml` · `.github/workflows/build-mac.yml` | source checks (hosted) | new |

## Unresolved

Owner decision on findings 1–3 (whether the iOS build should run on PRs, whether Android/macOS
builds should auto-run, and whether build-ios paths should widen) — none changed here.
