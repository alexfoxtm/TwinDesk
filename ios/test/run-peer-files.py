#!/usr/bin/env python3
# TwinDesk — GPL-3.0, see LICENSE.
# Run the production phone-to-phone file reception path (Peer.swift inOffer/inDone/inFailed/putIn/clean)
# without an iPhone: UIKit and Photos are replaced by minimal stubs, PeerServer and Link boundaries
# are synthetic (with controllable PUT streams and URLProtocol-backed GET downloads), and Received is
# a disposable directory. The real Proto.swift, IdleWork.swift, PairRun.swift and Peer.swift are
# compiled as they are.
from pathlib import Path
import os
import subprocess
import tempfile

repo = Path(__file__).resolve().parents[2]
peer_src = (repo / 'ios/TwinDesk/Core/Peer.swift').read_text()
peer_src = peer_src.replace('import UIKit\n', '').replace('import Photos\n', '')

stubs = r'''import Foundation
import Security
import Network

struct CGSize { var width: Double; var height: Double }
enum Orientation { static let pixels = CGSize(width: 1170, height: 2532) }

final class UIPasteboard {
    static let changedNotification = Notification.Name("TestPasteboardChanged")
    static let general = UIPasteboard()
    var changeCount = 0
    var hasStrings = false
    var string: String? = nil
}

final class UIApplication {
    enum State { case active, background }
    static let didBecomeActiveNotification = Notification.Name("TestAppDidBecomeActive")
    static let shared = UIApplication()
    var applicationState: State = .active
}

struct Computer {
    var id: String
    var name: String
    var os: String
    var address: String
    var port: UInt16
    var fp: String
    var token: String
    var lastSeen: TimeInterval
}

extension PairRecord {
    init?(_ h: Computer) {
        guard !h.id.isEmpty, !h.fp.isEmpty, !h.token.isEmpty else { return nil }
        self.init(id: h.id, fp: h.fp, token: h.token)
    }
}

struct Found {
    var id: String
    var name: String
    var os: String
    var address: String
    var port: UInt16
}

struct PairState {}

struct ActivityEntry {
    let at: TimeInterval
    let kind: String
    let title: String
    let text: String
}

enum ModuleId { case activity }
enum Modules { static func isOn(_ m: ModuleId, _ store: Store) -> Bool { false } }

enum PhotoAccess {
    case none
    var wire: String { "none" }
    static var now: PhotoAccess { .none }
}

enum PeerKey {
    static var fingerprint: String { String(repeating: "a", count: 64) }
}

final class Files {
    static var receivedDir: URL { testRoot }
}

final class Store {
    var deviceId = "ios-self"
    var deviceName = "Test iPhone"
    var model = "iPhone"
    private var flags: [String: Bool] = ["peer.on": true, "peer.host": true]
    private var savedHosts: [String: [Computer]] = [:]

    func flag(_ k: String, _ d: Bool) -> Bool { flags[k] ?? d }
    func setFlag(_ k: String, _ v: Bool) { flags[k] = v }
    func hosts(_ list: String) -> [Computer] { savedHosts[list] ?? [] }
    func host(_ id: String, _ list: String) -> Computer? { hosts(list).first { $0.id == id } }
    func putHost(_ h: Computer, _ list: String) {
        var arr = hosts(list).filter { $0.id != h.id }
        arr.append(h)
        savedHosts[list] = arr
    }
    @discardableResult func forgetHost(_ id: String, _ list: String) -> Bool {
        savedHosts[list] = hosts(list).filter { $0.id != id }
        return true
    }
    @discardableResult func forgetHost(_ r: PairRecord, _ list: String) -> Bool {
        savedHosts[list] = hosts(list).filter { PairRecord($0) != r }
        return true
    }
    func whileSaved(_ r: PairRecord, _ list: String, _ body: () -> Void) -> Bool {
        guard let cur = host(r.id, list).flatMap({ PairRecord($0) }), cur == r else { return false }
        body()
        return true
    }
}

final class Discovery {
    var peerOn: (() -> Bool)?
    var onPeer: ((Found, JSON) -> Void)?
    var peerPort: (() -> UInt16)?
    func phoneList() -> [Found] { [] }
    func phone(_ id: String) -> Found? { nil }
    func setPhonePort(_ id: String, _ address: String, _ port: UInt16) {}
    func sendTo(_ m: JSON, _ address: String) {}
}

final class Mirror {
    var peerTap: ((Data) -> Void)?
    var sharing = false
    func peerWant(_ size: Int) {}
}

final class Clip {
    var ownOnBoard = false
    func write(_ text: String) {}
}

final class Hub {
    func askPhotos() {}
    func page(_ m: JSON) -> JSON { [:] }
    func image(_ id: String, _ size: Int, quality: Double, fast: Bool, _ cb: @escaping (String?) -> Void) { cb(nil) }
    func originals(_ ids: [String], _ cb: @escaping ([URL]) -> Void) { cb([]) }
}

final class Notifier {
    static let shared = Notifier()
    var filesInLog: [(name: String, ok: Bool, from: String)] = []
    func note(_ id: String, _ title: String, _ body: String) {}
    func filesIn(_ name: String, ok: Bool, from: String) { filesInLog.append((name, ok, from)) }
    func filesOut(_ name: String, ok: Bool, to: String) {}
}

final class PeerScreenFeed {
    func begin(_ ended: @escaping () -> Void) {}
    func push(_ d: Data) {}
    func finished() {}
    func fetch(_ r: URLRequest, pin: String, _ ended: @escaping () -> Void) {}
    func stop() {}
}

protocol LinkEvents: AnyObject {
    func linkChanged()
    func linkRefused(_ host: Computer)
    func linkWelcome(_ host: Computer, _ m: JSON)
    func linkMessage(_ t: String, _ m: JSON)
    func linkClosed(_ host: Computer, _ code: String?)
}

final class Link {
    static func leafFingerprint(_ trust: SecTrust) -> String? { nil }
    weak var events: LinkEvents?
    var host: Computer?
    var address: String = "127.0.0.1"
    var sessionID: UUID? = UUID()
    var state = "idle"
    var pair: PairState?
    var sent: [JSON] = []
    var urlSession: URLSession = URLSession.shared
    init(list: String) {}
    func connect(_ h: Computer) { host = h }
    func startPairing(address: String, port: UInt16, name: String) {}
    func cancelPairing() {}
    func disconnect() {}
    func forget(_ id: String, matching: PairRecord?) {}
    @discardableResult func send(_ m: JSON) -> Bool { sent.append(m); return true }
}

protocol PeerServerHandler: AnyObject {
    func wsOpen(_ ws: PeerServer.Ws)
    func wsText(_ ws: PeerServer.Ws, _ text: String)
    func wsClose(_ ws: PeerServer.Ws)
    func request(_ r: PeerServer.Request)
}

final class PeerServer {
    static let port: UInt16 = 47806
    weak var handler: PeerServerHandler?
    func start(_ done: @escaping (UInt16) -> Void) { DispatchQueue.main.async { done(Self.port) } }
    func stop() {}

    final class Ws {
        let address: String
        var lastRx = Date()
        var closed = false
        private let lock = NSLock()
        private var sentTexts: [String] = []
        init(address: String = "10.0.0.2") { self.address = address }
        func send(_ text: String) { lock.lock(); sentTexts.append(text); lock.unlock() }
        func close() { closed = true }
        var messages: [JSON] {
            lock.lock()
            let copy = sentTexts
            lock.unlock()
            return copy.compactMap { decodeJSON($0) }
        }
        func clearMessages() { lock.lock(); sentTexts.removeAll(); lock.unlock() }
    }

    final class Request {
        let method: String
        let path: String
        let headers: [String: String]
        let address: String
        private let q = DispatchQueue(label: "test.peer.req")
        private let lock = NSLock()
        private var steps: [(Data?, Bool)]
        private var gate: DispatchSemaphore?
        private var gateIndex: Int?
        private var stepIndex = 0
        private var pausedCallback: ((Data?, Bool) -> Void)?
        private var paused = false
        private let respondedSem = DispatchSemaphore(value: 0)
        private(set) var statusCode: Int?
        var onPause: (() -> Void)?

        init(method: String, path: String, headers: [String: String], address: String = "10.0.0.2",
             chunks: [Data] = [], errorAtEnd: Bool = false, pauseAfterChunk: Int? = nil) {
            self.method = method
            self.path = path
            self.headers = headers
            self.address = address
            var s: [(Data?, Bool)] = chunks.map { ($0, false) }
            s.append((nil, errorAtEnd))
            self.steps = s
            self.gateIndex = pauseAfterChunk
        }

        func read(_ cb: @escaping (Data?, Bool) -> Void) {
            q.async {
                self.lock.lock()
                let idx = self.stepIndex
                if let g = self.gateIndex, idx == g, !self.paused {
                    self.paused = true
                    self.pausedCallback = cb
                    let notify = self.onPause
                    self.lock.unlock()
                    notify?()
                    return
                }
                let item = idx < self.steps.count ? self.steps[idx] : (nil, false)
                self.stepIndex += 1
                self.lock.unlock()
                cb(item.0, item.1)
            }
        }

        func resume() {
            q.async {
                self.lock.lock()
                guard let cb = self.pausedCallback else { self.lock.unlock(); return }
                self.pausedCallback = nil
                let idx = self.stepIndex
                let item = idx < self.steps.count ? self.steps[idx] : (nil, false)
                self.stepIndex += 1
                self.lock.unlock()
                cb(item.0, item.1)
            }
        }

        func respond(_ code: Int, _ body: Data = Data()) {
            lock.lock()
            if statusCode == nil {
                statusCode = code
                respondedSem.signal()
            }
            lock.unlock()
        }

        func waitStatus(timeout: TimeInterval = 5) -> Int {
            _ = respondedSem.wait(timeout: .now() + timeout)
            lock.lock()
            let c = statusCode ?? -1
            lock.unlock()
            return c
        }

        func streamHead(_ length: Int64 = -1) {}
        func write(_ d: Data, _ done: ((Bool) -> Void)? = nil) { done?(true) }
        func close() {}
    }
}

final class Core {
    let store = Store()
    let discovery = Discovery()
    let mirror = Mirror()
    let clip = Clip()
    let hub = Hub()
    var connected = false
    var state = "idle"
    func disconnect() {}
    func changed() {}
}

func tr(_ key: String, _ args: [String: String] = [:]) -> String { key }
func trCount(_ n: Int, _ what: String) -> String { "\(n) \(what)" }
var testRoot = URL(fileURLWithPath: "/")
let testBase = URL(fileURLWithPath: CommandLine.arguments[1])
'''

scratch = Path(os.environ.get('TMPDIR') or Path.home() / 'orca/tmp')
scratch.mkdir(parents=True, exist_ok=True)
with tempfile.TemporaryDirectory(prefix='td-ios-peer-files-', dir=scratch) as folder:
    work = Path(folder)
    (work / 'Peer.swift').write_text(peer_src)
    (work / 'Boundaries.swift').write_text(stubs)
    executable = work / 'peer-files'
    subprocess.run(['swiftc', '-whole-module-optimization', '-Onone', '-swift-version', '5',
                    str(repo / 'ios/TwinDesk/Core/Proto.swift'),
                    str(repo / 'ios/TwinDesk/Core/IdleWork.swift'),
                    str(repo / 'ios/TwinDesk/Core/PairRun.swift'),
                    str(work / 'Boundaries.swift'),
                    str(repo / 'ios/TwinDesk/Core/Locked.swift'),
                    str(work / 'Peer.swift'),
                    str(repo / 'ios/test/peer-files.swift'),
                    '-o', str(executable)], check=True)
    subprocess.run([str(executable), str(work / 'storage')], check=True)
