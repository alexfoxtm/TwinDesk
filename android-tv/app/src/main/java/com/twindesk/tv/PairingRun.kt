// TwinDesk (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Which pairing answer may still commit. Each start or cancel is a new run, and an answer carries the
// run it was asked in: an answer from an earlier run (the person paired again, or cancelled) writes
// nothing, even when it arrives after the newer pairing began.
package com.twindesk.tv

internal class PairingRun {
    var current = 0
        private set

    fun start(): Int = ++current

    fun cancel() { current++ }

    fun owns(run: Int): Boolean = run == current
}
