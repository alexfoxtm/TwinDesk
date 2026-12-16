# Receipt: Web About Source names the fork

- Worktree: `/Users/AleksandrSlobodanyuk/orca/tmp/t3-web-about`
- Branch: `t3-web-about`
- Base: `c29b69c91c35a72ba59a476c4e3b06e6230c3e80`
- Head: `e24e76499ac2791092f8d7bd0ad0b3851b86435d`

## What changed

- `web/app.js` (About): the Source code row now shows and opens
  `github.com/alexfoxtm/TwinDesk` instead of upstream `InukaAsith/TwinDesk`.
  The origin credits (Inuka Asith's portfolio, the upstream GPL licence link)
  are separate items and were left alone.
- `mac/test/about-fork-link.js`: reads the `BUILD.about` block from
  `web/app.js`, extracts the Source row's text and URL, and requires the fork
  text and URL with no upstream name. Two mutant proofs fail the check when
  either the text or the URL is upstream. All existing Mac and TV assertions
  are unchanged.

## Verification

- `node mac/test/about-fork-link.js` on the base `web/app.js` (before the fix):
  exit 1, `strictEqual` expected `github.com/alexfoxtm/TwinDesk`.
- `node mac/test/about-fork-link.js` on the fixed tree: `about-fork-link: ok`,
  exit 0.

No signing, install, device, network, build, CI or version bump was done.
