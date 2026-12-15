#!/usr/bin/env python3
# TwinDesk — GPL-3.0, see LICENSE.
"""Typechecks the Files page's transfer rows against the real SwiftUI SDK.

The Files page row fixture (run-files-view.py) compiles the rows against recording
SwiftUI stubs, so it sees which views are built but not whether the real SDK accepts
them: a stubbed ViewThatFits, HStack or Button has no generic constraint to break.
This runner reads ios/TwinDesk/UI/FilesView.swift and extracts the same transfer row
declarations, then typechecks them for the iPhoneOS SDK against the real SwiftUI.

What is production: the row declarations, Files.Batch (from Files.swift), the
secondaryButton modifier (from Glass.swift) and tr (I18n.swift). What is a minimal
stand-in: the Core object the rows read, with only a Files holding the batch list and
cancel. Offline and lightweight: -typecheck compiles, never links or runs, so it needs
no device, simulator or signing.

Run from the repository root: python3 ios/test/run-files-transfer-typecheck.py
"""

import os
import subprocess
import sys
import tempfile

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
SOURCE = os.path.join(ROOT, "ios", "TwinDesk", "UI", "FilesView.swift")
FILES = os.path.join(ROOT, "ios", "TwinDesk", "Core", "Files.swift")
GLASS = os.path.join(ROOT, "ios", "TwinDesk", "UI", "Glass.swift")
I18N = os.path.join(ROOT, "ios", "TwinDesk", "Core", "I18n.swift")

# Each anchor is the exact first line; the declaration ends at the first following line that is
# exactly four spaces and a brace.
DECLARATIONS = {
    "transfer": "    private func transfer(_ b: Files.Batch, _ cancels: [UUID: String]) -> some View {",
    "transferIcon": "    private func transferIcon(_ b: Files.Batch) -> some View {",
    "transferName": "    private func transferName(_ b: Files.Batch) -> some View {",
    "transferState": "    private func transferState(_ b: Files.Batch) -> some View {",
    "transferCancel": "    @ViewBuilder private func transferCancel(_ b: Files.Batch, _ cancels: [UUID: String]) -> some View {",
    "cancelLabels": "    private func cancelLabels() -> [UUID: String] {",
}

# The production data shape the rows read, and the production view modifier they chain.
BATCH = "    struct Batch {"
SECONDARY_BUTTON = "    func secondaryButton() -> some View {"

HARNESS = r"""import SwiftUI
import Foundation

final class Files {
__BATCH__

    var batches: [Batch] = []
    func cancel(_ id: String) {}
}

final class Core {
    let files = Files()
}

struct Harness {
    let core: Core

__TRANSFER__

__TRANSFER_ICON__

__TRANSFER_NAME__

__TRANSFER_STATE__

__TRANSFER_CANCEL__

__CANCEL_LABELS__
}

extension View {
__SECONDARY_BUTTON__
}
"""


def extract(lines, anchor, attributes=()):
    try:
        start = lines.index(anchor)
    except ValueError:
        sys.exit(f"A pinned declaration is gone: {anchor!r}. Update this fixture with it.")
    while start > 0 and any(lines[start - 1].strip() == a for a in attributes):
        start -= 1
    for end in range(start + 1, len(lines)):
        if lines[end] == "    }":
            return "\n".join(lines[start:end + 1])
    sys.exit(f"The declaration at {anchor!r} never closes at four-space indentation.")


def read(path):
    with open(path, encoding="utf-8") as f:
        return f.read().splitlines()


def main():
    view = read(SOURCE)
    parts = {name: extract(view, anchor) for name, anchor in DECLARATIONS.items()}
    batch = extract(read(FILES), BATCH)
    secondary = extract(read(GLASS), SECONDARY_BUTTON, attributes=("@ViewBuilder",))

    harness = HARNESS
    # Camel case to the placeholder spelling in HARNESS: transferIcon -> __TRANSFER_ICON__.
    for name, text in parts.items():
        key = "".join("_" + c if c.isupper() else c.upper() for c in name).lstrip("_")
        harness = harness.replace("__" + key + "__", text)
    harness = harness.replace("__BATCH__", batch).replace("__SECONDARY_BUTTON__", secondary)

    scratch = os.path.expanduser("~/orca/tmp")
    os.makedirs(scratch, exist_ok=True)
    work = tempfile.mkdtemp(prefix="twindesk-files-transfer-typecheck.", dir=scratch)
    source = os.path.join(work, "files-transfer.swift")
    with open(source, "w", encoding="utf-8") as f:
        f.write(harness)
    subprocess.run(["xcrun", "--sdk", "iphoneos", "swiftc", "-typecheck",
                    "-target", "arm64-apple-ios16.0", I18N, source], check=True)
    print("files-transfer-typecheck: the Files transfer rows typecheck against the iPhoneOS SwiftUI SDK")


if __name__ == "__main__":
    main()
