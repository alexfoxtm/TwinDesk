# zh-TW audit — documented ninth language (read-only, round 1/3)

Base: `local/release-168-integrated`. No code changed.

## Nine languages claimed

`docs/i18n.md` and `TRANSLATIONS.md` agree on nine languages on every app
(macOS, Android, iPhone/iPad, TwinDesk Web):
`en`, `zh-CN`, `zh-TW`, `ru`, `tr`, `pt-BR`, `de`, `es`, `he`.
Traditional Chinese uses Taiwan terminology; picker label is `繁體中文` with no flag or region.

## English-source-key rule (exact quotes)

- `docs/i18n.md`: "English source messages are the translation keys."
- `docs/i18n.md`: "Render the result with `textContent`, never `innerHTML`."
- `TRANSLATIONS.md`: "The English text is the key. Translate the value, never the key:"

## Where zh-TW lives (all present)

| Platform | zh-TW resource | Status |
| --- | --- | --- |
| Shared catalog | `shared/lang/zh-TW.js` | present |
| Android catalog | `android/app/src/main/assets/i18n/zh-TW.json` (1716 keys, same as zh-CN) | present |
| Android native labels | `android/app/src/main/res/values-b+zh+Hant/strings.xml` (script-qualified; covers TW/HK/MO, no separate copies per `docs/i18n.md`) | present |
| iOS catalog | `ios/TwinDesk/Lang/zh-TW.json` | present |
| iOS native labels | `ios/TwinDesk/zh-Hant.lproj/` + `ios/Share/zh-Hant.lproj/` (`Localizable.strings`, `AppShortcuts.strings`, `InfoPlist.strings`) | present |
| Web catalog | `web/lang/zh-TW.js` | present |
| macOS native labels | `mac/locales/zh-Hant.lproj/InfoPlist.strings` | present |

Sibling resources for the other eight languages exist in each of the same
directories (`values-de/es/iw/pt-rBR/ru/tr/zh-rCN`; `de/es/he/pt-BR/ru/tr/zh-Hans.lproj`;
`shared/lang/`, `web/lang/`, `ios/TwinDesk/Lang/` per-language files).

## Missing spots

None. Every platform location that holds resources for the other eight
languages also holds zh-TW (or its script equivalent `zh-Hant`).

Note (not a zh-TW gap): `android-tv/` ships only
`android-tv/app/src/main/res/values/strings.xml` with no per-language
resources or i18n catalog for any language, and TV is outside the
nine-language claim (docs claim macOS, Android, iPhone/iPad, Web only).

## Catalog size observation (informational, not a failure)

`shared/lang/` key counts at this base: en 3185, zh-TW 3232, pt-BR 3768,
he 4074 (rest 3185). Extra keys do not break the fallback rule
(missing/empty entries fall back to English); no action taken in this
read-only lane.
