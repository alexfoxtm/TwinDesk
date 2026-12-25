// TwinDesk TV — GPL-3.0, see LICENSE.
// A row of buttons that goes on to a second line when the TV's text size leaves no room for them all:
// a horizontal LinearLayout squeezes the last one into a strip instead. The remote moves by where
// things are, so left and right walk a line, and up and down go from line to line.
package com.twindesk.tv

import android.content.Context
import android.view.View
import android.view.ViewGroup

/** The first index of each line, for [widths] put one after another in [room]. */
internal fun lineStarts(widths: List<Int>, room: Int): List<Int> {
    val starts = ArrayList<Int>()
    var used = 0
    for ((i, w) in widths.withIndex()) {
        if (i == 0 || used + w > room) { starts.add(i); used = 0 }
        used += w
    }
    return starts
}

internal class FlowRow(context: Context) : ViewGroup(context) {
    private var lines = emptyList<List<View>>()

    private fun margins(v: View) = v.layoutParams as MarginLayoutParams
    private fun wide(v: View) = margins(v).let { v.measuredWidth + it.leftMargin + it.rightMargin }
    private fun high(v: View) = margins(v).let { v.measuredHeight + it.topMargin + it.bottomMargin }

    override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
        val room = if (MeasureSpec.getMode(widthMeasureSpec) == MeasureSpec.UNSPECIFIED) Int.MAX_VALUE else MeasureSpec.getSize(widthMeasureSpec)
        val views = (0 until childCount).map { getChildAt(it) }
        for (v in views) measureChildWithMargins(v, widthMeasureSpec, 0, heightMeasureSpec, 0)
        val starts = lineStarts(views.map(::wide), room)
        lines = starts.mapIndexed { i, from -> views.subList(from, starts.getOrElse(i + 1) { views.size }) }
        setMeasuredDimension(
            resolveSize(lines.maxOfOrNull { it.sumOf(::wide) } ?: 0, widthMeasureSpec),
            resolveSize(lines.sumOf { it.maxOf(::high) }, heightMeasureSpec),
        )
    }

    override fun onLayout(changed: Boolean, left: Int, top: Int, right: Int, bottom: Int) {
        var y = 0
        for (line in lines) {
            val tall = line.maxOf(::high)
            var x = 0
            for (v in line) {
                val m = margins(v)
                val at = y + (tall - high(v)) / 2 + m.topMargin
                v.layout(x + m.leftMargin, at, x + m.leftMargin + v.measuredWidth, at + v.measuredHeight)
                x += wide(v)
            }
            y += tall
        }
    }

    override fun shouldDelayChildPressedState() = false
}
