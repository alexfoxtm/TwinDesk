// TwinDesk — GPL-3.0, see LICENSE.
// Four phones in Connect with Android, drawn from fake marks: a live session, one that just left,
// one not heard for hours, and a pairing not used for weeks. Each reads differently, and the old
// ones say their age from the saved data. They are never called offline: the pairing still works.
package com.twindesk.android

import android.os.Looper
import android.view.View
import androidx.activity.ComponentActivity
import androidx.compose.foundation.layout.Column
import androidx.compose.ui.platform.ComposeView
import androidx.compose.ui.platform.ViewRootForTest
import androidx.compose.ui.semantics.SemanticsNode
import androidx.compose.ui.semantics.SemanticsProperties
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], manifest = Config.NONE, qualifiers = "w800dp-h1000dp-mdpi")
class PeerPresenceTest {
    private val now = 1_700_000_000_000L
    private val hour = 60 * 60 * 1000L
    private val day = 24 * hour

    private val live = PeerMark(connected = true, paired = true, lastSeen = now - 5 * 60_000)
    private val justLeft = PeerMark(paired = true, lastSeen = now - 3 * hour, endedAt = now - 20_000)
    private val stale = PeerMark(paired = true, lastSeen = now - 3 * hour)
    private val expired = PeerMark(paired = true, lastSeen = now - 40 * day) // a pairing not used for weeks

    @Test
    fun theFourStatesComeFromTheSessionThenItsEndThenLastSeen() {
        assertEquals(PeerPresence.Live, peerPresence(live, now))
        assertEquals(PeerPresence.Recent, peerPresence(justLeft, now))
        assertEquals(PeerPresence.Stale, peerPresence(stale, now))
        assertEquals(PeerPresence.Dormant, peerPresence(expired, now))
        // A beacon from a phone that is here now, but with no session: recent, not stale.
        assertEquals(PeerPresence.Recent, peerPresence(PeerMark(lastSeen = now - 5_000), now))
        // A saved stamp in the future (a clock that moved back) is not an age.
        assertEquals(PeerPresence.Recent, peerPresence(PeerMark(lastSeen = now + 5_000), now))
    }

    @Test
    fun agesAreWordsNotRawTimestamps() {
        assertEquals("just now", peerSeenAgo(now - 20_000, now))
        assertEquals("5 min ago", peerSeenAgo(now - 5 * 60_000, now))
        assertEquals("1 h ago", peerSeenAgo(now - 61 * 60_000, now))
        assertEquals("1 day ago", peerSeenAgo(now - 25 * hour, now))
        assertEquals("3 days ago", peerSeenAgo(now - 3 * day, now))
        assertEquals("just now", peerSeenAgo(now + 5_000, now))
    }

    @Test
    fun rowsReadDifferentlyForLiveJustLeftStaleAndExpired() {
        Robolectric.buildActivity(ComponentActivity::class.java).setup().use { controller ->
            val activity = controller.get()
            val compose = ComposeView(activity).apply {
                setContent {
                    Column {
                        PeerMarkRow("Pocket", "Connected", live, now)
                        PeerMarkRow("Pocket", "Paired · Not nearby", justLeft, now)
                        PeerMarkRow("Tablet", "Paired · Not nearby", stale, now)
                        PeerMarkRow("Old TV", "Paired", expired, now)
                    }
                }
            }
            activity.setContentView(compose)
            controller.visible()
            compose.createComposition()
            shadowOf(Looper.getMainLooper()).idle()
            compose.measure(
                View.MeasureSpec.makeMeasureSpec(800, View.MeasureSpec.EXACTLY),
                View.MeasureSpec.makeMeasureSpec(1000, View.MeasureSpec.EXACTLY),
            )
            compose.layout(0, 0, 800, 1000)
            shadowOf(Looper.getMainLooper()).idle()

            val root = (compose.getChildAt(0) as ViewRootForTest).semanticsOwner.rootSemanticsNode
            val texts = mutableListOf<String>()
            fun collect(node: SemanticsNode) {
                if (node.config.contains(SemanticsProperties.Text)) {
                    texts += node.config[SemanticsProperties.Text].map { it.text }
                }
                node.children.forEach(::collect)
            }
            collect(root)

            assertTrue("a live session says so: $texts", "Connected" in texts)
            assertTrue("a session that just ended says so: $texts", "Paired · Not nearby · Disconnected just now" in texts)
            assertTrue("an old peer carries its age: $texts", "Paired · Not nearby · Last seen 3 h ago" in texts)
            assertTrue("an old pairing carries its age: $texts", "Paired · Last seen 40 days ago" in texts)
            assertTrue("an old pairing is never called offline: $texts", texts.none { it.contains("Offline") || it.contains("Expired") })
        }
    }
}
