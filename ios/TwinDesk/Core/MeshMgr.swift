// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The mesh's computers, read only (shared/mesh-view.js; android/…/MeshMgr.kt): every computer of the connected
// computer's mesh on Overview › Computers, with whether it's connected and a laptop's battery. An iPhone manages
// nothing in the mesh: no power, pairings, layout or unlock of other computers. It unlocks only the computer it's
// connected to, directly (Core/Unlock.swift, TwinDesk Professional there). Mesh managers are computers.
//   mesh.ask → while Overview is on screen (every 30 s); mesh.view ← the whole mesh
// One-to-one computers (no mesh) never answer: no card.
import Foundation

final class MeshMgr: Feature {
    struct Dev: Identifiable {
        let id, name, os: String
        let me, online: Bool
        var battery: Int? = nil // a laptop's
        var charging = false
    }

    private(set) var view: JSON?
    private var poll = LookPoll()

    // Overview came on screen / went, or the app came to the front / left it: ask
    // only while someone looks (main thread, IdleWork.swift LookPoll).
    func look(_ on: Bool) { syncPoll(poll.look(on)) }
    func setFront(_ on: Bool) { syncPoll(poll.setFront(on)) }

    private var timer: Timer?
    private func syncPoll(_ polling: Bool) {
        timer?.invalidate()
        timer = nil
        guard polling else { return }
        ask()
        timer = Timer.scheduledTimer(withTimeInterval: LookPoll.every, repeats: true) { [weak self] _ in self?.ask() }
    }

    private func ask() { if core.connected { _ = core.send(msg("mesh.ask")) } }

    override func onWelcome(_ host: Computer, _ m: JSON) {
        DispatchQueue.main.async { self.view = nil; self.syncPoll(self.poll.link(true)) }
    }
    override func onClosed() {
        DispatchQueue.main.async { self.view = nil; self.syncPoll(self.poll.link(false)); self.core.changed() }
    }

    override func onMessage(_ t: String, _ m: JSON) -> Bool {
        guard t == "mesh.view" else { return false }
        DispatchQueue.main.async {
            // The same roster every 30 s is not a change: no redraw of every page.
            let same = self.view.map { NSDictionary(dictionary: $0).isEqual(m) } ?? false
            self.view = m
            if !same { self.core.changed() }
        }
        return true
    }

    var devices: [Dev] {
        ((view?["devices"] as? [JSON]) ?? []).map { d in
            Dev(id: d.str("id", max: 64), name: d.str("name", max: 64), os: d.str("os", max: 10), me: d.bool("self"), online: d.bool("online"),
                battery: ((d["battery"] as? NSNumber)?.intValue).flatMap { (0...100).contains($0) ? $0 : nil }, charging: d.bool("charging"))
        }
    }
}
