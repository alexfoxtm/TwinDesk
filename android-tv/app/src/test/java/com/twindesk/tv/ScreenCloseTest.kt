// TwinDesk (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A session that ends is not still playing: Screen.onClosed clears the picture state it kept.
package com.twindesk.tv

import org.junit.Assert.assertFalse
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], manifest = Config.NONE)
class ScreenCloseTest {
    @Test
    fun aClosedSessionIsNotPlaying() {
        val screen = Tv.get(RuntimeEnvironment.getApplication()).screen
        val playing = Screen::class.java.getDeclaredField("playing")
        playing.isAccessible = true
        playing.setBoolean(screen, true)
        screen.onClosed()
        assertFalse("the ended session is not playing", screen.playing)
    }
}
