// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
import Foundation

// One pairing lifetime, as a generation. A computer's id alone is not a pairing: the same id comes
// back with a new certificate and token after a re-pairing, and Forget ends the old one while a
// prompt, callback or write may still be waiting. Work captures the generation it started in and
// commits only while that is still the current one; a welcome for the id or Forget moves it.
struct PairRun {
    private(set) var host = ""
    private(set) var generation = 0

    // A session with this computer is being accepted: everything from before belongs to the
    // earlier pairing, even when the id is the same.
    @discardableResult
    mutating func begin(_ id: String) -> Int {
        host = id
        generation += 1
        return generation
    }

    // The person forgot this computer. Its lifetime ends now, whether or not it is paired again.
    mutating func forget(_ id: String) {
        if host == id { generation += 1 }
    }

    func owns(_ id: String, _ generation: Int) -> Bool {
        host == id && self.generation == generation
    }
}

// The saved pairing a connection started from: its id, certificate and token. A welcome writes
// back only while this is still the saved record, so a Forget or a new pairing that lands while it
// is on the way is not undone. A first pairing starts with nothing saved (nil) and commits only
// while nothing has been saved since.
struct PairRecord: Hashable {
    let id: String
    let fp: String
    let token: String

    func matches(_ other: PairRecord?) -> Bool {
        guard let other else { return false }
        return id == other.id && fp == other.fp && token == other.token
    }

    static func allows(_ started: PairRecord?, saved: PairRecord?) -> Bool {
        guard let started else { return saved == nil }
        return started.matches(saved)
    }
}

// What ending one phone id may drop. The id can be saved in two directions: the record we connect
// with (Peer's peerHosts) and the guest token we issued for it to connect to us (Peer.guests). A
// refused token ends only the direction that was refused, plus any resume of it; a person's Forget
// ends both.
struct PairEnd: Equatable {
    var hostRecord = true
    var guestRecord = false
    var resume = true
    static let refused = PairEnd()
    static let forgotten = PairEnd(hostRecord: true, guestRecord: true, resume: true)

    // Whether this ends the resume or the wait that belongs to `owner`. Another phone's goes on.
    func ends(_ owner: String, _ id: String) -> Bool { resume && !owner.isEmpty && owner == id }

    // The guest entries kept: only a person's Forget removes this id's token.
    func guests<V>(_ all: [String: V], _ id: String) -> [String: V] {
        guard guestRecord else { return all }
        var g = all
        g.removeValue(forKey: id)
        return g
    }
}

// The order of a refused token's cleanup: retire only the exact record, then look at the id again,
// and touch the per-id state only while no replacement took it in between (the link queue can save
// one). An unreadable store touches nothing.
enum PairRefusalResult: Equatable { case kept, unreadable, replaced, cleaned }

enum PairRefusal {
    @discardableResult
    static func run(_ refused: PairRecord,
                    retire: (PairRecord) -> Bool,
                    saved: () -> [PairRecord]?,
                    cleanup: () -> Void) -> PairRefusalResult {
        guard retire(refused) else { return .kept }
        guard let now = saved() else { return .unreadable }
        guard !now.contains(where: { $0.id == refused.id }) else { return .replaced }
        cleanup()
        return .cleaned
    }
}

// A resume window belongs to one phone: its deadline is that phone's. Opening it for another
// phone starts a new deadline instead of inheriting the first one's, and a delayed callback
// checks the owner too.
struct ResumeWindow: Equatable {
    private(set) var owner = ""
    private(set) var until = Date.distantPast

    mutating func open(_ id: String, _ deadline: Date) {
        guard !id.isEmpty else { return }
        if owner != id || until == .distantPast { owner = id; until = deadline }
    }
    mutating func close() { owner = ""; until = .distantPast }
    mutating func close(_ id: String) { if !id.isEmpty && owner == id { close() } }
    func isOpen(_ id: String, at now: Date) -> Bool { !id.isEmpty && owner == id && now < until }
}
