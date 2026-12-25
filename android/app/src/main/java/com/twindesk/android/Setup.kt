// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The setup screen (like the Mac's): shown on start while something TwinDesk needs isn't allowed
// yet, one row per permission with its own Allow button. "Skip for now" hides it until something
// else goes missing (the skipped set is remembered); General › Setup has the same rows.
package com.twindesk.android

import android.Manifest
import android.content.Context
import android.content.Intent
import android.database.ContentObserver
import android.net.Uri
import android.os.Build
import android.os.PowerManager
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.State
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp

internal data class SetupPermissionInputs(
    val resumes: Int,
    val results: Int,
    val listenerConnected: Boolean,
    val accessibilityConnected: Boolean,
    val debuggingChanges: Int,
    val language: String,
    val focusGains: Int,
    val tick: Int,
    val revision: Int?,
)

internal fun setupPermissionInputs(
    resumes: Int,
    results: Int,
    listenerConnected: Boolean,
    accessibilityConnected: Boolean,
    debuggingChanges: Int,
    language: String,
    focusGains: Int,
    tick: Int,
    version: State<Int>,
    visible: Boolean,
) = SetupPermissionInputs(
    resumes, results, listenerConnected, accessibilityConnected, debuggingChanges, language,
    focusGains, tick, if (visible) version.value else null,
)

object SetupCheck {
    class Item(val id: String, val title: String, val hint: String, val icon: ImageVector, val colors: List<Color>, val required: Boolean, val done: Boolean)

    fun items(ctx: Context, core: Core): List<Item> {
        val pm = ctx.getSystemService(PowerManager::class.java)
        val c = { a: Long, b: Long -> listOf(Color(a), Color(b)) }
        val list = mutableListOf<Item>()
        list += Item(
            "notify", tr("Notifications"), tr("Incoming files, clipboard and notifications from your computer"),
            Ico.bell, c(0xFFFF6961, 0xFFFF3B30), true,
            RuntimeGrant.notificationsEnabled(ctx),
        )
        list += Item("microphone", tr("Microphone"), tr("Record voice notes and share this {device}’s sound", "device" to "phone"),
            Ico.mic, c(0xFF5AC8FA, 0xFF0A84FF), false, RuntimeGrant.granted(ctx, Manifest.permission.RECORD_AUDIO))
        if (core.notifs.supported) list += Item("listener", tr("Notification access"), tr("Show this {device}’s notifications on your computer", "device" to "phone"), Ico.bell, c(0xFFFFB340, 0xFFFF9500), true, core.notifs.hasAccess)
        list += Item("battery", tr("Run in the background"), tr("Lets your computer connect to this {device} at any time", "device" to "phone"), Ico.general, c(0xFFAEAEB2, 0xFF636366), true, pm.isIgnoringBatteryOptimizations(ctx.packageName))
        list += Item("overlay", tr("Show the pointer"), tr("Shows your computer’s pointer over other apps"), Ico.cursor, c(0xFFFFB340, 0xFFFF9500), true, core.pointer.allowed)
        list += Item("adb", tr("Wireless debugging"), tr("Show this screen on your computer and control it with a mouse and keyboard. Pairing is required only once."), Ico.display, c(0xFF5AC8FA, 0xFF0A84FF), false, core.adb.wifiDebugging)
        if (Build.VERSION.SDK_INT >= 30) list += Item("wallpaper", tr("Wallpaper on your computer"), tr("Optional. Android requires All files access to share the wallpaper."), Ico.files, c(0xFF64D2FF, 0xFF0A84FF), false, android.os.Environment.isExternalStorageManager())
        return list
    }

    // What is missing now, as a key: the screen shows unless that exact set was skipped.
    fun missingKey(items: List<Item>) = items.filter { it.required && !it.done }.joinToString(",") { it.id }

    fun shouldShow(core: Core, items: List<Item>): Boolean {
        val key = missingKey(items)
        return key.isNotEmpty() && key != core.store.prefsString("setup.skipped", "")
    }

    fun skip(ctx: Context, core: Core) {
        core.store.setPrefsString("setup.skipped", missingKey(items(ctx, core)))
        core.changed()
    }

    fun open(ctx: Context, core: Core, id: String) {
        val pkg = Uri.parse("package:${ctx.packageName}")
        when (id) {
            "listener" -> ctx.startActivity(Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS))
            "battery" -> @Suppress("BatteryLife") ctx.startActivity(Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, pkg))
            "overlay" -> ctx.startActivity(Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, pkg))
            "adb" -> core.adb.turnOn()
            "wallpaper" -> ctx.startActivity(Intent(Settings.ACTION_MANAGE_APP_ALL_FILES_ACCESS_PERMISSION, pkg))
        }
    }
}

