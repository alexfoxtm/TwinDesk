// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Savers for screen state that must survive a fold's recreation, for values a Bundle cannot
// carry as they are.
package com.twindesk.android

import androidx.compose.runtime.saveable.Saver
import org.json.JSONObject

// A JSONObject held as UI state (an open thread, a previewed photo, an action being edited) is
// saved as its text and read back when the activity is recreated.
internal val JsonObjectSaver: Saver<JSONObject, String> = Saver(
    save = { it.toString() },
    restore = { JSONObject(it) },
)

// The same for state that may be null (nothing open).
internal val NullableJsonObjectSaver: Saver<JSONObject?, String> = Saver(
    save = { it?.toString() },
    restore = { JSONObject(it) },
)
