// TwinDesk — GPL-3.0, see LICENSE.
// Fast-file pull runs on the pulls pool while cancel, pause and disconnect run on io. Parking or
// aborting an active pull must wait until pulls exits before touching FileResume.Receive or its
// sink, and an early cancel before call creation or execute must stop the call and still clean up.
package com.twindesk.tv

import android.os.Handler
import android.os.Looper
import com.twindesk.android.Proto
import okhttp3.Call
import okhttp3.Callback
import okhttp3.EventListener
import okhttp3.MediaType
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.Protocol
import okhttp3.Request
import okhttp3.Response
import okhttp3.ResponseBody
import okio.BufferedSource
import okio.Timeout
import okio.buffer
import okio.source
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import java.io.File
import java.io.IOException
import java.io.InputStream
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.CountDownLatch
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger
import kotlin.reflect.KClass

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35])
class FilePullRaceTest {
    private val executorsToClose = mutableListOf<ExecutorService>()
    private val tempFiles = mutableListOf<File>()

    @After
    fun tearDown() {
        for (ex in executorsToClose) ex.shutdownNow()
        for (f in tempFiles) f.delete()
    }

    private class Harness {
        val tv: Tv = bare(Tv::class.java)
        val link: Link = bare(Link::class.java)
        val files: Files
        val io: ExecutorService
        val pulls: ExecutorService
        @Suppress("UNCHECKED_CAST") val incoming: MutableMap<String, Any>
        @Suppress("UNCHECKED_CAST") val draining: MutableMap<String, Any>
        @Suppress("UNCHECKED_CAST") val partials: MutableMap<String, Any>

        init {
            link.put("state", "connected")
            link.put("endpoint", "127.0.0.1" to 44443)
            link.put("fxToken", "0123456789abcdef0123456789abcdef")
            link.put("host", Host("mac-1", "Studio Mac", "mac", "127.0.0.1", 44443, "fp", "tok"))
            link.put("ws", null)
            tv.put("link", link)
            tv.put("main", Handler(Looper.getMainLooper()))
            tv.put("watchers", mutableSetOf<() -> Unit>())
            files = Files(tv)
            io = files.get("io") as ExecutorService
            pulls = files.get("pulls") as ExecutorService
            @Suppress("UNCHECKED_CAST")
            incoming = files.get("incoming") as MutableMap<String, Any>
            @Suppress("UNCHECKED_CAST")
            draining = files.get("draining") as MutableMap<String, Any>
            @Suppress("UNCHECKED_CAST")
            partials = files.get("partials") as MutableMap<String, Any>
        }

        fun drainIo() {
            io.submit {}.get(5, TimeUnit.SECONDS)
        }

        fun addIncoming(id: String, size: Long, sink: FileResume.Sink, file: File): Any {
            val recv = FileResume.Receive(size, sink)
            val cls = Class.forName("com.twindesk.tv.Files\$Incoming")
            val ctor = cls.declaredConstructors.first().apply { isAccessible = true }
            val inc = ctor.newInstance(id, "batch-$id", file.name, file.name, "mac-1", size, recv, null, file)
            incoming[id] = inc
            return inc
        }
    }

    private fun newHarness(): Harness = Harness().also {
        executorsToClose.add(it.io)
        executorsToClose.add(it.pulls)
    }

    private fun newTempFile(name: String): File =
        File.createTempFile("tv-pull-race-$name-", ".bin").also { tempFiles.add(it) }

