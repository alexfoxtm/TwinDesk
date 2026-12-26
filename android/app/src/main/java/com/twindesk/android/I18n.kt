// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The app's language, as on the desktop (shared/i18n.js): the English text in the code is the key,
// assets/i18n/<language>.json gives another language's text, and anything missing stays English.
// General › Language picks one; until then the phone's own language decides.
// What only goes to the computer (errors and labels it shows) stays English: the computer translates it.
package com.twindesk.android

import android.content.Context
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import org.json.JSONObject
import java.util.Locale

object I18n {
    // What General offers, each in its own language.
    val LANGUAGES = listOf(
        "en" to "English", "zh-CN" to "简体中文", "zh-TW" to "繁體中文", "ru" to "Русский", "tr" to "Türkçe", "pt-BR" to "Português (Brasil)", "de" to "Deutsch", "es" to "Español", "he" to "עברית", "pa" to "ਪੰਜਾਬੀ",
    )
    // Shown before each name in the picker.
    val FLAGS = mapOf("en" to "🇬🇧", "zh-CN" to "🇨🇳", "ru" to "🇷🇺", "tr" to "🇹🇷", "pt-BR" to "🇧🇷", "de" to "🇩🇪", "es" to "🇪🇸", "he" to "🇮🇱", "pa" to "🇮🇳")
    private const val PREF = "language"

    // Read by every tr(): Compose redraws what it drew with it when the language changes.
    var lang by mutableStateOf("en"); private set
    val isRtl: Boolean get() = lang == "he"
    @Volatile private var messages: Map<String, String> = emptyMap()
    private var app: Context? = null

    // The saved choice; "" follows the phone's language.
    var choice = ""; private set

    fun init(ctx: Context, store: Store) {
        app = ctx.applicationContext
        choice = store.prefsString(PREF, "").takeIf { known(it) }.orEmpty()
        use(resolve(choice))
    }

    fun choose(code: String, store: Store) {
        if (!known(code)) return
        choice = code
        store.setPrefsString(PREF, code)
        use(code)
    }

    private fun known(code: String) = LANGUAGES.any { it.first == code }

    // Follow the phone's language. An explicit Chinese script takes priority over the region, and Portuguese uses pt-BR.
    fun resolve(pref: String, system: Locale = Locale.getDefault()): String = when {
        known(pref) -> pref
        system.language == "zh" && (system.script == "Hant" || system.script != "Hans" && system.country in setOf("TW", "HK", "MO")) -> "zh-TW"
        system.language == "zh" -> "zh-CN"
        system.language == "ru" -> "ru"
        system.language == "tr" -> "tr"
        system.language == "pt" -> "pt-BR"
        system.language == "de" -> "de"
        system.language == "es" -> "es"
        system.language == "he" || system.language == "iw" -> "he"
        // The Punjabi catalog is Gurmukhi: only pa with a Gurmukhi script, or no script outside Pakistan, picks it on its own.
        system.language == "pa" && (system.script == "Guru" || system.script.isEmpty() && system.country != "PK") -> "pa"
        else -> "en"
    }

    private fun use(code: String) {
        messages = if (code == "en") emptyMap() else load(code)
        lang = code
    }

    internal fun textFor(ctx: Context, store: Store): (String) -> String {
        val code = resolve(store.prefsString(PREF, ""))
        val strings = if (code == "en") emptyMap() else load(ctx, code)
        return { key -> strings[key] ?: key.substringAfter('|') }
    }

    private val translations = java.util.concurrent.ConcurrentHashMap<String, Map<String, String>>()
    private fun load(code: String) = load(app!!, code)

    private fun load(ctx: Context, code: String): Map<String, String> = translations.computeIfAbsent(code) { runCatching {
        val text = ctx.assets.open("i18n/$code.json").bufferedReader().use { it.readText() }
        val o = JSONObject(text)
        buildMap { for (k in o.keys()) o.optString(k).takeIf { it.isNotEmpty() }?.let { put(k, it) } }
    }.getOrDefault(emptyMap()) }

    // "camera|Back": one English word with another meaning there; English shows what follows the |.
    fun text(key: String): String = (if (lang == "en") null else messages[key]) ?: key.substringAfter('|')
}

// The text in this phone's language. {name} parts are filled once, so braces or dollars in a
// device's name stay as they are. A name is ASCII [A-Za-z0-9_], the same set as \w without Unicode.
fun tr(text: String, vararg vars: Pair<String, Any?>): String {
    val s = I18n.text(text)
    if (vars.isEmpty()) return s
    return fill(s, vars)
}

private fun fill(s: String, vars: Array<out Pair<String, Any?>>): String {
    val n = s.length
    val brace = s.indexOf('{')
    if (brace < 0) return s
    val sb = StringBuilder(n)
    var last = 0
    var changed = false
    var i = brace
    while (i < n) {
        if (s[i] == '{') {
            var j = i + 1
            while (j < n) {
                val c = s[j]
                if (c in '0'..'9' || c in 'A'..'Z' || c in 'a'..'z' || c == '_') j++ else break
            }
            if (j > i + 1 && j < n && s[j] == '}') {
                var value: String? = null
                var found = false
                for (v in vars) {
                    val key = v.first
                    if (key.length == j - (i + 1)) {
                        var eq = true
                        for (k in key.indices) if (s[i + 1 + k] != key[k]) { eq = false; break }
                        if (eq) {
                            found = true
                            value = v.second?.toString()
                            break
                        }
                    }
                }
                if (found && value != null) {
                    sb.append(s, last, i).append(value)
                    changed = true
                    i = j + 1
                    last = i
                    continue
                }
            }
        }
        i++
    }
    if (!changed) return s
    if (last < n) sb.append(s, last, n)
    return sb.toString()
}

// "1 file" / "3 files", in this phone's language (Files.plural stays English for the computer).
fun trCount(n: Int, what: String): String = if (n == 1) tr("1 $what") else tr("{count} ${what}s", "count" to n)
