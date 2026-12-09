// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
package com.twindesk.android

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class FsBrowseMoveTest {
    @get:Rule val storage = TemporaryFolder()

    @Test fun movesIntoAnotherFolderAndBackToStorageTop() {
        val source = storage.newFile("note.txt").apply { writeText("note") }
        val docs = storage.newFolder("Docs")
        val rename = { from: java.io.File, to: java.io.File ->
            assertTrue(from.renameTo(to))
            ""
        }

        assertEquals("", FsBrowse.move(storage.root, source, "Docs", rename))
        val moved = docs.resolve(source.name)
        assertFalse(source.exists())
        assertEquals("note", moved.readText())

        assertEquals("", FsBrowse.move(storage.root, moved, "", rename))
        assertFalse(moved.exists())
        assertEquals("note", source.readText())
    }

    @Test fun refusesRootTraversalDescendantsAndCollisionsBeforeRenaming() {
        val source = storage.newFolder("Docs")
        storage.newFolder("Docs", "Sub")
        storage.newFolder("Other", "Docs")
        for ((item, to) in listOf(storage.root to "Other", source to "..", source to "Docs", source to "Docs/Sub", source to "Other")) {
            val error = FsBrowse.move(storage.root, item, to) { _, _ -> error("Unexpected rename for $item to $to") }
            assertTrue("Expected refusal for $item to $to", error.isNotEmpty())
            assertTrue(item.isDirectory)
        }
    }
}
