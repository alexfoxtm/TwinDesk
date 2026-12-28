// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Search: the settings, shortcuts and features, found by what they do ("share pc audio to phone",
// "phone audio on pc", "dark mode"), and the pages by name. Opened from the round button at the
// bottom bar's right end, or More's search field. The entries and words are the computers'
// (shared/search-index.js → SearchIndex.kt); the matcher is the same as theirs.
package com.twindesk.android

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import java.text.Normalizer

object Search {
    val open = mutableStateOf(false)

    // One thing to find: an entry (SearchIndex) or a page. en: its English name; title: as shown.
    class Item(val en: String, val title: String, val k: String, val page: String, val dir: String, val where: String, val isPage: Boolean) {
        // The screen keeps these immutable items across keystrokes. Index only on the first real query.
        internal val terms by lazy {
            val shown = tokens(title)
            val words = buildList {
                addAll(shown)
                if (en != title) addAll(tokens(en))
                if (k.isNotEmpty()) addAll(tokens(k))
                if (where.isNotEmpty()) addAll(tokens(where))
            }
            val bag = words.map { it.w }
            Terms(bag, bag + words.map { it.raw }, shown.joinToString(" ") { it.w })
        }
    }

    internal class Terms(val bag: List<String>, val all: List<String>, val title: String)

    private class Tok(val raw: String, val w: String)

    private val SPLIT = Regex("[^\\p{L}\\p{N}]+")
    private val MARKS = Regex("\\p{Mn}+")

    // Words: lower case, letters and digits, one word for synonyms, a plural's s gone.
    private fun tokens(s: String, keepStop: Boolean = false): List<Tok> =
        Normalizer.normalize(s.lowercase(), Normalizer.Form.NFKD).replace(MARKS, "").split(SPLIT)
            .filter { it.isNotEmpty() && (keepStop || it !in SearchIndex.STOP) }
            .map { raw ->
                var w = SearchIndex.SYN[raw] ?: raw
                if (w.length > 3 && w.endsWith("s") && !w.endsWith("ss")) w = w.dropLast(1)
                Tok(raw, SearchIndex.SYN[w] ?: w)
            }

    // Which way the query goes: "c2p" (pc audio to phone), "p2c" (phone audio on pc), or "".
    private fun direction(q: String): String {
        val ws = tokens(q, true).map { it.w }
        val devs = ws.mapIndexedNotNull { i, w ->
            val d = when (w) { "computer" -> 'c'; "phone" -> 'p'; else -> return@mapIndexedNotNull null }
            d to (i > 0 && ws[i - 1] in SearchIndex.TO)
        }
        if (devs.isEmpty()) return ""
        if (devs.size == 1) {
            val (d, to) = devs[0]
            return if (to) (if (d == 'p') "c2p" else "p2c") else (if (d == 'p') "p2c" else "c2p")
        }
        val a = devs[0].first
        if (devs.none { it.first != a }) return ""
        val dest = devs.firstOrNull { it.second }
        if (dest != null) return if (dest.first == 'p') "c2p" else "p2c"
        return if (a == 'c') "c2p" else "p2c"
    }

    fun match(q: String, items: List<Item>): List<Item> {
        val qt = tokens(q).distinctBy { it.w }
        if (qt.isEmpty()) return emptyList()
        val prefix = qt.joinToString(" ") { it.w }
        val dir = direction(q)
        return items.mapIndexedNotNull { i, e ->
            val terms = e.terms
            val bag = terms.bag
            val all = terms.all
            var s = 0.0
            var most = 0.0
            for (t in qt) {
                val wt = if (t.w in SearchIndex.LIGHT) 0.4 else 1.0
                most += wt
                if (t.w in bag) s += wt
                else if (t.raw.length >= 2 && all.any { it.startsWith(t.raw) || it.startsWith(t.w) }) s += 0.7 * wt
                else if (t.w.length >= 4 && all.any { it.length >= 4 && t.w.startsWith(it) }) s += 0.5 * wt
            }
            var score = s / most
            if (score < (if (qt.size >= 3) 0.6 else 0.5)) return@mapIndexedNotNull null
            if (dir.isNotEmpty() && e.dir.isNotEmpty()) score += if (e.dir == dir) 0.3 else -0.3
            if (terms.title.startsWith(prefix)) score += 0.2
            Triple(e, score, i)
        }.sortedWith(compareByDescending<Triple<Item, Double, Int>> { it.second }.thenBy { it.third }).map { it.first }
    }

