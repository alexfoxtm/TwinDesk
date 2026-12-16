# Receipt: assessment of upstream issue #185 (Wi-Fi Direct drops)

- Branch: `t3-assess-wfd`, from `962b448f` (no code change)
- Worktree: `~/orca/tmp/t3-assess-wfd`
- Deliverable: `assess-185-wifi-direct.md`
- Verdict: **SKIP** (no upstream patch to port; the fork already has the upstream mitigations)

## What was checked

- Upstream issue #185 and its comments/timeline through the GitHub API: filed 2026-11-10 against v3.0.0, closed 2026-12-13T14:08:56Z with no linked commit. Owner comment 2026-11-13: "I'm investigating wifi direct".
- `upstream/main` at `178adf41` (711 commits since 2026-11-10): Wi-Fi Direct fixes `feaf7cab`, `c187e558`, `482a15b7`, `a040d4a4`, `b997c878`, `fede4499`, `0de88e1e` are all ancestors of `962b448f` (`git merge-base --is-ancestor`).
- Code-reading of the drop path: `mac/mesh/link.js:395-446`, `:473-495`; `mac/phone-bridge.js:40-42`, `:397-400`, `:522-531`, `:696-710`, `:727-734`, `:843-853`; `mac/mesh/phone-bridge.js:421-431`; `shared/netlink.js:24-29`, `:114-121`, `:143-154`; `android/app/src/main/java/com/twindesk/android/Netlink.kt:31-125`, `:141-144`, `:183-212`, `:298-309`, `:335-345`, `:373-385`; `docs/mesh.md:197-202`.
- Existing coverage: `shared/test/netlink-fallback.js`, `shared/test/netlink-regressions.js`.

## Not done

- No code change, no test run, no build, no push, no device.
- The residual gaps noted in the assessment (no `WifiP2p` group-loss listener; transfer-queue resume) are out of #185's scope and were not fixed here.
