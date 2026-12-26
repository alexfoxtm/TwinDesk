#!/usr/bin/env python3
# TwinDesk — GPL-3.0, see LICENSE.
# Run the production iOS USB cable loopback checks (Usb.swift) without an iPhone:
# compiles the real Usb.swift and Proto.swift with synthetic app boundaries, checks
# Usb.cableParameters() and Usb.isLoopbackEndpoint(_:), verifies Usb.arrived(_:)
# cancels non-loopback connections before starting or reading, and exercises a live
# loopback listener over IPv4 and IPv6.
from pathlib import Path
import os
import subprocess
import tempfile

repo = Path(__file__).resolve().parents[2]

stubs = r'''import Foundation

final class Computer {
    let id: String
    let name: String
    init(id: String, name: String) {
        self.id = id
        self.name = name
    }
}

class Feature: NSObject {
    unowned let core: Core
    init(_ core: Core) {
        self.core = core
        super.init()
    }
    func onWelcome(_ host: Computer, _ m: JSON) {}
    func onClosed() {}
    func onMessage(_ t: String, _ m: JSON) -> Bool { false }
}

final class Store {
    var deviceName = "iPhone"
    var deviceId = "ios-test-device"
    var lastHostId: String? = nil
    var savedHosts: [String: Computer] = [:]
    func host(_ id: String) -> Computer? { savedHosts[id] }
    func flag(_ key: String, _ def: Bool) -> Bool { def }
}

final class Link {
    var pair: Any? = nil
    var wired = false
    var host: Computer? = nil
    func startPairing(address: String, port: UInt16, name: String) {}
}

final class Notifier {
    static let shared = Notifier()
    var usbLinkAsks: [String] = []
    var cancelled: [String] = []
    func usbLinkAsk(_ name: String) { usbLinkAsks.append(name) }
    func cancel(_ id: String) { cancelled.append(id) }
}

final class Core {
    let store = Store()
    let link = Link()
    var state = "idle"
    var connected = false
    var changes = 0
    var wiredHosts: [Computer] = []
    func changed() { changes += 1 }
    func connectWired(_ host: Computer) { wiredHosts.append(host) }
}
'''

scratch = Path(os.environ.get('TMPDIR') or Path.home() / 'orca/tmp')
scratch.mkdir(parents=True, exist_ok=True)
with tempfile.TemporaryDirectory(prefix='td-ios-usb-loopback-', dir=scratch) as folder:
    work = Path(folder)
    (work / 'Boundaries.swift').write_text(stubs)
    executable = work / 'usb-loopback'
    subprocess.run(['swiftc', '-whole-module-optimization', '-Onone', '-swift-version', '5',
                    str(repo / 'ios/TwinDesk/Core/Proto.swift'),
                    str(work / 'Boundaries.swift'),
                    str(repo / 'ios/TwinDesk/Core/Usb.swift'),
                    str(repo / 'ios/test/usb-loopback.swift'),
                    '-o', str(executable)], check=True)
    subprocess.run([str(executable)], check=True)
