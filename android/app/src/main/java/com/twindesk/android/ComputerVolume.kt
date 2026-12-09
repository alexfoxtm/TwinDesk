// TwinDesk — GPL-3.0, see LICENSE.
package com.twindesk.android

import kotlin.math.roundToInt

internal fun reportedComputerVolume(connected: Boolean, level: Double?, can: Boolean?): Double? =
    level?.takeIf { connected && can == true && it.isFinite() && it in 0.0..1.0 }

internal fun nextComputerVolume(level: Double, direction: Int): Double? {
    if (!level.isFinite() || level !in 0.0..1.0 || (direction != 1 && direction != -1)) return null
    val percent = (level * 100).roundToInt()
    return (percent + direction * 5).coerceIn(0, 100) / 100.0
}

internal class ComputerVolume {
    private val ownedKeys = mutableMapOf<Int, Long>()
    private var nextSendAt = 0L
    var target: Double? = null
        private set
    var pendingSendAt: Long? = null
        private set

    fun keyDown(direction: Int, downTime: Long, repeat: Boolean, reported: Double?, now: Long): Boolean {
        if (!repeat) ownedKeys.remove(direction)
        if (repeat && ownedKeys[direction] != downTime) return false
        if (reported == null) return repeat
        val base = target ?: reported
        val next = nextComputerVolume(base, direction) ?: return false
        ownedKeys[direction] = downTime
        target = next
        if (next.percent() != base.percent()) {
            pendingSendAt = maxOf(now, nextSendAt)
        }
        return true
    }

    fun keyUp(direction: Int, downTime: Long): Boolean {
        if (ownedKeys[direction] != downTime) return false
        ownedKeys.remove(direction)
        return true
    }

    fun takeSend(now: Long): Double? {
        val due = pendingSendAt ?: return null
        if (now < due) return null
        pendingSendAt = null
        nextSendAt = now + 150L
        return target
    }

    fun report(level: Double?) {
        // An older report can match a reversal that is still waiting to be sent.
        if (level == null || (pendingSendAt == null && target?.percent() == level.percent())) clearTarget()
    }

    fun clearTarget() {
        target = null
        pendingSendAt = null
    }

    fun clearKeys() = ownedKeys.clear()

    private fun Double.percent(): Int = (this * 100).roundToInt()
}
