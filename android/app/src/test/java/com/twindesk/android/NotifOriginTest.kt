// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
package com.twindesk.android

import android.os.Parcel
import android.os.UserHandle
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.experimental.LazyApplication

// NotifOrigin decides, from StatusBarNotification.getUser(), whether the notification came from
// the phone's own user. The Mac refuses to open an app unless this is "own". This proves the
// decision only; no notification listener runs here.
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], manifest = Config.NONE)
@LazyApplication(LazyApplication.LazyLoad.ON)
class NotifOriginTest {
    private fun handle(id: Int): UserHandle {
        val p = Parcel.obtain()
        try {
            p.writeInt(id)
            p.setDataPosition(0)
            return UserHandle.CREATOR.createFromParcel(p)
        } finally {
            p.recycle()
        }
    }

    @Test
    fun ownUserIsOwn() {
        val me = handle(0)
        assertEquals("own", notifUser(me, me))
        assertEquals("a missing user is unknown, never own", "other", notifUser(null, me))
    }

    @Test
    fun workAndCloneUsersAreOther() {
        val me = handle(0)
        assertEquals("a work profile", "other", notifUser(handle(10), me))
        assertEquals("a clone", "other", notifUser(handle(95), me))
        assertEquals("a second full user", "other", notifUser(handle(11), handle(10)))
    }

    @Test
    fun theDuplicateKeySeesTheUser() {
        assertNotEquals(notifDedupeKey("com.a", handle(0), "Hi", "Same text"), notifDedupeKey("com.a", handle(10), "Hi", "Same text"))
        assertEquals(notifDedupeKey("com.a", handle(10), "Hi", "Same text"), notifDedupeKey("com.a", handle(10), "Hi", "Same text"))
    }
}
