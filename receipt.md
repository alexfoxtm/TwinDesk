# Receipt: installer-gap analysis, lane G (round 1/3)

- Worktree: `~/orca/tmp/t3-installer-gaps`, branch `t3-installer-gaps` (from
  `local/release-168-integrated` at `c29b69c9`)
- Analysis only: added `installer-gaps-analysis-lane-G.md` + this `receipt.md`; no
  existing file modified; no push, no install, no devices.
- Method: read live `mac/fork-install.sh` (1088 lines) against
  `mac/test/fork-install-route-gaps.js` (368 lines) and `mac/installer-gaps.patch`
  (148 lines); confirmed live carries none of the patch markers (`EXPECTED_MAC_TEAM`,
  `getprop`, `cannot be checked`, `the built Mac signature identifier`); spot-checked
  sibling fixtures `fork-install-targeting.js` / `fork-install-auto-target.js` for
  overlapping coverage.
- Result: 22 gaps — Table A 9 fixture-only routes (8 safe-now, 1 needs-owner-decision:
  A6 team-pin ownership vs `install-targeting.patch`); Table B 11 live-only routes, all
  safe-now (deliberate fixture scope, partly covered by siblings); Table C 2
  must-stay-separate invariants (ps-based pid matching, never install to emulators).
