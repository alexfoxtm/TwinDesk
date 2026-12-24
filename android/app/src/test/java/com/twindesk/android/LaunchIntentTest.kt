// TwinDesk — GPL-3.0, see LICENSE.
// A notification's page (or "Install the update") is opened once. Android rebuilds the activity with
// the same intent when dark mode or the language changes: that is not a second tap.
package com.twindesk.android

import android.app.Application
import android.content.Intent
import android.os.Bundle
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], application = Application::class)
class LaunchIntentTest {
    private val app get() = RuntimeEnvironment.getApplication()
    private val core = core()
    private val instance = Core::class.java.getDeclaredField("instance").apply { isAccessible = true }
    private fun launch() = Intent(app, MainActivity::class.java).putExtra("tab", "Media")

    @Before fun install() {
        core.write("started", true)
        instance.set(null, core)
        MainActivity.openTab.value = null
    }

    @After fun close() {
        MainActivity.openTab.value = null
        instance.set(null, null)
        core.bg.shutdownNow()
        core.timers.shutdownNow()
    }

    @Test
    fun aRebuiltActivityDoesNotOpenThePageAgain() {
        val first = Robolectric.buildActivity(MainActivity::class.java, launch()).create()
        assertEquals("Media", MainActivity.openTab.value)
        MainActivity.openTab.value = null // the page was opened, and the person moved on
        first.destroy()

        val again = Robolectric.buildActivity(MainActivity::class.java, launch()).create(Bundle())
        assertNull(MainActivity.openTab.value)

        // A new tap on a notification still opens its page.
        again.newIntent(launch())
        assertEquals("Media", MainActivity.openTab.value)
        again.destroy()
    }
}
