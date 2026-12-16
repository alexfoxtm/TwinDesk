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

# Receipt: Photos viewer menu Remove arms the toolbar confirmation

- Branch: `t3/fix-menu-remove-confirmation`, fast-forwarded from `94eb6cd1` to `ae60c2cb`.
- Base: `ae60c2cb`; the code diff below is on top of it.

## Why

The context menu's Remove item set `confirmBig = true` and then clicked the toolbar's
`bigRemove`. That handler passes `confirmBig` to `confirmDeletion(ids, armed)`, which
expects the armed state object `{ phone, trash, ids }`. A boolean is not that object:
`samePhone(phone, true.phone)` is false, so the call returned `null`, the toolbar showed no
confirmation, and the menu item silently did nothing. If the button had already been armed,
the same click would instead have run the removal, skipping an explicit confirmation.

## What changed

`shared/ui-media.js`:

- The menu item now only arms: it calls `bigRemove.click()` when `confirmBig` is empty, and
  leaves an already armed button alone. The ordinary toolbar handler builds the armed state
  and paints the prompt; the toolbar button's next click is the confirmation.

`shared/test/ui-media.js`:

- `Photos viewer menu: Remove arms the toolbar confirmation and never removes on its own`
  (fails on the old code at the armed-label assertion: `Remove` instead of
  `Remove from the phone?`). It asserts no `media.delete` is sent by the menu, that the
  toolbar button shows the armed label and danger style, that a second menu use on an armed
  button sends nothing, and that the toolbar click then sends the one `media.delete`.

`docs/tests.md`: the Photos grid keyboard row now states the menu's Remove behavior.

## Exits

Node is the pinned `~/orca/tmp/node-22.24.0/bin/node` (v22.24.0) for every run.

| Check | Command | Exit |
|---|---|---|
| Fast-forward | `git merge --ff-only ae60c2cb` (branch at `94eb6cd1`) | `0` |
| Regression before the fix | `~/orca/tmp/node-22.24.0/bin/node --test shared/test/ui-media.js` | `1` (`33` pass, `1` fail) |
| ui-media after the fix | `~/orca/tmp/node-22.24.0/bin/node --test shared/test/ui-media.js` | `0` (`34` pass, `0` fail) |
| Syntax, page | `~/orca/tmp/node-22.24.0/bin/node --check shared/ui-media.js` | `0` |
| Syntax, test | `~/orca/tmp/node-22.24.0/bin/node --check shared/test/ui-media.js` | `0` |
| Whitespace | `git diff --check` | `0` |

## Limits

- The regression is a synthetic DOM in a `vm`, not real browser focus or a real phone.
- No real data, phone, provider, device, screen, input or contact was used. No signing,
  stash, push, delegation, network or heavy build was used.
- No per-worktree install was needed; nothing was built, so there is no build output or
  DerivedData to remove.
