// TwinDesk — GPL-3.0, see LICENSE.
// The rules of Files › Move inside TwinDesk's folder, offline (as android/.../FsBrowseMoveTest.kt).
// Run: swiftc -o /tmp/fs-move ios/TwinDesk/Core/FsMove.swift ios/test/fs-move.swift && /tmp/fs-move
import Foundation

@main
struct FsMoveTest {
    static func main() throws {
        let fm = FileManager.default
        let base = fm.temporaryDirectory.appendingPathComponent("twindesk-fs-move-\(UUID().uuidString)", isDirectory: true)
        let root = base.appendingPathComponent("TwinDesk", isDirectory: true)
        let outside = base.appendingPathComponent("Outside", isDirectory: true)
        try fm.createDirectory(at: root, withIntermediateDirectories: true)
        try fm.createDirectory(at: outside, withIntermediateDirectories: true)
        defer { try? fm.removeItem(at: base) }

        var failures = 0
        func check(_ ok: Bool, _ name: String) {
            if ok { return }
            failures += 1
            FileHandle.standardError.write(Data("fail: \(name)\n".utf8))
        }
        func url(_ path: String) -> URL { root.appendingPathComponent(path) }
        func folder(_ path: String) { try? fm.createDirectory(at: url(path), withIntermediateDirectories: true) }
        func file(_ path: String, _ text: String = "x") {
            try? fm.createDirectory(at: url(path).deletingLastPathComponent(), withIntermediateDirectories: true)
            fm.createFile(atPath: url(path).path, contents: Data(text.utf8))
        }
        func text(_ path: String) -> String? { (try? String(contentsOf: url(path), encoding: .utf8)) }
        func refused(_ source: String, _ to: String, _ name: String) {
            switch FsMove.plan(root: root, sourcePath: source, to: to, fm: fm) {
            case .move: check(false, "\(name) is refused")
            case .refuse: check(fm.fileExists(atPath: url(source).path), "\(name) keeps the source")
            }
        }

        check(FsMove.supported, "this app answers move")
        folder("Docs")
        folder("Inbox")
        folder("Inbox/Sub")
        file("Inbox/a.txt", "hello")

        // A file into a folder, then back to the storage top (to empty).
        switch FsMove.plan(root: root, sourcePath: "Inbox/a.txt", to: "Docs", fm: fm) {
        case .refuse(let error, _): check(false, "a file into a folder is planned (\(error))")
        case .move(let from, let to, let parent):
            check(parent == "Inbox", "the parent is the source folder")
            check((try? fm.moveItem(at: from, to: to)) != nil, "a file moves into a folder")
            check(text("Docs/a.txt") == "hello", "its text is intact in Docs")
            check(!fm.fileExists(atPath: url("Inbox/a.txt").path), "it left Inbox")
        }
        switch FsMove.plan(root: root, sourcePath: "Docs/a.txt", to: "", fm: fm) {
        case .refuse(let error, _): check(false, "empty to is the top (\(error))")
        case .move(let from, let to, _):
            check(to.deletingLastPathComponent().standardizedFileURL == root.standardizedFileURL, "empty to is the storage top")
            check((try? fm.moveItem(at: from, to: to)) != nil, "it moves back to the top")
            check(text("a.txt") == "hello", "its text is intact at the top")
        }

        // Escapes, the item itself and its own child, a taken name, a missing folder and the root.
        refused("a.txt", "..", "a .. destination")
        refused("a.txt", "Docs\t", "a tab")
        refused("a.txt", "Docs/..", "a destination with ..")
        refused("Inbox", "Inbox", "the folder itself")
        refused("Inbox", "Inbox/Sub", "a folder into its child")
        refused("", "Docs", "the root as source")
        refused("a.txt", "Gone", "a missing folder")
        file("Docs/a.txt", "other")
        refused("a.txt", "Docs", "an existing name")
        check(text("Docs/a.txt") == "other", "the destination keeps its file")

        // A symlink out of the folder is not inside it, as source or as destination.
        try? fm.createSymbolicLink(at: url("Out"), withDestinationURL: outside)
        refused("Out", "Docs", "a symlink source outside")
        refused("a.txt", "Out", "a symlink destination outside")
        check(fm.fileExists(atPath: url("a.txt").path), "a.txt is still at the top")

        if failures > 0 {
            FileHandle.standardError.write(Data("\(failures) failed\n".utf8))
            exit(1)
        }
        print("Fs move: a file into a folder and back, with escapes, itself, a child, a taken name, a missing folder, the root and symlinks refused")
    }
}
