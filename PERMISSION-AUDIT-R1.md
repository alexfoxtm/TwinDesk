# Permission-matrix audit, round 1

Base: `962b448f1a1cb87172bdd6b34ef3bca031f8e29c`. Branch: `t3-perm-audit`. Source of truth: `docs/permissions.md`.
Audit only: read the doc row, then the checker function and its call site in code. No changes recommended unless a row drifts.

## 1. URL-scheme gate (Mac `open-url`) — MATCH

- Doc: registers and accepts `alexfoxtm-twindesk://` only; prefix check runs whether or not packaged; any other prefix returns without `preventDefault` and does not queue.
- Checker: `mac/main.js:226-227` (`app.on('open-url')`: `if (!url.startsWith('alexfoxtm-twindesk://')) return;` before `e.preventDefault()` and `handleLink`).
- Call site: `mac/main.js:206-224` (`handleLink` parses the prefix again per path); `mac/main.js:1558` registers only when packaged.
- Mesh: `mac/mesh/main.js:196-197` same prefix check; second listener `mac/mesh/main.js:1920` has no prefix check and relies on `shared/foldermenu.js:37,49` (`u.protocol !== 'alexfoxtm-twindesk:'`).
- Verdict: code matches the doc, including the "unpackaged still checks" claim.

## 2. Screen sharing (a paired peer starts/stops sharing) — MATCH

- Doc: paired, that direction's switch on, OS permission on the sharing side; switch off or permission missing is denied.
- Checker: `mac/main.js:471-480` (`onScreenCtl`: remote flag, then `setSharing`); `mac/stream.js:335` (`if (!this.getSettings().sharing.on) return this.stop('off')`); `mac/stream.js:218` throws `Screen Recording permission required`.
- Call site: `mac/main.js:1449` (`peer.on('t:' + P.T.SCREEN_CTL, ...)`), only on a paired link; capture permission also checked at `mac/displays.js:194,200`.
- Verdict: matches. Note (not drift): the ctl handler toggles the switch first; the OS permission is enforced when capture starts, so a granted-then-revoked permission stops the picture rather than the toggle.

## 3. File bytes (plain server token) — MATCH

- Doc: plain `fxPlain` only when both computers turned encryption off (Android on LAN always allows); on the plain server, anything but that session's plain token, including the fx token, is HTTP 403 before the body.
- Checker: `shared/fx2-engine.js:244` (`(plain ? this.plainTokens : this.tokens).some((t) => same(req.headers[HEADER], t))` else `fail(403)`).
- Call site: `shared/fx2-engine.js:239` (`_request`), reached from the plain server at `shared/fx2-engine.js:222`. Plain is offered only when `ctx.fxPlainWanted && this.plainOn && this.plainPort > 0` (`shared/fastfile.js:205`); Android always allows (`android/.../Link.kt:366`).
- Verdict: matches, including the separate plain token list.

## 4. Clipboard text — MATCH

- Doc: send only when `P.clipAllowed` (UTF-8 cap); password-manager private items dropped before send; over cap or skipped app: not sent and not kept in Recent.
- Checker: `shared/protocol.js:702` (`P.clipAllowed`); `mac/clipboard.js:350` (byte cap + `clipAllowed`); `mac/clipboard.js:330,345-348` (concealed item skip, default on at `mac/store.js:91`); `mac/clipboard.js:395-399` (`_refused` uses `isSkippedApp`).
- Call site: `mac/clipboard.js:272` send path; receive gate `mac/clipboard.js:214` (`c.enabled && c.receive && P.clipAllowed`); queue `shared/clipqueue.js:23,54`.
- Verdict: matches. `_refused` returns before both send and the Recent row, as the doc says.

## Summary

| Row | Verdict |
|---|---|
| URL-scheme gate | MATCH |
| Screen sharing | MATCH |
| File bytes | MATCH |
| Clipboard text | MATCH |

No drift found in these four rows. Recommend only: keep the screen row's wording as is, or state explicitly that the OS permission is checked at capture start, so a reader does not expect the toggle itself to be refused.
