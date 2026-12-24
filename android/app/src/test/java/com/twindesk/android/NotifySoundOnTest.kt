// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The capture's ongoing notification says what is on: the screen, the sound, both, or neither (a sound
// capture that ended by itself or didn't start, while the service still holds the grant).
package com.twindesk.android

import android.app.Notification
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], manifest = Config.NONE)
class NotifySoundOnTest {
    private fun title(screen: Boolean, sound: Boolean) =
        Notify.soundOn(RuntimeEnvironment.getApplication(), "Desk", screen, sound).extras.getCharSequence(Notification.EXTRA_TITLE).toString()

    @Test fun theTitleSaysWhatIsOn() {
        assertEquals("This phone’s screen and sound are on Desk", title(screen = true, sound = true))
        assertEquals("This phone’s screen is shown on Desk", title(screen = true, sound = false))
        assertEquals("This phone’s sound plays on Desk", title(screen = false, sound = true))
    }

    @Test fun withNeitherOnItDoesNotSayTheSoundPlays() =
        assertEquals("Connected to Desk", title(screen = false, sound = false))
}
