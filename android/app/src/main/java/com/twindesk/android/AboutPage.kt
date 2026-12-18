// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// About (issue #234): a Material 3 settings page. Each section is a title over one group of
// ListItems on the surface-container tone, a row's status is its supporting text, and the update
// actions are Material 3 buttons. It replaces the Mac-style cards, the restyled switch and the
// grey pill buttons this page used to draw.
package com.twindesk.android

import android.content.Intent
import android.net.Uri
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.selection.toggleable
import androidx.compose.material3.Button
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.ListItem
import androidx.compose.material3.ListItemDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp

// One section: its title (the M3 list pattern's overline), then one surface of rows.
@Composable
internal fun AboutSection(title: String = "", content: @Composable ColumnScope.() -> Unit) {
    Column(Modifier.fillMaxWidth().padding(bottom = 16.dp)) {
        if (title.isNotEmpty()) Text(
            title,
            style = MaterialTheme.typography.titleSmall,
            color = MaterialTheme.colorScheme.primary,
            modifier = Modifier.padding(start = 16.dp, bottom = 4.dp),
        )
        Surface(shape = MaterialTheme.shapes.large, color = MaterialTheme.colorScheme.surfaceContainer) {
            Column(content = content)
        }
    }
}

// The hairline between rows, inset to the row's text edge.
@Composable
private fun AboutDivider(first: Boolean) {
    if (!first) HorizontalDivider(
        modifier = Modifier.padding(start = 16.dp),
        color = MaterialTheme.colorScheme.outlineVariant,
    )
}

// One row: its label and hint at the start, its controls at the end. first leaves out the
// divider above it.
@Composable
internal fun AboutRow(
    label: String,
    hint: String = "",
    first: Boolean = false,
    trailing: (@Composable RowScope.() -> Unit)? = null,
) {
    AboutDivider(first)
    ListItem(
        headlineContent = { Text(label) },
        supportingContent = if (hint.isNotEmpty()) ({ Text(hint) }) else null,
        trailingContent = if (trailing == null) null else {
            {
                Row(
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    content = trailing,
                )
            }
        },
        colors = ListItemDefaults.colors(containerColor = Color.Transparent),
    )
}

// A row that is one switch for TalkBack: the row carries the label, the hint, the checked state,
// the switch role and the toggle action, and the drawn Switch adds none of its own.
@Composable
internal fun AboutSwitchRow(
    label: String,
    hint: String,
    on: Boolean,
    first: Boolean = false,
    enabled: Boolean = true,
    onChange: (Boolean) -> Unit,
) {
    AboutDivider(first)
    ListItem(
        headlineContent = { Text(label) },
        supportingContent = if (hint.isNotEmpty()) ({ Text(hint) }) else null,
        trailingContent = { Switch(checked = on, onCheckedChange = null, enabled = enabled) },
        colors = ListItemDefaults.colors(containerColor = Color.Transparent),
        modifier = Modifier.toggleable(value = on, enabled = enabled, role = Role.Switch, onValueChange = onChange),
    )
}

// ---- About ----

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
    if (!BuildConfig.UPDATER) AboutSection(tr("Updates")) {
        AboutRow("TwinDesk", tr("Version {current}. F-Droid installs new versions.", "current" to u.current), first = true)
    } else AboutSection(tr("Updates")) {
        @Suppress("UNUSED_EXPRESSION") v
        AboutRow(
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
        if (u.installError.isNotEmpty()) AboutRow(tr("Couldn’t update"), u.installError)
        AboutSwitchRow(tr("Check automatically"), tr("Looks for new releases on GitHub every few hours"), u.auto) { u.auto = it }
        AboutSwitchRow(tr("Install automatically"), tr("Downloads a new version and installs it when no computer is connected. Settings and permissions stay"), u.install) { u.install = it }
    }
    if (BuildConfig.UPDATER) ForkUpdateCard(core, v)
    AboutSection(tr("Made by")) {
        AboutRow("Inuka Asith", "inukaasith.vercel.app", first = true) {
            TextButton(onClick = { open("https://inukaasith.vercel.app") }) { Text(tr("Portfolio")) }
        }
        AboutRow(tr("Source code"), "github.com/alexfoxtm/TwinDesk") {
            TextButton(onClick = { open("https://github.com/alexfoxtm/TwinDesk") }) { Text("GitHub") }
        }
        AboutRow(tr("Releases"), tr("Downloads for this fork")) {
            TextButton(onClick = { open("https://github.com/alexfoxtm/TwinDesk/releases") }) { Text(tr("Open")) }
        }
        AboutRow(tr("Upstream releases"), tr("InukaAsith/TwinDesk builds are a different app. They are not installed as updates.")) {
            TextButton(onClick = { open("https://github.com/InukaAsith/TwinDesk/releases") }) { Text(tr("Open")) }
        }
    }
    AboutSection(tr("License")) {
        AboutRow(tr("GNU General Public License v3"), tr("Free and open source. Copyright © 2026 inukaasith"), first = true) {
            TextButton(onClick = { open("https://github.com/InukaAsith/TwinDesk/blob/main/LICENSE") }) { Text(tr("Read")) }
        }
        AboutRow(tr("Screen, input and sound over wireless debugging"), "scrcpy-server (Apache-2.0)")
        AboutRow(tr("Network"), "OkHttp (Apache-2.0)")
        // A label of its own, so Search covers it from About too: the Files page already owns the
        // longer "Files with LocalSend-compatible apps", and one label is listed only once.
        AboutRow(tr("LocalSend-compatible transfers"), "LocalSend Protocol v2.2. No LocalSend code is included. TwinDesk is not affiliated with LocalSend.")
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
    AboutSection {
        AboutRow(tr("Update from your Mac"), hint, first = true) {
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
