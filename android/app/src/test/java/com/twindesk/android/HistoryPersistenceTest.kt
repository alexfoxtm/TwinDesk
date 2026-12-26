// TwinDesk — GPL-3.0, see LICENSE.
package com.twindesk.android

import androidx.compose.runtime.AbstractApplier
import androidx.compose.runtime.Composition
import androidx.compose.runtime.Recomposer
import java.io.File
import java.lang.management.ManagementFactory
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.SecretKeySpec
import kotlin.coroutines.EmptyCoroutineContext
import kotlin.system.measureNanoTime
import org.junit.After
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], manifest = Config.NONE)
class HistoryPersistenceTest {
    private val core = core()
    private val key = KeyGenerator.getInstance("AES").apply { init(256) }.generateKey()
    private val now = System.currentTimeMillis()
    private fun file(name: String) = File(core.ctx.filesDir, "history-$name.enc")

    @After fun stop() {
        core.bg.shutdownNow()
        core.timers.shutdownNow()
    }

    private fun seed(h: History) {
        repeat(500) {
            h.addClip("in", it.toString().padEnd(4096, 'x'))
            h.addNotif("n$it", "App", "Title", "message $it", now - it)
        }
    }

    @Test fun burstAndUnrelatedRecompositions() {
        // Replay the previous two-snapshot writer serially so concurrent renames can't
        // corrupt the baseline. Both paths use the same JSON, AES-GCM and real files.
        val old = History(core) { key }
        seed(old)
        var oldBytes = 0L
        var oldSeals = 0
        fun write(name: String, entries: List<History.Entry>) {
            val cipher = Cipher.getInstance("AES/GCM/NoPadding")
            cipher.init(Cipher.ENCRYPT_MODE, key)
            val tmp = File(file(name).path + ".tmp")
            tmp.writeBytes(cipher.iv + cipher.doFinal(old.encode(entries)))
            check(tmp.renameTo(file(name)))
            oldBytes += file(name).length()
            oldSeals++
        }
        fun add(h: History, i: Int) = h.addNotif("burst$i", "App", "Title", "burst $i", now)
        val before = measureNanoTime {
            repeat(50) {
                add(old, it)
                write("old-clip", old.clip())
                write("old-notifs", old.notifs())
            }
        }

        val seals = AtomicInteger()
        var fired: CountDownLatch? = null
        val h = History(core) {
            seals.incrementAndGet()
            fired?.countDown()
            key
        }
        seed(h)
        h.setSave(true)
        h.flushNow()
        val original = file("clip").readBytes()
        val rev = h.clipRevision
        seals.set(0)
        fired = CountDownLatch(1)
        val after = measureNanoTime {
            repeat(50) { add(h, it) }
            assertTrue(fired.await(10, TimeUnit.SECONDS))
            h.flushNow() // join the scheduled writer
        }
        val bytes = file("notifs").length()
        val burstSeals = seals.get()
        println("burst before seals=$oldSeals bytes=$oldBytes ms=${before / 1e6} after seals=$burstSeals bytes=$bytes ms=${after / 1e6}")
        assertEquals(100, oldSeals)
        assertEquals(1, burstSeals)
        assertTrue(oldBytes >= 50 * bytes)
        assertEquals(rev, h.clipRevision)
        assertArrayEquals(original, file("clip").readBytes())
        val restored = History(core) { key }
        assertEquals(h.clip(), restored.clip())
        assertEquals(h.notifs(), restored.notifs())
        assertEquals(550, restored.notifCount())
        benchmarkReads(h)

        // Both producers can be first to open the saved history after a restart.
        val restart = History(core) { key }
        val clip = core.bg.submit { restart.addClip("in", "new clip") }
        val notif = core.bg.submit { add(restart, 50) }
        clip.get(10, TimeUnit.SECONDS)
        notif.get(10, TimeUnit.SECONDS)
        restart.flushNow()
        val reread = History(core) { key }
        assertEquals(501, reread.clipCount())
        assertEquals(551, reread.notifCount())
    }

