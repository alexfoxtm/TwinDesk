// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Activity (as on the computers and Android): what was copied both ways, the computer's notifications
// shown here, and files received, newest first, with a filter. Built only from what TwinDesk already
// keeps (History.swift, the Received folder): nothing more is recorded for it, and with the module off
// (General › Modules) the page isn't there. A copied item is copied again with a tap.
import SwiftUI

struct ActivityEntry: Identifiable {
    let at: Double; let kind: String; let title: String; let text: String
    var truncated = false
    var copyable: Bool { kind == "clip" && !truncated }
    var preview: String { History.preview(text) }
    var id: String { "\(kind):\(at):\(title.prefix(30))" }
}

struct ActivityView: View {
    @EnvironmentObject var core: Core
    @Environment(\.scenePhase) private var scenePhase
    @State private var kind = "all"
    @State private var receivedFiles: [(name: String, date: Date)] = []
    @AppStorage("activity.on") private var on = true // its own switch: off, nothing is read or listed

    var body: some View {
        let _ = core.tick
        if !on {
            PageScroll(title: tr("Activity")) {
                Toggle(tr("Activity"), isOn: $on).font(.headline).glassCard()
                Text(tr("Activity is off: nothing is read or listed. Turn it on with the switch at the top.")).font(.subheadline).foregroundStyle(.secondary).frame(maxWidth: .infinity, alignment: .leading)
            }
        } else {
            list.task(id: receivedRevision) { await refreshReceived() }
        }
    }

    private var receivedRevision: Int? {
        guard !core.peerMode, scenePhase == .active, kind == "all" || kind == "file" else { return nil }
        return core.files.receivedActivityRevision
    }

    @MainActor private func refreshReceived() async {
        guard receivedRevision != nil else { return }
        do {
            // Coalesce batches completing together, and cancel on navigation or filter changes.
            try await Task.sleep(for: .milliseconds(250))
            let scan = Task.detached(priority: .utility) { try Files.recentReceivedFiles() }
            let files = try await withTaskCancellationHandler {
                try await scan.value
            } onCancel: {
                scan.cancel()
            }
            try Task.checkCancellation()
            receivedFiles = files
        } catch { /* a newer refresh or navigation cancelled this one */ }
    }

    private var list: some View {
        let peer = core.peerMode
        let all = peer ? core.peer.activity : computerActivity()
        let list = Array((peer && kind != "all" ? all.filter { $0.kind == kind } : all).prefix(200))
        return PageScroll(title: tr("Activity")) {
            Toggle(tr("Activity"), isOn: $on).font(.headline).glassCard()
            Text(tr("Clipboard, notifications and files, newest first.")).font(.subheadline).foregroundStyle(.secondary).frame(maxWidth: .infinity, alignment: .leading)
            Picker("", selection: $kind) {
                Text(tr("All")).tag("all")
                Text(tr("Clipboard")).tag("clip")
                Text(tr("Notifications")).tag("notif")
                Text(tr("Files")).tag("file")
            }.pickerStyle(.segmented)
            VStack(spacing: 0) {
                if list.isEmpty {
                    Text(core.peerMode ? tr("Nothing yet") : tr("Turn on Keep history on the Clipboard or Notifications page to keep it after TwinDesk closes"))
                        .font(.subheadline).foregroundStyle(.secondary).frame(maxWidth: .infinity, alignment: .leading).padding(.vertical, 8)
                }
                ForEach(Array(list.enumerated()), id: \.element.id) { i, e in
                    if i > 0 { Divider() }
                    let row = VStack(alignment: .leading, spacing: 3) {
                        Text(e.title).font(.subheadline.weight(.semibold)).foregroundStyle(TDColor.text).lineLimit(1)
                        if !e.text.isEmpty { Text(e.preview).font(.subheadline).foregroundStyle(.secondary).lineLimit(2) }
                        Text(Date(timeIntervalSince1970: e.at).formatted(date: .omitted, time: .shortened) + (e.copyable ? tr(" · tap to copy") : ""))
                            .font(.caption).foregroundStyle(.tertiary)
                    }
                    .frame(maxWidth: .infinity, alignment: .leading).padding(.vertical, 9)
                    if e.copyable {
                        Button { core.clip.write(e.text) } label: { row.contentShape(Rectangle()) }.buttonStyle(.plain)
                    } else {
                        row
                    }
                }
            }.glassCard()
        }
    }

    private func computerActivity() -> [ActivityEntry] {
        let clipboard = core.history.clip()
        let notifications = core.history.notifs()
        let clips = (kind == "all" || kind == "clip" ? clipboard : []).map { entry in
            let title: String
            if entry.dir != "in" { title = tr("Copied here") }
            else if let name = entry.sourceName, !name.isEmpty { title = tr("Copied on {name}", ["name": name]) }
            else { title = tr("Clipboard") }
            return ActivityEntry(at: entry.at, kind: "clip", title: title, text: entry.text, truncated: !entry.clipCopyable)
        }
        let notifs = (kind == "all" || kind == "notif" ? notifications : []).map {
            ActivityEntry(at: $0.at, kind: "notif", title: [$0.app, $0.title].filter { !$0.isEmpty }.joined(separator: ": "), text: $0.text)
        }
        let files = kind == "all" || kind == "file" ? receivedFiles.map {
            ActivityEntry(at: $0.date.timeIntervalSince1970, kind: "file", title: tr("Received {file}", ["file": $0.name]), text: "")
        } : []
        return (clips + notifs + files).sorted { $0.at > $1.at }
    }
}

// General › Modules (as on the computers and Android): a page that's off isn't in the sidebar, the tab
// bar or search. Its feature keeps the switch it has on its own page.
enum Modules {
    static let fixed: Set<Page> = [.overview, .connection, .general, .about]
    private static let key = "modules.off"
    static func off(_ store: Store) -> Set<String> { Set(store.string(key, "").split(separator: ",").map(String.init)) }
    static func isOn(_ p: Page, _ store: Store) -> Bool { fixed.contains(p) || !off(store).contains(p.rawValue) }
    static func set(_ p: Page, _ on: Bool, _ store: Store) {
        var s = off(store)
        if on { s.remove(p.rawValue) } else { s.insert(p.rawValue) }
        store.setString(key, s.sorted().joined(separator: ","))
    }
}
