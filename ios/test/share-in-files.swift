// TwinDesk — GPL-3.0, see LICENSE.
// Compiled with the production ShareIn body by run-share-in-files.py in a disposable directory.
// A plain TCP client plays the share extension: two files, the first complete, the second cut
// off, then the connection ends without "end" (the person cancelled the share).
import Foundation
import Network

@main
struct ShareInFilesTests {
    static func wait(_ what: String, _ ok: () -> Bool) {
        let deadline = Date().addingTimeInterval(10)
        while !ok() {
            if Date() > deadline { fatalError("timed out: \(what)") }
            Thread.sleep(forTimeInterval: 0.02)
        }
    }

    static func files(_ root: URL) -> [URL] {
        let fm = FileManager.default
        guard let walk = fm.enumerator(at: root, includingPropertiesForKeys: [.isRegularFileKey]) else { return [] }
        var out: [URL] = []
        for case let url as URL in walk where (try? url.resourceValues(forKeys: [.isRegularFileKey]))?.isRegularFile == true {
            out.append(url)
        }
        return out
    }

    static func main() {
        // ShareIn reads the app's state with DispatchQueue.main.sync: the main thread drains
        // the main queue while the test itself runs on another thread.
        let worker = Thread { run() }
        worker.start()
        dispatchMain()
    }

    static func run() {
        testRoot = testBase.appendingPathComponent("Outbox")
        try! FileManager.default.createDirectory(at: testRoot, withIntermediateDirectories: true)
        let core = Core()
        let share = ShareIn(core)
        _ = share

        let conn = NWConnection(host: "127.0.0.1", port: 47833, using: .tcp)
        let ready = DispatchSemaphore(value: 0)
        conn.stateUpdateHandler = { state in if case .ready = state { ready.signal() } }
        conn.start(queue: .global())
        wait("connect to the share port") { ready.wait(timeout: .now()) == .success }

        var payload = Data()
        payload.append(Data("{\"t\":\"hello\"}\n".utf8))
        payload.append(Data("{\"t\":\"file\",\"name\":\"first.txt\",\"size\":5}\n".utf8))
        payload.append(Data("AAAAA".utf8))
        payload.append(Data("{\"t\":\"file\",\"name\":\"second.txt\",\"size\":5}\n".utf8))
        payload.append(Data("BB".utf8))
        conn.send(content: payload, completion: .contentProcessed { _ in })

        // Both files are on disk: the first complete, the second with 2 of its 5 bytes.
        wait("both files staged") { files(testRoot).count == 2 }
        conn.cancel()

        // The connection ended without "end": nothing will ever send them, so the share's
        // staged files must not be left behind.
        wait("the staged files are cleaned up") { files(testRoot).isEmpty }
        print("share in: a cancelled share leaves no staged file behind")
        exit(0)
    }
}
