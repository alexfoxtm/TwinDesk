# TwinDesk

TwinDesk connects one person's own devices: macOS, iPhone, iPad, Android phones and foldables, Android TV, and Web. Once two devices are paired, they can share pointer and keyboard, screens, files, clipboard, notifications, and phone apps.

This repository is alexfoxtm's fork (`github.com/alexfoxtm/TwinDesk`, GPL-3.0). It has two upstreams, InukaAsith/TwinDesk and 0xCodez/DuoDesk. The fork has its own device identities, an embedded network, and Apple device support. Windows and Linux hosts were retired on 2026-12-11. The adopted upstream commits are listed in `UPSTREAMS.md`.

## Code

| Path | What |
|---|---|
| `mac/`, `mac-helper/`, `native/tdfast` | Mac app in Electron, with Swift, Objective-C, and Rust helpers |
| `ios/` | iPhone and iPad app |
| `android/`, `android-tv/` | Android phone and TV apps |
| `web/` | TwinDesk Web, served by the computer |
| `shared/` | Protocol, UI, and logic used on every desktop |
| `network/` | TwinDesk Network, embedded Tailscale in Go |
| `tools/build/` | Local check, local build, and release scripts |

## How it works

- **Direct mode** is the default: one session with one other device. Multi-device code is not loaded.
- **Multi-device (Mesh)** is one switch, read at start from `multi.json`. It restarts the Mac app into `mac/mesh/main.js`, which keeps several devices connected.
- **TwinDesk Network** reaches a paired device away from the local network, through the owner's Tailscale account.
- **Pairing** is confirmed by a person on each device. A paired device gets the features both sides switched on and the system allowed. An unpaired device can only start pairing. Forget makes a device's token stop matching.
- **Links.** The Mac app handles `alexfoxtm-twindesk://`. Pairing QR codes use `twindesk://pair`.
- **Build number.** `ios/ForkBuild.xcconfig` holds it for macOS and iOS. Android adds 100000 for `versionCode`.

## Commands

| Task | Command |
|---|---|
| Run a test | Search `docs/tests.md` with `rg` for the area; do not read the whole file |
| Check one commit | `tools/build/local-check.py --worktree PATH --sha COMMIT` |
| Build without installing | `tools/build/local-build.sh (mac\|mac-only\|android\|tv\|ios) COMMIT` |
| Build and install on the Mac and a phone | `mac/fork-install.sh --device SERIAL` |

## Docs

| Topic | File |
|---|---|
| Architecture, and an index of the other docs | `docs/architecture.md` |
| Tests and what each one covers | `docs/tests.md` |
| Design rules and tokens; read before any UI change | `DESIGN.md` · `.agents/skills/twindesk-design/SKILL.md` |
| Pairing, permissions, and URL schemes | `docs/permissions.md` |
| Messages, versions, and capabilities | `docs/protocol.md` · `docs/capabilities.md` |
| Multi-device | `docs/multi-device.md` · `docs/mesh.md` · `docs/mesh-graph.md` |
| Screen sharing across devices | `docs/screen-mesh.md` |
| Files, Drive, and LocalSend | `docs/drive.md` · `docs/localsend.md` |
| Network and relay | `network/README.md` · `docs/relay.md` |
| ReZume | `docs/rezume.md` |
| Android phone to phone | `docs/android-peer.md` |
| Text and translations | `docs/i18n.md` · `TRANSLATIONS.md` |
| Debugging, Local API, and peer logs | `docs/debug.md` · `docs/local-api.md` · `docs/peer-logs.md` |
| Mac signing identity at startup | `docs/mac-identity-startup.md` |
| Code areas and lessons | `docs/AREAS.md` · `docs/LESSONS.md` |
| Releases and changes | `docs/RELEASES.md` · `CHANGELOG.md` |
| User guide, security, and privacy | `docs/guide/` · `SECURITY.md` · `PRIVACY.md` |

## Working rules

- **Scoped reviews:** Keep every review role-based and scoped to the specific bug or invariant. Block only on real correctness, crash, security, or data-loss bugs; drop non-blocking nits and do not inflate small diffs for style.
- **Stop stuck loops early:** If a fix hits more than 2 review/fix cycles or balloons the diff, discard the branch and start fresh with a minimal fix.
- **Right-sized gates:** Reserve heavy security reviews for auth, pairing, billing, migrations, and data-deletion paths; move verified low-risk wins through fast.
- **Minimalism & hygiene:** Prefer simple code over unnecessary wrappers, dead shims, impossible-case handlers, or tautological tests; on cleanup passes run an adversarial check proving something is unused before deleting it. Skip items touched in the last 7 days when closing stale issues/PRs and summarize before bulk closes. Keep checks and tool calls fast and parallelized.
