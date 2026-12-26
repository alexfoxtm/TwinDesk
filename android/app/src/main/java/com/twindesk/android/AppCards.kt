// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Cards that pick apps or buttons: Notifications › Apps (every app on the phone, as a block list or
// an allow list), General › Banking apps (BankGuard.kt) and General › Notification buttons
// (QuickActions.kt).
package com.twindesk.android

import android.content.Intent
import android.provider.Settings
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

private const val FIRST = 40 // rows shown before "Show all"

// An app's row: its icon, its name (and a word under it), a switch.
@Composable
private fun AppRow(core: Core, pkg: String, label: String, hint: String, on: Boolean, first: Boolean, onChange: (Boolean) -> Unit) {
    Column {
        if (!first) Box(Modifier.padding(start = Space.s16).fillMaxWidth().height(0.5.dp).background(pal.line))
        Row(Modifier.fillMaxWidth().clickable { onChange(!on) }.padding(horizontal = Space.s16, vertical = Space.s8), verticalAlignment = Alignment.CenterVertically) {
            val icon by produceState<android.graphics.Bitmap?>(null, pkg) { value = withContext(Dispatchers.IO) { core.appList.icon(pkg) } }
            Box(Modifier.size(34.dp).clip(MaterialTheme.shapes.small).background(pal.chip)) {
                icon?.let { Image(it.asImageBitmap(), null, Modifier.size(34.dp)) }
            }
            Column(Modifier.weight(1f).padding(start = Space.s12, end = Space.s8)) {
                Text(label, color = pal.text, style = MaterialTheme.typography.bodyLarge, maxLines = 1, overflow = TextOverflow.Ellipsis)
                if (hint.isNotEmpty()) Text(hint, color = pal.muted, fontSize = TypeSize.s12, maxLines = 1)
            }
            MacSwitch(on, onChange, label = label)
        }
    }
}

@Composable
private fun Search(q: String, onQ: (String) -> Unit) = OutlinedTextField(
    q, onQ, singleLine = true, placeholder = { Text(tr("Search apps"), color = pal.muted) }, shape = RoundedCornerShape(50),
    colors = OutlinedTextFieldDefaults.colors(focusedBorderColor = pal.accent, unfocusedBorderColor = pal.line, focusedTextColor = pal.text, unfocusedTextColor = pal.text),
    modifier = Modifier.fillMaxWidth().padding(horizontal = Space.s16, vertical = Space.s8),
)

// Two choices in a pill, the selected one filled. Side by side while the longest word of each fits its
// half; otherwise one under the other (DESIGN.md, section 5), so a large font cuts no label. The corners
// are half the height of one line, and of two: a higher choice keeps them clear of its text.
@Composable
internal fun Choice(items: List<Pair<String, String>>, selected: String, onPick: (String) -> Unit) {
    Layout(
        modifier = Modifier.fillMaxWidth().padding(horizontal = Space.s16, vertical = Space.s12).clip(RoundedCornerShape(Radius.r32)).background(pal.chip).padding(Space.s4),
        content = {
            for ((id, label) in items) {
                val on = id == selected
                Box(
                    Modifier.heightIn(min = 36.dp).clip(RoundedCornerShape(Radius.r28)).background(if (on) pal.accent else Color.Transparent)
                        .selectable(selected = on, role = Role.Tab) { onPick(id) },
                    contentAlignment = Alignment.Center,
                ) {
                    Text(label, color = if (on) Color.White else pal.muted, fontWeight = if (on) FontWeight.SemiBold else FontWeight.Medium, fontSize = TypeSize.s14, textAlign = TextAlign.Center, modifier = Modifier.padding(horizontal = Space.s8, vertical = Space.s8))
                }
            }
        },
    ) { choices, c ->
        val part = c.maxWidth / choices.size
        val beside = choices.all { it.minIntrinsicWidth(Constraints.Infinity) <= part }
        val width = if (beside) part else c.maxWidth
        val height = choices.maxOf { it.minIntrinsicHeight(width) }
        val placed = choices.map { it.measure(Constraints.fixed(width, height)) }
        layout(c.maxWidth, if (beside) height else height * placed.size) {
            placed.forEachIndexed { i, p -> if (beside) p.placeRelative(i * part, 0) else p.place(0, i * height) }
        }
    }
}

