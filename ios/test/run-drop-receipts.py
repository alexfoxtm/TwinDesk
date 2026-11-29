#!/usr/bin/env python3
# TwinDesk — GPL-3.0, see LICENSE.
# Run the production receipt logic without an iOS device. Core/Link and image rendering are replaced
# only at their platform boundaries, with route snapshots and disposable storage supplied here.
from pathlib import Path
import os
import subprocess
import tempfile

repo = Path(__file__).resolve().parents[2]
source = (repo / 'ios/TwinDesk/Core/Drop.swift').read_text()
source = source.replace('import UIKit\n', '').replace('import ImageIO\n', '').replace('import UniformTypeIdentifiers\n', '')
start = source.index('    private let root: URL = {')
end = source.index('    private var roomFile:', start)
source = source[:start] + '    private let root: URL = testRoot\n' + source[end:]
start = source.index('    func thumb(_ x: Item) -> UIImage? {')
source = source[:start] + '    func thumb(_ x: Item) -> UIImage? { nil }\n}\n'
proto = (repo / 'ios/TwinDesk/Core/Proto.swift').read_text()
proto = 'import Foundation\n' + proto[proto.index('typealias JSON = '):proto.index('// "iPhone" or "iPad",')]
stubs = r'''import Foundation
final class UIImage: NSObject {}
struct UTType { init?(filenameExtension: String) {} ; var preferredMIMEType: String? { "application/octet-stream" } }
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
    (work / 'Proto.swift').write_text(proto)
    (work / 'Boundaries.swift').write_text(stubs)
    executable = work / 'receipts'
    subprocess.run(['swiftc', '-swift-version', '5', str(work / 'Proto.swift'), str(work / 'Boundaries.swift'), str(work / 'Drop.swift'), str(repo / 'ios/TwinDesk/Core/DropPolicy.swift'), str(repo / 'ios/test/drop-receipts.swift'), '-o', str(executable)], check=True)
    subprocess.run([str(executable), str(work / 'storage')], check=True)
