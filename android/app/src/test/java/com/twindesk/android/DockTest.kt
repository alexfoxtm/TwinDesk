// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
package com.twindesk.android

import androidx.compose.foundation.layout.WindowInsetsSides
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Test

// The Apps row's fallback art: a missing or unusable icon shows the app name's first grapheme.
class DockTest {
    // Never half of a grapheme: a lone UTF-16 high surrogate from an emoji would render as a
    // broken box. A blank name still has a dignified fallback.
    @Test fun anAppsInitialKeepsTheFirstWholeGrapheme() {
        assertEquals("🧭", appInitial("🧭 Compass"))
        assertEquals("A", appInitial("  archive"))
        assertEquals("?", appInitial("   "))
    }

    // The handle and the tiles pad every side a bar or cutout can take in landscape. The bounds
    // themselves need a Compose test rule, which this project does not have.
    @Test fun theDockInsetsIncludeTheSides() {
        assertEquals(WindowInsetsSides.Bottom + WindowInsetsSides.Horizontal, DockHandleInsets)
        assertNotEquals(WindowInsetsSides.Bottom, DockHandleInsets)
    }
}
