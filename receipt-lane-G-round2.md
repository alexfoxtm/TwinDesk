# Receipt: installer-gap correction, lane G (round 2/3)

- Worktree: `~/orca/tmp/t3-installer-gaps-2`, branch `t3-installer-gaps-2`
  (from `bfda19fc`, successor of round 1)
- Analysis only: added `installer-gaps-correction-lane-G.md` + this receipt.
  Round 1's `receipt.md` was left untouched, since it is an existing committed
  file and the brief said not to modify existing files. No push, no install, no
  devices, no patch applied live.
- Method (all read-only):
  - `git apply --check` on both patches against live: targeting exit 1 at
    `mac/fork-install.sh:244`, gaps exit 0.
  - Stacking test in a throwaway `/tmp/gapcheck` git copy of
    `mac/fork-install.sh`: gaps applies, then targeting checks exit 0.
  - `grep TeamIdentifier` across all three patches: only
    `mac/installer-gaps.patch:72`. Zero matches in live `mac/fork-install.sh`.
  - `grep` for the team env vars in `mac/build-app.sh`, `mac/build-dmg.sh`,
    `mac/scripts/local-signing-identity.js`.
  - AGENTS.md 1.2 pin `5H4D7574Z4` confirmed at the standing rule and the
    router row.
  - Read `mac/test/fork-install-targeting.js` (applies gaps before targeting)
    and confirmed the route copy carries both patches.
- Result: A6 attribution corrected. Gaps owns the team gate; targeting owns the
  default pin and the explicit-device emulator refusal. Targeting is
  order-dependent, not stale. Remaining owner question: keep the hardcoded
  default or inherit it from the signing env, and whether to fold the pin into
  the gaps patch.