// AppList already orders by lowercase label. Keep that order (including ties) in both groups.
internal fun prioritizedApps(apps: List<AppList.App>, first: Set<String>): List<AppList.App> {
    if (first.isEmpty()) return apps
    val (preferred, rest) = apps.partition { it.pkg in first }
    return preferred + rest
}

internal fun matchingApps(apps: List<AppList.App>, query: String): List<AppList.App> {
    val term = query.trim()
    return if (term.isEmpty()) apps else apps.filter { it.label.contains(term, true) || it.pkg.contains(term, true) }
}

@Composable
private fun rememberAppMatches(apps: List<AppList.App>, first: Set<String>, query: String): List<AppList.App> {
    val ordered = remember(apps, first) { prioritizedApps(apps, first) }
    return remember(ordered, query) { matchingApps(ordered, query) }
}

// ---- Notifications › Apps ----

@Composable
fun NotifAppsCard(core: Core, name: String) {
    @Suppress("UNUSED_VARIABLE") val v = core.version.collectAsState().value // redraw on Core changes
    val n = core.notifs
    var q by rememberSaveable { mutableStateOf("") }
    var all by rememberSaveable { mutableStateOf(false) }
    val seen = core.store.prefsSet("notifs.apps")
    val apps = core.appList.get()
    val list = rememberAppMatches(apps, seen, q)
    val on = list.count { n.sends(it.pkg) }
    // Captures of the card lambda. Allow mode can change while the app list and the send count do
    // not, and Show all is local state the lambda would not treat as a new capture.
    val allow = n.allowMode
    val shown = if (all || q.isNotBlank()) list else list.take(FIRST)
    MacCard(tr("Apps"), action = {
        Row(horizontalArrangement = Arrangement.spacedBy(Space.s2)) {
            TextButton(onClick = { n.setAll(list.map { it.pkg }, true) }) { Text(tr("All"), color = pal.accent, fontSize = TypeSize.s14) }
            TextButton(onClick = { n.setAll(list.map { it.pkg }, false) }) { Text(tr("None"), color = pal.accent, fontSize = TypeSize.s14) }
        }
    }) {
        @Suppress("UNUSED_EXPRESSION") v // capture the revision in this remembered content
        Choice(listOf("block" to tr("Block list"), "allow" to tr("Allow list")), if (allow) "allow" else "block") { n.setAllowMode(it == "allow") }
        Text(
            if (allow) tr("Only the apps switched on send notifications to {name}. New apps stay off.", "name" to name)
            else tr("Every app sends notifications to {name} except the ones switched off. New apps are on.", "name" to name),
            color = pal.muted, style = MaterialTheme.typography.bodyMedium, modifier = Modifier.padding(horizontal = Space.s16),
        )
        Search(q) { q = it }
        if (apps.isEmpty()) MacRow(tr("Loading apps…"), first = true)
        else if (list.isEmpty()) MacRow(tr("No apps match “{q}”", "q" to q.trim()), first = true)
        else Text(tr("{on} of {count} send", "on" to on, "count" to list.size), color = pal.muted, fontSize = TypeSize.s12, modifier = Modifier.padding(start = Space.s16, bottom = Space.s4))
        shown.forEachIndexed { i, a ->
            AppRow(core, a.pkg, a.label, if (a.pkg in seen) tr("Has sent notifications") else "", n.sends(a.pkg), i == 0) { n.setSends(a.pkg, it) }
        }
        if (shown.size < list.size) MacRow(tr("Show all {count} apps", "count" to list.size), onClick = { all = true })
    }
}

// ---- General › Banking apps ----

