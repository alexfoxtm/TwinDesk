// TwinDesk — GPL-3.0, see LICENSE.
// Run from the repository root on macOS. The fixture compiles the Save As request and answer
// decisions without Photos or UIKit.
// work=$(mktemp -d "$HOME/orca/tmp/twindesk-photo-save-as.XXXXXX")
// xcrun swiftc -o "$work/photo-save-as" ios/TwinDesk/Core/PhotoSaveAs.swift ios/test/photo-save-as.swift && "$work/photo-save-as"
import Foundation

@main
struct PhotoSaveAsTest {
    static func main() {
        var failures = 0
        func check(_ condition: Bool, _ message: String) {
            guard !condition else { return }
            failures += 1
            FileHandle.standardError.write(Data("FAIL: \(message)\n".utf8))
        }

        let batch = "0b6b6f4e-2a5f-4c7d-9a4e-1c2d3e4f5a6b"
        let good = PhotoSaveAs.Request(id: "i123", batch: batch)
        check(PhotoSaveAs.request(id: "i123", batch: batch) == good, "a listed photo and a UUID batch")
        check(PhotoSaveAs.request(id: "i1", batch: batch) != nil, "one digit")
        check(PhotoSaveAs.request(id: "i" + String(repeating: "9", count: 18), batch: batch) != nil, "18 digits")

        // Not a photo this session could have listed.
        for id in ["v123", "i", "i12x", "123", "I123", "i" + String(repeating: "9", count: 19), "i" + String(repeating: "9", count: 40)] {
            check(PhotoSaveAs.request(id: id, batch: batch) == nil, "refused id \(id)")
        }
        // Not a batch the Mac would name.
        for bad in ["", "not-a-uuid", batch.uppercased(), String(batch.dropLast()), batch + "0", batch.replacingOccurrences(of: "-", with: "")] {
            check(PhotoSaveAs.request(id: "i123", batch: bad) == nil, "refused batch \(bad)")
        }

        // What the phone does with it, on the route it came on.
        check(PhotoSaveAs.plan(id: "i123", batch: batch, routeCurrent: true, photo: true, listed: true) == .send(good), "send on a live route")
        check(PhotoSaveAs.plan(id: "i123", batch: batch, routeCurrent: false, photo: true, listed: true) == .ignore, "a stale route is ignored")
        check(PhotoSaveAs.plan(id: "i123", batch: batch, routeCurrent: true, photo: false, listed: true) == .fail(batch), "an unreadable photo answers")
        check(PhotoSaveAs.plan(id: "i123", batch: batch, routeCurrent: true, photo: true, listed: false) == .fail(batch), "an id this route did not list answers no")
        check(PhotoSaveAs.plan(id: "i123", batch: batch, routeCurrent: true, photo: false, listed: false) == .fail(batch), "neither listed nor visible answers no")
        check(PhotoSaveAs.plan(id: "v123", batch: batch, routeCurrent: true, photo: true, listed: true) == .ignore, "a video is no Save As")
        check(PhotoSaveAs.plan(id: "i123", batch: "nope", routeCurrent: true, photo: true, listed: true) == .ignore, "a malformed batch is ignored")

        // The Photos grant: valid until switched off, and a later switch-on is a new grant.
        let grant = PhotoSaveAs.Grant()
        let first = grant.token()
        check(first.valid, "a fresh grant is live")
        let same = grant.token()
        check(same.valid, "a second token of the same grant is live")
        grant.invalidate()
        check(!first.valid && !same.valid, "switching Photos off ends both")
        let later = grant.token()
        check(later.valid, "switching back on is a new grant")
        check(!first.valid, "the old grant never comes back")

        // The final check and the write it allows are one step under the grant's lock.
        let g2 = PhotoSaveAs.Grant()
        let live = g2.token()
        var ran = 0
        check(live.whileValid { ran += 1; return true }, "a live grant runs the write")
        check(ran == 1, "the write ran once")
        check(!live.whileValid { ran += 1; return false }, "the write's own answer is kept")
        check(ran == 2, "a refused write still ran once")
        g2.invalidate()
        check(!live.whileValid { ran += 1; return true }, "an ended grant runs nothing")
        check(ran == 2, "nothing ran after the switch-off")
        let back = g2.token()
        check(back.whileValid { true }, "a later switch-on runs again")
        check(!live.whileValid { true }, "the old token stays ended")

        let answer = PhotoSaveAs.failed(batch)
        check(answer["batch"] as? String == batch, "the answer names the batch")
        check(answer["ok"] as? Bool == false, "the answer says no")
        check(answer.count == 2, "the answer carries nothing else")

        // The staging writer: a failed write is recorded, never raised.
        var written = Data()
        let happy = PhotoSaveAs.Stage(write: { written.append($0) }, close: {})
        check(happy.append(Data("ab".utf8)) == .ok, "a good chunk is written")
        check(happy.finish(delivery: nil) == true, "delivered, closed and non-empty finishes true")
        check(happy.finish(delivery: nil) == nil, "finish happens once")
        check(happy.append(Data("c".utf8)) == .ignored, "nothing is written after finish")
        check(happy.failure == nil, "a good write has no failure")

        var calls = 0
        let failing = PhotoSaveAs.Stage(write: { _ in
            calls += 1
            if calls == 2 { throw NSError(domain: "test", code: 2) }
        }, close: {})
        check(failing.append(Data("a".utf8)) == .ok, "the first chunk")
        check(failing.append(Data("b".utf8)) == .failedNow, "the first error is reported once")
        check(failing.append(Data("c".utf8)) == .ignored, "later chunks are dropped")
        check(failing.failure != nil, "the failure is kept")
        check(failing.finish(delivery: nil) == false, "a failed write finishes false")
        check(failing.finish(delivery: nil) == nil, "finish is still once")

        // A real read-only handle: the throwing write returns, the process survives, the file stays.
        let readOnly = URL(fileURLWithPath: NSTemporaryDirectory()).appendingPathComponent("photo-save-as-\(UUID().uuidString)")
        FileManager.default.createFile(atPath: readOnly.path, contents: Data("keep".utf8))
        defer { try? FileManager.default.removeItem(at: readOnly) }
        if let handle = try? FileHandle(forReadingFrom: readOnly) {
            let stage = PhotoSaveAs.Stage(handle)
            check(stage.append(Data("x".utf8)) == .failedNow, "a read-only handle fails the write, it does not raise")
            _ = stage.finish(delivery: nil)
            let after = try? Data(contentsOf: readOnly)
            check(after == Data("keep".utf8), "the file is unchanged")
        } else {
            check(false, "a read-only handle opens")
        }

        let closeFails = PhotoSaveAs.Stage(write: { _ in }, close: { throw NSError(domain: "test", code: 3) })
        _ = closeFails.append(Data("a".utf8))
        check(closeFails.finish(delivery: nil) == false, "a close failure finishes false")

        let undelivered = PhotoSaveAs.Stage(write: { _ in }, close: {})
        _ = undelivered.append(Data("a".utf8))
        check(undelivered.finish(delivery: NSError(domain: "test", code: 4)) == false, "a delivery error finishes false")

        let empty = PhotoSaveAs.Stage(write: { _ in }, close: {})
        check(empty.finish(delivery: nil) == false, "no bytes finishes false")

        // One Save As lifetime, every row of its table.
        func step(_ p: PhotoSaveAs.Phase, _ e: PhotoSaveAs.Event) -> (PhotoSaveAs.Phase, [PhotoSaveAs.Action]) {
            PhotoSaveAs.next(p, e)
        }
        check(step(.exporting, .receiverEnded(sameRoute: true, ok: false)) == (.ended, [.cancelExport]), "a receipt on the same route ends the export")
        check(step(.exporting, .receiverEnded(sameRoute: false, ok: false)) == (.exporting, []), "a receipt from another route is ignored")
        check(step(.exporting, .receiverEnded(sameRoute: true, ok: true)) == (.exporting, []), "a successful receipt during the export is ignored")
        check(step(.exporting, .expired) == (.ended, [.cancelExport]), "expiry ends the export")
        check(step(.exporting, .withdrawn) == (.ended, [.cancelExport]), "withdrawal ends the export")
        check(step(.exporting, .exported(handedOff: true)) == (.handedOff, []), "a handoff keeps the lifetime")
        check(step(.exporting, .exported(handedOff: false)) == (.ended, []), "a failed export ends it")
        check(step(.handedOff, .expired) == (.ended, [.cancelBatch]), "expiry cancels a handed-off batch")
        check(step(.handedOff, .withdrawn) == (.ended, [.cancelBatch]), "withdrawal cancels a handed-off batch")
        check(step(.handedOff, .receiverEnded(sameRoute: true, ok: false)) == (.handedOff, []), "Files owns a handed-off receipt")
        check(step(.handedOff, .receiverEnded(sameRoute: false, ok: false)) == (.handedOff, []), "another route changes nothing")
        check(step(.ended, .expired) == (.ended, []), "ended absorbs expiry")
        check(step(.ended, .withdrawn) == (.ended, []), "ended absorbs withdrawal")
        check(step(.ended, .exported(handedOff: true)) == (.ended, []), "ended absorbs an export")

        if failures > 0 {
            FileHandle.standardError.write(Data("\(failures) failed\n".utf8))
            exit(1)
        }
        print("photo-save-as: all checks passed")
    }
}
