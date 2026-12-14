# Patch stacking report: installer-gaps + install-targeting

- Candidate: `af6eaabd93c38d16feef5ca3f4ba866238ce2b69`
- Worktree: `~/orca/tmp/t3-patch-stack`, branch `t3-patch-stack`
- Both patches target the same file, `mac/fork-install.sh` (base sha `eb3796f2124f2da6fd2ba77be1660e2d1eda0e76`).
- Method: `git apply --check` on throwaway copies under `/tmp/td-patch-stack`. Nothing was applied to the worktree; routes were not ported.

## Patches

| Patch | Hunks | What it changes |
|---|---|---|
| `mac/installer-gaps.patch` | 5 | `mac_team` variable and its 10-character check; APK package-id check; built Mac bundle-id, ad-hoc, signature-id and team checks; moved-aside step order; `physical_serials` rewritten to also skip TCP emulators (`ro.kernel.qemu`); two phone messages |
| `mac/install-targeting.patch` | 3 | `mac_team` default becomes `5H4D7574Z4`; new `require_physical_device`; `--device` checked in `main()` |

## Results

| Order | Result |
|---|---|
| gaps alone | applies cleanly |
| targeting alone | **fails**: hunk #1 at `mac/fork-install.sh:244`, hunk #2 at `mac/fork-install.sh:889`; hunk #3 succeeded at 1061 (offset -62 lines) |
| gaps then targeting | both apply cleanly (final file sha `cbd6cc8efb03dd643c5a772c09e4e04a1b3023f9`) |
| targeting then gaps | **not a valid stack**: targeting cannot apply to the base first (fails as above). Running gaps afterwards only checks against the unpatched base and passes trivially. |

## Failing hunks

- `install-targeting.patch` hunk #1 (`@@ -244,9 +244,10 @@`): its context is the comment and `mac_team=${…:-}` line that `installer-gaps.patch` adds. Without gaps, the searched text is not in the file.
- `install-targeting.patch` hunk #2 (`@@ -889,6 +890,19 @@`): its context is the `done <<EOF … EOF` tail of the `physical_serials` rewrite that `installer-gaps.patch` performs.
- hunk #3 (`@@ -1109,6 +1123,12 @@`) applies on the base with an offset; it is not a dependency.

## Recommendation

Apply `installer-gaps.patch` first, then `install-targeting.patch`. `install-targeting.patch` was generated on top of the gaps change and is not standalone.
