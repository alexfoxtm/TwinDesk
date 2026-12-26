// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
package com.twindesk.android

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.experimental.LazyApplication

// A link in shared text is checked as an offer's address before it goes (Rezume.linkIn, the share
// sheet's Open on computer). Robolectric, because the check goes through android.net.Uri, which a
// plain JVM test only stubs.
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], manifest = Config.NONE)
@LazyApplication(LazyApplication.LazyLoad.ON)
class RezumeLinkTest {
    @Test fun aSharedLinkIsCheckedAsAnOfferAddress() {
        assertEquals("https://example.com/x", Rezume.linkIn("see https://example.com/x now"))
        assertEquals("https://example.com/x", Rezume.linkIn("https://example.com/x"))
        assertNull(Rezume.linkIn("no link here"))
        assertNull("no host", Rezume.linkIn("https://"))
        assertNull("longer than an offer's address", Rezume.linkIn("https://example.com/" + "a".repeat(8192)))
        assertNull("http and https only", Rezume.linkIn("file:///etc/passwd"))
    }
}
