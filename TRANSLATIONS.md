# Translating TwinDesk

TwinDesk speaks ten languages on every app: macOS, Android,
iPhone and iPad, and TwinDesk Web. New languages and fixes to existing ones are welcome.

| Language | Code | Desktop | Android | iPhone | Web | Translated by |
| --- | --- | --- | --- | --- | --- | --- |
| English | `en` | source | source | source | source | |
| 简体中文 (Simplified Chinese) | `zh-CN` | ✓ | ✓ | ✓ | ✓ | |
| 繁體中文 (Traditional Chinese) | `zh-TW` | ✓ | ✓ | ✓ | ✓ | [@poychang](https://github.com/poychang), #335 |
| Русский (Russian) | `ru` | ✓ | ✓ | ✓ | ✓ | |
| Türkçe (Turkish) | `tr` | ✓ | ✓ | ✓ | ✓ | |
| Português (Brasil) | `pt-BR` | ✓ | ✓ | ✓ | ✓ | Jairo Abreu ([@jairo-ab](https://github.com/jairo-ab), #156) |
| Deutsch (German) | `de` | ✓ | ✓ | ✓ | ✓ | Pengusto ([@pengusto](https://github.com/pengusto)) |
| Español (Spanish) | `es` | ✓ | ✓ | ✓ | ✓ | Requested by xTony7 ([@xTony7](https://github.com/xTony7), #354) |
| עברית (Hebrew) | `he` | ✓ | ✓ | ✓ | ✓ | [@181aff](https://github.com/181aff) |
| ਪੰਜਾਬੀ (Punjabi) | `pa` | ✓ | ✓ | ✓ | ✓ | [@kaileyventures](https://github.com/kaileyventures), #506 |

Each catalog holds every English message. A missing or empty entry
shows in English, so a partial translation never breaks anything.

The Traditional Chinese translation primarily uses Taiwan terminology. Its picker label is
`繁體中文`, without a region or flag. System locales for Taiwan, Hong Kong, Macao and
the `Hant` script select `zh-TW`; an explicit language choice takes precedence. Native system
labels use Android's `values-b+zh+Hant` and Apple's `zh-Hant.lproj` so they also cover Hong Kong
and Macao without duplicate regional catalogs.

## Where the text lives

| App | Catalogs |
| --- | --- |
| Computers | `shared/lang/<code>.js` (English: `shared/lang/en.js`) |
| Android | `android/app/src/main/assets/i18n/<code>.json`; what Android itself shows in `res/values-<code>/strings.xml` |
| iPhone and iPad | `ios/TwinDesk/Lang/<code>.json`; what iOS shows in `<code>.lproj` (`Localizable.strings`, `AppShortcuts.strings`, `InfoPlist.strings`) |
| TwinDesk Web | `web/lang/<code>.js` |

The English text is the key. Translate the value, never the key:

```js
"Type as a hardware keyboard": "Donanım klavyesi gibi yaz",
```

## Rules

- **Keep placeholders as they are.** `{name}`, `{count}`, `{me}` and the rest are filled in later:
  `"Connected to {name}"` → `"{name} cihazına bağlandı"`. Move them anywhere in the sentence.
- **Translate whole sentences.** Don't split a sentence across entries or join two together.
- **Keys with a `|`** (`camera|Back`) give one English word a different meaning in one place.
  Translate only the meaning.
- **Leave these in English:** device names, file paths, protocol names, setting values and product
  names (TwinDesk, ReZume, AirPlay, Tailscale, ADB).
- **Menu paths** (`Phone › Settings › …`) should match the names the pages show in your language.
- **Keep it short** where English is short: labels sit on switches and buttons.

## Adding a string

Use `I18n.t('…')` on desktop, `tr("…")` on Android and iOS, and `tr('…')` in `web/app.js`.
Add the message to that app’s catalogs. Desktop uses `shared/lang/en.js` for English.
Android, iOS and TwinDesk Web use the English text in the code.
If you can't translate it, leave the English text as the value and say
so in the pull request; someone who speaks the language will follow up.

## Adding a language

1. Copy `shared/lang/en.js` to `shared/lang/<code>.js` and translate the values. Do the same for the
   Android, iPhone and web catalogs (the JSON files start from an existing language's file).
2. Add the language, its own name and its flag (if applicable) to the language pickers (General › Language on each
   app) and to the system-language matching. `docs/i18n.md` lists every place.
3. Run the tests below and open a pull request. You are credited in the changelog and here.

## Checking your work

```sh
node shared/test/i18n.js            # every catalog: keys, placeholders, fallback
node shared/test/mac-i18n.js        # every tr() text in the Mac sources: keys, placeholders
node shared/test/i18n-mac.js
node shared/test/android-i18n.js
node shared/test/ios-i18n.js
node shared/test/web-i18n.js
```

[UI translations](docs/i18n.md) explains language selection and lists the Electron tests.
The player tests cover English and Simplified Chinese. The HUD tests also cover German and Spanish.
