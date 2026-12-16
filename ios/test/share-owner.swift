// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A waiting share belongs to the computer and pairing current when it was shared: it goes to
// that same pair on reconnect, never to another computer or a new pairing on the same id, and
// an ownerless share (no computer paired) goes to the first one. Run from the repository root.
import Foundation

@main
struct ShareOwnerTest {
    static func main() {
        let a = ShareOwner(id: "mac-a", fp: "fp-a", token: "tok-a")
        let aAgain = ShareOwner(id: "mac-a", fp: "fp-a", token: "tok-a")
        let b = ShareOwner(id: "mac-b", fp: "fp-b", token: "tok-b")
        let aRepaired = ShareOwner(id: "mac-a", fp: "fp-a2", token: "tok-a2")
        let aNewToken = ShareOwner(id: "mac-a", fp: "fp-a", token: "tok-a2")
        let aNewFp = ShareOwner(id: "mac-a", fp: "fp-a2", token: "tok-a")

        precondition(ShareOwner.goes(nil, to: a), "a share made with no computer paired waits for the first")
        precondition(ShareOwner.goes(nil, to: b), "and may go to any first one")
        precondition(ShareOwner.goes(a, to: aAgain), "the same computer and pairing takes its share again")
        precondition(!ShareOwner.goes(a, to: b), "another computer never takes it")
        precondition(!ShareOwner.goes(a, to: aRepaired), "a new pairing on the same id never takes it")
        precondition(!ShareOwner.goes(a, to: aNewToken), "a new token on the same id never takes it")
        precondition(!ShareOwner.goes(a, to: aNewFp), "a new fingerprint on the same id never takes it")
        precondition(b.belongs(to: "mac-b") && !b.belongs(to: "mac-a"), "Forget matches the device id")
        precondition(a.belongs(to: "mac-a") && !a.belongs(to: "mac-b"), "only the forgotten one's shares go")
        print("share owner: same pairing sends, another computer or pairing never does, unowned goes first")

        // WaitingShares keeps the owner with each waiting share and asks this decision; Files
        // flushes it, and Core's Forget drops that computer's waiting shares.
        let root = URL(fileURLWithPath: FileManager.default.currentDirectoryPath)
        let files = (try? String(contentsOf: root.appendingPathComponent("ios/TwinDesk/Core/Files.swift"), encoding: .utf8)) ?? ""
        let waiting = (try? String(contentsOf: root.appendingPathComponent("ios/TwinDesk/Core/WaitingShares.swift"), encoding: .utf8)) ?? ""
        let core = (try? String(contentsOf: root.appendingPathComponent("ios/TwinDesk/Core/Core.swift"), encoding: .utf8)) ?? ""
        precondition(files.contains("ShareOwner.goes("), "Files.swift must ask ShareOwner whether a waiting share may go")
        precondition(waiting.contains("var owner: ShareOwner?"), "every waiting share must keep its owner")
        precondition(files.contains("func forget(_ id: String)"), "Files must drop a forgotten computer's waiting shares")
        precondition(core.contains("files.forget(id)"), "Core's Forget must reach Files")
        print("share owner: WaitingShares uses it and Core's Forget reaches it")
    }
}
