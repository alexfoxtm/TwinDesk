# Receipt

- Candidate: `af6eaabd93c38d16feef5ca3f4ba866238ce2b69`
- Worktree: `git worktree add -b t3-scheme-audit ~/orca/tmp/t3-scheme-audit af6eaabd`
- Read: `AGENTS.md` and `docs/permissions.md` from the coordinator worktree `t3-dec11-coordinator-ba-4c6183476d125dfa`. Both are identical at af6eaabd (`diff` empty).
- Inspections: `grep`/`sed` over scheme registration, `open-url` handlers, QR generators, iOS/Android URL registration, and the permissions matrix rows.

## Commands and exit codes

| Command | Exit | Result |
|---|---|---|
| `node --test mac/test/fork-links.js` | 0 | 2 pass, 0 fail |
| `node mac/test/fork-identity.js` | 0 | `fork-identity: ok` |
| `node shared/test/foldermenu.js` | 0 | `foldermenu: ok` |
| `node shared/test/fork-scheme.js` | 0 | `fork-scheme: ok` |

No push, no device input, no tracked-file changes. The only new files are this receipt and `SCHEME-AUDIT.md`, both under `audit/`; the candidate's tracked `receipt.md` at the worktree root was left untouched.
