// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
import Foundation

// The authenticated Mac's read-only roster. The connection route owns every reply and timer.
final class Computers: Feature {
    struct Device: Identifiable, Equatable {
        let id: String
        let name: String
        let os: String
        let online: Bool
        let connected: Bool
    }

    private(set) var devices: [Device] = []
    private var route: Link.FileRoute?
    private var poll = LookPoll()
    var visible: Bool { route.map { core.link.fileRouteCurrent($0) } == true && !devices.isEmpty }

    func look(_ on: Bool) { syncPoll(poll.look(on)) }
    func setFront(_ on: Bool) { syncPoll(poll.setFront(on)) }

    // The 30-second ask runs only while the page is looked at, in front, and a
    // session answers (IdleWork.swift LookPoll): it starts when all three hold and
    // stops when one ends.
    private var timer: Timer?
    private func syncPoll(_ polling: Bool) {
        timer?.invalidate()
        timer = nil
        guard polling else { return }
        ask()
        timer = Timer.scheduledTimer(withTimeInterval: LookPoll.every, repeats: true) { [weak self] _ in self?.ask() }
    }

    private func ask() {
        guard let captured = core.link.fileRoute() else { return }
        _ = core.link.sendFile(msg("mesh.ask"), route: captured)
    }

    override func onWelcome(_ host: Computer, _ m: JSON) {
        devices = []
        route = nil
        syncPoll(poll.link(true))
    }

    override func onClosed() {
        devices = []
        route = nil
        syncPoll(poll.link(false))
        core.changed()
    }

    override func onMessage(_ t: String, _ m: JSON) -> Bool {
        guard t == "mesh.view" else { return false }
        guard let captured = m["_filesRoute"] as? Link.FileRoute, core.link.fileRouteCurrent(captured) else { return true }
        if m["_meshReset"] as? Bool == true {
            devices = []
            route = captured
            if poll.polling { ask() }
            core.changed()
            return true
        }
        guard let list = m["devices"] as? [JSON], list.count <= 64 else { return true }
        var ids = Set<String>()
        var next: [Device] = []
        for member in list {
            guard let id = member["id"] as? String, id.range(of: #"^[A-Za-z0-9_.:-]{1,64}\z"#, options: .regularExpression) != nil,
                  ids.insert(id).inserted, let name = member["name"] as? String,
                  !name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
                  name.count <= 100, name.rangeOfCharacter(from: .controlCharacters) == nil else { return true }
            let os = member.str("os", max: 10)
            guard ["mac", "win", "linux"].contains(os) else { continue }
            next.append(Device(id: id, name: name, os: os, online: member.bool("online"), connected: member.bool("self")))
        }
        route = captured
        let sorted = next.sorted { a, b in a.connected != b.connected ? a.connected : a.name.localizedStandardCompare(b.name) == .orderedAscending }
        // Every 30 s the roster comes again: redraw only when it says something new.
        guard sorted != devices else { return true }
        devices = sorted
        core.changed()
        return true
    }
}