    // Sink that checks for concurrent access between write() and read()/truncate()/close() and
    // forbids any write() after close(). Optionally pauses inside write() once blockAtBytes are written.
    private class GuardedSink(
        private val blockAtBytes: Long = -1L,
        val writeBlocked: CountDownLatch = CountDownLatch(1),
        val releaseWrite: CountDownLatch = CountDownLatch(1),
    ) : FileResume.Sink {
        private var buf = ByteArray(0)
        private val activeWrites = AtomicInteger(0)
        private val activeOther = AtomicInteger(0)
        val closed = AtomicBoolean(false)
        val readCount = AtomicInteger(0)
        val truncateCount = AtomicInteger(0)
        val closeCount = AtomicInteger(0)
        val errors = CopyOnWriteArrayList<String>()
        private val blockedOnce = AtomicBoolean(false)

        override fun read(off: Long, b: ByteArray, len: Int): Int {
            readCount.incrementAndGet()
            activeOther.incrementAndGet()
            try {
                if (activeWrites.get() > 0) errors.add("read raced active write")
                if (closed.get()) errors.add("read after close")
                if (off >= buf.size) return -1
                val n = minOf(len.toLong(), buf.size - off).toInt()
                System.arraycopy(buf, off.toInt(), b, 0, n)
                return n
            } finally {
                activeOther.decrementAndGet()
            }
        }

        override fun write(off: Long, b: ByteArray, len: Int) {
            activeWrites.incrementAndGet()
            try {
                if (closed.get()) errors.add("write after close")
                if (activeOther.get() > 0) errors.add("write raced read/truncate/close")
                val need = (off + len).toInt()
                if (buf.size < need) buf = buf.copyOf(need)
                System.arraycopy(b, 0, buf, off.toInt(), len)
                if (blockAtBytes >= 0 && need >= blockAtBytes && blockedOnce.compareAndSet(false, true)) {
                    writeBlocked.countDown()
                    if (!releaseWrite.await(5, TimeUnit.SECONDS)) errors.add("timed out waiting to release write")
                    if (closed.get()) errors.add("closed while write was still running")
                    if (activeOther.get() > 0) errors.add("read/truncate/close ran while write was still running")
                }
            } finally {
                activeWrites.decrementAndGet()
            }
        }

        override fun truncate(off: Long) {
            truncateCount.incrementAndGet()
            activeOther.incrementAndGet()
            try {
                if (activeWrites.get() > 0) errors.add("truncate raced active write")
                if (closed.get()) errors.add("truncate after close")
                buf = buf.copyOf(off.toInt())
            } finally {
                activeOther.decrementAndGet()
            }
        }

        override fun close() {
            closeCount.incrementAndGet()
            activeOther.incrementAndGet()
            try {
                if (activeWrites.get() > 0) errors.add("close raced active write")
                closed.set(true)
            } finally {
                activeOther.decrementAndGet()
            }
        }
    }

    // Controllable OkHttp Call backed by an InputStream that stops with IOException when cancelled.
    private class FakeCall(
        private val req: Request,
        private val payload: ByteArray,
        private val chunkSize: Int = 256 * 1024,
        private val pauseAfterAllBytes: Boolean = false,
    ) : Call {
        val executeCount = AtomicInteger(0)
        val cancelCount = AtomicInteger(0)
        val finished = CountDownLatch(1)
        private val cancelled = AtomicBoolean(false)
        private val unblocked = CountDownLatch(1)

        override fun request(): Request = req
        override fun isExecuted(): Boolean = executeCount.get() > 0
        override fun isCanceled(): Boolean = cancelled.get()
        override fun timeout(): Timeout = Timeout.NONE
        override fun clone(): Call = FakeCall(req, payload, chunkSize, pauseAfterAllBytes)
        override fun enqueue(responseCallback: Callback) = throw UnsupportedOperationException()
        override fun addEventListener(eventListener: EventListener) {}

        override fun cancel() {
            cancelled.set(true)
            cancelCount.incrementAndGet()
            unblocked.countDown()
        }

        override fun execute(): Response {
            executeCount.incrementAndGet()
            if (cancelled.get()) {
                finished.countDown()
                throw IOException("Canceled")
            }
            val stream = object : InputStream() {
                private var pos = 0
                override fun read(): Int {
                    val one = ByteArray(1)
                    return if (read(one, 0, 1) < 0) -1 else one[0].toInt() and 0xff
                }
                override fun read(b: ByteArray, off: Int, len: Int): Int {
                    if (cancelled.get()) throw IOException("Canceled")
                    if (pos >= payload.size) {
                        if (pauseAfterAllBytes) {
                            unblocked.await(5, TimeUnit.SECONDS)
                            if (cancelled.get()) throw IOException("Canceled")
                        }
                        return -1
                    }
                    val n = minOf(len, chunkSize, payload.size - pos)
                    System.arraycopy(payload, pos, b, off, n)
                    pos += n
                    return n
                }
                override fun close() {
                    finished.countDown()
                }
            }
            val body = object : ResponseBody() {
                override fun contentType(): MediaType = "application/octet-stream".toMediaType()
                override fun contentLength(): Long = payload.size.toLong()
                override fun source(): BufferedSource = stream.source().buffer()
            }
            return Response.Builder()
                .request(req)
                .protocol(Protocol.HTTP_1_1)
                .code(200)
                .message("OK")
                .body(body)
                .build()
        }

        override fun <T : Any> tag(type: KClass<T>): T? = null
        override fun <T> tag(type: Class<out T>): T? = null
        override fun <T : Any> tag(type: KClass<T>, computeIfAbsent: () -> T): T = computeIfAbsent()
        override fun <T : Any> tag(type: Class<T>, computeIfAbsent: () -> T): T = computeIfAbsent()
    }

