// TwinDesk — GPL-3.0, see LICENSE.
package com.twindesk.android

import com.twindesk.android.History.Entry
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Test

class NotifHistoryTest {
    private val now = 1_800_000_000_000L
    private val day = 86_400_000L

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
