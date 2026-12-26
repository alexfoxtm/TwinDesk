// TwinDesk — GPL-3.0, see LICENSE.
// The computer cancels a file this TV is sending. The file thread is busy with that very send, so
// the file leaves the queue at once: the send looks there before each piece and stops.
package com.twindesk.tv

import okhttp3.WebSocket
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.lang.reflect.Proxy
import java.util.concurrent.CountDownLatch
import java.util.concurrent.ExecutorService
import java.util.concurrent.TimeUnit

class FileCancelTest {
    private val files = Files(bare(Tv::class.java))
    @Suppress("UNCHECKED_CAST") private val outgoing = files.get("outgoing") as MutableList<Any>

    @Suppress("UNCHECKED_CAST") private val outgoingType = Class.forName("com.twindesk.tv.Files\$Outgoing") as Class<Any>

    private fun sending(id: String): Any = bare(outgoingType).also {
        it.put("id", id)
        it.put("state", "sending")
        outgoing.add(it)
    }

    @Test fun cancellationWhileBackpressuredStopsBeforeTheNextChunk() {
        val link = bare(Link::class.java)
        link.put("state", "connected")
        var active = true
        val socket = Proxy.newProxyInstance(WebSocket::class.java.classLoader, arrayOf(WebSocket::class.java)) { _, method, _ ->
            check(method.name == "queueSize")
            if (active) {
                active = false // cancelled while the queue was full
                2L * 1024 * 1024
            } else 0L
        }
        link.put("ws", socket)
        assertFalse(link.awaitFileCapacity { active })
    }

    @Test
    fun cancelReachesASendThatHoldsTheFileThread() {
        val io = files.get("io") as ExecutorService
        val started = CountDownLatch(1)
        val hold = CountDownLatch(1)
        io.execute { started.countDown(); hold.await() }
        assertTrue(started.await(5, TimeUnit.SECONDS))
        val stopped = sending("a")
        val other = sending("b")
        try {
            files.cancelled("a", pause = false)
            assertFalse(outgoing.contains(stopped))
            assertEquals(listOf(other), outgoing.toList())
            files.cancelled("b", pause = true)
            assertTrue(outgoing.isEmpty())
        } finally {
            hold.countDown()
            io.shutdown()
        }
        assertTrue(io.awaitTermination(5, TimeUnit.SECONDS))
    }
}
