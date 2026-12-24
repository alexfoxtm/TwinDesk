// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Shizuku's grants (src/shizuku, so the full build only) name the notification listener as Android
// has it: the app's id, then the class's own package, which is not the app's id.
package com.twindesk.android

import android.content.ComponentName
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], manifest = Config.NONE)
class ElevateCommandsTest {
    @Test fun notificationAccessGoesToTheRealListener() {
        val id = "io.github.alexfoxtm.twindesk.android"
        val commands = Elevate::class.java.getDeclaredMethod("commands", String::class.java)
            .apply { isAccessible = true }.invoke(Elevate, id) as List<*>
        val prefix = "cmd notification allow_listener "
        val granted = commands.map { it as String }.filter { it.startsWith(prefix) }.map { ComponentName.unflattenFromString(it.removePrefix(prefix)) }
        val real = ComponentName(id, NotifListener::class.java.name)
        assertEquals("com.twindesk.android.NotifListener", real.className)
        assertEquals(listOf(real, real), granted)
    }
}
