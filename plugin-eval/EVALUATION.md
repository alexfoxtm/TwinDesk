# Plugin chain evaluation (#497 base, #493/#498/#504)

Read-only evaluation against fork base `af6eaabd`. No merge, no push. Fetched heads live in
`refs/tmp/eval-pr497`, `refs/tmp/eval-pr493`, `refs/tmp/eval-pr498`, `refs/tmp/eval-pr504`.

## 1. What the chain is

All four heads descend from the same upstream base, `178adf41` (upstream main at the time), and share
merge-base `5d84c307` with the fork. The chain is not one line:

- `#497` (`51c0250f`, `46863c3b`): the plugin system itself. Two commits on `178adf41`.
- `#493` (`3c7b3350`): "keep step 1's screenshots". Its head is a merge of `#497` into the author's
  long-lived plugin branch, so the branch contains the whole icariantk plugin history. The commit's own
  diff is 4 screenshot files, 0 line changes.
- `#498` (`d5c5960b`): keyboard shortcuts, directly on `#497`.
- `#504` (`ef63bd5e` and 9 more): HTML plugin pages, Agent plugin upgrades, an example plugin, on `#497`.
- `#497` is an ancestor of `#493`, `#498` and `#504`; `#493` and `#504` are siblings of `#498`.

Author of every head: Ricardo Ortega Magaña (`icariantk@gmail.com`). GPL-3.0 headers are kept in the
new files.

## 2. What it adds

### API surface

A manifest (`twindesk-plugin.json`): `id`, `version`, `engines.api`/`engines.twindesk`, `platforms`,
`main`, `needs`/`wants`, `page`, `tools`, `settings`, `default`, `messages`, `helper`, `ui`, `pair`,
`places`, `schemes` (`shared/plugin-model.js`).

A `ctx` object handed to `activate(ctx)`: lifecycle, settings, page/state, peer messaging, timers,
`handle()` ops, plus capabilities: `peer`, `notify`, `open`, `files`, `clipboard`, `localApi`, `net`,
`exec`, `screen`, `input`, `windows`, `accessibility`, `power`, `messages`, `devices`, `network`,
`shell`, `deck`, `tray`, `helper`, `electron`, `hooks`, `app`, `appSettings`, `pairs` (`docs/plugins.md`).

New wire types: `plugin.hi` (which plugins are on, with versions and states) and a `plugin` envelope
(messages, questions, binary answers, remote tool calls). New permission types `perm.ask`/`perm.res`
(`shared/perm-asks.js`).

New Local API routes: `GET /v1/plugins`, `POST /v1/plugins/<id>/<op>` and
`POST /v1/plugins/<id>/tools/<op>`; the MCP server lists them as `<plugin>_<op>`
(`tools/twindesk-mcp/server.js`).

New UI: the Plugins page, per-plugin pages (cards, chat, and from `#504` a sandboxed HTML frame),
a pair bar under pages, device-bar moves, Deck extension (`shared/ui-plugins.js`, `shared/ui-pairbar.js`,
`shared/ui-plugin-moves.js`, `shared/deck-ext.js`).

### Loader

`shared/plugin-host.js` (1,344 lines) scans `shared/plugins/<id>/` (bundled) and
`<TwinDesk folder>/plugins/<id>/` (added by hand), validates each manifest, and runs
`require(<plugin main>)` **inside TwinDesk's own process**. `activate()` may be async; the host keeps
timers, handlers and peer ops and runs `dispose()`, `deactivate()` and `onStop()` on switch-off.
`Module._load` is hooked so a plugin's relative `require()` stays inside its own folder
(`homeAppFiles`), but bare requires (`child_process`, `fs`) still resolve. Two switches per plugin
(enabled / on) with state in `plugins.json`. `#504` adds a `tdplugin://` protocol and a sandboxed
iframe (`sandbox="allow-scripts allow-forms"`, opaque origin, CSP `connect-src 'none'`) for a plugin's
own HTML page (`shared/plugin-frame.js`).

### Permissions model

- Manifest `needs`/`wants`; each capability is checked against `SYSTEMS` (mac/win/linux run plugins;
  Android, iOS, TV and Web do not).
- `firstParty` capabilities (screen, input, windows, accessibility, power, messages, shell, helper,
  electron, hooks, app, settings, pairs) are refused to plugins added by hand, whatever they ask
  (`fit()` in `plugin-model.js`). `net` and `exec` are labelled `enforced: false`.
- Per-device grants for remote MCP/tool calls: a person allows a device for an hour or until switched
  off; Stop revokes all; `perm.ask` lets a device request `plugin.grant`/`plugin.on` and the person
  answers in a notification or Debug; rate limits, expiry and a declined cooldown apply.
- Per-pair status (`shared/plugin-pairs.js`): whether the plugin is on there, off, missing, error,
  offline, builtin or older, with a deterministic `fix` (`askThere`, `updateThere`, `wake`, …).
- `docs/plugins.md` states plainly: **"Not a sandbox yet."**

## 3. Size

| Part | Files | Lines |
|---|---|---|
| `#497` | 145 (82 added, 63 modified) | +23,561 / −169 |
| `#498` over `#497` | 26 | +726 / −20 |
| `#504` over `#497` | 61 | +3,458 / −77 |
| `#493` | 4 screenshots | 0 |
| Union of the three code PRs | 164 | ≈ +27,700 |

