// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// About (issue #234): a Material 3 settings page. Each section is a title over one group of
// ListItems on the surface-container tone (M3Ui's SettingsGroup), a row's status is its
// supporting text, and the update actions are Material 3 buttons. It replaces the Mac-style
// cards, the restyled switch and the grey pill buttons this page used to draw.
package com.twindesk.android

import android.content.Intent
import android.net.Uri
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Button
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp

@Composable
internal fun AboutPage(core: Core, v: Int) {
    @Suppress("UNUSED_EXPRESSION") v // redraw on every Core change (Compose skips unread parameters)
    val scheme = MaterialTheme.colorScheme
    Column(Modifier.fillMaxWidth(), horizontalAlignment = Alignment.CenterHorizontally) {
        Logo(110)
        Text("TwinDesk", style = MaterialTheme.typography.headlineMedium, color = scheme.onSurface, modifier = Modifier.padding(top = 10.dp))
        val build = BuildConfig.FORK_BUILD.toString().padStart(3, '0')
        Text(tr("Version {version}", "version" to "${BuildConfig.VERSION_NAME} ($build)"), style = MaterialTheme.typography.bodyMedium, color = scheme.onSurfaceVariant)
        Text(
            tr("Use your computer and phone together as one workspace."),
            style = MaterialTheme.typography.bodyMedium,
            color = scheme.onSurfaceVariant,
            textAlign = TextAlign.Center,
            modifier = Modifier.padding(top = 6.dp, bottom = 20.dp),
        )
    }
    val ctx = LocalContext.current
    val open = { url: String -> ctx.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }
    val u = core.updates
    if (!BuildConfig.UPDATER) SettingsGroup(tr("Updates")) {
        SettingsRow("TwinDesk", tr("Version {current}. F-Droid installs new versions.", "current" to u.current), first = true)
    } else SettingsGroup(tr("Updates")) {
        @Suppress("UNUSED_EXPRESSION") v
        SettingsRow(
            "TwinDesk",
            when {
                u.checking -> tr("Checking…")
                u.error.isNotEmpty() -> tr("Couldn’t check: {error}", "error" to u.error)
                u.available -> tr("{latest} is available. You have {current}. ", "latest" to u.latest, "current" to u.current) + (u.download?.let { tr("Download {name}", "name" to it.name) } ?: tr("Opens the release page"))
                u.noReleases -> tr("Version {current}. No releases are available yet.", "current" to u.current)
                u.checkedAt > 0 -> tr("Up to date · checked {time}", "time" to java.text.DateFormat.getTimeInstance(java.text.DateFormat.SHORT).format(java.util.Date(u.checkedAt)))
                else -> tr("Version {current}", "current" to u.current)
            },
            first = true,
        ) {
            @Suppress("UNUSED_EXPRESSION") v
            Column(horizontalAlignment = Alignment.End, verticalArrangement = Arrangement.spacedBy(2.dp)) {
                if (u.available && u.download != null) {
                    // In place, over this TwinDesk: no reinstall.
                    val busy = u.stage == "downloading" || u.stage == "installing"
                    Button(enabled = !busy, onClick = { u.installNow() }) {
                        Text(
                            when (u.stage) {
                                "downloading" -> tr("Downloading… {percent}%", "percent" to (u.progress * 100).toInt())
                                "installing" -> tr("Installing…")
                                else -> tr("Install now")
                            },
                            maxLines = 1,
                        )
                    }
                    TextButton(onClick = { u.open() }) { Text(tr("Download"), maxLines = 1) } // the APK from GitHub, in the browser
                } else if (u.available) Button(onClick = { u.open() }) { Text(tr("Download"), maxLines = 1) }
                if (!u.checking) TextButton(onClick = { u.checkNow() }) { Text(tr("Check now"), maxLines = 1) }
            }
        }
        if (u.installError.isNotEmpty()) SettingsRow(tr("Couldn’t update"), u.installError)
        SettingsSwitchRow(tr("Check automatically"), tr("Looks for new releases on GitHub every few hours"), u.auto) { u.auto = it }
        SettingsSwitchRow(tr("Install automatically"), tr("Downloads a new version and installs it when no computer is connected. Settings and permissions stay"), u.install) { u.install = it }
    }
    if (BuildConfig.UPDATER) ForkUpdateCard(core, v)
    SettingsGroup(tr("Made by")) {
        SettingsRow("Inuka Asith", "inukaasith.vercel.app", first = true) {
            TextButton(onClick = { open("https://inukaasith.vercel.app") }) { Text(tr("Portfolio")) }
        }
        SettingsRow(tr("Source code"), "github.com/alexfoxtm/TwinDesk") {
            TextButton(onClick = { open("https://github.com/alexfoxtm/TwinDesk") }) { Text("GitHub") }
        }
        SettingsRow(tr("Releases"), tr("Downloads for this fork")) {
            TextButton(onClick = { open("https://github.com/alexfoxtm/TwinDesk/releases") }) { Text(tr("Open")) }
        }
        SettingsRow(tr("Upstream releases"), tr("InukaAsith/TwinDesk builds are a different app. They are not installed as updates.")) {
            TextButton(onClick = { open("https://github.com/InukaAsith/TwinDesk/releases") }) { Text(tr("Open")) }
        }
    }
    SettingsGroup(tr("License")) {
        SettingsRow(tr("GNU General Public License v3"), tr("Free and open source. Copyright © 2026 inukaasith"), first = true) {
            TextButton(onClick = { open("https://github.com/InukaAsith/TwinDesk/blob/main/LICENSE") }) { Text(tr("Read")) }
        }
        SettingsRow(tr("Screen, input and sound over wireless debugging"), "scrcpy-server (Apache-2.0)")
        SettingsRow(tr("Network"), "OkHttp (Apache-2.0)")
        // A label of its own, so Search covers it from About too: the Files page already owns the
        // longer "Files with LocalSend-compatible apps", and one label is listed only once.
        SettingsRow(tr("LocalSend-compatible transfers"), "LocalSend Protocol v2.2. No LocalSend code is included. TwinDesk is not affiliated with LocalSend.")
    }
    Text(
        tr("Crafted with ☕ and ❤️ in Sri Lanka 🇱🇰"),
        style = MaterialTheme.typography.bodyMedium,
        color = scheme.onSurfaceVariant,
        textAlign = TextAlign.Center,
        modifier = Modifier.fillMaxWidth().padding(top = 8.dp, bottom = 24.dp),
    )
}

