#!/usr/bin/env python3
# TwinDesk — GPL-3.0, see LICENSE.
# Run the production incoming-share server (ShareIn.swift) without an iPhone: it listens on
# loopback as it does in the app, a plain TCP client plays the share extension, UIKit is
# replaced by a stub (background tasks only) and the app boundaries are synthetic. The
# Outbox is a disposable directory. The real Proto.swift and FileShareTarget.swift compile.
from pathlib import Path
import os
import subprocess
import tempfile

repo = Path(__file__).resolve().parents[2]
source = (repo / 'ios/TwinDesk/Core/ShareIn.swift').read_text()
source = source.replace('import UIKit\n', '')
source = source.replace('FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0]', 'testRoot')

stubs = r'''import Foundation
final class Computer { let name: String; init(name: String = "Mac") { self.name = name } }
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
    var route: FileRoute? = FileRoute(session: UUID(), transport: UUID())
    var host: Computer? = Computer()
    func fileRoute() -> FileRoute? { route }
    func fileRouteCurrent(_ expected: FileRoute) -> Bool { route == expected }
}
final class Files {
    typealias ShareTarget = FileShareTarget
    var shareTargets: [FileShareTarget] = []
    func send(_ urls: [URL], to: String = "", route: Link.FileRoute? = nil) -> Bool { true }
    func queue(_ urls: [URL]) {}
}
final class Clip { func sendText(_ text: String) {} }
final class Store { static let shared = Store(); func hosts() -> [Computer] { [] } }
final class Core {
    let link = Link()
    let files = Files()
    let clip = Clip()
    var connected = true
    func changed() {}
}
var testRoot = URL(fileURLWithPath: "/")
let testBase = URL(fileURLWithPath: CommandLine.arguments[1])
'''

scratch = Path(os.environ.get('TMPDIR') or Path.home() / 'orca/tmp')
scratch.mkdir(parents=True, exist_ok=True)
with tempfile.TemporaryDirectory(prefix='td-ios-sharein-', dir=scratch) as folder:
    work = Path(folder)
    (work / 'ShareIn.swift').write_text(source)
    (work / 'Boundaries.swift').write_text(stubs)
    executable = work / 'sharein-files'
    subprocess.run(['swiftc', '-whole-module-optimization', '-Onone', '-swift-version', '5',
                    str(repo / 'ios/TwinDesk/Core/Proto.swift'),
                    str(repo / 'ios/TwinDesk/Core/FileShareTarget.swift'),
                    str(work / 'Boundaries.swift'),
                    str(work / 'ShareIn.swift'),
                    str(repo / 'ios/test/share-in-files.swift'),
                    '-o', str(executable)], check=True)
    subprocess.run([str(executable), str(work / 'storage')], check=True)
