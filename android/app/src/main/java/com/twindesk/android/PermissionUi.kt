// TwinDesk — GPL-3.0, see LICENSE.
// The explanation before Android's permission prompt (PermActivity, Hub.kt): what is being asked
// for, what it does, and who asked when it came from another device.
package com.twindesk.android

import androidx.activity.ComponentActivity
import androidx.activity.compose.BackHandler
import androidx.activity.compose.setContent
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.material3.Button
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier

// What the permissions are for, in the feature's own words. Files goes straight to Settings
// (PermActivity), so it has no explanation screen.
internal fun permissionPurpose(what: String): String = when (what) {
    "calls" -> tr("Answer, make and end calls on your computer.")
    "messages" -> tr("Read and send your texts on your computer.")
    "media" -> tr("Show and copy your photos and videos on your computer.")
    "bt" -> tr("Check this phone’s Bluetooth pairing with your computer, so call sound can play there.")
    "sound" -> tr("Play this phone’s sound on your computer.")
    "voice" -> tr("Record a voice note to send to your computer.")
    "peerSound" -> tr("Share this phone’s sound with the other phone.")
    else -> ""
}

// Who is asking: the computer (or phone) that started it, or the person here.
internal fun permissionWho(asker: String): String =
    if (asker.isEmpty()) tr("You turned this on in TwinDesk.") else tr("{name} asked for this.", "name" to asker)

@Composable
internal fun PermissionRationale(what: String, asker: String, onAllow: () -> Unit, onNotNow: () -> Unit) {
    // Back is Not now: an activity's Not now cleanup (clearing a sound request, closing) runs too.
    BackHandler { onNotNow() }
    Surface(Modifier.fillMaxSize(), color = MaterialTheme.colorScheme.surface) {
        Column(Modifier.safeDrawingPadding().padding(Space.s24), verticalArrangement = Arrangement.spacedBy(Space.s16)) {
            Text(tr("Allow {feature}?", "feature" to Hub.label(what)), style = MaterialTheme.typography.headlineSmall)
            Text(permissionPurpose(what), style = MaterialTheme.typography.bodyLarge)
            Text(permissionWho(asker), style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
            FlowRow(horizontalArrangement = Arrangement.spacedBy(Space.s8), verticalArrangement = Arrangement.spacedBy(Space.s8)) {
                Button(onClick = onAllow) { Text(tr("Allow")) }
                TextButton(onClick = onNotNow) { Text(tr("Not now")) }
            }
        }
    }
}

// An activity that has no Compose UI of its own (Sound, Voice note, Connect with Android's
// microphone grant) shows the same explanation before Android's prompt. Only onAllow may request.
internal fun ComponentActivity.showPermissionRationale(
    what: String,
    asker: String,
    onAllow: () -> Unit,
    onNotNow: () -> Unit,
) {
    setContent { Theme { PermissionRationale(what, asker, onAllow, onNotNow) } }
}

// The explanation is answered: take it down before the system prompt or the feature's own screen.
internal fun ComponentActivity.clearPermissionRationale() = setContent {}
