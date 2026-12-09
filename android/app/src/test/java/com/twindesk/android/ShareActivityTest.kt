// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
package com.twindesk.android

import android.content.Intent
import android.content.pm.PackageManager
import android.text.SpannableString
import okhttp3.WebSocket
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.shadows.ShadowToast
import java.util.concurrent.ExecutorService

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class ShareActivityTest {
    @Test fun selectionMenuSendsStyledTextThroughTheClipboard() = withCore { core ->
        val intent = selection(SpannableString("Selected text"))
        val targets = core.ctx.packageManager.queryIntentActivities(intent, PackageManager.MATCH_DEFAULT_ONLY)
        assertTrue(targets.any { it.activityInfo.name == ShareActivity::class.java.name && it.activityInfo.exported })

        val socket = RecordingSocket()
        connect(core, socket)

        deliver(intent)

        val clipboard = socket.frames.map(::JSONObject).single { it.optString("t") == Proto.T.CLIP }
        assertEquals("Selected text", clipboard.getString("text"))
        assertEquals("Copied on Test Mac", ShadowToast.getTextOfLatestToast())
    }

    @Test fun emptySelectionIsSilentAndDisconnectedSelectionShowsTheExistingToast() = withCore {
        deliver(selection(""))
        assertNull(ShadowToast.getTextOfLatestToast())

        deliver(selection("Selected text"))
        assertEquals("Not connected. Open TwinDesk to connect to your computer.", ShadowToast.getTextOfLatestToast())
    }

    @Test fun anOrdinaryShareIsNotRewrittenAsASelection() = withCore { core ->
        val socket = RecordingSocket()
        connect(core, socket)
        deliver(Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, "Shared text"))
        val clipboard = socket.frames.map(::JSONObject).single { it.optString("t") == Proto.T.CLIP }
        assertEquals("Shared text", clipboard.getString("text"))
        assertEquals("Copied on Test Mac", ShadowToast.getTextOfLatestToast())
    }

    private fun connect(core: Core, socket: RecordingSocket) {
        core.link.write("host", Host("mac-test", "Test Mac", "mac", "192.0.2.1", 47800, "pin", "token", 0))
        core.link.write("state", "connected")
        Link::class.java.getDeclaredMethod("setWs", WebSocket::class.java).apply { isAccessible = true }
            .invoke(core.link, socket)
    }

    private fun selection(text: CharSequence) = Intent(Intent.ACTION_PROCESS_TEXT).setType("text/plain")
        .putExtra(Intent.EXTRA_PROCESS_TEXT, text)

    private fun deliver(intent: Intent) {
        Robolectric.buildActivity(ShareActivity::class.java, intent).use { activity ->
            activity.create()
            assertTrue(activity.get().isFinishing)
        }
    }

    private fun withCore(block: (Core) -> Unit) {
        val core = core()
        val instance = Core::class.java.getDeclaredField("instance").apply { isAccessible = true }
        instance.set(null, core)
        try {
            block(core)
        } finally {
            instance.set(null, null)
            core.bg.shutdownNow()
            core.timers.shutdownNow()
            (core.link.read("exec") as ExecutorService).shutdownNow()
        }
    }
}