@Composable
internal fun ForkUpdateCard(core: Core, version: Int) {
    @Suppress("UNUSED_EXPRESSION") version
    val update = core.updates.fork
    val mac = core.link.host?.takeIf { it.os == "mac" && core.link.connected && !core.link.ble }
    val offered = update.offer?.let { "${it.version} (${it.build.toString().padStart(3, '0')})" }
    val hint = when (update.stage) {
        "checking" -> tr("Checking…")
        "current" -> tr("Up to date")
        "downloading" -> tr("Downloading… {percent}%", "percent" to (update.progress * 100).toInt())
        "installing" -> tr("Installing…")
        "error" -> update.error.ifEmpty { tr("Couldn’t update") }
        "offered" -> offered ?: ""
        "ready" -> listOfNotNull(offered, update.error.takeIf { it.isNotEmpty() }).joinToString(" · ")
        else -> mac?.let { tr("On {name}", "name" to it.name) } ?: tr("Connect to your Mac to check for a fork update.")
    }
    SettingsGroup {
        SettingsRow(tr("Update from your Mac"), hint, first = true) {
            when (update.stage) {
                "offered" -> Button(onClick = { update.download() }) { Text(tr("Download")) }
                "downloading" -> TextButton(onClick = { update.cancel() }) { Text(tr("Cancel")) }
                "ready" -> Button(onClick = { update.installNow() }) { Text(tr("Install now")) }
                "checking", "installing" -> Unit
                else -> if (mac != null) TextButton(onClick = { update.checkNow() }) { Text(tr("Check now")) }
            }
        }
    }
}
