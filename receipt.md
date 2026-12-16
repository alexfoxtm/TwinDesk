# Receipt: Photos viewer context menu from the keyboard

- Branch: `t3/photos-viewer-keyboard-context` (from fork main `472ab989`)
- Code head: `a29a213c492e2190f7bfd5e45f8c6a8ade369f82`
- This receipt commit is on top; the code diff vs `472ab989` is three files.

## Why

The Photos viewer's context menu was only reachable by a pointer right click on the
viewer stage. Shift+F10 and the Menu key from Close, or any other control in the viewer's
bar, did nothing: the stage is not an ancestor of the bar, and the menu was built only by
the stage's `contextmenu` listener. A keyboard context menu also has no pointer position
(0,0), so anchoring the menu and its Zoom in there would zoom the picture into a corner
instead of its center. Dismissing the menu dropped the keyboard to the page body.

## What changed (code commit `a29a213c`)

`shared/ui-media.js` (+71/−16):

- One `openMenu(clientX, clientY)` for both routes. The stage's `contextmenu` listener
  keeps the pointer path; Shift+F10 and the Menu key call it from the existing keydown
  handler, so they work from Close or any control.
- `menuPoint` uses the pointer when it is real, else the picture's center (the stage's
  center when the picture has no layout). The same point feeds Zoom in.
- `closeMenu(giveBack)` returns the keyboard to the control the menu took it from on
  Escape or an item, falling back to Close or the first available viewer control. It does
  not when the viewer is closing, the window blurs, or a newer modal owns the keyboard.
- The first enabled item is focused with `Array.from(...).find` instead of a `:not()`
  selector, which the synthetic DOM cannot match.

`shared/test/ui-media.js` (+100):

- `Photos viewer keyboard: Shift+F10 and the Menu key open the context menu at the
  picture center, and a pointer click keeps its own anchor` (fails on the old code at the
  first keydown: `defaultPrevented` is false).
- `Photos viewer keyboard: blur, a newer modal, or a closing viewer dismisses the context
  menu without pulling the keyboard` (fails on the old code: no menu opens).
- The synthetic element's `click()` runs its `onclick` only when not disabled, so a menu
  item is exercised the way a browser button click runs it.

`docs/tests.md`: the Photos grid keyboard row now states the keyboard invocation, the two
anchors, the centered keyboard zoom, the pointer-pinned zoom, and the focus hand-back.

## Exits

Node is the pinned `~/orca/tmp/node-22.24.0/bin/node` (v22.24.0) for every run.

| Check | Command | Exit |
|---|---|---|
| Fast-forward | `git merge --ff-only 472ab989` | `0` |
| Regression before the fix | `~/orca/tmp/node-22.24.0/bin/node shared/test/ui-media.js` | `1` (`31` pass, `2` fail) |
| ui-media after the fix | `~/orca/tmp/node-22.24.0/bin/node shared/test/ui-media.js` | `0` (`33` pass, `0` fail) |
| photo-move | `~/orca/tmp/node-22.24.0/bin/node shared/test/photo-move.js` | `0` (`3` pass, `0` fail) |
| Mac photo tests | `~/orca/tmp/node-22.24.0/bin/node --test mac/test/photo-move.test.js mac/test/photo-save-as.test.js` | `0` (`26` pass, `0` fail) |
| Photos viewer browser fixture | headless Chrome `--dump-dom` of `shared/test/photos-viewer-focus.html` | Chrome `0`; `#summary` `PASS` (`3` passed, `0` failed) |
| Photos day picker browser fixture | headless Chrome `--dump-dom` of `shared/test/photos-day-picker.html` | Chrome `0`; `#summary` `PASS` (`7` passed, `0` failed) |
| Syntax, page | `~/orca/tmp/node-22.24.0/bin/node --check shared/ui-media.js` | `0` |
| Syntax, test | `~/orca/tmp/node-22.24.0/bin/node --check shared/test/ui-media.js` | `0` |
| Whitespace | `git diff --check 472ab989..HEAD` | `0` |

## Limits

- The node fixture is a synthetic DOM in a `vm`, not real browser focus. The two browser
  fixtures are real Chrome DOM, but they are optional and not in the hosted gate. Chrome's
  own exit is `0` even on a failing fixture, so the `#summary` line is the verdict.
