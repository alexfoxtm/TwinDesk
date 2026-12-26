// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The Drop page (Drop.kt): the conversation fills the page, To picks everyone or one device, the gear shows
// the devices (Block) and Clear All in its place. Tap a message for its actions, shown as icons.
package com.twindesk.android

import android.content.ClipData
import android.net.Uri
import android.view.View
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.Image
import androidx.compose.foundation.clickable
import androidx.compose.foundation.draganddrop.dragAndDropSource
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ExposedDropdownMenuDefaults
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedCard
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.ButtonDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draganddrop.DragAndDropTransferData
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.text.DateFormat
import java.util.Date

private object DropIco {
    val gear = lineIcon("drop.gear", "M16.30 8.15 L18.10 8.36 L18.10 11.64 L16.30 11.85 L15.84 13.30 L17.11 14.59 L14.79 16.91 L13.37 15.79 L12.05 16.48 L11.64 18.10 L8.36 18.10 L8.15 16.30 L6.70 15.84 L5.41 17.11 L3.09 14.79 L4.21 13.37 L3.52 12.05 L1.90 11.64 L1.90 8.36 L3.70 8.15 L4.16 6.70 L2.89 5.41 L5.21 3.09 L6.63 4.21 L7.95 3.52 L8.36 1.90 L11.64 1.90 L11.85 3.70 L13.30 4.16 L14.59 2.89 L16.91 5.21 L15.79 6.63 Z M12.5 10a2.5 2.5 0 1 1-5 0a2.5 2.5 0 1 1 5 0z")
    val open = lineIcon("drop.open", "M11 3.5h5.5V9 M16.5 3.5 9 11 M14 12v4.5H3.5V6H8")
    val save = lineIcon("drop.save", "M10 3v10 M5.5 8.5 10 13l4.5-4.5 M3.5 16.5h13")
    val share = lineIcon("drop.share", "M10 12.5V3 M6.5 6.5 10 3l3.5 3.5 M5 9H3.5v8h13V9H15")
    val copy = lineIcon("drop.copy", "M7 7h9.5v9.5H7z M13 7V3.5H3.5V13H7")
    val del = lineIcon("drop.del", "M4 5.5h12 M8 5.5V3.5h4v2 M5.5 5.5l.8 11h7.4l.8-11 M8.5 8.5v5 M11.5 8.5v5")
    val delAll = lineIcon("drop.delAll", "M4 5.5h12 M8 5.5V3.5h4v2 M5.5 5.5l.8 11h7.4l.8-11 M8 9l4 4 M12 9l-4 4")
    val send = lineIcon("drop.send", "M3.5 10 16.5 4l-4 12.5-3-5z M9.5 11.5l7-7.5")
    val file = lineIcon("drop.file", "M5 2.5h6.5L15 6v11.5H5z M11.5 2.5V6H15")
}

// A null tint keeps Material 3's content colour, so a disabled action dims as the theme says.
@Composable
private fun IconBtn(icon: ImageVector, label: String, tint: Color? = null, enabled: Boolean = true, onClick: () -> Unit) =
    IconButton(onClick = onClick, enabled = enabled) {
        if (tint == null) Icon(icon, label) else Icon(icon, label, tint = tint)
    }

private fun bytes(n: Long) = if (n < 1024) "$n B" else if (n < 1048576) "%.1f KB".format(n / 1024.0) else "%.1f MB".format(n / 1048576.0)

