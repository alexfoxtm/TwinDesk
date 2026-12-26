#!/usr/bin/env python3
# TwinDesk — GPL-3.0, see LICENSE.
# Run the production receipt logic without an iOS device. Only UIKit is replaced (UIImage is unused:
# thumb() is stubbed to nil); ImageIO and UniformTypeIdentifiers stay real, as in run-drop-file-picture.py.
# Supply route snapshots and disposable storage. For Hub, run just the Files methods.
from pathlib import Path
import os
import subprocess
import tempfile

repo = Path(__file__).resolve().parents[2]
source = (repo / 'ios/TwinDesk/Core/Drop.swift').read_text()
source = source.replace('import UIKit\n', '')
start = source.index('    private let root: URL = {')
end = source.index('    private var roomFile:', start)
source = source[:start] + '    private let root: URL = testRoot\n' + source[end:]
start = source.index('    func thumb(_ x: Item) -> UIImage? {')
source = source[:start] + '    func thumb(_ x: Item) -> UIImage? { nil }\n}\n'
hub = (repo / 'ios/TwinDesk/Core/Hub.swift').read_text()
hub = hub[hub.index('    private func at(_ path:'):hub.index('// What iOS lets us do with the photo library.')]
hub = 'import Foundation\nimport Darwin\nfinal class Hub: Feature {\n    let root = testRoot\n' + hub.replace('private func fs', 'func fs')
proto = (repo / 'ios/TwinDesk/Core/Proto.swift').read_text()
proto = 'import Foundation\n' + proto[proto.index('typealias JSON = '):proto.index('// "iPhone" or "iPad",')]
stubs = r'''import Foundation
final class UIImage: NSObject {}
struct Computer {}
enum Proto { static let os = "ios" }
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
    var frames: [JSON] = []
    func fileRoute() -> FileRoute? { route }
    func fileRouteCurrent(_ captured: FileRoute) -> Bool { route == captured }
    func sendFile(_ message: JSON, route captured: FileRoute) -> Bool {
        guard route == captured else { return false }
        frames.append(message)
        return true
    }
}
final class Store { var deviceId = "ipad"; var deviceName = "iPad" }
final class Core {
    let files = Files()
    func send(_ message: JSON) {}
    let store = Store()
    let link = Link()
    var connected: Bool { link.route != nil }
    var inFront = true
    func changed() {}
}
final class Notifier { static let shared = Notifier(); func cancel(_ name: String) {}; func drop(_ name: String, _ text: String, count: Int) {} }
func tr(_ key: String, _ args: [String: String] = [:]) -> String { key }
var testRoot = URL(fileURLWithPath: "/")
let testBase = URL(fileURLWithPath: CommandLine.arguments[1])
'''
scratch = Path(os.environ.get('TMPDIR') or Path.home() / 'orca/tmp')
scratch.mkdir(parents=True, exist_ok=True)
with tempfile.TemporaryDirectory(prefix='td-ios-drop-', dir=scratch) as folder:
    work = Path(folder)
    (work / 'Drop.swift').write_text(source)
    (work / 'Hub.swift').write_text(hub)
    (work / 'Proto.swift').write_text(proto)
    (work / 'Boundaries.swift').write_text(stubs)
    executable = work / 'receipts'
    subprocess.run(['swiftc', '-whole-module-optimization', '-Onone', '-swift-version', '5', str(work / 'Proto.swift'), str(work / 'Boundaries.swift'), str(work / 'Drop.swift'),
                    str(work / 'Hub.swift'), str(repo / 'ios/TwinDesk/Core/DropPolicy.swift'),
                    str(repo / 'ios/test/drop-receipts.swift'), str(repo / 'ios/test/hub-drop-paths.swift'),
                    '-o', str(executable)], check=True)
    subprocess.run([str(executable), str(work / 'storage')], check=True)
