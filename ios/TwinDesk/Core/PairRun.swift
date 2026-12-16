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