- The keyboard menu's focus, anchor and zoom are asserted on synthetic items and one
  picture. No phone, provider, device, screen or input was used.
- No real data, contacts, signing, stash, push, delegation, network or heavy build was
  used. `mac/node_modules` is shared from the main checkout, so there was no per-worktree
  install.
- The Chrome profiles, DOM dumps and test logs live under `~/orca/tmp` and are deleted;
  this receipt is the only evidence kept.

---

# Delta receipt: menu keyboard walk and owner fence (Astra HOLD)

- Branch: `t3/media-menu-keyboard-fix`, fast-forwarded to `ae60c2cb`
- Code head: `902a0a35` (this receipt commit is on top; the delta vs `ae60c2cb` is four files)
- The earlier receipt above is unchanged.

## Why

The Astra review held `a29a213c`: with the context menu open, ArrowDown, ArrowUp, Home and
End reached nothing, so Save was not reachable from the keyboard. The menu also outlived
the picture it was built for: removing A switched the viewer to B and the menu's Save
then saved B through the bar's one reused button. A detached item could still act.

## What changed (code commit `902a0a35`)

`shared/ui-media.js` (+36/−6):

- `view(it)` closes the menu first when the shown picture changes (`closeMenu(!!it)`): a
  replacement gives the keyboard back to the viewer, a close leaves it to the close order.
- The item callback is fenced to its menu element and its owner picture: once the menu is
  detached or the picture replaced, the item returns without acting.
- ArrowDown and ArrowUp walk the enabled menu items in order and wrap; Home and End jump to
  the first and last. Enter and Space are not handled, so the focused button activates
  natively. Tab keeps its old path (dismiss the menu, trap in the viewer).

`shared/test/ui-media.js` (+79): two regressions that fail on `ae60c2cb`.
`shared/test/photos-viewer-focus.html`: a real-DOM check that removing the menu's picture
closes the menu, keeps the keyboard in the viewer, and leaves the detached Save inert.
`docs/tests.md`: the Photos grid keyboard row states the new rules.

## Exits

Node is the pinned `~/orca/tmp/node-22.24.0/bin/node` (v22.24.0) for every run.

| Check | Command | Exit |
|---|---|---|
| Fast-forward | `git merge --ff-only ae60c2cb` | `0` |
| Regression before the fix | `~/orca/tmp/node-22.24.0/bin/node shared/test/ui-media.js` | `1` (`33` pass, `2` fail) |
| ui-media after the fix | `~/orca/tmp/node-22.24.0/bin/node shared/test/ui-media.js` | `0` (`35` pass, `0` fail) |
| photo-move | `~/orca/tmp/node-22.24.0/bin/node shared/test/photo-move.js` | `0` |
| Viewer tests | `~/orca/tmp/node-22.24.0/bin/node shared/test/{viewer-key-mods-parity,viewer-hold-drag,viewer-viewport}.js` | `0` each |
| Mac photo tests | `~/orca/tmp/node-22.24.0/bin/node --test mac/test/photo-move.test.js mac/test/photo-save-as.test.js` | `0` (`26` pass, `0` fail) |
| Photos viewer browser fixture | headless Chrome `--dump-dom` of `shared/test/photos-viewer-focus.html` | Chrome `0`; `#summary` `PASS` (`4` passed, `0` failed) |
| Syntax, page | `~/orca/tmp/node-22.24.0/bin/node --check shared/ui-media.js` | `0` |
| Syntax, test | `~/orca/tmp/node-22.24.0/bin/node --check shared/test/ui-media.js` | `0` |
| Whitespace | `git diff --check` | `0` |

## Limits

- The node fixture is a synthetic DOM; native Enter/Space activation is asserted by its
  not being swallowed and by clicking the focused item, as a browser button does. The
  optional Chrome fixture covers the real-DOM focus of owner replacement.
- No real data, contacts, device, screen or input, signing, stash, push, delegation,
  network or heavy build was used. `mac/node_modules` is shared from the main checkout.
- Scratch, Chrome profile and DOM dumps live under `~/orca/tmp` and are deleted; this
  receipt is the only evidence kept.