    private fun waitUntil(predicate: () -> Boolean) {
        val deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(5)
        while (!predicate() && System.nanoTime() < deadline) Thread.sleep(5)
        assertTrue("timed out waiting for condition", predicate())
    }

    @Test
    fun pauseDuringWriteDefersParkUntilPullExits() {
        val h = newHarness()
        val size = 10L * 1024 * 1024 // 4 ranges: 3M, 3M, 3M, 1M
        val sentBytes = 3 * 1024 * 1024 + 16 * 1024
        val payload = ByteArray(sentBytes) { ((it * 17 + 3) and 0xff).toByte() }
        val sink = GuardedSink(blockAtBytes = sentBytes.toLong())
        val file = newTempFile("pause")
        h.addIncoming("p1", size, sink, file)

        lateinit var call: FakeCall
        h.files.pullClient = {
            Call.Factory { req -> FakeCall(req, payload, pauseAfterAllBytes = true).also { call = it } }
        }

        h.files.onMessage(Proto.T.FILE_PULL, JSONObject().put("id", "p1"))
        assertTrue("write should block inside pull", sink.writeBlocked.await(5, TimeUnit.SECONDS))

        // Pause while pull is inside sink.write(): must cancel the call and NOT touch the sink yet.
        h.files.cancelled("p1", pause = true)
        h.drainIo()
        assertTrue(h.incoming.isEmpty())
        assertEquals(1, call.cancelCount.get())
        assertEquals(0, sink.readCount.get())
        assertEquals(0, sink.truncateCount.get())
        assertEquals(0, sink.closeCount.get())
        assertTrue(h.partials.isEmpty())

        // Let write finish and pull unwind; park() runs safely on io afterward.
        sink.releaseWrite.countDown()
        assertTrue(call.finished.await(5, TimeUnit.SECONDS))
        waitUntil { sink.closed.get() }
        h.drainIo()

        assertEquals(emptyList<String>(), sink.errors.toList())
        assertEquals(1, sink.closeCount.get())
        assertEquals(1, sink.truncateCount.get())
        assertTrue(sink.readCount.get() > 0)
        assertEquals(1, h.partials.size)
        val partial = h.partials.values.single()
        assertEquals(3L * 1024 * 1024, partial.get("off"))
        assertTrue(file.exists())
        assertTrue(h.draining.isEmpty())
    }

    @Test
    fun abortDuringWriteDefersCloseAndDropUntilPullExits() {
        val h = newHarness()
        val size = 10L * 1024 * 1024
        val payload = ByteArray(3 * 1024 * 1024 + 16 * 1024) { 42 }
        val sink = GuardedSink(blockAtBytes = 256L * 1024)
        val file = newTempFile("abort")
        h.addIncoming("a1", size, sink, file)

        lateinit var call: FakeCall
        h.files.pullClient = {
            Call.Factory { req -> FakeCall(req, payload, pauseAfterAllBytes = true).also { call = it } }
        }

        h.files.onMessage(Proto.T.FILE_PULL, JSONObject().put("id", "a1"))
        assertTrue(sink.writeBlocked.await(5, TimeUnit.SECONDS))

        h.files.cancelled("a1", pause = false)
        h.drainIo()
        assertTrue(h.incoming.isEmpty())
        assertEquals(1, call.cancelCount.get())
        assertEquals(0, sink.closeCount.get())
        assertTrue("file must not be deleted while pull is still writing", file.exists())

        sink.releaseWrite.countDown()
        assertTrue(call.finished.await(5, TimeUnit.SECONDS))
        waitUntil { sink.closed.get() }
        h.drainIo()

        assertEquals(emptyList<String>(), sink.errors.toList())
        assertEquals(1, sink.closeCount.get())
        assertEquals(0, sink.truncateCount.get())
        assertTrue(h.partials.isEmpty())
        assertFalse("aborted file must be deleted after pull exits", file.exists())
        assertTrue(h.draining.isEmpty())
    }

