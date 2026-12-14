# Lane receipt: Web download card, About and updater fallback name the fork

- Worktree: `~/orca/tmp/t3-web-fork-links`
- Branch: `t3-web-fork-links`
- Base: `local/release-168-integrated` at `c29b69c9`
- Head: this commit (one commit on the base)
- Lane: Web writer fix, round 1/3, likely High

## Bug

TwinDesk Web's download card and About page handed out upstream
(`InukaAsith/TwinDesk`) links and binaries: the IPA lookup, the macOS DMG /
Intel DMG / Android APK rows, the Android app offer, the Source code and
Report a problem rows, and the updater modal's fallback.

## URLs changed

| Place | Before | After |
|---|---|---|
| Download card base | `https://github.com/InukaAsith/TwinDesk/releases` | `https://github.com/alexfoxtm/TwinDesk/releases` |
| IPA lookup (`latestIpa`) | `https://api.github.com/repos/InukaAsith/TwinDesk/releases?per_page=15` | `https://api.github.com/repos/alexfoxtm/TwinDesk/releases?per_page=15` |
| Android app offer | `https://github.com/InukaAsith/TwinDesk/releases/latest` | `https://github.com/alexfoxtm/TwinDesk/releases/latest` |
| About Source code | `github.com/InukaAsith/TwinDesk` | `github.com/alexfoxtm/TwinDesk` |
| About Report a problem | `https://github.com/InukaAsith/TwinDesk/issues` | `https://github.com/alexfoxtm/TwinDesk/issues` |
| Updater modal fallback | `https://github.com/InukaAsith/TwinDesk/releases` | `https://github.com/alexfoxtm/TwinDesk/releases` |

The download card's platform rows now open the fork's releases page instead
of building asset URLs: the fork publishes source releases under tags with a
build number (`v3.3.4-168`) that this page does not know (it has only the
marketing version), so `releases/download/v3.3.4/...` would be a dead link.
This is the Mac/TV About convention, a releases row rather than guessed
assets. The IPA row still asks the API for the newest release with an IPA,
now only the fork's; an IPA cached before this change is not reused.

Kept upstream on purpose, as on the Mac, iOS and handset About: the credited
portfolio (`inukaasith.vercel.app`) and the upstream licence
(`.../blob/main/LICENSE`).

## iOS check (lane Y)

Lane Y (`t3-ios-about-fork`, `2362f144`) already fixed everything actionable
in `ios/TwinDesk/UI/Pages.swift`: the `github`, `releases` and `issues`
constants (963-965) and the Source code hint text (983). What remains at
966 and 1032-1033 is the credited upstream licence, deliberately kept by
the Mac/TV convention, and the All releases hint copy (986-987,
"TwinDesk for macOS, Windows and Linux") that is not a URL. Nothing was
changed here, so the two lanes do not fight over the same file.

## Fixture

New `shared/test/web-fork-links.js`, run with `node shared/test/web-fork-links.js`
(it joins the hosted `shared/test/*.js` loop). It pins the IPA lookup, the
cached IPA guard, the download card base, the Android app offer, the About
Source code text and link, the Report a problem link, the credited licence
and the updater fallback, scans every GitHub URL in the page, and proves an
upstream mutant of each route fails.

- Before the fix (changes stashed): exit 1.
- After: `web-fork-links: ok`, exit 0.
- `shared/test/web-send.js`, `shared/test/web-i18n.js` and
  `shared/test/page-scripts.js`: exit 0.
- `docs/tests.md`: new coverage row.

Observed, out of lane: `shared/web/webpush.js:24` still uses the upstream URL
as the VAPID subject (not a download or About link). No push, build, install,
device work or version bump was done.
