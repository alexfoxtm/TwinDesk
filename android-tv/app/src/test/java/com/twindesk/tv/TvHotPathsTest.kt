// TwinDesk — GPL-3.0, see LICENSE.
package com.twindesk.tv

import android.graphics.PathMeasure
import android.os.Looper
import java.lang.management.ManagementFactory
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

// Compare the three workloads on both production trees with :app:testDebugUnitTest
// --tests '*offerGenerationAndSdp*' --tests '*dragFollowedByTap*' --tests '*burstsOfChanges*'.
// Allocation on the calling thread only. No network, hardware decoder or wall-clock assertions.
internal fun allocations(label: String, run: () -> Unit) {
    val bean = ManagementFactory.getThreadMXBean() as com.sun.management.ThreadMXBean
    repeat(3) { run() }
    val bytes = List(7) {
        val start = bean.currentThreadAllocatedBytes
        run()
        bean.currentThreadAllocatedBytes - start
    }
    println("$label median bytes=${bytes.sorted()[3]} samples=$bytes")
}

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35])
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class TvHotPathsTest {
    @Test fun offerGenerationAndSdpStayWithEachQueuedOffer() {
        val tv = Tv.get(RuntimeEnvironment.getApplication())
        val screen = Screen(tv)
        val host = WebHost(tv.ctx, "viewer.html", tv)
        screen.put("host", host)
        val queue = host.get("queue") as MutableList<*>
        val main = shadowOf(Looper.getMainLooper())
        val sdp = "v=0\r\n" + "a=rtpmap:96 H264/90000\r\n".repeat(128)
        var generation = 0
        fun offer(i: Int) = JSONObject().put("t", "rtc.offer").put("sdp", if (i % 2 == 0) sdp else "v=0")
            .put("session", i).put("viewerGeneration", -1)
        try {
            allocations("100 screen offers including enqueue") {
                repeat(100) { screen.onMessage("rtc.offer", offer(it)) }
                main.idle()
                assertEquals(100, queue.size)
                queue.forEachIndexed { i, item ->
                    val m = item as JSONObject
                    assertEquals(++generation, m.getInt("viewerGeneration"))
                    assertEquals(i, m.getInt("session"))
                    assertEquals(if (i % 2 == 0) sdp else "v=0", m.getString("sdp"))
                }
                queue.clear()
            }
            screen.onMessage("rtc.offer", offer(0))
            host.destroy()
            main.idle()
            assertTrue(queue.isEmpty())
        } finally {
            if (!host.closed) host.destroy()
            main.idle()
        }
    }

    @Test fun dragFollowedByTapUsesOnlyCurrentPoints() {
        val input = InputService()
        val service = shadowOf(input)
        service.setCanDispatchGestures(true)
        allocations("100 remote drags of 120 moves, through up") {
            repeat(100) {
                input.touch("d", 10f, 20f)
                repeat(120) { input.touch("m", 11f + it, 20f) }
                input.touch("u", 140f, 20f)
            }
        }
        val gestures = service.gesturesDispatched
        assertEquals(1000, gestures.size)
        fun length() = PathMeasure(service.gesturesDispatched.last().description().getStroke(0).path, false).length
        assertEquals(130f, length(), 0.01f)
        input.touch("d", 4f, 9f)
        input.touch("u", 5f, 9f)
        assertEquals(0f, length(), 0.01f)
    }

    @Test fun interruptedLongDragDropsStorageAndIgnoresLateUp() {
        val input = InputService()
        val service = shadowOf(input)
        service.setCanDispatchGestures(true)
        fun capacity() = (input.get("points") as FloatArray).size
        val retained = capacity()
        input.touch("d", 1f, 1f)
        repeat(1000) { input.touch("m", 2f + it, 1f) }
        assertTrue(capacity() > retained)
        input.onInterrupt()
        assertEquals(retained, capacity())
        input.touch("m", 3f, 1f)
        input.touch("u", 4f, 1f)
        assertTrue(service.gesturesDispatched.isEmpty())
    }
}
