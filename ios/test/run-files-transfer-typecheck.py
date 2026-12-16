#!/usr/bin/env python3
# TwinDesk — GPL-3.0, see LICENSE.
"""Typechecks the whole Files page, body included, against the real SwiftUI SDK.

The Files page row fixture (run-files-view.py) compiles the rows against recording
SwiftUI stubs, so it sees which views are built but not whether the real SDK accepts
them: a stubbed ViewThatFits, HStack or Button has no generic constraint to break. This
runner reads FilesView.swift from the current tree and extracts the complete production
FilesView declaration, body and transfer rows together, then typechecks it for the
iPhoneOS SDK against the real SwiftUI, PhotosUI and UIKit.

What is production: the whole FilesView (body, sendButtons, every transfer row,
transferLabels and its map, openReceived), Device from Proto.swift, PickedFile from
HomeView.swift, all of Glass.swift (PageScroll, Columns, SectionTitle and the button/card
modifiers), tr from I18n.swift, and Files.Batch from Files.swift. What is a minimal stand-in:
only the app objects the page reads, a Core with connected, state, host, fclip and files, a
Host with a name, an Fclip offer with save, and a Files with the batch list, cancel,
adopt, flushShares and the Received folder. Offline and lightweight: -typecheck
compiles, never links or runs, so it needs no device, simulator or signing.

Run from the repository root: python3 ios/test/run-files-transfer-typecheck.py
"""

import os
import subprocess
import sys
import tempfile

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
IOS = os.path.join(ROOT, "ios", "TwinDesk")
SOURCE = os.path.join(IOS, "UI", "FilesView.swift")
FILES = os.path.join(IOS, "Core", "Files.swift")
GLASS = os.path.join(IOS, "UI", "Glass.swift")
I18N = os.path.join(IOS, "Core", "I18n.swift")
PROTO = os.path.join(IOS, "Core", "Proto.swift")
HOME = os.path.join(IOS, "UI", "HomeView.swift")

# The page, body included, from its first line to the closing brace at column zero.
FILES_VIEW = "struct FilesView: View {"

# The transfer rows the page draws. They are inside that declaration, so keep them pinned:
# a renamed or deleted row fails here with its own message, not only in run-files-view.py.
ROW_DECLARATIONS = (
    "    private func transfer(_ b: Files.Batch, _ labels: TransferLabelMap) -> some View {",
    "    private func transferIcon(_ b: Files.Batch) -> some View {",
    "    private func transferName(_ b: Files.Batch) -> some View {",
    "    private func transferState(_ b: Files.Batch) -> some View {",
    "    @ViewBuilder private func transferCancel(_ b: Files.Batch, _ cancels: [UUID: String]) -> some View {",
    "    struct TransferLabelMap {",
    "    private func transferLabels() -> TransferLabelMap {",
)

BATCH = "    struct Batch {"

# Only the app objects the page reads. Every view, modifier and helper above is production.
HARNESS = r"""import SwiftUI
import PhotosUI
import UIKit
import UniformTypeIdentifiers
import Foundation

__DEVICE__

__PICKED_FILE__

__GLASS__

__I18N__

__FILES_VIEW__

// ---- the app objects the page reads, stood in for ----
final class Core: ObservableObject {
    @Published var connected = true
    @Published var state = "connected"
    let files = Files()
    let host: Host? = Host(name: "Mac")
    let fclip = Fclip()
}

struct Host { let name: String }

final class Fclip: ObservableObject {
    struct Offer { let files: Int; let names: [String] }
    @Published var offer: Offer?
    func save() {}
}

final class Files {
__BATCH__

    var batches: [Batch] = []
    static var receivedDir: URL { URL(fileURLWithPath: "/tmp/Received") }
    func adopt(_ url: URL) {}
    func flushShares() {}
    func cancel(_ id: String) {}
    var waitingRows: [WaitingShares.Row] = []
    func waitingComputer(_ id: String) -> String? { nil }
    func sendWaiting(_ url: URL, confirmed: Bool = false) {}
    func sendWaitingNeedsConfirmation(_ url: URL) -> Bool { false }
    func removeWaiting(_ url: URL) {}
}

enum WaitingShares {
    struct Row: Identifiable, Equatable {
        let id: URL
        let name: String
        let computerId: String
        let state: String
        let saved: Bool
    }
}
"""


def extract(lines, anchor, end="    }"):
    try:
        start = lines.index(anchor)
    except ValueError:
        sys.exit(f"A pinned declaration is gone: {anchor!r}. Update this fixture with it.")
    for stop in range(start + 1, len(lines)):
        if lines[stop] == end:
            return "\n".join(lines[start:stop + 1])
    sys.exit(f"The declaration at {anchor!r} never closes with {end!r}.")


def read(path):
    with open(path, encoding="utf-8") as f:
        return f.read().splitlines()


def whole(path):
    return "\n".join(read(path))


def main():
    files_view = extract(read(SOURCE), FILES_VIEW, end="}")
    rows = files_view.splitlines()
    for anchor in ROW_DECLARATIONS:
        if anchor not in rows:
            sys.exit(f"The transfer row is gone from FilesView: {anchor!r}. Update this fixture with it.")

    harness = HARNESS
    harness = harness.replace("__DEVICE__", extract(read(PROTO), "enum Device {", end="}"))
    harness = harness.replace("__PICKED_FILE__", extract(read(HOME), "struct PickedFile: Transferable {", end="}"))
    harness = harness.replace("__GLASS__", whole(GLASS))
    harness = harness.replace("__I18N__", whole(I18N))
    harness = harness.replace("__FILES_VIEW__", files_view)
    harness = harness.replace("__BATCH__", extract(read(FILES), BATCH))

    scratch = os.path.expanduser("~/orca/tmp")
    os.makedirs(scratch, exist_ok=True)
    work = tempfile.mkdtemp(prefix="twindesk-files-view-typecheck.", dir=scratch)
    source = os.path.join(work, "files-view.swift")
    with open(source, "w", encoding="utf-8") as f:
        f.write(harness)
    subprocess.run(["xcrun", "--sdk", "iphoneos", "swiftc", "-typecheck", "-swift-version", "5",
                    "-target", "arm64-apple-ios16.0", source], check=True)
    print("files-view-typecheck: the whole FilesView, body and transfer rows, typechecks against the iPhoneOS SwiftUI SDK")


if __name__ == "__main__":
    main()