// A file bubble starts a system drag. The phone's mirror sends that one file's name and bytes
// (MirrorDrag), so the computer can carry it out as a native drag; only this bubble's file is read.
private fun Modifier.dragFileOut(core: Core, uri: () -> Uri?): Modifier = dragAndDropSource(transferData = { _ ->
    val held = uri() ?: return@dragAndDropSource null
    core.bg.execute { core.mirrorDrag.hold(held) }
    DragAndDropTransferData(ClipData.newRawUri("TwinDesk", held), null, View.DRAG_FLAG_GLOBAL)
})

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ColumnScope.DropPage(core: Core, v: Int) {
    @Suppress("UNUSED_EXPRESSION") v
    val drop = core.drop
    var settings by rememberSaveable { mutableStateOf(false) }
    var to by rememberSaveable { mutableStateOf("*") }
    var text by rememberSaveable { mutableStateOf("") }
    var picking by rememberSaveable { mutableStateOf(false) } // the To menu stays open across a fold
    var pickedTo by rememberSaveable { mutableStateOf("*") } // the destination of a file pick still being chosen
    val pick = rememberLauncherForActivityResult(ActivityResultContracts.GetMultipleContents()) { uris -> if (uris.isNotEmpty()) drop.postFiles(pickedTo, uris) }
    DisposableEffect(Unit) { drop.ask(); onDispose { } }
    PageHead(tr("Drop"), tr("Share messages, links, pictures and files with connected devices."), drop.on) { drop.setOn(it) }
    if (!drop.on) { Note(tr("Drop is off. Turn it on to send and receive messages with your other devices.")); return }
    val items = drop.view()
    if (drop.unread() > 0 && MainActivity.shown) LaunchedEffect(items.size) { drop.read() }
    val members = drop.members
    val destinationReady = to == "*" || members.any { it.id == to && it.online }
    if (core.host == null) Note(tr("Not connected. What you send waits here and goes when TwinDesk connects to a computer."))
    if (!destinationReady) Note(tr("Not connected"))
    Note(drop.note)

    OutlinedCard(Modifier.fillMaxWidth().weight(1f)) {
        // Head: To, and the gear.
        Row(Modifier.fillMaxWidth().padding(start = Space.s16, end = Space.s4, top = Space.s4, bottom = Space.s4), verticalAlignment = Alignment.CenterVertically) {
            if (settings) {
                Text(tr("Devices"), style = MaterialTheme.typography.titleMedium, modifier = Modifier.weight(1f))
                TextButton(onClick = { settings = false }) { Text(tr("Done")) }
            } else {
                Box(Modifier.weight(1f)) {
                    val label = if (to == "*") tr("Everyone") else members.firstOrNull { it.id == to }?.name ?: tr("one device")
                    OutlinedTextField(
                        value = label,
                        onValueChange = {},
                        readOnly = true,
                        singleLine = true,
                        label = { Text(tr("To")) },
                        trailingIcon = { ExposedDropdownMenuDefaults.TrailingIcon(expanded = picking) },
                        modifier = Modifier.fillMaxWidth(),
                    )
                    // The field only shows the choice; this layer takes the tap that opens the menu.
                    // No ripple: a rectangle over the field's rounded outline would look wrong.
                    Box(
                        Modifier.matchParentSize().clickable(
                            interactionSource = remember { MutableInteractionSource() },
                            indication = null,
                            onClickLabel = tr("Choose who receives this"),
                        ) { picking = true },
                    )
                    // FoldDropdownMenu keeps the menu in the content pane when the window is folded.
                    FoldDropdownMenu(expanded = picking, onDismissRequest = { picking = false }, inContentPane = true) {
                        DropdownMenuItem({ Text(tr("Everyone")) }, { to = "*"; picking = false })
                        for (m in members.filter { it.online }) DropdownMenuItem({ Text(m.name) }, { to = m.id; picking = false })
                    }
                }
                IconBtn(DropIco.gear, tr("Devices"), MaterialTheme.colorScheme.onSurfaceVariant) { settings = true; drop.ask() }
            }
        }
        HorizontalDivider()
        if (settings) DropSettings(core, drop) else DropThread(core, drop, items, Modifier.weight(1f))
        if (!settings) {
            HorizontalDivider()
            Row(Modifier.fillMaxWidth().padding(Space.s8), verticalAlignment = Alignment.CenterVertically) {
                IconBtn(Ico.plus, tr("Attach files"), enabled = destinationReady) { pickedTo = to; pick.launch("*/*") }
                OutlinedTextField(
                    text, { text = it }, placeholder = { Text(tr("Message")) }, maxLines = 5,
                    modifier = Modifier.weight(1f).padding(horizontal = Space.s8),
                )
                IconBtn(DropIco.send, tr("Send"), enabled = text.isNotBlank() && destinationReady) {
                    if (drop.post(to, text)) text = ""
                }
            }
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun DropThread(core: Core, drop: Drop, items: List<Drop.Item>, modifier: Modifier) {
    val list = rememberLazyListState()
    LaunchedEffect(items.size) { if (items.isNotEmpty()) list.scrollToItem(items.size - 1) }
    var open by rememberSaveable { mutableStateOf<String?>(null) } // a message's actions stay open across a fold
    if (items.isEmpty()) {
        Box(modifier.fillMaxWidth().padding(Space.s24), contentAlignment = Alignment.Center) {
            Text(tr("No messages yet. Choose who can see your message."), color = pal.muted, fontSize = TypeSize.s14)
        }
        return
    }
    val clip = LocalClipboardManager.current
    LazyColumn(modifier.fillMaxWidth().padding(horizontal = Space.s12), state = list, verticalArrangement = Arrangement.spacedBy(Space.s8)) {
        item { Spacer(Modifier.size(Space.s8)) }
        items(items, key = { it.id }) { x ->
            val out = x.from == core.store.deviceId
            Row(Modifier.fillMaxWidth(), horizontalArrangement = if (out) Arrangement.End else Arrangement.Start) {
                Surface(
                    onClick = { open = if (open == x.id) null else x.id },
                    shape = MaterialTheme.shapes.large,
                    color = if (out) MaterialTheme.colorScheme.primaryContainer else MaterialTheme.colorScheme.surfaceContainerHigh,
                    modifier = Modifier.widthIn(max = 300.dp),
                ) {
                    Column(Modifier.padding(horizontal = Space.s12, vertical = Space.s8)) {
                        val fg = if (out) MaterialTheme.colorScheme.onPrimaryContainer else MaterialTheme.colorScheme.onSurface
                        val head = when {
                            !out && x.to == "*" -> x.name
                            !out -> tr("{name}, only to you", "name" to x.name)
                            x.to != "*" -> tr("To {name}", "name" to (drop.members.firstOrNull { it.id == x.to }?.name ?: tr("one device")))
                            else -> ""
                        }
                        if (head.isNotEmpty()) Text(head, fontSize = TypeSize.s11, fontWeight = FontWeight.SemiBold, color = fg.copy(alpha = 0.7f))
                        x.file?.let { f ->
                            if (f.image) key(x) {
                                val thumb by produceState(drop.cachedThumb(x), drop, x) {
                                    if (value == null) {
                                        value = withContext(Dispatchers.IO) { drop.thumb(x) }
                                        // Keep the latest message visible as cold thumbnails grow the rows.
                                        if (value != null && !list.canScrollForward && !list.isScrollInProgress) {
                                            list.layoutInfo.visibleItemsInfo.lastOrNull()?.let { list.requestScrollToItem(it.index) }
                                        }
                                    }
                                }
                                thumb?.let { b ->
                                    Image(b.asImageBitmap(), f.name, contentScale = ContentScale.Fit, modifier = Modifier.padding(top = Space.s4).widthIn(max = 260.dp).heightIn(max = 260.dp).clip(MaterialTheme.shapes.medium))
                                }
                            }
                            Row(Modifier.padding(top = Space.s4).dragFileOut(core) { drop.uriOf(x) }, verticalAlignment = Alignment.CenterVertically) {
                                Icon(DropIco.file, null, tint = fg, modifier = Modifier.size(22.dp))
                                Column(Modifier.padding(start = Space.s8)) {
                                    Text(f.name, color = fg, fontWeight = FontWeight.Medium, fontSize = TypeSize.s14, maxLines = 2, overflow = TextOverflow.Ellipsis)
                                    Text(bytes(f.size), color = fg.copy(alpha = 0.75f), fontSize = TypeSize.s11)
                                }
                            }
                        }
                        if (x.text.isNotEmpty()) SelectionContainer { Text(x.text, color = fg, style = MaterialTheme.typography.bodyLarge) }
                        if (out && x.to != "*") Text(
                            if (x.delivered) tr("Delivered") else tr("Awaiting receipt"),
                            color = fg.copy(alpha = 0.8f), fontSize = TypeSize.s11,
                            modifier = Modifier.padding(top = Space.s4),
                        )
                        if (open == x.id) FlowRow(Modifier.padding(top = Space.s4)) {
                            Text(DateFormat.getTimeInstance(DateFormat.SHORT).format(Date(x.at)), fontSize = TypeSize.s11, color = fg.copy(alpha = 0.75f), modifier = Modifier.padding(end = Space.s4))
                            if (x.file != null) {
                                IconBtn(DropIco.open, tr("Open"), fg) { drop.open(x) }
                                IconBtn(DropIco.save, tr("Save to Downloads"), fg) { drop.save(x) }
                            } else IconBtn(DropIco.copy, tr("Copy"), fg) { clip.setText(AnnotatedString(x.text)); drop.note(tr("Copied")) }
                            IconBtn(DropIco.share, tr("Share"), fg) { drop.share(x) }
                            if (out && x.to != "*" && !x.delivered) TextButton(
                                onClick = { drop.retry(x.id) }, enabled = drop.canRetry(x),
                                colors = ButtonDefaults.textButtonColors(contentColor = fg, disabledContentColor = fg.copy(alpha = 0.4f)),
                            ) { Text(tr("Retry")) }
                            IconBtn(DropIco.del, tr("Delete for me"), fg) { drop.del(x.id, false); open = null }
                            if (out) IconBtn(DropIco.delAll, tr("Delete for everyone"), fg) { drop.del(x.id, true); open = null }
                        }
                    }
                }
            }
        }
        item { Spacer(Modifier.size(Space.s8)) }
    }
}

@Composable
private fun ColumnScope.DropSettings(core: Core, drop: Drop) {
    Column(Modifier.weight(1f).fillMaxWidth().verticalScroll(rememberScrollState()).padding(horizontal = Space.s4)) {
        val blocked = drop.blockedList().toMap()
        val seen = HashSet<String>()
        var first = true
        for (m in drop.members) {
            seen.add(m.id)
            val b = blocked.containsKey(m.id)
            SettingsRow(m.name, if (b) tr("Blocked: its messages aren’t shown here") else if (m.online) tr("Connected") else tr("Not connected"), first = first) {
                TextButton(onClick = { drop.block(m.id, !b, m.name) }) { Text(if (b) tr("Unblock") else tr("Block")) }
            }
            first = false
        }
        for ((id, name) in blocked) if (id !in seen) {
            SettingsRow(name, tr("Blocked: its messages aren’t shown here"), first = first) {
                TextButton(onClick = { drop.block(id, false, name) }) { Text(tr("Unblock")) }
            }
            first = false
        }
        if (first) SettingsRow(tr("No other devices yet"), if (core.host == null) tr("Connect to a computer: it brings in the other devices.") else tr("Phones and computers connected to this one join the conversation."), first = true)
        SettingsRow(tr("Clear All"), tr("Removes every message from this phone only. The other devices keep theirs.")) {
            TextButton(onClick = { drop.clear() }, colors = ButtonDefaults.textButtonColors(contentColor = MaterialTheme.colorScheme.error)) { Text(tr("Clear All")) }
        }
    }
}
