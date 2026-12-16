# SubQ writer triage, round 1/3: Grok review residue

Audit only. Worktree `~/orca/tmp/t3-residue`, branch `t3-residue`, base `af6eaabd`.
Nothing fixed, nothing pushed. Each item was checked against the code at that commit;
`about-fork-link` and `updater-precedence` both exit 0 here.

## 1. W-review: rule cell looser than `releaseMismatch`

**DOC tweak.**

`docs/tests.md` row "Mac updater precedence" says an install needs the release tag's
"marketing version to match exactly and its build to be no higher than the staged bundle".
`releaseMismatch` (`shared/selfupdate.js:476`) is stricter: when the tag names a build, the
bundle's build must be canonical (1..9999, no leading zero) and **exactly equal** to the
tag's build. A staged bundle at 174 against tag 173 is refused with `has build 174, not 173`,
which "no higher than the staged bundle" would allow. Fix the rule cell to say "its build to
equal the tag's build exactly, canonically spelled". The same loose wording is in the header
comment of `shared/test/updater-precedence.js`.

## 2. F-review: the `:400` string only when `!comparable && manual`

**ACCEPT, no doc falsehood.**

`shared/updates.js:400` sets `Couldn't verify the installed and release build numbers` only
when `strictMacFork && !comparable && manual`. No tracked doc repeats that string or promises
it on an automatic check; the only occurrence in the tree is that code line. `docs/tests.md`
row "Self-update download" ("the manual release page remains") matches the manual path, and
the "Mac updater precedence" row does not mention the message. Nothing to correct.

## 3. handset review: no separate licence mutant

**FIX lane (small).**

`mac/test/about-fork-link.js` pins the handset source text and About link with mutants, but
the credited licence exception is only allowed by the `githubUrls` allowlist, never asserted.
Unlike the iOS section, which asserts `iosLicence` positively, the handset check still passes
if the licence row disappears. Add a positive handset licence assertion (or the separate
licence mutant) so the credited exception is pinned.

## 4. TV review: mutants don't re-run `urls()`

**ACCEPT.**

The TV About is an inert fact with no browser route. The check asserts the fork fact, no
upstream string in that block, and no `Intent`/`startActivity`/`Uri.parse`/browser call, and a
mutant proves each of those fails. `githubUrls(tvAbout)` on that block is empty, so a URL
mutant would add no coverage, and any upstream URL added there is already caught by the
upstream assertions.

## 5. B-review: checklist MobileDevice path wrong

**ACCEPT, no doc fix.**

No tracked doc names a provisioning-profile path: the only occurrences are
`mac/ios-developer-sign.js:252` (`Library/MobileDevice/Provisioning Profiles`) and
`mac/ios-provision-profiles.js:34` (`Library/Developer/Xcode/UserData/Provisioning Profiles`).
The signer searches both directories, so a checklist that names only one is incomplete, not
false, and there is no document in this tree to correct.
