// TwinDesk — GPL-3.0, see LICENSE.
// A file shared to TwinDesk TV is taken from the launch intent once. Android rebuilds the activity
// with the same intent (night mode, language, text size); the file must not go out a second time,
// and one still waiting for a computer must not be lost. This module has no activity runner, so the
// two entry points are read from the source.
package com.twindesk.tv

import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

class LaunchIntentTest {
    private val source = File("src/main/java/com/twindesk/tv/MainActivity.kt").readText()
    private fun body(start: String) = source.substringAfter(start).substringBefore("\n    }\n")

    @Test
    fun onlyAFreshStartTakesTheSharedFile() {
        val create = body("override fun onCreate(savedInstanceState: Bundle?) {")
        assertTrue(create, Regex("if \\(savedInstanceState == null\\) shared\\(intent\\)").containsMatchIn(create))
        assertTrue("only that call", Regex("shared\\(intent\\)").findAll(create).count() == 1)
        assertTrue("a new share always counts", "shared(intent)" in body("override fun onNewIntent(intent: Intent) {"))
    }

    @Test
    fun aFileStillWaitingSurvivesTheRebuild() {
        assertTrue("pendingShare" in body("override fun onSaveInstanceState(outState: Bundle) {"))
        assertTrue("PENDING_SHARE" in body("override fun onCreate(savedInstanceState: Bundle?) {"))
    }
}
