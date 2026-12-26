// TwinDesk — GPL-3.0, see LICENSE.
package com.twindesk.tv

import org.junit.Assert.assertEquals
import org.junit.Test

class TvCore3PerfTest {
    @Test fun fastFileReadsStayBoundedAndCanDetectExtraBytes() {
        val cap = 256 * 1024
        for (size in listOf(0, 1, 4096, cap - 1)) {
            val buf = fastFileBuffer(size.toLong())
            assertEquals(size + 1, buf.size)
            assertEquals(-1, ByteArray(0).inputStream().read(buf))
            assertEquals(size + 1, ByteArray(size + 1).inputStream().read(buf))
        }
        assertEquals(cap, fastFileBuffer(cap.toLong()).size)
        assertEquals(cap, fastFileBuffer(Long.MAX_VALUE).size)
    }
}
