# Receipt: candidate evidence per target

- Branch: `t3/31c4379c` (worktree of `alexfoxtm/TwinDesk`)
- Base: the coordinator head `4a748a0b`, which already has the earlier candidate-evidence work `c80e96c4`.
- File: `mac/test/candidate-evidence.js` (rewritten). No other source file changes; `ios/ForkBuild.xcconfig` is untouched.
- Run at the repo root: `node mac/test/candidate-evidence.js` → exit `0` (`candidate-evidence: ok`). `node --check mac/test/candidate-evidence.js` → exit `0`.
- Also exit `0` from a `--depth 1` clone: the fixture builds its own throwaway Git repository instead of using this checkout's history, so a shallow clone is not a difference.
- No build, install, device, screen input, signing, network or Gradle is used: only temp artifact files and a temp Git repository.

## What the verifier derives per target

Schema `twindesk-candidate-evidence/2`:

```json
{
  "schema": "twindesk-candidate-evidence/2",
  "source": { "sha": "<HEAD>", "tree": "<HEAD^{tree}>" },
  "targets": {
    "mac": { "artifact": { "path": "…", "sha256": "…" }, "build": 168, "variant": "standard" }
  },
  "recovery": "<Git ref to a separate previous commit>"
}
```

For every target the record presents, and only those:

- Its own artifact file. Two targets cannot name the same file.
- Its own SHA-256, computed from that file.
- Its own build, read from that artifact's own metadata: `CFBundleVersion` in an XML Info.plist for `mac` and `ios`, `versionCode` in aapt-style badging for `android` and `tv` (`versionCode` is `100000 + build`). The record's build must equal the metadata's and `ios/ForkBuild.xcconfig` at the source commit.
- Its own variant, read from `CFBundleShortVersionString` / `versionName` (the suffix after the version; no suffix is `standard`). The record's variant must equal it.

A partial matrix is accepted: `targets` may hold any non-empty subset of `mac`, `ios`, `android`, `tv`, absent targets are neither required nor promised, and the accepted line names the covered ones, e.g. `candidate-evidence: accepted … (targets: mac, android)`.

Recovery must resolve to a commit that is a separate previous commit: it is refused when it is `HEAD`, the candidate itself, a descendant or unrelated commit (not an ancestor), a ref that does not resolve, a local artifact copy, or a spare APK/IPA/DMG path.

## Refusal cases checked by the fixture

The good record uses a different variant per target. Refused: a source from another commit, another tree, a build from another source (record or artifact metadata), a variant that differs from the artifact metadata, a SHA from another file, another target's artifact file, a missing artifact, an unknown target, no targets, a target without a build, the Android version code as a build, a recovery at `HEAD`, at the candidate, after the candidate, a recovery that does not resolve, a local-copy recovery and a spare APK recovery. A partial record (mac and android) is accepted and the CLI says so.

## Docs row (for `docs/tests.md`, not edited here)

| Candidate evidence | A candidate's evidence is accepted only for the targets it presents, from each artifact's own metadata, and only with a separate previous recovery commit | The good record (a different variant per target) is accepted. A partial matrix is accepted and names its covered targets. Refused: a source from another commit or tree, a build from another source in the record or the artifact metadata, a variant that differs from its artifact, a SHA of another file, another target's artifact, a missing artifact, an unknown target, no targets, a missing build, the Android version code as a build, and a recovery at HEAD, at the candidate, not an ancestor, unresolved, a local copy or a spare APK | `mac/test/candidate-evidence.js` | unit (node, temp Git repository and temp artifacts) | existing |
