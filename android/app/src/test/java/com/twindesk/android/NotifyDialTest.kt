// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A code dialled on the computer waits here as a notification. Android drops one whose channel was
// never made, so the channel is made with the others at start, not by the first other request.
package com.twindesk.android

import android.app.NotificationManager
import android.content.Intent
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], manifest = Config.NONE)
class NotifyDialTest {
    @Test fun aDialledCodeHasItsChannelFromTheStart() {
        val ctx = RuntimeEnvironment.getApplication()
        val nm = Notify.nm(ctx)
        Notify.channels(ctx)

        Notify.dial(ctx, "*#06#", Intent(Intent.ACTION_DIAL))

        val posted = nm.activeNotifications.single { it.id == Notify.ID_DIAL }
        assertEquals(Notify.CH_ASK, posted.notification.channelId)
        val channel = nm.getNotificationChannel(posted.notification.channelId)
        assertNotNull("Android drops a notification on a channel nobody made", channel)
        assertEquals(NotificationManager.IMPORTANCE_HIGH, channel.importance)
    }
}
