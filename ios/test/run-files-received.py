#!/usr/bin/env python3
# TwinDesk — GPL-3.0, see LICENSE.
# Run the production received-files path (Files.swift offer/accept/chunk/end) without an
# iPhone: UIKit is replaced by a stub (the background-task calls only), the app and link
# boundaries are synthetic, and the Received folder is a disposable directory. The real
# Proto.swift, FileShareTarget.swift and Fx2.swift are compiled as they are.
from pathlib import Path
import os
import subprocess
import tempfile

repo = Path(__file__).resolve().parents[2]
source = (repo / 'ios/TwinDesk/Core/Files.swift').read_text()
source = source.replace('import UIKit\n', '')
start = source.index('    private static var receivedLocation: URL {')
end = source.index('    static var receivedDir: URL {', start)
source = source[:start] + '    private static var receivedLocation: URL { testRoot }\n\n' + source[end:]
out_start = source.index('    private static var outboxLocation: URL {')
out_end = source.index('    private static func isInside(', out_start)
source = source[:out_start] + '    private static var outboxLocation: URL { testOutbox }\n\n' + source[out_end:]

stubs = r'''import Foundation
import Security
final class Computer { let id: String; let name: String; init(id: String, name: String) { self.id = id; self.name = name } }
struct UIBackgroundTaskIdentifier: Equatable { let raw: Int; static let invalid = UIBackgroundTaskIdentifier(raw: -1) }
final class UIApplication {
    static let shared = UIApplication()
    private var next = 0
    func beginBackgroundTask(withName: String?, expirationHandler: (() -> Void)?) -> UIBackgroundTaskIdentifier {
        next += 1
        return UIBackgroundTaskIdentifier(raw: next)
    }
    func endBackgroundTask(_ id: UIBackgroundTaskIdentifier) {}
}
class Feature: NSObject {
    unowned let core: Core
    init(_ core: Core) { self.core = core; super.init() }
    func onWelcome(_ host: Computer, _ message: JSON) {}
    func onClosed() {}
    func onMessage(_ type: String, _ message: JSON) -> Bool { false }
}
final class Link {
    struct FileRoute: Equatable { let session: UUID; let transport: UUID }
    static func leafFingerprint(_ trust: SecTrust) -> String? { nil }
    var route: FileRoute? = FileRoute(session: UUID(), transport: UUID())
    var host: Computer? = Computer(id: "mac-a", name: "Mac")
    var connected: Bool { route != nil }
    var frames: [JSON] = []
    func fileRoute() -> FileRoute? { route }
    func fileRouteCurrent(_ expected: FileRoute) -> Bool { route == expected }
    func sendFile(_ message: JSON, route: FileRoute, authorize: ((() -> Bool) -> Bool)? = nil) -> Bool {
        guard route == self.route else { return false }
        frames.append(message)
        return authorize?({ true }) ?? true
    }
    var fxRequestHandler: ((String, String) -> URLRequest?)?
    func fxRequest(_ id: String, method: String) -> URLRequest? { fxRequestHandler?(id, method) }
    func fx2Target() -> Fx2.To? { nil }
    func queued() -> Int { 0 }
    var urlSession: URLSession = .shared
}
final class Capture { func fileFinished(_ batch: String, ok: Bool) {} }
final class Notifier {
    static let shared = Notifier()
    func filesIn(_ name: String, ok: Bool, from: String) {}
    func filesOut(_ name: String, ok: Bool, to: String) {}
    func fclip(id: String, names: [String], files: Int, from: String) {}
    func cancelFclip() {}
}
final class Core {
    static let shared = Core()
    let link = Link()
    lazy var files = Files(self)
    lazy var capture = Capture()
    var host: Computer? { link.host }
    var connected: Bool { link.connected }
    var inFront = true
    var sent: [JSON] = []
    @discardableResult func send(_ message: JSON) -> Bool { sent.append(message); return true }
    func changed() {}
    func backgrounded() {}
}
func tr(_ key: String, _ args: [String: String] = [:]) -> String { key }
func trCount(_ n: Int, _ what: String) -> String { "\(n) \(what)" }
var testRoot = URL(fileURLWithPath: "/")
var testOutbox = URL(fileURLWithPath: "/")
let testBase = URL(fileURLWithPath: CommandLine.arguments[1])
'''

scratch = Path.home() / 'orca/tmp'
scratch.mkdir(parents=True, exist_ok=True)
with tempfile.TemporaryDirectory(prefix='td-ios-files-', dir=scratch) as folder:
    work = Path(folder)
    (work / 'Files.swift').write_text(source)
    (work / 'Boundaries.swift').write_text(stubs)
    executable = work / 'files-received'
    subprocess.run(['swiftc', '-whole-module-optimization', '-Onone', '-swift-version', '5',
                    str(repo / 'ios/TwinDesk/Core/Proto.swift'),
                    str(repo / 'ios/TwinDesk/Core/FileShareTarget.swift'),
                    str(repo / 'ios/TwinDesk/Core/Fx2.swift'),
                    str(work / 'Boundaries.swift'),
                    str(work / 'Files.swift'),
                    str(repo / 'ios/test/files-received.swift'),
                    '-o', str(executable)], check=True)
    subprocess.run([str(executable), str(work / 'storage')], check=True)
