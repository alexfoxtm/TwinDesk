// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A widget reference belongs to one pairing lifetime, not to a device id: a re-pair under the same
// id and certificate retires it, while a reconnect of the same pairing keeps it.
package com.twindesk.android

import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], manifest = Config.NONE)
class StoreWidgetPairTest {
    @Test fun aNewLifetimeRetiresTheWidgetPair() {
        val store = Store(RuntimeEnvironment.getApplication())
        store.putHost(Host("mac", "Mac", "mac", "192.0.2.1", 47800, "fp", "token-one", 0))
        val saved = store.hosts().first()
        val revision = store.bindWidgetPair(saved)
        assertNotNull(revision)
        assertTrue(store.hasWidgetPair(saved.id, revision!!))

        store.putHost(saved.copy(token = "token-two", pairLifetime = "")) // a re-pair carries no lifetime

        assertFalse("a new pairing inherited the widget reference", store.hasWidgetPair(saved.id, revision))
    }

    @Test fun aReconnectOfTheSamePairingKeepsIt() {
        val store = Store(RuntimeEnvironment.getApplication())
        store.putHost(Host("mac", "Mac", "mac", "192.0.2.1", 47800, "fp", "token", 0))
        val saved = store.hosts().first()
        val revision = store.bindWidgetPair(saved)!!

        store.putHost(saved.copy(address = "192.0.2.2"))

        assertTrue(store.hasWidgetPair(saved.id, revision))
    }
}
