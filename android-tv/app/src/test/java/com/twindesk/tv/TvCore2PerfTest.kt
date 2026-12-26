// TwinDesk TV — GPL-3.0, see LICENSE.
package com.twindesk.tv

import android.graphics.drawable.GradientDrawable
import android.os.Looper
import android.view.View
import android.widget.TextView
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

// Run this fixture against both versions of MainActivity. The allocation samples warm up
// the redraw before timing it. Only output parity is asserted, never JVM speed.
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], qualifiers = "w960dp-h540dp-land-television-mdpi",
    shadows = [OptionFocusTest.OfflineTv::class], instrumentedPackages = ["com.twindesk.tv"])
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class TvCore2PerfTest {
    @Test fun statusAndPingStayLiveWhenThePageKeyIsUnchanged() {
        Robolectric.buildActivity(MainActivity::class.java).setup().use { controller ->
            val activity = controller.get()
            val link = Tv.get(activity).link
            val redraw = activity.get("redraw") as Function0<*>
            val status = activity.get("status") as TextView
            val line = activity.get("linkLine") as TextView
            val dot = activity.get("dot") as View
            fun color() = (dot.background as GradientDrawable).color!!.defaultColor
            shadowOf(Looper.getMainLooper()).idle()
            allocations("100 unchanged TV redraws") { repeat(100) { redraw() } }
            val clock = java.lang.management.ManagementFactory.getThreadMXBean()
            val times = List(7) {
                val start = clock.currentThreadCpuTime
                repeat(300) { redraw() }
                clock.currentThreadCpuTime - start
            }
            println("300 unchanged redraws median CPU ns=${times.sorted()[3]} samples=$times")
            assertEquals("Not connected", line.text)
            assertEquals(0xFF6E6E76.toInt(), color())
            link.put("message", "Connection failed")
            redraw()
            assertEquals("Connection failed", status.text)
            assertEquals(View.VISIBLE, status.visibility)
            link.put("state", "connecting")
            redraw()
            assertEquals("Connecting…", line.text)
            assertEquals(0xFFFFB020.toInt(), color())
            link.put("state", "connected")
            redraw()
            assertEquals(View.GONE, status.visibility)
            assertEquals("Connected", line.text)
            assertEquals(0xFF34C759.toInt(), color())
            link.put("rttMs", 17L)
            redraw()
            assertEquals("Connected, 17 ms", line.text)
        }
    }

    @Test fun connectionFocusFollowsDiscoveryOrderAndFallsBackWhenAHostLeaves() {
        Robolectric.buildActivity(MainActivity::class.java).setup().use { controller ->
            val activity = controller.get()
            val tv = Tv.get(activity)
            val root = activity.window.decorView
            val main = shadowOf(Looper.getMainLooper())
            repeat(16) { i ->
                val id = "host-$i"
                tv.discovery.found[id] = Found(id, "Desk $i", "mac", "", 1, "", 0, i == 9)
            }
            val tab = root.findViewWithTag<View>("tab:connection")
            assertTrue(tab.requestFocusFromTouch())
            main.idle()
            val first = activity.javaClass.getDeclaredMethod("firstInBody").apply { isAccessible = true }
            val invited = root.findViewWithTag<View>("p:host-9")
            assertNotNull(invited)
            allocations("100 first focus lookups on Connection") {
                repeat(100) { assertSame(invited, first.invoke(activity)) }
            }
            tab.performClick()
            main.idle()
            assertSame(invited, root.findFocus())
            tv.discovery.found.remove("host-9")
            tv.changed()
            main.idle()
            assertEquals("p:host-0", root.findFocus()?.tag)
        }
    }
}
