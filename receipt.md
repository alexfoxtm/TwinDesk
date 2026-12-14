# Receipt: TV About fork attribution and the fake-browser refusal

- Worktree branch: `t3/2dd5ad8b`, base `739845e5`.
- Fork attribution on TV About is already closed by `8dd61fbd` (shared `LINKS.github`/`releases` and the TV Source fact name `alexfoxtm/TwinDesk`; `docs/tests.md` row backing it lives in `mac/test/about-fork-link.js`). No duplicate fix.
- Open gap found at the base SHA: no test drove the real About link opener with a browser stub, and the TV About had no inertness assertion. `mac/test/about-fork-link.js` now covers both.

## What changed

- `mac/test/about-fork-link.js` only (test). No production code, no version bump.
- Mac/Mesh `openLink` is cut from `mac/ipc.js` and `mac/mesh/ipc.js` and run in a `vm` against two browser stubs: one that opens nothing and one that claims it can open (resolved promise). For both, `github` hands over the fork URL, `releases` the fork's, `upstream` only its own different-app row, and raw upstream URLs, unknown keys, `macshare://`, `logs` and `downloadUpdate` never reach the browser. A mutated `LINKS.github` handed to the stub fails the fixture.
- TV About is sliced from `MainActivity.kt`: Source fact is the fork, no upstream URL, and no `Intent`/`ACTION_VIEW`/`startActivity`/`Uri.parse`/click listener, so the link stays inert and no stub can navigate it. Mutants for an upstream TV About and an added browser route both fail.

## Docs row (for `docs/tests.md`, not edited here)

| TV About source | About names the fork, never upstream | The Source fact is `github.com/alexfoxtm/TwinDesk` with no upstream URL, and the page opens no browser (`Intent`, `ACTION_VIEW`, `startActivity`, `Uri.parse`, click listener), so a browser stub cannot navigate it. The Mac/Mesh opener hands the browser the fork URL for `github` and `releases`, upstream only for its own `upstream` key, and nothing for a raw upstream URL, an unknown key, `macshare://`, the log folder or the update download, whether the stub opens nothing or claims it can open | `mac/test/about-fork-link.js` | unit (production opener in a vm, browser stubs) | existing |

## Checks

- `node mac/test/about-fork-link.js` -> exit 0 (`about-fork-link: ok`).
- `node --test mac/test/about-fork-link.js` -> exit 0, 1 pass, 0 fail.
- `node --check mac/test/about-fork-link.js` -> exit 0.

## Out of scope, reported

`web/app.js` About still names upstream as the Source code row (`github.com/InukaAsith/TwinDesk`, line 2310) while its releases row is the fork. The TV/Mac task did not touch the web app; the owner decides whether that row moves.
