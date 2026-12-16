# Receipt: viewer hold keeps the right button down (right-drag)

- Branch: `t3-longpress-drag` (from `eef91d92`)
- Head: `2bdd7150`
- Test: `node shared/test/viewer-hold-drag.js` → **exit 0**
- Viewer suites also run, each exit 0: `viewer-viewport`, `viewer-zoom-detail`,
  `viewer-key-mods-parity`, `viewer-metrics`, `viewer-pointer`, `viewer-capture-unavailable`,
  `viewer-lock-revocation`, `viewer-es2019`, `trackpad-cue`.
- Mutant: putting the immediate right release back in the Direct hold timer → **exit 1**
  (`AssertionError: the hold presses right and does not release it`, actual
  `[in.mm, in.md:1, in.mu:1]`, expected `[in.mm, in.md:1]`). Restored → exit 0.

## What changed

`android/app/src/main/assets/web/viewer.js`

- The 550 ms hold used to send a right press and release at once. A slide after
  it then sent pointer moves with no button down (no drag after a pause), and the
  right button was never held, so a right-drag was impossible.
- The hold now sends only the right press. `releaseOne()` sends the matching
  release at the lift, or when the press ends some other way: a second finger,
  a cancel, a pen coming near, or an input reset. It is the same helper the
  existing left-drag release uses.
- A slide after the hold is now a right-drag: moves go while the right button
  stays down, and the lift releases it. A stationary hold and lift is still the
  right click. A tap is still a left click at the lift, and a drag before the
  hold is still a left drag.
- Touchpad: the hold presses right and keeps it (the slide moves the pointer
  with it down) instead of clicking at once; while zoomed, hold-then-slide still
  left-drags and hold-then-lift still right-clicks.

## docs/tests.md row

| Viewer hold then drag | A hold keeps the right button down: a slide after it right-drags and a lift right-clicks | Direct: a tap is still a left click at the lift, and a drag before the hold is still a left drag. Held past 550 ms, the right button goes down and is not released; a slide then sends moves while it stays down and one release at the lift; a stationary hold and lift right-clicks with no left click. A second finger or a cancelled touch after the hold releases it. Touchpad: a tap is still a left click, the hold presses right without releasing, and a slide moves the pointer with it down | `android/app/src/main/assets/web/viewer.js` · `shared/test/viewer-hold-drag.js` | unit (node, faked pointer events) | new |

## Notes

- No push, no device, no build.
- A full `shared/test/*.js` sweep has unrelated pre-existing failures in this
  checkout (missing Mac modules such as `mac/embedded-media.js`, and
  `.node-version` pins Node 22 while this shell runs 26). No viewer suite fails.
