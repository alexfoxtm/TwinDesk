---
name: twindesk-design
description: "Use for any change a person can see in TwinDesk: CSS, HTML, page builders (ui-*.js, web/app.js), Compose or Android TV layouts, spacing, alignment, type, radius, colour, control sizes, window sizes, a new page, card, dialog or toolbar. Applies DESIGN.md: one design system per screen, tokens, then a rendered check with screenshots."
---

# TwinDesk design

DESIGN.md at the repository root holds the rules and the values. This is how to apply them.

1. **Read [DESIGN.md](../../../DESIGN.md) in full.** Do it before the first edit, every session.
2. **Name the surface and its system** (section 1): Mac windows follow Apple's HIG, the Android phone app and TwinDesk Web follow Material 3, and Android TV follows Google's TV guide. A file under `shared/` with a stylesheet or a `ui-*.js` page belongs to the Mac. The Mac has two windows, `mac/` and `mac/mesh/`, with their own copies of most styles: change both.
3. **Save the screen as it is now**, so you can compare:
   `node mac/dev/ui-visual-check.js --out <folder outside the repo>/before --only mac,mesh --pages files`
   Surfaces are `mac`, `mesh`, `settings` and `web`; `--pages all` draws every page.
4. **Make the change with tokens.** Find the existing component first and reuse it. Take each value from sections 2 and 3 by its job. For an old value next to your change use the table in section 7. An exception must be one of section 6, with its `/* optical: … */` reason.
5. **Keep the behaviour.** A design change does not add, remove or move a feature, a setting or a string. Leave Glass, the accent swatches, the app font and the intro cards as they are (#293).
6. **Render again and look at the pictures.** The command's report covers overflow and cut controls. Check the rest yourself, at the normal and the minimum size, light and dark:
   - Alignment: one leading edge for the page and one in each card. Titles, rows, notes and dividers sit on them.
   - Spacing: the same gap for the same pattern, and less space inside a group than around it.
   - Hierarchy: one title and one prominent button. The most important thing is first.
   - Small window: nothing cut, covered or squeezed into a narrow column. For the Mac repeat with `--lang de`, and with `--peer android` for what is there only beside a phone.
   - Dark: text, dividers and focus rings are still visible.
7. **Fix what you see and render again** until a look finds nothing.
8. **Run the tests**: `node shared/test/design-tokens.js` (after a clean-up add `--update`, and never raise the baseline by hand), then the tests that name the files you changed: `rg -l <file name> shared/test mac/test mac/mesh/test`.

The visual check does not cover the Android apps, iOS, the screen viewer or the small Mac windows (HUD, File Shelf, phone window). For Compose run the matching Robolectric test and look at the screen on an emulator in compact and expanded width, light and dark, and at the largest font size. For TV use a 960×540 dp screen and move through it with the D-pad.

In your report give the paths of the before and after pictures, say what you looked at, and say what you did not check.
