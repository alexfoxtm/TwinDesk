// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
import Foundation

// A reverse Bluetooth invitation (the computer's invite, or a pipe it opened because it cannot
// advertise) may start a session only for the computer last chosen here, and only while nothing
// is linked or linking. Disconnect clears the saved id, so an empty selection is not permission.
enum ReverseBle {
    static func accept(selected: String?, invited: String, linkState: String, linkHost: String?) -> Bool {
        guard !invited.isEmpty, selected == invited, linkState == "idle" else { return false }
        if let linkHost, !linkHost.isEmpty, linkHost != invited { return false }
        return true
    }
}

// One connect attempt. A later Connect or Stop moves the generation, so the earlier timeout
// cannot clear the callback that belongs to the attempt now in progress.
struct BleAttempt {
    private(set) var generation = 0

    mutating func replace() -> Int {
        generation += 1
        return generation
    }

    func owns(_ generation: Int) -> Bool { generation == self.generation }
}
