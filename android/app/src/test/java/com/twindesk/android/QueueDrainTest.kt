// TwinDesk — GPL-3.0, see LICENSE.
package com.twindesk.android

import java.util.concurrent.CountDownLatch
import java.util.concurrent.ExecutorService
import java.util.concurrent.FutureTask
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicLong
import okhttp3.WebSocket
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], manifest = Config.NONE)
class QueueDrainTest {
    // Make the fallback longer than the test. Only a notification can release the worker.
    private fun blocked(expected: Pair<Boolean, Boolean>, release: (Link, AtomicLong, Thread) -> Unit) {
        val core = core()
        val link = core.link
        val size = AtomicLong(2)
        val socket = object : WebSocket by RecordingSocket() {
            override fun queueSize() = size.get()
        }
        link.write("ws", socket)
        link.write("state", "connected")
        val waiting = CountDownLatch(1)
        val result = FutureTask {
            val room = link.drain.await(1, budget = { waiting.countDown(); 10_000L }) { link.queuedFor(socket) }
            room to Thread.currentThread().isInterrupted
        }
        val thread = Thread(result).apply { isDaemon = true; start() }
        try {
            assertTrue(waiting.await(2, TimeUnit.SECONDS))
            release(link, size, thread)
            assertEquals(expected, result.get(2, TimeUnit.SECONDS))
        } finally {
            thread.interrupt()
            core.bg.shutdownNow()
            core.timers.shutdownNow()
            (link.read("exec") as ExecutorService).shutdownNow()
        }
    }

    @Test fun observedDrainResumesAtTheLimit() = blocked(true to false) { link, size, _ ->
        size.set(1)
        link.drain.observe(link.sessionMarker() as WebSocket)
    }

    @Test fun stopCloseAndInterruptNeverAdmitAnotherWrite() {
        blocked(false to false) { link, _, _ -> link.invalidateReturn() }
        blocked(false to false) { link, _, _ ->
            Link::class.java.getDeclaredMethod("terminalPrimary", WebSocket::class.java)
                .apply { isAccessible = true }.invoke(link, link.sessionMarker())
        }
        blocked(false to true) { _, _, thread -> thread.interrupt() }
    }
}
