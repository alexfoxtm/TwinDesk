// TwinDesk — GPL-3.0, see LICENSE.
package com.twindesk.android

import com.twindesk.android.History.Entry
import org.junit.Assert.assertEquals
import org.junit.Test

class NotifHistoryTest {
    private val now = 1_800_000_000_000L
    private val day = 86_400_000L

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
            History.mergeNotifs(rows, retained.reversed())
            History.insertNotif(rows, post)
            assertEquals(post.id, 1000, rows.count { it.at >= now - 7 * day })
            assertEquals(retained, rows)
        }

        val rows = mutableListOf(expired.copy(id = "42"))
        History.mergeNotifs(rows, listOf(late) + retained.reversed())
        assertEquals(retained, rows)
        val newest = Entry(now, "new", id = "new")
        History.insertNotif(rows, newest)
        assertEquals(listOf(newest) + retained.dropLast(1), rows)
    }
}
