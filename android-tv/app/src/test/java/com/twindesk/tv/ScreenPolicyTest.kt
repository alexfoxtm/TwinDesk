// TwinDesk — GPL-3.0, see LICENSE.
// What the TV tells a computer about its viewer. A computer that hears nothing takes the TV for an
// old viewer that is watching, and streams to nobody: so each session starts with the answer.
package com.twindesk.tv

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

class ScreenPolicyTest {
    @Test
    fun noViewerSaysSo() = assertEquals(listOf<Pair<String, Any>>("accept" to false), ScreenPolicy.fields(false, 1920, 1080))

    @Test
    fun anOpenViewerGivesItsSize() =
        assertEquals(listOf<Pair<String, Any>>("accept" to true, "width" to 3840, "height" to 2160), ScreenPolicy.fields(true, 3840, 2160))

    // Tv needs a device (its Context, WebView and sockets), so the call itself is read from the source.
    @Test
    fun everySessionStartsWithThePolicy() {
        val tv = File("src/main/java/com/twindesk/tv/Tv.kt").readText()
        val welcome = tv.substringAfter("override fun onWelcome(host: Host) {").substringBefore("\n    }\n")
        assertTrue(welcome, "screen.onWelcome()" in welcome)
        val web = File("src/main/java/com/twindesk/tv/Web.kt").readText()
        assertTrue(Regex("fun onWelcome\\(\\)\\s*(=|\\{)\\s*tellPolicy\\(\\)").containsMatchIn(web))
    }
}
