// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
package com.twindesk.android

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.experimental.LazyApplication

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], manifest = Config.NONE)
@LazyApplication(LazyApplication.LazyLoad.ON)
class PcMediaTimelineTest {
    @Test fun playingUsesTheReportedRateAndStopsAtTheEnd() {
        val timeline = requireNotNull(PcMedia.Timeline.from(JSONObject("""{"position":10,"duration":18,"rate":2}""")))
        assertEquals(14.0, timeline.positionAt(timeline.sampledAt + 2000, true), 0.0)
        assertEquals(18.0, timeline.positionAt(timeline.sampledAt + 5000, true), 0.0)
        assertEquals(10.0, timeline.positionAt(timeline.sampledAt + 5000, false), 0.0)
    }

    @Test fun legacyOrInvalidTimingKeepsTheTimelineHidden() {
        assertNull(PcMedia.Timeline.from(JSONObject("""{"title":"Track"}""")))
        assertNull(PcMedia.Timeline.from(JSONObject("""{"position":-1,"duration":18}""")))
    }
}
