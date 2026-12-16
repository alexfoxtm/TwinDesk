package com.twindesk.android

import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import java.util.concurrent.AbstractExecutorService
import java.util.concurrent.Callable
import java.util.concurrent.Delayed
import java.util.concurrent.ScheduledExecutorService
import java.util.concurrent.ScheduledFuture
import java.util.concurrent.TimeUnit

// The performance wake and Wi-Fi locks are renewed by a 2 s tick. With a computer disconnected,
// the screen off, or the setting off, that tick has nothing to hold and must not run at all.
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], manifest = Config.NONE)
class PerformanceTickTest {
    @Test fun performanceTickerRunsOnlyWhileASessionNeedsIt() {
        val core = core()
        val timers = FakeTimers()
        core.write("timers", timers)
        core.write("started", true)
        core.store.setFlag("ble", false)
        val refresh = Core::class.java.getDeclaredMethod("updateTimers").apply { isAccessible = true }
        fun update() = refresh.invoke(core)
        // Runs of the 2 s tick in one simulated minute.
        fun runsPerMinute(): Int {
            val before = timers.runs(TICK_MS)
            timers.advance(60_000)
            return timers.runs(TICK_MS) - before
        }

        // (a) the setting is on, no computer connected: nothing to keep awake.
        core.store.setFlag("performance", true)
        update()
        assertEquals("disconnected", 0, runsPerMinute())

        // (b) a network session: 30 renewals a minute.
        core.link.write("state", "connected")
        update()
        assertEquals("connected", 30, runsPerMinute())

        // The session ended: the tick stops.
        core.link.write("state", "idle")
        update()
        assertEquals("session ended", 0, runsPerMinute())

        // (c) the setting is off, even connected.
        core.store.setFlag("performance", false)
        core.link.write("state", "connected")
        update()
        assertEquals("setting off", 0, runsPerMinute())
    }

    @Test fun performanceTickerStartsAgainWhenTheReasonReturnsAndAfterAServiceRestart() {
        val core = core()
        val timers = FakeTimers()
        core.write("timers", timers)
        core.store.setFlag("ble", false)
        core.store.setFlag("performance", true)
        core.link.write("state", "connected")
        val request = Core::class.java.getDeclaredMethod("requestTimers").apply { isAccessible = true }
        fun runsPerMinute(): Int {
            val before = timers.runs(TICK_MS)
            timers.advance(60_000)
            return timers.runs(TICK_MS) - before
        }
        // A service restart loses the armed future; the next start arms from the state it finds.
        fun restart() {
            timers.cancelAll()
            runCatching { core.write("performanceTimer", null) } // absent before the tick was gated
            core.write("started", false)
            core.write("started", true)
            request.invoke(core)
        }

        restart()
        assertEquals(30, runsPerMinute())
        core.link.write("state", "idle")
        request.invoke(core)
        assertEquals(0, runsPerMinute())
        core.link.write("state", "connected")
        request.invoke(core)
        assertEquals("reason returned", 30, runsPerMinute())
        restart()
        assertEquals("after restart", 30, runsPerMinute())
    }

    private companion object {
        const val TICK_MS = 2_000L
    }
}

// A virtual-clock ScheduledExecutorService: periodic work runs when the test advances time.
private class FakeTimers : AbstractExecutorService(), ScheduledExecutorService {
    private class Task(val command: Runnable, val periodMs: Long, var nextAt: Long) {
        @Volatile var cancelled = false
        var runs = 0
    }

    private val tasks = mutableListOf<Task>()
    private var now = 0L

    override fun execute(command: Runnable) = command.run()
    override fun shutdown() {}
    override fun shutdownNow(): MutableList<Runnable> { cancelAll(); return mutableListOf() }
    override fun isShutdown() = false
    override fun isTerminated() = false
    override fun awaitTermination(timeout: Long, unit: TimeUnit) = true

    override fun schedule(command: Runnable, delay: Long, unit: TimeUnit): ScheduledFuture<*> =
        add(command, unit.toMillis(delay), 0L)

    override fun <V : Any?> schedule(callable: Callable<V>, delay: Long, unit: TimeUnit): ScheduledFuture<V> =
        throw UnsupportedOperationException()

    override fun scheduleAtFixedRate(command: Runnable, initialDelay: Long, period: Long, unit: TimeUnit): ScheduledFuture<*> =
        add(command, unit.toMillis(initialDelay), unit.toMillis(period))

    override fun scheduleWithFixedDelay(command: Runnable, initialDelay: Long, delay: Long, unit: TimeUnit): ScheduledFuture<*> =
        add(command, unit.toMillis(initialDelay), unit.toMillis(delay))

    private fun add(command: Runnable, delay: Long, period: Long): ScheduledFuture<*> {
        val task = Task(command, period, now + delay)
        synchronized(tasks) { tasks += task }
        return FakeFuture(task)
    }

    fun runs(periodMs: Long): Int = synchronized(tasks) { tasks.filter { it.periodMs == periodMs }.sumOf { it.runs } }

    fun cancelAll() = synchronized(tasks) { tasks.forEach { it.cancelled = true } }

    fun advance(ms: Long) {
        val end = now + ms
        while (true) {
            val due = synchronized(tasks) {
                tasks.filter { !it.cancelled && it.nextAt <= end }.minByOrNull { it.nextAt }
            } ?: break
            now = due.nextAt
            due.runs++
            if (due.periodMs > 0) due.nextAt += due.periodMs else due.cancelled = true
            due.command.run()
        }
        now = end
    }

    private class FakeFuture(private val task: Task) : ScheduledFuture<Any?> {
        @Volatile private var cancelled = false
        override fun cancel(mayInterrupt: Boolean): Boolean { cancelled = true; task.cancelled = true; return true }
        override fun isCancelled() = cancelled
        override fun isDone() = cancelled
        override fun get(): Any? = null
        override fun get(timeout: Long, unit: TimeUnit): Any? = null
        override fun getDelay(unit: TimeUnit): Long = 0L
        override fun compareTo(other: Delayed): Int = 0
    }
}