@Composable
fun BankCard(core: Core, v: Int) {
    val ctx = LocalContext.current
    val b = core.bank
    var open by rememberSaveable { mutableStateOf(false) }
    var q by rememberSaveable { mutableStateOf("") }
    val apps = core.appList.get()
    val added = core.store.prefsSet("bank.add")
    val skipped = core.store.prefsSet("bank.skip")
    val banks = remember(apps, added, skipped) { b.banks() }
    MacCard(tr("Banking apps")) {
        @Suppress("UNUSED_EXPRESSION") v // capture the revision in this remembered content
        SwitchRow(
            tr("Close TwinDesk for banking apps"),
            if (b.devOff) tr("When a banking app opens, TwinDesk turns off USB and wireless debugging, Developer options and its Accessibility service, then closes")
            else tr("When a banking app opens, TwinDesk turns off USB and wireless debugging and its Accessibility service, then closes"),
            b.on, first = true,
        ) { b.setOn(it) }
        if (b.on) {
            SwitchRow(tr("Turn off Developer options"), tr("Checked by most banking apps"), b.devOff) { b.setDevOff(it) }
            if (!core.adb.canEnable) MacRow(tr("Wireless debugging required"), tr("Without it, TwinDesk closes but can’t turn debugging off")) { }
            if (b.how.isEmpty()) MacRow(tr("Usage access"), tr("Detects when a banking app opens (or use the Accessibility service)")) {
                TextButton(onClick = { runCatching { ctx.startActivity(Intent(Settings.ACTION_USAGE_ACCESS_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) } }) { Text(tr("Allow"), color = pal.accent) }
            }
            if (b.last.isNotEmpty()) MacRow(tr("Last closed for"), b.last)
            MacRow(tr("Back on"), tr("When you open TwinDesk again, what it turned off comes back on"))
            MacRow(
                tr("Banking apps"),
                if (banks.isEmpty()) tr("None selected") else banks.take(4).joinToString(", ") { it.label } + if (banks.size > 4) tr(" and {count} more", "count" to banks.size - 4) else "",
                onClick = { open = !open },
            ) { Text(if (open) tr("Done") else tr("Choose"), color = pal.accent, fontSize = TypeSize.s14) }
            if (open) {
                Search(q) { q = it }
                val selected = remember(banks) { banks.mapTo(HashSet()) { it.pkg } }
                val matches = rememberAppMatches(apps, selected, q)
                val list = if (q.isBlank()) matches.take(FIRST + banks.size) else matches
                list.forEachIndexed { i, a ->
                    AppRow(core, a.pkg, a.label, if (b.auto(a.pkg)) tr("Detected as a banking app") else "", a.pkg in selected, i == 0) { b.setBank(a.pkg, it) }
                }
                if (q.isBlank() && list.size < matches.size) Text(tr("Search to find more apps"), color = pal.muted, style = MaterialTheme.typography.bodyMedium, modifier = Modifier.padding(Space.s20))
            }
        }
    }
}

// ---- General › Notification buttons ----

@Composable
fun NotifButtonsCard(core: Core) {
    @Suppress("UNUSED_VARIABLE") val v = core.version.collectAsState().value
    val chosen = QuickActions.chosen(core)
    val snack = rememberSnack()
    MacCard(tr("Notification buttons")) {
        Text(
            tr("Shown on TwinDesk’s notification while connected · {count} of {max} selected", "count" to chosen.size, "max" to QuickActions.MAX),
            color = pal.muted, style = MaterialTheme.typography.bodyMedium, modifier = Modifier.padding(start = Space.s16, end = Space.s16, top = Space.s16, bottom = Space.s4),
        )
        QuickActions.ALL.forEach { btn ->
            SwitchRow(btn.label, btn.hint, btn.id in chosen) { on ->
                if (!QuickActions.set(core, btn.id, on)) snack.show(tr("You can select up to {max} buttons", "max" to QuickActions.MAX))
            }
        }
    }
}