@Composable
internal fun setupDebuggingChanges(ctx: Context): Int {
    val revision = remember(ctx) { mutableStateOf(0) }
    DisposableEffect(ctx) {
        val resolver = ctx.contentResolver
        val observer = object : ContentObserver(Handler(Looper.getMainLooper())) {
            override fun onChange(selfChange: Boolean) { revision.value++ }
        }
        resolver.registerContentObserver(Settings.Global.getUriFor(Settings.Global.ADB_ENABLED), false, observer)
        resolver.registerContentObserver(Settings.Global.getUriFor("adb_wifi_enabled"), false, observer)
        onDispose { resolver.unregisterContentObserver(observer) }
    }
    return revision.value
}

@Composable
fun SetupScreen(core: Core, ctx: Context, items: List<SetupCheck.Item>, permissionResult: () -> Unit, done: () -> Unit) {
    val notify = runtimeGrantAction(core, ctx,
        if (Build.VERSION.SDK_INT >= 33) listOf(Manifest.permission.POST_NOTIFICATIONS) else emptyList(),
        notifications = true, onResult = permissionResult)
    val mic = runtimeGrantAction(core, ctx, listOf(Manifest.permission.RECORD_AUDIO), onResult = permissionResult)
    val ready = items.none { it.required && !it.done }
    Box(Modifier.fillMaxSize().background(pal.content).safeDrawingPadding(), contentAlignment = Alignment.TopCenter) {
        Column(
            Modifier.widthIn(max = 620.dp).fillMaxWidth().verticalScroll(rememberScrollState()).padding(horizontal = Space.s16, vertical = Space.s24),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            Logo(84)
            Text(tr("Set up TwinDesk"), style = MaterialTheme.typography.headlineMedium, color = pal.text, modifier = Modifier.padding(top = Space.s12))
            Text(
                tr("Allow these permissions so this {device} and your computer work together. You can change them at any time in General.", "device" to "phone"),
                color = pal.muted, fontSize = TypeSize.s14, textAlign = TextAlign.Center, modifier = Modifier.padding(top = Space.s8, bottom = Space.s24),
            )
            MacCard {
                items.forEachIndexed { i, it ->
                    Column {
                        if (i > 0) Box(Modifier.padding(start = Space.s16).fillMaxWidth().height(1.dp).background(pal.line))
                        Row(Modifier.fillMaxWidth().padding(horizontal = Space.s16, vertical = Space.s12), verticalAlignment = Alignment.CenterVertically) {
                            Tile(it.icon, it.colors, 30)
                            Column(Modifier.weight(1f).padding(start = Space.s12, end = Space.s8)) {
                                Text(it.title + if (it.required) "" else tr(" (optional)"), color = pal.text, style = MaterialTheme.typography.bodyLarge)
                                Text(it.hint, color = pal.muted, style = MaterialTheme.typography.bodyMedium)
                            }
                            if (it.done) Pill(tr("Allowed"), "good")
                            else Button(
                                onClick = {
                                    when (it.id) {
                                        "notify" -> notify.second()
                                        "microphone" -> mic.second()
                                        else -> SetupCheck.open(ctx, core, it.id)
                                    }
                                },
                                colors = ButtonDefaults.buttonColors(containerColor = pal.accent, contentColor = Color.White),
                            ) { Text(when (it.id) {
                                "adb" -> tr("Turn on")
                                "notify" -> notify.first
                                "microphone" -> mic.first
                                else -> tr("Allow")
                            }) }
                        }
                    }
                }
            }
            Spacer(Modifier.height(Space.s8))
            Button(
                onClick = { if (ready) done() else { SetupCheck.skip(ctx, core); permissionResult() } },
                modifier = Modifier.fillMaxWidth(),
                colors = ButtonDefaults.buttonColors(containerColor = pal.accent, contentColor = Color.White),
            ) { Text(if (ready) tr("Continue") else tr("Skip for now"), modifier = Modifier.padding(vertical = Space.s4)) }
            if (!ready) Text(tr("These are optional. Without them, some features are unavailable."), color = pal.faint, style = MaterialTheme.typography.bodyMedium, modifier = Modifier.padding(top = Space.s8))
        }
    }
}
