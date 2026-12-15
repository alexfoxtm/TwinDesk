// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Files: send from Files or Photos, what's going and what came, and the Received folder in the
// Files app (On My \(Device.word) › TwinDesk › Received).
import SwiftUI
import PhotosUI
import UIKit
import UniformTypeIdentifiers

struct FilesView: View {
    @EnvironmentObject var core: Core
    @Environment(\.dynamicTypeSize) private var typeSize
    @State private var picking = false
    @State private var photos: [PhotosPickerItem] = []

    var body: some View {
        // PageScroll measures the page, so a resized Split View picks one column or two (and an
        // accessibility text size keeps one) exactly as the other pages do.
        PageScroll(title: tr("File Sharing")) {
            Columns {
                sendButtons

                if let o = core.fclip.offer {
                    VStack(alignment: .leading, spacing: 10) {
                        Label(tr("Copied on {name}", ["name": core.host?.name ?? tr("the computer")]), systemImage: "doc.on.doc").font(.headline)
                        Text(o.files == 1 ? (o.names.first ?? tr("1 file")) : tr("{files} items", ["files": o.files]))
                            .lineLimit(2)
                            .truncationMode(.middle)
                            .fixedSize(horizontal: false, vertical: true)
                            .foregroundStyle(.secondary)
                        Button(tr("Save to this {device}", ["device": Device.word])) { core.fclip.save() }.primaryButton()
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .glassCard(tint: .blue)
                }

                Button { openReceived() } label: {
                    HStack {
                        Image(systemName: "folder.fill").foregroundStyle(.blue).glassChip(42, tint: .blue)
                        VStack(alignment: .leading) {
                            Text(tr("Received")).font(.body.weight(.semibold))
                            // The destination is the last word, so no line limit: at a large
                            // German size in a 320 pt column it wraps past two lines.
                            Text(tr("Files › On My {device} › TwinDesk", ["device": Device.word]))
                                .font(.caption)
                                .foregroundStyle(.secondary)
                                .multilineTextAlignment(.leading)
                        }
                        Spacer()
                        Image(systemName: "arrow.up.forward.app").foregroundStyle(.secondary)
                    }
                }
                .buttonStyle(.plain).glassCard().hoverLift()

                if core.connected {
                    Label(Device.isPad ? tr("Or drag files here from Files, Photos or Safari") : tr("Or drag files onto TwinDesk from another app"),
                          systemImage: "hand.draw")
                        .font(.subheadline).foregroundStyle(.secondary)
                        .multilineTextAlignment(.center)
                        .fixedSize(horizontal: false, vertical: true)
                        .frame(maxWidth: .infinity).padding(.vertical, 22)
                        .overlay(RoundedRectangle(cornerRadius: 22, style: .continuous).strokeBorder(style: StrokeStyle(lineWidth: 1.5, dash: [6, 5])).foregroundStyle(.secondary.opacity(0.5)))
                }
            } right: {
                if !core.files.batches.isEmpty {
                    // Built once here, not once per row: each Cancel is then a lookup.
                    let cancels = cancelLabels()
                    SectionTitle(text: tr("Transfers"))
                    VStack(spacing: 14) {
                        ForEach(core.files.batches.prefix(30), id: \.rowID) { b in transfer(b, cancels) }
                    }
                    .glassCard()
                }
            }
        }
        .fileImporter(isPresented: $picking, allowedContentTypes: [.item], allowsMultipleSelection: true) { r in
            if case .success(let urls) = r { for u in urls { core.files.adopt(u) }; core.files.flushShares() }
        }
        .onChange(of: photos) { items in
            guard !items.isEmpty else { return }
            photos = []
            Task {
                for it in items { if let f = try? await it.loadTransferable(type: PickedFile.self) { await MainActor.run { core.files.adopt(f.url) } } }
                await MainActor.run { core.files.flushShares() }
            }
        }
    }

    // Both send actions stay fully labelled: side by side while they fit, one above the other at
    // an accessibility text size (which a narrow Split View can reach).
    private var sendButtons: some View {
        let buttons = Group {
            Button { picking = true } label: {
                Label(tr("Files"), systemImage: "folder.badge.plus").frame(maxWidth: .infinity)
            }
            .primaryButton().controlSize(.large).keyboardShortcut("o", modifiers: .command)
            PhotosPicker(selection: $photos, maxSelectionCount: 50, matching: .any(of: [.images, .videos])) {
                Label(tr("Photos"), systemImage: "photo.on.rectangle").frame(maxWidth: .infinity)
            }
            .secondaryButton().controlSize(.large)
        }
        return Group {
            if typeSize.isAccessibilitySize {
                VStack(spacing: 12) { buttons }
            } else {
                HStack(spacing: 12) { buttons }
            }
        }
        .disabled(!core.connected)
    }

    private func transfer(_ b: Files.Batch, _ cancels: [UUID: String]) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            // The name gives way first; the state and Cancel keep their size. When even those do
            // not fit (an accessibility size in a narrow Split View), they move under the name.
            ViewThatFits(in: .horizontal) {
                HStack(alignment: .firstTextBaseline, spacing: 8) {
                    transferIcon(b)
                    transferName(b)
                    Spacer(minLength: 8)
                    transferState(b).fixedSize()
                    transferCancel(b, cancels).fixedSize()
                }
                VStack(alignment: .leading, spacing: 8) {
                    HStack(alignment: .firstTextBaseline, spacing: 8) {
                        transferIcon(b)
                        transferName(b)
                    }
                    HStack(spacing: 8) {
                        transferState(b)
                        Spacer(minLength: 8)
                        transferCancel(b, cancels)
                    }
                }
            }
            if !b.finished { ProgressView(value: b.progress) }
            Text(ByteCountFormatter.string(fromByteCount: b.bytes, countStyle: .file) + (b.count > 1 ? tr(" · {count} items", ["count": b.count]) : ""))
                .font(.caption2).foregroundStyle(.secondary)
        }
    }

    private func transferIcon(_ b: Files.Batch) -> some View {
        Image(systemName: b.dir == "in" ? "arrow.down.circle.fill" : "arrow.up.circle.fill").foregroundStyle(b.dir == "in" ? .green : .blue)
    }

    // A 200-unit file name keeps its ending (the extension) and gets two lines, not one ellipsis.
    private func transferName(_ b: Files.Batch) -> some View {
        Text(b.name)
            .lineLimit(2)
            .truncationMode(.middle)
            .fixedSize(horizontal: false, vertical: true)
    }

    private func transferState(_ b: Files.Batch) -> some View {
        Text(b.finished ? (b.ok ? tr("Done") : b.cancelled ? tr("Cancelled") : tr("Failed")) : "\(Int(b.progress * 100))%")
            .font(.caption).foregroundStyle(b.ok || b.cancelled ? Color.secondary : Color.orange)
    }

    @ViewBuilder private func transferCancel(_ b: Files.Batch, _ cancels: [UUID: String]) -> some View {
        if b.dir == "out" && !b.finished {
            // Several sends can run at once, so each Cancel names the transfer it stops.
            // Only the leaf: a folder send keeps relative paths in b.name.
            let leaf: () -> String = {
                let name = (b.name as NSString).lastPathComponent
                return name.isEmpty ? b.name : name
            }
            Button(tr("Cancel"), role: .destructive) { core.files.cancel(b.id) }
                .secondaryButton().controlSize(.small)
                .accessibilityLabel(cancels[b.rowID] ?? tr("Cancel sending {name}", ["name": leaf()]))
        }
    }

    // The accessibility label for every running send, in one pass per page render: the rows
    // then look theirs up instead of rebuilding the group for each Cancel. Leaf only, oldest
    // first, and numbered when two sends' labels would otherwise read alike.
    private func cancelLabels() -> [UUID: String] {
        let leaf: (Files.Batch) -> String = { batch in
            let name = (batch.name as NSString).lastPathComponent
            return name.isEmpty ? batch.name : name
        }
        // A screen reader trims and collapses runs of whitespace, so "a  b" and "a b" read the
        // same. Counts, places and the final collision check compare this key; the label still
        // shows the raw leaf.
        let spoken: (String) -> String = { text in
            text.split(whereSeparator: { $0.isWhitespace }).joined(separator: " ")
        }
        // Oldest first, so a number is the send's place in the order they started.
        let active = Array(core.files.batches.filter { $0.dir == "out" && !$0.finished }.reversed())
        // One leaf read per send, then counts and places by spoken name. A label is a lookup,
        // never a rescan of every send.
        let leaves = Dictionary(active.map { ($0.rowID, leaf($0)) }, uniquingKeysWith: { first, _ in first })
        let keys = leaves.mapValues(spoken)
        let counts = keys.values.reduce(into: [String: Int]()) { $0[$1, default: 0] += 1 }
        var seen: [String: Int] = [:]
        let places = active.reduce(into: [UUID: Int]()) { places, batch in
            let key = keys[batch.rowID] ?? spoken(leaf(batch))
            let place = (seen[key] ?? 0) + 1
            seen[key] = place
            places[batch.rowID] = place
        }
        // Two sends can share a leaf name (or an item count), so number those that do.
        let base: (Files.Batch) -> String = { batch in
            let name = leaves[batch.rowID] ?? leaf(batch)
            let plain = tr("Cancel sending {name}", ["name": name])
            guard let same = counts[keys[batch.rowID] ?? spoken(name)], same > 1, let place = places[batch.rowID] else { return plain }
            return tr("Cancel sending {name} ({index} of {count})", ["name": name, "index": place, "count": same])
        }
        let bases = active.map(base)
        // A numbered name can equal another send's plain name ("2 items (1 of 2)"), so when
        // any two labels collide once whitespace is collapsed, number every active send by
        // its unique place.
        let renumbered = Set(bases.map(spoken)).count < bases.count
        return active.enumerated().reduce(into: [UUID: String]()) { labels, pair in
            let (index, batch) = pair
            labels[batch.rowID] = renumbered
                ? tr("Cancel sending {name} ({index} of {count})", ["name": leaf(batch), "index": index + 1, "count": active.count])
                : bases[index]
        }
    }

    // The Files app at our folder (its shareddocuments:// address).
    private func openReceived() {
        let dir = Files.receivedDir
        if let url = URL(string: "shareddocuments://" + dir.path) { UIApplication.shared.open(url) }
    }
}


struct ShareDestinationSheet: View {
    @EnvironmentObject var core: Core
    let request: Files.SharePrompt

    var body: some View {
        NavigationStack {
            List {
                Button {
                    core.files.sendShare(request.id, to: "")
                } label: {
                    Label(tr("{name} (connected)", ["name": request.hostName]), systemImage: "desktopcomputer")
                }
                ForEach(request.targets) { target in
                    Button {
                        core.files.sendShare(request.id, to: target.id)
                    } label: {
                        Label(target.name, systemImage: "desktopcomputer")
                    }
                }
            }
            .navigationTitle(tr("Send to"))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button(tr("Cancel")) { core.files.dismissShare(request.id) }
                }
            }
        }
    }
}
