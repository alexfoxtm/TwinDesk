package com.twindesk.android

import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class DiagnosticFilesTest {
    @get:Rule val folder = TemporaryFolder()

    @Test fun rotatesFixedEventsAndServesBoundedRanges() {
        val files = DiagnosticFiles(folder.newFolder())
        repeat(8_000) { files.append(it.toLong(), DebugLog.Event.COMPUTER_CONNECTED) }

        val listed = files.list()
        assertEquals(listOf("TwinDesk.log", "TwinDesk.log.1", "TwinDesk.log.2"), listed.map { it.first })
        val (name, expectedSize) = listed.first()
        val expected = "7999 COMPUTER_CONNECTED\n"
        val (size, tail) = files.read(name, expectedSize.toInt() - expected.length, DiagnosticFiles.MAX_BYTES)
        assertEquals(expectedSize, size)
        assertEquals(expected, tail.toString(Charsets.UTF_8))
    }

    @Test fun refusesOtherFilesAndInvalidRanges() {
        val files = DiagnosticFiles(folder.newFolder())
        files.append(1, DebugLog.Event.APP_STARTED)
        assertThrows(IllegalArgumentException::class.java) { files.read("../TwinDesk.log", 0, 1) }
        assertThrows(IllegalArgumentException::class.java) { files.read("TwinDesk.log", 0, DiagnosticFiles.MAX_BYTES + 1) }
        assertThrows(IllegalArgumentException::class.java) { files.read("TwinDesk.log", -1, 1) }
    }
}
