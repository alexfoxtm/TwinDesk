// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
import Foundation

@main
struct FileShareTargetsTest {
    static func main() {
        let targets = FileShareTarget.advertised([
            ["id": "self", "name": "Connected Mac"],
            ["id": "desk_2", "name": "  Studio  "],
            ["id": "desk_2", "name": "Duplicate"],
            ["id": "linux-3", "name": "Linux PC"],
        ], excluding: "self")
        precondition(targets.map(\.id) == ["desk_2", "linux-3"])
        precondition(targets.map(\.name) == ["Studio", "Linux PC"])
        print("file share targets: distinct eligible computer names retained")

        let invalid: [[String: Any]] = [
            ["id": "../device", "name": "Bad ID"],
            ["id": "a", "name": " \n "],
            ["id": "b", "name": "Hidden\u{0}label"],
            ["id": "c", "name": String(repeating: "x", count: 129)],
            ["id": 7, "name": "Wrong type"],
        ]
        precondition(FileShareTarget.advertised(invalid, excluding: nil).isEmpty)
        precondition(FileShareTarget.advertised(Array(repeating: ["id": "a", "name": "A"], count: 17), excluding: nil).isEmpty)
        precondition(FileShareTarget.advertised("untrusted", excluding: nil).isEmpty)
        print("file share targets: malformed and oversized advertisements refused")
    }
}
