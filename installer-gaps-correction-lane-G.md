# Correction: A6 team-gate ownership, lane G round 2/3

Read-only correction of `installer-gaps-analysis-lane-G.md` A6. Base `bfda19fc`
(successor of round 1). No patch applied live, no file modified.

Round 1 said A6 "overlaps `mac/install-targeting.patch`, which already pins team
`5H4D7574Z4`", and asked the owner to pick which patch owns the team gate. The
overlap framing was wrong. Each claim below was re-checked in this worktree.

## Verified claims

1. **`install-targeting.patch` does not apply to live alone.**
   `git apply --check mac/install-targeting.patch` exits 1:
   `error: patch failed: mac/fork-install.sh:244`.
   `git apply --check mac/installer-gaps.patch` exits 0.
   After applying gaps to a throwaway copy, targeting checks exit 0. It is a
   dependent second layer, not an independent patch.
2. **Targeting changes only two things** (three hunks): it rewrites the
   `mac_team` default that gaps introduced, from empty to `5H4D7574Z4`, and adds
   `require_physical_device`, which refuses `emulator-*` and `ro.kernel.qemu`
   for an explicit `--device`. It never reads `TeamIdentifier`.
3. **The TeamIdentifier check exists only in `installer-gaps.patch`.** Its hunk
   `@@ -557,6 +572,25 @@` adds the `codesign --display` read, the ad-hoc
   refusal, the signature-identifier check, the team parse (patch line 72), the
   no-team refusal, and the `mac_team` mismatch refusal. All three patches
   grepped: only that one match. Live `mac/fork-install.sh`: zero matches.
4. **AGENTS.md 1.2 already pins team `5H4D7574Z4`** (certificate
   `86RNYWFF97`, ad-hoc refused), in the standing rule and the router row.
5. **The env vars are already read by the signing tooling**:
   `mac/build-app.sh:233` (`MAC_TEAM_ID`, else `APPLE_TEAM_ID`),
   `mac/build-dmg.sh:56-57` (`APPLE_TEAM_ID` for notarytool),
   `mac/scripts/local-signing-identity.js:13` (`MAC_LOCAL_TEAM_ID`).

## Who actually owns the team gate

`mac/installer-gaps.patch` owns enforcement. `mac/install-targeting.patch` owns
only the default value compared against, plus the explicit-device emulator
refusal (the explicit half of separation C2; gaps A7 is the automatic half).
They are layers of one gate, not competing gates. `mac/test/fork-install-targeting.js`
treats them as a stack: it applies gaps first, then targeting, and its route copy
`mac/test/route-copy/fork-install.sh` already carries both (pin at line 252,
TeamIdentifier read at line 590).

## Is `install-targeting.patch` stale or dead?

Not dead. It applies cleanly as layer 2 and its content matches the current tree.
The standalone check fails only because layer 1 is missing, so it is
order-dependent, not bit-rotted. It must never be applied alone to live.

## What still needs an owner decision

A6 stays needs-owner-decision, but narrower: should the installer hardcode the
team default at all, or leave it empty and inherit `MAC_TEAM_ID`/`APPLE_TEAM_ID`
from the signing setup AGENTS.md already pins? If kept, apply gaps then
targeting, or fold the pin hunk into gaps so one patch applies alone.
Scheduling any port to live remains the owner's call.
