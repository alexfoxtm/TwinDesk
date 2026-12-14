# Upstream port intake (round 1/3, read-only)

No fetch, pull or push. Heads, tags and `refs/pull` read with `git ls-remote` on both
upstreams. `git ls-remote` carries no PR titles or file lists, so those came from
read-only `gh pr list` / `gh pr view`; nothing on a remote was changed.
Baselines: the last ported TwinDesk batch, which ended at `178adf41` (UPSTREAMS.md,
December 13, 2026), and the last recorded DuoDesk port, `v2.5.0` (`00850e78`).

## New tags

| Upstream | Tags on the remote now | New since the baseline |
| --- | --- | --- |
| InukaAsith/TwinDesk | newest is `v3.3.4` (`d3843549`) | None. `v3.3.4` is an ancestor of the already-ported `178adf41`; no tag is newer. |
| 0xCodez/DuoDesk | `v2.5.0-beta.2` (`f0d5edcb`), `v2.5.0-beta.3` (`b65997a0`), `v2.5.0` (`00850e78`) | None to port. The two betas are the Oct 30–31 pre-release line, superseded by the ported Nov 5 `v2.5.0` (beta.3 → v2.5.0 is 826 files). |

## Open pull requests whose titles touch fixes or features

TwinDesk (8 open):

| PR and SHA | Title | Area | Port candidate |
| --- | --- | --- | --- |
| [#505](https://github.com/InukaAsith/TwinDesk/pull/505) `619e40f7`, @icariantk | Linux, KDE Wayland: texts and pictures from other computers reach the clipboard | Linux host clipboard (`linux/*clip.js`) | NO — Linux host retired |
| [#504](https://github.com/InukaAsith/TwinDesk/pull/504) `ef63bd5e`, @icariantk | Plugins, step 4: the Agent makes plugins and shares them through the mesh; plugins' own HTML pages | Plugin system | YES only with #497 |
| [#503](https://github.com/InukaAsith/TwinDesk/pull/503) `a1d655d0`, @tlq5l | Linux: Setup and the log say Fix again when an older Fix's helper is left (#499) | Linux host input | NO — Linux host retired |
| [#500](https://github.com/InukaAsith/TwinDesk/pull/500) `d3904ee5`, @icariantk | Login & UAC is there whatever device is in session (fixes #466) | Full KVM page, Windows UAC | NO — Windows/Linux host |
| [#498](https://github.com/InukaAsith/TwinDesk/pull/498) `d5c5960b`, @icariantk | Plugins, step 3: keyboard shortcuts for TwinDesk's actions, with the device each goes to (#430, on top of #497) | Plugin system, KVM shortcuts | YES only with #497 |
| [#497](https://github.com/InukaAsith/TwinDesk/pull/497) `46863c3b`, @icariantk | Plugins, step 1: the plugin system, plugins added by hand, and three new features as plugins | Plugin architecture | YES — one decision for the chain |
| [#493](https://github.com/InukaAsith/TwinDesk/pull/493) `3c7b3350`, @icariantk | Plugins, step 2: the existing features move into plugins (on top of #497) | Plugin architecture | YES only with #497 |
| [#468](https://github.com/InukaAsith/TwinDesk/pull/468) `df9a5b42`, @itskalpesh | Improve Android launcher input and phone-view behavior | Android input | NO — already ported (December 10 row) |

DuoDesk (3 open):

| PR and SHA | Title | Area | Port candidate |
| --- | --- | --- | --- |
| [#17](https://github.com/0xCodez/DuoDesk/pull/17) `3f09a6f3`, @victorwoo | fix(mac): don't request a 'large' file icon on macOS (main process crash) | Mac file icons | NO — the fork's `mac/activity.js` uses NSWorkspace via JXA and never calls `getFileIcon` |
| [#15](https://github.com/0xCodez/DuoDesk/pull/15) `a083de73`, @yosef-chai | Hebrew interface, with a language choice in General | Android i18n | NO — the fork already ships Hebrew and RTL |
| [#13](https://github.com/0xCodez/DuoDesk/pull/13) `72465eb6`, @WollyDev24 | fix(kvm): expose Peer.authed so kvm.connected works on Linux and Windows | `linux/peer.js`, `windows/peer.js` | NO — Windows/Linux hosts retired |

## Top port candidates

1. **The plugin chain (#497 base; #493, #498, #504 stacked).** One decision, not four:
   it is a 100+ file restructure, still unmerged, so port only if the owner wants it.
2. Nothing else. Every other open PR is on a retired Windows/Linux host, already
   ported, already in the fork, or not applicable.