    @Test
    fun onClosedDuringWriteDefersParkUntilPullExits() {
        val h = newHarness()
        val size = 10L * 1024 * 1024
        val sentBytes = 3 * 1024 * 1024 + 8 * 1024
        val payload = ByteArray(sentBytes) { (it and 0xff).toByte() }
        val sink = GuardedSink(blockAtBytes = sentBytes.toLong())
        val file = newTempFile("closed")
        h.addIncoming("c1", size, sink, file)

        lateinit var call: FakeCall
        h.files.pullClient = {
            Call.Factory { req -> FakeCall(req, payload, pauseAfterAllBytes = true).also { call = it } }
        }

        h.files.onMessage(Proto.T.FILE_PULL, JSONObject().put("id", "c1"))
        assertTrue(sink.writeBlocked.await(5, TimeUnit.SECONDS))

        h.files.onClosed()
        h.drainIo()
        assertTrue(h.incoming.isEmpty())
        assertEquals(1, call.cancelCount.get())
        assertEquals(0, sink.readCount.get())
        assertEquals(0, sink.truncateCount.get())
        assertEquals(0, sink.closeCount.get())

        sink.releaseWrite.countDown()
        assertTrue(call.finished.await(5, TimeUnit.SECONDS))
        waitUntil { sink.closed.get() }
        h.drainIo()

        assertEquals(emptyList<String>(), sink.errors.toList())
        assertEquals(1, sink.closeCount.get())
        assertEquals(1, sink.truncateCount.get())
        assertEquals(1, h.partials.size)
        assertTrue(file.exists())
        assertTrue(h.draining.isEmpty())
    }

    @Test
    fun abortOverridesDeferredParkWhilePullIsActive() {
        val h = newHarness()
        val size = 10L * 1024 * 1024
        val sentBytes = 3 * 1024 * 1024 + 8 * 1024
        val payload = ByteArray(sentBytes) { 7 }
        val sink = GuardedSink(blockAtBytes = sentBytes.toLong())
        val file = newTempFile("override")
        h.addIncoming("o1", size, sink, file)

        lateinit var call: FakeCall
        h.files.pullClient = {
            Call.Factory { req -> FakeCall(req, payload, pauseAfterAllBytes = true).also { call = it } }
        }

        h.files.onMessage(Proto.T.FILE_PULL, JSONObject().put("id", "o1"))
        assertTrue(sink.writeBlocked.await(5, TimeUnit.SECONDS))

        // First pause (PARK), then abort (ABORT) before pull exits: ABORT must win.
        h.files.cancelled("o1", pause = true)
        h.files.cancelled("o1", pause = false)
        h.drainIo()
        assertEquals(0, sink.closeCount.get())

        sink.releaseWrite.countDown()
        assertTrue(call.finished.await(5, TimeUnit.SECONDS))
        waitUntil { sink.closed.get() }
        h.drainIo()

        assertEquals(emptyList<String>(), sink.errors.toList())
        assertEquals(1, sink.closeCount.get())
        assertEquals(0, sink.truncateCount.get())
        assertTrue(h.partials.isEmpty())
        assertFalse(file.exists())
        assertTrue(h.draining.isEmpty())
    }