    // Measure only the count and filter work on the composing thread, including the first miss.
    private fun benchmarkReads(h: History) {
        val bean = ManagementFactory.getThreadMXBean() as com.sun.management.ThreadMXBean
        val recomposer = Recomposer(EmptyCoroutineContext)
        val composition = Composition(object : AbstractApplier<Unit>(Unit) {
            override fun insertTopDown(index: Int, instance: Unit) = Unit
            override fun insertBottomUp(index: Int, instance: Unit) = Unit
            override fun move(from: Int, to: Int, count: Int) = Unit
            override fun remove(index: Int, count: Int) = Unit
            override fun onClear() = Unit
        }, recomposer)
        try {
            var baseline = 0L
            for (cached in listOf(false, true)) {
                var bytes = 0L
                var nanos = 0L
                var total = 0
                repeat(1000) { tick ->
                    composition.setContent {
                        val start = bean.currentThreadAllocatedBytes
                        nanos += measureNanoTime {
                            total += if (cached) h.clipCount() + h.notifCount() else h.clip().size + h.notifs().size
                            val rows = if (cached) rememberHistoryRows(h, false, "burst") else h.notifs().filter { e ->
                                listOf(e.text, e.title, e.app).any { it.contains("burst", ignoreCase = true) }
                            }
                            total += rows.size
                        }
                        bytes += bean.currentThreadAllocatedBytes - start
                        check(total == (tick + 1) * 1100)
                    }
                }
                assertEquals(1_100_000, total)
                if (cached) assertTrue(bytes * 10 < baseline) else baseline = bytes
                println("reads cached=$cached bytes=$bytes ms=${nanos / 1e6}")
            }
        } finally {
            composition.dispose()
            recomposer.cancel()
        }
    }

    @Test fun clearDisableAndFailedSealsFenceDelayedAndRunningWriters() {
        var secret: SecretKey = key
        val h = History(core) { secret }
        h.setSave(true)
        h.addClip("in", "discard")
        h.addNotif("1", "App", "", "keep", now)
        h.clear("clip")
        h.flushNow()
        assertFalse(file("clip").exists())
        val saved = file("notifs").readBytes()
        h.addClip("in", "keep")
        core.store.setFlag("exited", true)
        assertTrue(file("clip").exists())
        assertArrayEquals(saved, file("notifs").readBytes())

        secret = SecretKeySpec(ByteArray(3), "AES")
        h.addNotif("2", "App", "", "retry", now)
        h.flushNow()
        assertArrayEquals(saved, file("notifs").readBytes())
        assertFalse(File(file("notifs").path + ".tmp").exists())
        secret = key
        h.flushNow()
        assertEquals(2, History(core) { key }.notifCount())

        // Stop the provider inside Cipher.init, after opening the temporary file.
        val entered = CountDownLatch(1)
        val release = CountDownLatch(1)
        secret = object : SecretKey by key {
            override fun getEncoded(): ByteArray {
                entered.countDown()
                check(release.await(10, TimeUnit.SECONDS))
                return key.encoded
            }
        }
        h.addClip("out", "in flight")
        val writer = core.bg.submit { h.flushNow() }
        try {
            assertTrue(entered.await(10, TimeUnit.SECONDS))
            h.clear("clip")
            assertEquals(0, h.clipCount())
            h.addNotif("3", "App", "", "pending", now)
            h.setSave(false)
        } finally {
            release.countDown()
        }
        writer.get(10, TimeUnit.SECONDS)
        // An orderly shutdown runs outstanding delayed writes and drops cancelled ones.
        core.bg.shutdown()
        assertTrue("history writers did not finish", core.bg.awaitTermination(10, TimeUnit.SECONDS))
        assertEquals(3, h.notifCount()) // turning saving off keeps session history
        assertTrue(core.ctx.filesDir.listFiles()!!.none { it.name.startsWith("history-") })
    }
}
