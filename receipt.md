# Mac host: in.kd mods

Branch: `t3/0f0da6fd`. Base: `81a70dae`.

Follow-up to the port of upstream `9683e3cf` (`c7d886b4`), which made Android and iOS viewers send the modifiers held where keys are typed (`in.kd mods`: 1 Shift, 2 Control, 4 Option, 8 Command) but left the Mac receiving half unread (upstream's was Windows/Linux only). This is a fork feature, not an upstream port; `UPSTREAMS.md` is untouched.

## What changed

- `mac/input.js`: an `in.kd` with a non-negative integer `mods` carries them to the helper as `ev.mods`, masked to the four standard bits and translated through the same Ctrl/Cmd swap as `ev.code` (viewer Control is Mac Command, and the reverse). `in.ku` is unchanged, and a missing or junk `mods` adds nothing, so older viewers behave exactly as before.
- `mac-helper/Sources/macshare-helper/ModSettle.swift` (new): the pure decision. A held modifier code whose bit is absent from `mods`, and whose modifier kind is not physically held here, is released; Shift/Control/Option/Command and left/right are ordered.
- `mac-helper/Sources/macshare-helper/Inject.swift`: `Input` passes `mods` on `in.kd`; `key(_:down:mods:)` settles before a non-modifier key-down (not on modifier keys, Fn or Caps Lock, whose own down/up handles them). `settleMods` reads only `heldMods` (modifiers this Mac pressed for the current input; another device's input clears them through `releaseAll`) and posts the same `key(code, down: false)` a real in.ku takes. It skips a modifier kind the person here physically holds, read from `.hidSystemState` (injected events come from a `.privateState` source, so that state is hardware only, as `Capture.syncPhysicalKeys` already relies on).
- `shared/inputlane.js`: no change; it carries the event JSON as it is.

## Tests

| Command | Result |
| --- | --- |
| `node mac/test/input-mods.js` | `mac mods input ok` |
| `node mac/test/input-pen.js` | `mac pen input ok` |
| `swiftc -o /tmp/mod-settle Sources/macshare-helper/ModSettle.swift test/mod-settle.swift && /tmp/mod-settle` (from `mac-helper/`) | `mod settle: ok` |
| `swiftc -typecheck ... Sources/macshare-helper/*.swift` (the helper's frameworks and include paths, under the compile slot) | exit 0 |

`mac/mesh/test/streams.test.js`, `mac/mesh/test/kvm-portal-return.test.js` and `mac/test/embedded-tailnet.test.js` could not run here: this checkout has no `node_modules`, so `ws` is missing (they fail at require, before any test). `mac/input.js` keeps their messages unchanged when `mods` is absent.

## docs/tests.md row (paste, not applied)

| Mac in.kd mods | A modifier the viewer says is not down is let go on the Mac only when the Mac pressed it for that input and the person here does not physically hold it | An `in.kd` with `mods` reaches the helper with only the four standard bits, after the Ctrl/Cmd swap (viewer Control is Command, Command is Control; Shift and Option stay); a key-down that still includes a held Shift keeps it, one that omits it lets it go; a key-up is exactly as before whatever `mods` it carries; a missing, negative, fractional or non-numeric `mods` adds nothing; the decision releases held left/right codes of the missing kinds in Shift, Control, Option, Command order and never a kind held physically here; nothing held releases nothing | `mac/input.js` · `mac-helper/Sources/macshare-helper/Inject.swift` · `mac-helper/Sources/macshare-helper/ModSettle.swift` · `mac/test/input-mods.js` · `mac-helper/test/mod-settle.swift` | unit (node, helper stubbed) · unit (swiftc) | existing |

## Unresolved

- The end-to-end path (a real viewer's stuck Shift reaching a real helper) was not run on a device; the decision and the forwarding are unit-tested separately, and the helper was only typechecked, not built or installed.
