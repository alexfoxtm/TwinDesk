// TwinDesk — GPL-3.0, see LICENSE.
package com.twindesk.android

import android.provider.Settings
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import kotlin.system.measureNanoTime

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], manifest = Config.NONE)
class StoreCacheTest {
    @Test fun repeatedReads() {
        val app = RuntimeEnvironment.getApplication()
        val store = Store(app)
        Settings.Global.putString(app.contentResolver, Settings.Global.DEVICE_NAME, "Living room")
        repeat(10) { store.putHost(Host("mac$it", "Mac $it", "mac", "192.0.2.1", 47800, "fp", "token", 0, tail = listOf("100.64.0.1", "100.64.0.2"))) }
        var total = 0
        fun read() {
            val hosts = store.hosts()
            total += hosts.size + hosts.first().name.length + store.deviceName.length
        }
        repeat(30_000) { read() }
        val times = List(7) { measureNanoTime { repeat(10_000) { read() } } }
        assertEquals(100_000 * (10 + "Mac 9".length + "Living room".length), total)
        println("10k hosts + deviceName median ns=${times.sorted()[3]} samples=$times")
    }

    @Test fun changesAndReturnedCopiesCannotLeaveStaleData() {
        val app = RuntimeEnvironment.getApplication()
        val store = Store(app)
        val other = Store(app)
        val saved = Host("mac", "Office", "mac", "192.0.2.1", 47800, "fp", "token", 0, tail = listOf("100.64.0.1", "100.64.0.2"))
        store.putHost(saved)
        val snapshot = store.hosts()
        val copy = snapshot.single()
        copy.name = "Changed"
        assertEquals("Changed", snapshot.single().name)
        runCatching { (copy.tail as MutableList).clear() }
        assertEquals(saved.tail, store.hosts().single().tail)
        store.putHost(saved.copy(name = "Peer"), "peerHosts")
        assertEquals("Peer", store.hosts("peerHosts").single().name)
        assertEquals("Office", store.hosts().single().name)
        other.putHost(saved.copy(name = "New"))
        assertEquals("New", store.hosts().single().name)
        store.forgetHost(saved.id)
        assertTrue(store.hosts().isEmpty())
        store.putHost(saved)
        assertEquals(1, store.hosts().size)
        app.getSharedPreferences("twindesk", 0).edit().clear().commit()
        assertTrue(store.hosts().isEmpty())

        Settings.Global.putString(app.contentResolver, Settings.Global.DEVICE_NAME, "Office")
        assertEquals("Office", store.deviceName)
        Settings.Global.putString(app.contentResolver, Settings.Global.DEVICE_NAME, "Den")
        assertEquals("Den", store.deviceName)
        other.setDeviceName(" Custom ")
        assertEquals("Custom", store.deviceName)
        store.setDeviceName("")
        assertEquals("Den", store.deviceName)
        Settings.Global.putString(app.contentResolver, Settings.Global.DEVICE_NAME, "")
        Settings.Secure.putString(app.contentResolver, "bluetooth_name", "Phone")
        assertEquals("Phone", store.deviceName)
        Settings.Secure.putString(app.contentResolver, "bluetooth_name", "Fold")
        assertEquals("Fold", store.deviceName)
    }
}
