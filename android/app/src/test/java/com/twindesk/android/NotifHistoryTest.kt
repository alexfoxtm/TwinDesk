// TwinDesk — GPL-3.0, see LICENSE.
package com.twindesk.android

import com.twindesk.android.History.Entry
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class NotifHistoryTest {
    private val now = 1_800_000_000_000L
    private val day = 86_400_000L

    @Test
    fun onlyCompleteClipboardEntriesCanBeCopied() {
        val exact = "a".repeat(20_000)
        val legacy = Entry(now, exact)
        assertTrue(legacy.copy(truncated = false).clipCopyable)
        assertFalse(legacy.copy(truncated = true).clipCopyable)
        assertFalse(legacy.clipCopyable)
        assertTrue(legacy.copy(text = "short").clipCopyable)
    }

    @Test
    fun incomingTimeKeepsValidMillisAndFallsBackToReceipt() {
        val delayed = now - 2 * day + 987
        for (at in listOf(1L, now - 8 * day, delayed, now)) {
            assertEquals(at, History.notifTime(JSONObject().put("at", at), now))
        }
        assertEquals(delayed, History.notifTime(JSONObject().put("at", delayed.toDouble()), now))
        val invalid = listOf(null, JSONObject.NULL, delayed.toString(), true, false, 0, -1, now + 1,
            now + 0.5, Long.MAX_VALUE, Double.NaN, Double.POSITIVE_INFINITY, Double.NEGATIVE_INFINITY)
        val times = invalid.map { at ->
            // JSONObject.put refuses non-finite numbers. Supply those directly at the read boundary.
            val message = if (at is Double && !at.isFinite()) object : JSONObject() {
                override fun opt(key: String): Any? = if (key == "at") at else null
            } else JSONObject().put("at", at)
            History.notifTime(message, now)
        }
        assertEquals(List(invalid.size) { now }, times)
    }

    @Test
    fun futurePostsCannotPinAnIdOnArrivalOrRestore() {
        val future = now + 365 * day
        val rows = mutableListOf<Entry>()
        val valid = Entry(now - 1, "valid", id = "a")
        val expired = Entry(now - 8 * day, "expired", id = "b")
        val saved = listOf(valid.copy(at = future), expired.copy(at = future), valid, expired)
        for (loadTime in listOf(now, now + day)) {
            rows.clear()
            History.mergeNotifs(rows, saved, loadTime)
            assertEquals(listOf(valid, expired), rows)
        }
        val received = History.notifTime(JSONObject().put("at", future), now)
        History.insertNotif(rows, valid.copy(at = received, text = "future"))
        val replacement = valid.copy(at = now + 1, text = "replacement")
        History.insertNotif(rows, replacement)
        assertEquals(listOf(replacement, expired), rows)
    }

    @Test
    fun rollbackPreservesPostAgesThroughRewriteAndReplacement() {
        val savedAt = now + 2 * day
        val recent = Entry(savedAt - 10, "recent", id = "a")
        val older = Entry(savedAt - day, "older", id = "b")
        val boundary = Entry(savedAt - 7 * day, "boundary", id = "c")
        val expired = Entry(boundary.at - 1, "expired", id = "d")
        val session = Entry(now, "session", id = "live")
        val tie = Entry(savedAt, "tie", id = "e")
        val rows = mutableListOf(session)
        History.mergeNotifs(rows, listOf(older, expired, tie, recent, boundary), now, savedAt)
        val expected = listOf(session, tie.copy(at = now), recent.copy(at = now - 10),
            older.copy(at = now - day), boundary.copy(at = now - 7 * day))
        // Simulate pruning and writing the list back on the corrected clock.
        val rewritten = rows.filter { it.at >= now - 7 * day }
        val restored = mutableListOf<Entry>()
        History.mergeNotifs(restored, rewritten, now + day, now)
        assertEquals(expected, restored)
        assertEquals(expired.copy(at = now - 7 * day - 1), rows.last())
        val replacement = recent.copy(at = now + day, text = "replacement")
        History.insertNotif(restored, replacement)
        assertEquals(listOf(replacement, session, tie.copy(at = now), older.copy(at = now - day)),
            restored.filter { it.at >= now - 6 * day })
    }

    @Test
    fun rollbackRejectsUnsubstantiatedTimesAndProtectsKnownIdsBeforeCapping() {
        val savedAt = now + day
        val valid = Entry(now - 1, "valid", id = "a")
        val session = Entry(now - 2, "session", id = "b")
        val future = Entry(savedAt, "future", id = "c")
        val bad = listOf(future.copy(at = savedAt + 1), future.copy(at = Long.MAX_VALUE),
            future.copy(at = 0), future.copy(at = Long.MIN_VALUE))
        for (mtime in listOf(0L, -1L, now - 1, now, Long.MAX_VALUE)) {
            val rows = mutableListOf<Entry>()
            History.mergeNotifs(rows, bad + future + valid, now, mtime)
            assertEquals(listOf(valid), rows)
        }
        val rows = mutableListOf(session)
        val duplicates = listOf(future.copy(id = "a"), future.copy(id = "b"))
        History.mergeNotifs(rows, bad + duplicates + valid + future, now, savedAt)
        assertEquals(listOf(future.copy(at = now), session, valid.copy(at = valid.at - day)), rows)

        val posts = (1..1001).map { Entry(savedAt - it, "post", id = "$it") }
        rows.clear()
        History.mergeNotifs(rows, bad + posts.reversed(), now, savedAt)
        assertEquals(posts.take(1000).map { it.copy(at = it.at - day) }, rows)
    }

    @Test
    fun postTimeOrdersDelayedPostsAndReplacements() {
        val rows = mutableListOf<Entry>()
        val first = Entry(now - 10, "first", id = "a")
        val delayed = Entry(now - 20, "delayed", id = "b")
        val tie = Entry(first.at, "tie", id = "c")
        for (post in listOf(first, delayed, tie)) History.insertNotif(rows, post)
        assertEquals(listOf(tie, first, delayed), rows)

        History.insertNotif(rows, first.copy(at = now - 30, text = "stale"))
        assertEquals(listOf(tie, first, delayed), rows)
        val equal = first.copy(text = "equal")
        History.insertNotif(rows, equal)
        assertEquals(listOf(equal, tie, delayed), rows)
        val newer = delayed.copy(at = now, text = "newer")
        History.insertNotif(rows, newer)
        assertEquals(listOf(newer, equal, tie), rows)

        val blank = Entry(now, "blank")
        repeat(2) { History.insertNotif(rows, blank) }
        assertEquals(listOf(blank, blank, newer, equal, tie), rows)
    }

    @Test
    fun savedAndLivePostsKeepTheNewestThousandThroughLateArrivals() {
        val retained = (1..1000).map { Entry(now - it, "post $it", id = "$it") }
        val late = Entry(now - 60_000, "late", id = "1001")
        val expired = Entry(now - 8 * day, "expired", id = "1002")
        for (post in listOf(expired, expired.copy(id = "42"), late)) {
            val rows = mutableListOf<Entry>()
            History.mergeNotifs(rows, retained.reversed(), now)
            History.insertNotif(rows, post)
            assertEquals(post.id, 1000, rows.count { it.at >= now - 7 * day })
            assertEquals(retained, rows)
        }

        val rows = mutableListOf(expired.copy(id = "42"))
        History.mergeNotifs(rows, listOf(late) + retained.reversed(), now)
        assertEquals(retained, rows)
        val newest = Entry(now, "new", id = "new")
        History.insertNotif(rows, newest)
        assertEquals(listOf(newest) + retained.dropLast(1), rows)
    }
}
