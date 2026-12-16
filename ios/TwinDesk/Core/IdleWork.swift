// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The decisions that keep repeating work from running with nothing to do, as plain
// values so ios/test/idle-work.swift can hold each to its rule without a device: a
// loop runs only while its reason holds, and starts again when the reason returns.
import Foundation

// Peer's one-second timer (Peer.swift): a host session's liveness, a pairing or a
// phone we are waiting for has a deadline, and a temporary host has its 120 s.
// A host that is wanted and could not start is tried again. With none of them there is nothing
// to check, so the timer is not made at all.
enum PeerTick {
    static let every: TimeInterval = 1
    static func needed(hostSession: Bool, pairing: Bool, waiting: Bool,
                       temporaryHostUntil: Date, now: Date, hostMissing: Bool = false) -> Bool {
        hostSession || pairing || waiting || now < temporaryHostUntil || hostMissing
    }
}

// Clip's once-a-second look at the pasteboard's change count (Clip.swift). A copy
// can go nowhere without a session, so the watch lives exactly as long as one.
struct PasteWatch {
    static let every: TimeInterval = 1
    private(set) var running = false
    private(set) var hadSession = false // a copy made between two sessions is not sent to the second
    mutating func update(connected: Bool) -> Bool {
        running = connected
        if connected { hadSession = true }
        return running
    }
}

// The 30-second ask a page makes (Computers.swift, MeshMgr.swift): only while the
// page is looked at, the session that answers it is up, and the app is in front.
struct LookPoll {
    static let every: TimeInterval = 30
    private(set) var looking = 0
    private(set) var linked = false
    private(set) var front = true
    var polling: Bool { looking > 0 && linked && front }
    mutating func look(_ on: Bool) -> Bool {
        looking = max(0, looking + (on ? 1 : -1))
        return polling
    }
    mutating func link(_ up: Bool) -> Bool { linked = up; return polling }
    mutating func setFront(_ on: Bool) -> Bool { front = on; return polling }
}
