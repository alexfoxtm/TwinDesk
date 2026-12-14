# Upstream port intake (round 1/3, read-only)

No fetch, pull or push. Heads read with `git ls-remote`; dates, subjects and file
stats from objects already in the local clone. Baselines: the last ported TwinDesk
batch, which ended at `178adf41` (UPSTREAMS.md, December 13, 2026), and the last
recorded DuoDesk port, `DuoDesk v2.5.0` (`00850e7810a2279273d7cf768721d6ae0e521bdc`).

| Upstream | Remote head (`refs/heads/main`) | New commits |
| --- | --- | --- |
| InukaAsith/TwinDesk | `178adf4190e2e6fcb4da6e4e6e8835c9efb0b17f` | 0 |
| 0xCodez/DuoDesk | `50125ca0c4f73ab3253e739dd8a6ec9cf1a8444b` | 2 |

## TwinDesk (InukaAsith)

None. The remote `main` and `HEAD` are still `178adf41`, the head of the last
ported batch, so `178adf41..upstream/main` is empty.

## DuoDesk (0xCodez)

| SHA | Date | Subject | Area | Port candidate | Why |
| --- | --- | --- | --- | --- | --- |
| `53d0b5a04edb00a7dd009fd42e07e4c444a69ef0` | 2026-10-31 | Stop Vercel from deploying the repository root on every push | Site deploy config (`vercel.json`) | NO | Deploy configuration only; no app feature or fix. |
| `50125ca0c4f73ab3253e739dd8a6ec9cf1a8444b` | 2026-10-31 | README: screenshots of the real DuoDesk app | README and `.github/assets` images | NO | Documentation and screenshots only. |

## Top port candidates

None this round. Both upstreams are at the state already recorded; recheck after
either `main` moves.
