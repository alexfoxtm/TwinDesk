// TwinDesk — GPL-3.0, see LICENSE.
package com.twindesk.android

import java.util.concurrent.ConcurrentLinkedQueue
import kotlin.system.measureNanoTime
import org.junit.Test

class OutgoingPerfTest {
    // The JVM android.jar has no concrete Uri. The queue only needs the id and state.
    private fun offers(n: Int): List<Files.Outgoing> {
        val unsafe = Class.forName("sun.misc.Unsafe").getDeclaredField("theUnsafe").apply { isAccessible = true }.get(null)
        val allocate = unsafe.javaClass.getMethod("allocateInstance", Class::class.java)
        val id = Files.Outgoing::class.java.getDeclaredField("id").apply { isAccessible = true }
        return List(n) {
            val file = allocate.invoke(unsafe, Files.Outgoing::class.java) as Files.Outgoing
            id.set(file, java.util.UUID.randomUUID().toString())
            file.state = "offered"
            file
        }
    }

    private fun legacyNames(names: List<String>): List<String> {
        val seen = mutableSetOf<String>()
        return names.map { name ->
            var n = name
            var i = 2
            while (!seen.add(n)) n = name.substringBeforeLast('.') + " ${i++}" +
                name.substringAfterLast('.', "").let { if (it.isEmpty()) "" else ".$it" }
            n
        }
    }

    @Test fun cancelledAndDuplicateAcceptsNeverReachThePump() {
        val queue = Files.OutgoingQueue()
        val (cancelled, accepted, pending) = offers(3)
        listOf(cancelled, accepted, pending).forEach(queue::add)
        check(queue.accept(cancelled) && queue.accept(accepted))
        check(queue.remove(cancelled) && !queue.accept(cancelled))
        check(queue[cancelled.id] == null && !queue.contains(cancelled))
        check(!queue.accept(accepted))
        check(queue.next() === accepted && queue.next() == null)
        check(queue.contains(accepted) && queue.remove(accepted) && !queue.remove(accepted))
        check(queue.snapshot() == listOf(pending))
    }

    @Test fun duplicateNamesAndQueueOperations() {
        val mixed = listOf("a.jpg", "a 2.jpg", "a.jpg", "a 3.jpg", "a.jpg", "a.", "a.", ".x", ".x", "a", "a")
        check(legacyNames(mixed) == mixed.map(Files.OfferNames()::unique))
        val names = List(2000) { "photo.jpg" }
        val files = offers(names.size)
        val ids = files.map { String(it.id.toCharArray()) }
        // The quadratic reference sees identical input in every round.
        val expected: List<String>
        val oldNames = measureNanoTime { expected = legacyNames(names) }
        println("n=${names.size} ms reference names ${oldNames/1e6}")
        repeat(8) {
            val actual: List<String>
            val newNames = measureNanoTime { actual = names.map(Files.OfferNames()::unique) }
            check(expected == actual)
            val old = ConcurrentLinkedQueue(files)
            val indexed = Files.OutgoingQueue()
            files.forEach { it.state = "offered"; indexed.add(it) }
            val oldAccept = measureNanoTime { for (id in ids) old.first { it.photoSocket == null && it.id == id }.state = "accepted" }
            files.forEach { it.state = "offered" }
            val newAccept = measureNanoTime { for (id in ids) check(indexed.accept(indexed[id]!!)) }
            val oldContains = measureNanoTime { repeat(8) { for (f in files) check(old.contains(f)) } }
            val newContains = measureNanoTime { repeat(8) { for (f in files) check(indexed.contains(f)) } }
            val oldDone = measureNanoTime { for (id in ids.asReversed()) check(old.remove(old.first { it.id == id })) }
            val newDone = measureNanoTime { for (id in ids.asReversed()) check(indexed.remove(indexed[id]!!)) }
            check(indexed.next() == null && indexed.snapshot().isEmpty())
            println("n=${names.size} ms names ${newNames/1e6} before/after " +
                "accept ${oldAccept/1e6}/${newAccept/1e6} contains(8) ${oldContains/1e6}/${newContains/1e6} " +
                "done(reverse) ${oldDone/1e6}/${newDone/1e6}")
        }
    }
}