    @Test
    fun earlyCancelBeforePullRunsSkipsHttpCallAndCleansUp() {
        val h = newHarness()
        val singlePulls = Executors.newSingleThreadExecutor()
        executorsToClose.add(singlePulls)
        h.files.put("pulls", singlePulls)

        val barrierStarted = CountDownLatch(1)
        val releaseBarrier = CountDownLatch(1)
        singlePulls.execute {
            barrierStarted.countDown()
            releaseBarrier.await(5, TimeUnit.SECONDS)
        }
        assertTrue(barrierStarted.await(5, TimeUnit.SECONDS))

        val sink = GuardedSink()
        val file = newTempFile("early-before-run")
        h.addIncoming("e1", 1024L, sink, file)

        val newCallCount = AtomicInteger(0)
        h.files.pullClient = {
            Call.Factory { req ->
                newCallCount.incrementAndGet()
                FakeCall(req, ByteArray(1024))
            }
        }

        // Queue pull on io (pulling becomes true, task sits behind barrier on pulls with stop == null).
        h.files.onMessage(Proto.T.FILE_PULL, JSONObject().put("id", "e1"))
        h.drainIo()

        // Cancel before pulls ever begins running the task.
        h.files.cancelled("e1", pause = false)
        h.drainIo()
        assertTrue(h.incoming.isEmpty())
        assertEquals(0, sink.closeCount.get())

        releaseBarrier.countDown()
        singlePulls.submit {}.get(5, TimeUnit.SECONDS)
        h.drainIo()

        assertEquals(0, newCallCount.get())
        assertEquals(1, sink.closeCount.get())
        assertFalse(file.exists())
        assertEquals(emptyList<String>(), sink.errors.toList())
        assertTrue(h.draining.isEmpty())
    }

    @Test
    fun cancelRacingNewCallCancelsImmediatelyWithoutExecute() {
        val h = newHarness()
        val sink = GuardedSink()
        val file = newTempFile("early-newcall")
        h.addIncoming("e2", 1024L, sink, file)

        val inNewCall = CountDownLatch(1)
        val releaseNewCall = CountDownLatch(1)
        var createdCall: FakeCall? = null
        h.files.pullClient = {
            Call.Factory { req ->
                val c = FakeCall(req, ByteArray(1024))
                createdCall = c
                inNewCall.countDown()
                assertTrue(releaseNewCall.await(5, TimeUnit.SECONDS))
                c
            }
        }

        h.files.onMessage(Proto.T.FILE_PULL, JSONObject().put("id", "e2"))
        assertTrue(inNewCall.await(5, TimeUnit.SECONDS))

        // Cancel on io while pulls is inside client.newCall() (before f.stop is installed).
        h.files.onClosed()
        h.drainIo()
        assertEquals(0, sink.closeCount.get())

        releaseNewCall.countDown()
        waitUntil { sink.closed.get() }
        h.drainIo()

        val call = createdCall
        assertNotNull(call)
        assertEquals(1, call!!.cancelCount.get())
        assertEquals(0, call.executeCount.get())
        assertEquals(1, sink.closeCount.get())
        assertFalse(file.exists())
        assertEquals(emptyList<String>(), sink.errors.toList())
        assertTrue(h.draining.isEmpty())
    }

    @Test
    fun nonPullingTransfersStillParkAndDropImmediately() {
        val h = newHarness()
        val size = 10L * 1024 * 1024
        val rangeData = ByteArray(3 * 1024 * 1024) { 11 }

        val parkSink = GuardedSink()
        val parkFile = newTempFile("nonpull-park")
        val incPark = h.addIncoming("np1", size, parkSink, parkFile)
        val recvPark = incPark.get("r") as FileResume.Receive
        recvPark.chunk(rangeData, 0, null)

        val dropSink = GuardedSink()
        val dropFile = newTempFile("nonpull-drop")
        h.addIncoming("np2", 4096L, dropSink, dropFile)

        h.files.cancelled("np1", pause = true)
        h.files.cancelled("np2", pause = false)
        h.drainIo()

        assertEquals(1, parkSink.closeCount.get())
        assertEquals(1, parkSink.truncateCount.get())
        assertEquals(1, h.partials.size)
        assertTrue(parkFile.exists())

        assertEquals(1, dropSink.closeCount.get())
        assertFalse(dropFile.exists())
        assertTrue(h.incoming.isEmpty())
        assertTrue(h.draining.isEmpty())
        assertEquals(emptyList<String>(), parkSink.errors.toList())
        assertEquals(emptyList<String>(), dropSink.errors.toList())
    }
}
