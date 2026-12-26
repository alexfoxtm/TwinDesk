// TwinDesk — GPL-3.0, see LICENSE.
package com.twindesk.android

import org.junit.Assert.assertEquals
import org.junit.Test

class AppCardsTest {
    @Test
    fun appSearchKeepsPriorityAndStableLabelOrderAcrossChanges() {
        val apps = listOf(
            AppList.App("org.one", "Alpha"), AppList.App("org.two", "ALPHA"),
            AppList.App("org.alpha", "Beta"), AppList.App("org.other", "Écran"),
        )
        for (first in listOf(setOf("org.alpha", "org.two"), setOf("org.one", "org.two"), emptySet())) {
            val ordered = prioritizedApps(apps, first)
            for (q in listOf("", "  ", " AlPhA ", "éC", "org.", "missing")) {
                val expected = apps.filter { q.isBlank() || it.label.contains(q.trim(), true) || it.pkg.contains(q.trim(), true) }
                    .sortedWith(compareBy({ it.pkg !in first }, { it.label.lowercase() }))
                assertEquals(expected, matchingApps(ordered, q))
            }
        }
    }
}
