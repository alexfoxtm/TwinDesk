# Receipt: candidate evidence verifier

- Branch: `t3/d6e50864` (worktree of alexfoxtm/TwinDesk)
- Base head: `4dac908aa8d7440491ea44b1d4e153868a3c4cd9`; the change is the commit on this branch that adds this receipt.
- File: `mac/test/candidate-evidence.js` (new). Chosen over `shared/test/` because the verifier reads the source with git (`rev-parse HEAD`, `HEAD^{tree}`, `show HEAD:ios/ForkBuild.xcconfig`), and the brief routes git-dependent fixtures to `mac/test/`.
- Run at the repo root: `node mac/test/candidate-evidence.js` → exit 0 (`candidate-evidence: ok`). Also exit 0 when started from `/tmp`, because the fixture resolves the checkout from its own path. `node --check mac/test/candidate-evidence.js` → exit 0.
- With an evidence file: `node mac/test/candidate-evidence.js <evidence.json> [--repo <checkout>]`; exit 0 accepted, exit 1 refused with one line per reason, exit 2 usage. The fixture spawns both the accepted and a refused file to check those exits.

## What the verifier refuses

One JSON evidence file with `schema: twindesk-candidate-evidence/1`, `source {sha, tree}`, `builds {mac, ios, android, tv}`, `artifacts [{target, path, sha256}]`, and `rollback {label, build, artifact}`. It is refused unless the source SHA and tree are the checkout's HEAD and `HEAD^{tree}`, every target build equals `ios/ForkBuild.xcconfig` at that source, every artifact digest is the file's sha256 and the path exists, and the rollback label names a strictly older build and a kept artifact that still exists (and is not a candidate artifact).

The fixture generates one good synthetic record from the current HEAD and temp artifact files, then checks refusals for: build 171's source `5e4cdc72025c5db0c058f1bd54a0d806134f7e6e`, another commit, another tree, builds 170 and 171, the Android version code (`100000 + build`), a missing target, a digest from another file, a missing artifact, an unknown target, a rollback naming the candidate, a rollback label without the build, and a rollback artifact that is gone. No device, screen input, signing, install, version bump or real artifact is used.

## Docs row (for `docs/tests.md`, not edited here)

| Candidate evidence | A candidate's evidence is accepted only when it names this source, its builds and its artifacts | A record naming build 171's source `5e4cdc72`, another commit or tree, build 170 or 171 when `ios/ForkBuild.xcconfig` says otherwise, the Android version code, a digest of another file, a missing artifact or target, or a rollback that names the candidate, omits its build or loses its kept artifact is refused with that reason. The good synthetic record is accepted | `mac/test/candidate-evidence.js` | unit (node, git) | new |
