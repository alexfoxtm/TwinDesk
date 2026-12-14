# t3-liveness-bytes

Worktree: `/Users/AleksandrSlobodanyuk/orca/tmp/t3-liveness-bytes`
Branch: `t3-liveness-bytes`
Base: `c795552eb0c24cb85c84a69caf4f5eb34d5328c4` (reject an ambiguous successful probe)

## The tightened contract

`process_state` accepts absence only from a probe that exits 0, writes **nothing** to
stderr, and prints exactly one typed line for the same validated pid: `absent PID`
(ESRCH), ended by exactly one newline and nothing else. Any stderr text, extra output, a
partial answer, a non-zero exit, `alive`, `denied` (EPERM) or any other errno is Unknown
and keeps the lock or claim.

## How the bytes are validated

The base captured stdout with `answer=$(...)`. Command substitution trims **every**
trailing newline, so `absent PID\n\n` (an empty extra line) and `absent PID` (no terminal
newline) both read back as the same `absent PID` receipt. The fixed function redirects the
probe's stdout to a temp file and compares that file byte for byte with `cmp -s` against
`printf 'alive %s\n' "$pid"` and `printf 'absent %s\n' "$pid"`. Only the exact bytes
return 0 (alive) or 1 (absent); anything else returns 2 (Unknown, keep).

Reproduction with the exact base `process_state`, a fake interpreter only, stdout
`absent 12345\n\n`, exit 0, clean stderr: base returned 1 (absent); fixed returns 2.
The same with no terminal newline: base 1, fixed 2.

## Cases (`mac/test/network-cache.js`, fake interpreter/observer only, temp cache)

- exact `absent PID\n` -> recovered.
- extra trailing blank line (`absent PID\n\n`) -> kept.
- no terminal newline (`absent PID`) -> kept.
- another pid's answer -> kept.
- a diagnostic after the answer -> kept.
- live owner -> kept.
- ownerless lock -> grace, then taken.

Each defect case fails on `c795552e` for its reason: the two newline defects are accepted
as absence there (the build reclaims the lock and exits 0), so `keptFor` fails on
`notEqual(r.status, 0)`. On the base test copy the extra-blank case fails first, and with
it removed the no-terminal-newline case fails next. Wrong pid, diagnostic and live were
already kept on the base.

## Exits

- Base `c795552e` build.sh with the new test: exit 1 (1 fail: extra trailing blank; then
  1 fail: no terminal newline when run alone).
- Fixed tree: `node --test mac/test/network-cache.js` -> exit 0, 36 pass / 0 fail.

No real process probes beyond `deadPid()`, no live cache, shared checkout, device,
signing or release was used. The shared checkout was not modified; the work is in the
isolated worktree.
