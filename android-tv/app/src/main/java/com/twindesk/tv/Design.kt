// TwinDesk TV — GPL-3.0, see LICENSE.
// The scale of DESIGN.md (material), as on the phone (Ui.kt there), for plain Views: Space and Radius
// in dp, TypeSize in sp. DesignTest compares them with DESIGN.md. Type on a TV starts at s15.
package com.twindesk.tv

import android.content.Context

internal object Space {
    const val s2 = 2
    const val s4 = 4
    const val s8 = 8
    const val s12 = 12
    const val s16 = 16
    const val s20 = 20
    const val s24 = 24
    const val s32 = 32
    const val s40 = 40
    const val s48 = 48
    const val s64 = 64
}

// Many TVs cut off the edges of the picture: what matters stays this far in (Google asks for 48 and 27).
internal object SafeArea {
    const val SIDES = Space.s48
    const val TOP_BOTTOM = Space.s32
}

internal object TypeSize {
    const val s15 = 15f // a hint, the state line: the smallest on a TV
    const val s16 = 16f // text and buttons
    const val s22 = 22f // a heading
    const val s24 = 24f
    const val s26 = 26f // the computer's name
    const val s28 = 28f
    const val s32 = 32f // the page's title
    const val s36 = 36f
    const val s45 = 45f
    const val s57 = 57f
}

internal fun Context.px(dp: Int) = (dp * resources.displayMetrics.density).toInt()
