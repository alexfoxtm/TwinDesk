// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Where the focus goes when a state push rebuilds the page (MainActivity.render). The page is built
// again from code, so every view is new: the focus is restored by its tag, the identity a control
// keeps across a rebuild. A control the new page no longer has hands the focus to the control nearest
// its old place (the same index in the shorter list, clamped), and a page with no control at all hands
// it back to the rail's selected tab: never to nothing, and never to the rail's first tab, which
// would take the person somewhere they were not.
package com.twindesk.tv

internal object FocusKeeper {
    // previous: the focused control's tag, or null when the focus was on the rail (it stays there).
    // previousIndex: its place among the old page's focusable controls.
    // order: the new page's focusable tags, in order. railTab: the selected tab's tag.
    // take: a pairing code appeared and must be read, even from the rail.
    fun next(previous: String?, previousIndex: Int, order: List<String>, railTab: String, take: Boolean): String? {
        if (previous == null) return if (take) order.firstOrNull() ?: railTab else null
        if (previous in order) return previous
        if (order.isEmpty()) return railTab
        return order[previousIndex.coerceIn(0, order.size - 1)]
    }
}