    // The pages shown now (Tab name to its English title) and the entries on them.
    fun items(pages: List<Pair<String, String>>, unlockAvailable: Boolean): List<Item> {
        val names = pages.toMap()
        return pages.map { (id, en) -> Item(en, tr(en), id, id, "", "", true) } +
            (SearchIndex.ENTRIES + SearchIndex.SETTINGS)
                .filter { it.page in names && (it.en != "Biometric unlock" || unlockAvailable) }
                .map { Item(it.en, it.title(), it.k, it.page, it.dir, tr(names[it.page] ?: ""), false) }
    }
}

// The search page, over everything: the field (focused), then what's found; a tap opens its page.
@Composable
fun SearchScreen(pages: List<Pair<String, String>>, unlockAvailable: Boolean, go: (String) -> Unit) {
    var q by rememberSaveable { mutableStateOf("") }
    val items = remember(pages, unlockAvailable) { Search.items(pages, unlockAvailable) }
    val found = remember(q, items) { Search.match(q, items).take(20) }
    val focus = remember { FocusRequester() }
    val close = { Search.open.value = false }
    val searchLabel = tr("Search settings and features")
    val back = rememberBackPreview(close)
    LaunchedEffect(Unit) { runCatching { focus.requestFocus() } }
    Column(Modifier.fillMaxSize().then(back).auroraCanvas().safeDrawingPadding()) {
        Row(Modifier.fillMaxWidth().padding(start = Space.s8, end = Space.s8, top = Space.s4), horizontalArrangement = Arrangement.End) {
            TextButton(onClick = close, modifier = Modifier.heightIn(min = 48.dp)) {
                Text(tr("Cancel"), color = pal.accent)
            }
        }
        if (found.isEmpty()) {
            Text(
                if (q.isBlank()) tr("Try “share pc audio to phone”, “dark mode” or “send a file”") else tr("Nothing found"),
                color = pal.muted, fontSize = TypeSize.s14, modifier = Modifier.padding(horizontal = Space.s24, vertical = Space.s8),
            )
        }
        LazyColumn(Modifier.fillMaxWidth().weight(1f).padding(horizontal = Space.s16), verticalArrangement = Arrangement.spacedBy(0.dp)) {
            itemsIndexed(found) { i, it ->
                Column {
                    if (i > 0) Box(Modifier.padding(start = Space.s8).fillMaxWidth().height(1.dp).background(pal.line))
                    Row(
                        Modifier.fillMaxWidth().heightIn(min = 48.dp).clip(MaterialTheme.shapes.medium).clickable { close(); go(it.page) }.padding(horizontal = Space.s8, vertical = Space.s12),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Text(it.title, color = pal.text, fontSize = TypeSize.s16, maxLines = 2, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
                        Text(if (it.isPage) tr("Page") else it.where, color = pal.muted, style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.Medium, modifier = Modifier.padding(start = Space.s12))
                    }
                }
            }
        }
        AuroraCommandBar(Modifier.padding(horizontal = Space.s16, vertical = Space.s12).fillMaxWidth()) {
            Icon(Ico.search, null, tint = pal.text, modifier = Modifier.size(17.dp))
            Box(Modifier.weight(1f)) {
                if (q.isEmpty()) Text(searchLabel, color = pal.muted, fontSize = TypeSize.s16, maxLines = 1)
                BasicTextField(
                    q, { q = it }, singleLine = true,
                    textStyle = TextStyle(color = pal.text, fontSize = TypeSize.s16),
                    cursorBrush = SolidColor(pal.accent),
                    keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search),
                    keyboardActions = KeyboardActions(onSearch = { found.firstOrNull()?.let { close(); go(it.page) } }),
                    modifier = Modifier.fillMaxWidth().focusRequester(focus).semantics { contentDescription = searchLabel },
                )
            }
            if (q.isNotEmpty()) IconButton(onClick = { q = "" }, modifier = Modifier.size(48.dp)) {
                Icon(Ico.close, tr("Clear"), tint = pal.muted, modifier = Modifier.size(18.dp))
            }
        }
    }
}

// More's search field: a tap opens Search.
@Composable
fun SearchField() {
    AuroraCommandBar(Modifier.fillMaxWidth().padding(bottom = Space.s16), onClick = { Search.open.value = true }) {
        Icon(Ico.search, null, tint = pal.text, modifier = Modifier.size(17.dp))
        Text(
            tr("Search settings and features"), color = pal.text, fontSize = TypeSize.s16, maxLines = 1, overflow = TextOverflow.Ellipsis,
            modifier = Modifier.weight(1f),
        )
    }
}