`#497` by category: translations 9,004; core plugin code 5,011 (36 files); tests 3,091; bundled
plugins 2,374; docs 1,924; native helpers 837; other shared integration 848; desktop app wiring 252;
tools/Nix/CLAUDE.md 220.

Largest new files: `plugin-host.js` 1,344, `plugin-model.js` 317, `plugin-input.js` 295,
`perm-asks.js` 206, `ui-plugins.js` 598, bundled `computer-use` 1,523 (manifest 792 + main 731),
`agent` 777.

Modified core files in `#497`: `shared/localapi.js`, `shared/meshdebug.js`, `shared/debuglocal.js`,
`shared/debug-start.js`, `shared/debug-settings.js`, `shared/notifpop.js`, `shared/ui-debug.js`,
`mac/main.js`, `mac/mesh/main.js`, all `windows/` and `linux/` mains, `tools/twindesk-mcp/server.js`,
nine language catalogs. `shared/consent.js`, `shared/protocol.js` and the pairing files are not touched.

## 4. Fork-shape conflicts

- **No workspace table:** no conflict. State is per device (`plugins.json`, `plugin-data/<id>/`), grants
  are per device and per plugin. Nothing adds a tenant or account.
- **Pairing and permission gating:** plugin traffic rides the already paired session/mesh, and the
  first-party capability gate is deterministic. But plugins get a parallel permission layer (plugin
  on/off, per-device tool grants, `perm.ask`) rather than a feature in `shared/consent.js`; the fork
  rule "a control gates on the same permission its action checks" needs an explicit mapping, and the
  chain does not update `docs/permissions.md`.
- **Deterministic cross-device rules:** the gates (manifest, `fit`, pair status, grants) are
  deterministic. The code that crosses the boundary is not: an added plugin is arbitrary third-party
  code, and `net`/`exec` are only declared. That is the one genuine tension with the fork's trust
  model, and the chain itself documents it.
- **Retired Windows/Linux hosts (UPSTREAMS rule 9):** `#497` changes `windows/` and `linux/` mains and
  adds Windows/Linux helper code (`windows-helper/src/Uia.cs`, `Ocr.cs`, `linux/atspi-agent.py`) and
  `flake.nix`. Those hunks are skipped; the shared code must be adapted to a Mac-only services layer.
- **Fork features:** the change is additive (169 deletions in `#497`, mostly edited lines). It does not
  touch the fork identity, the `alexfoxtm-twindesk://` scheme, the embedded network or Apple support.

## 5. Security surface

- An added plugin runs as arbitrary Node code in the Electron main process. The capability gate shapes
  `ctx`; it does not stop `require('child_process')`, `fs` or `net`. `docs/plugins.md` says so.
- First-party capabilities are powerful by design (screen, input, accessibility, shell as admin,
  helper, app internals). The bundled Agent plugin runs an AI agent that can install npm packages and
  expose MCP tools; computer-use drives the pointer, keyboard and screen.
- Remote tool calls are gated by a person's per-device grant, with revocation and rate limits. Grant
  state lives in `plugins.json`; secret settings are sealed through the OS keychain (`shared/seal.js`).
- `#504`'s HTML frame is the one clearly sandboxed part: opaque origin, no same-origin, no network,
  folder-scoped `tdplugin://` protocol, CSP. It is separable from the in-process plugin code.

## 6. Port as one unit?

No. ~27.7k lines over 164 files, spanning the core host, three bundled plugins, Mac/Windows/Linux app
wiring, native helper code in three languages, docs, skills and nine translations, plus an explicitly
unsandboxed execution model. One review cannot cover it, and UPSTREAMS rule 9 forces a platform split
anyway.

## 7. Verdict: SPLIT

Recommended units, in order:

1. **Core host, Mac services only.** `plugin-model.js`, `plugin-host.js` with the Mac/shared services,
   `plugin-pairs.js`, `plugin-gate.js`, `perm-asks.js`, `perm-pop.js`, `app-hooks.js`, `deck-ext.js`,
   `seal.js`, `zipstore.js`, the Plugins/pair-bar UI, `plugin.hi`/`plugin` handling in `mac/main.js`
   and `mac/mesh/main.js`, Local API and Debug integration, translations and the core tests. Keep
   plugins added by hand refused or off until a process sandbox exists; ship first-party only.
2. **Mac first-party capabilities and helper.** `plugin-input`, `plugin-screen`, `plugin-ocr`,
   `plugin-power`, `plugin-atspi`, `plugin-shell`, `plugin-helper`, plus `mac-helper` `Ax.swift` and
   `Ocr.swift` and the Mac service wiring. Review each capability against `docs/permissions.md`.
3. **Bundled plugins, one at a time.** `ping` first; then `computer-use`; `agent` last (it runs an LLM,
   installs packages and exposes MCP tools).
4. **UI extras, separately.** `#504`'s `plugin-frame.js` + `tdplugin://` + CSP (security-positive and
   self-contained), then Agent conversations/HTML chat and the example plugin; `#498`'s
   `plugin-shortcuts.js` as its own change.

Skip: `#493` (screenshots), Windows/Linux host hunks, `windows-helper` `Uia.cs`/`Ocr.cs`,
`linux/atspi-agent.py`, `flake.nix`. Update the fork's `docs/permissions.md` and `docs/capabilities.md`
as part of unit 1.

This is a recommendation only. Top risk: unsandboxed in-process third-party code, with the Agent and
computer-use plugins widening it.
