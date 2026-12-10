// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
package com.twindesk.android

import android.Manifest
import android.app.Notification
import android.app.NotificationManager
import android.content.BroadcastReceiver
import android.content.Intent
import android.os.BatteryManager
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

// The battery receiver in PhoneInfo, not only its decision function: which extras it reads and
// what its notice says. A phone held at its limit may report NOT_CHARGING while still plugged in,
// and the notice names the level just read, not the saved limit.
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], manifest = Config.NONE)
class ChargeLimitReceiverTest {
    private val app get() = RuntimeEnvironment.getApplication()
    private val nm get() = app.getSystemService(NotificationManager::class.java)
    private lateinit var receiver: BroadcastReceiver

    @Before fun setUp() {
        shadowOf(app).grantPermissions(Manifest.permission.POST_NOTIFICATIONS)
        shadowOf(nm).setNotificationsEnabled(true)
        val core = core(app)
        Notify.channels(app)
        core.store.chargeLimit = LIMIT
        val before = shadowOf(app).registeredReceivers.size
        PhoneInfo(core)
        receiver = shadowOf(app).registeredReceivers.drop(before)
            .first { it.intentFilter.hasAction(Intent.ACTION_BATTERY_CHANGED) }.broadcastReceiver
        nm.cancel(Notify.ID_CHARGE_LIMIT)
    }

    @Test fun alertsWhilePluggedEvenWhenAndroidSaysNotCharging() {
        // Already at the limit. A first reading has no previous level, so it must not alert.
        read(80, plugged = true, status = BatteryManager.BATTERY_STATUS_NOT_CHARGING)
        assertNull("the first reading only sets the baseline", notice())
        read(79, plugged = true, status = BatteryManager.BATTERY_STATUS_NOT_CHARGING)
        assertNull(notice())
        read(80, plugged = true, status = BatteryManager.BATTERY_STATUS_NOT_CHARGING)
        assertEquals(tr("Battery reached {percent}%.", "percent" to 80), noticeText())
    }

    @Test fun noticeNamesTheLevelJustReadNotTheSavedLimit() {
        read(79)
        read(85)
        assertEquals(tr("Battery reached {percent}%.", "percent" to 85), noticeText())
    }

    @Test fun aFullStatusWhileUnpluggedDoesNotAlert() {
        read(79, plugged = true)
        read(80, plugged = false, status = BatteryManager.BATTERY_STATUS_FULL)
        assertNull(notice())
    }

    @Test fun staysQuietAtOrAboveAfterTheCrossing() {
        read(79)
        read(80)
        nm.cancel(Notify.ID_CHARGE_LIMIT)
        read(80)
        assertNull("a level held at the limit is not a new crossing", notice())
        read(85)
        assertNull("nor is one above it", notice())
    }

    private fun read(level: Int, plugged: Boolean = true, status: Int = BatteryManager.BATTERY_STATUS_DISCHARGING) {
        receiver.onReceive(app, Intent(Intent.ACTION_BATTERY_CHANGED)
            .putExtra(BatteryManager.EXTRA_LEVEL, level)
            .putExtra(BatteryManager.EXTRA_SCALE, 100)
            .putExtra(BatteryManager.EXTRA_PLUGGED, if (plugged) BatteryManager.BATTERY_PLUGGED_AC else 0)
            .putExtra(BatteryManager.EXTRA_STATUS, status))
    }

    private fun notice(): Notification? = shadowOf(nm).getNotification(Notify.ID_CHARGE_LIMIT)
    private fun noticeText(): String? = notice()?.extras?.getCharSequence(Notification.EXTRA_TEXT)?.toString()

    private companion object { const val LIMIT = 80 }
}
