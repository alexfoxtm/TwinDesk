// TwinDesk — GPL-3.0, see LICENSE.
// One transport name for every iOS status line, and that the three views use it.
// Run from the repository root:
//   swiftc -o /tmp/transport-name ios/TwinDesk/Core/Transport.swift ios/test/transport-name.swift && /tmp/transport-name
import Foundation

// The app's tr(): the English key is the text here.
func tr(_ text: String) -> String { text }

@main
struct TransportNameTest {
    static func main() {
        var failures = 0
        func check(_ ok: Bool, _ name: String) {
            if ok { return }
            failures += 1
            FileHandle.standardError.write(Data("fail: \(name)\n".utf8))
        }

        // The embedded Tailscale route wins over every interface that could also be up.
        check(Transport.of(tailnet: true, usb: false, bluetooth: false, ethernet: false) == .tailnet,
              "Tailscale alone")
        check(Transport.of(tailnet: true, usb: true, bluetooth: true, ethernet: true) == .tailnet,
              "Tailscale over USB, Bluetooth and Ethernet")
        check(Transport.of(tailnet: true, usb: false, bluetooth: false, ethernet: true) == .tailnet,
              "Tailscale over the Ethernet interface")
        // Ordinary routes keep their order: cable, then Bluetooth, then Ethernet, else Wi-Fi.
        check(Transport.of(tailnet: false, usb: true, bluetooth: false, ethernet: false) == .usb, "USB")
        check(Transport.of(tailnet: false, usb: true, bluetooth: true, ethernet: true) == .usb,
              "USB over Bluetooth and Ethernet")
        check(Transport.of(tailnet: false, usb: false, bluetooth: true, ethernet: false) == .bluetooth, "Bluetooth")
        check(Transport.of(tailnet: false, usb: false, bluetooth: true, ethernet: true) == .bluetooth,
              "Bluetooth over Ethernet")
        check(Transport.of(tailnet: false, usb: false, bluetooth: false, ethernet: true) == .ethernet, "Ethernet")
        check(Transport.of(tailnet: false, usb: false, bluetooth: false, ethernet: false) == .wifi,
              "Wi-Fi when nothing else is up")

        // Names: the translated keys, and the two that stay as they are.
        check(Transport.tailnet.label == "Tailscale", "Tailscale label")
        check(Transport.usb.label == "USB", "USB label")
        check(Transport.bluetooth.label == "Bluetooth", "Bluetooth label")
        check(Transport.ethernet.label == "Ethernet", "Ethernet label")
        check(Transport.wifi.label == "Wi-Fi", "Wi-Fi label")

        // The views use the one rule, and keep their own order and states.
        let root = repoRoot()
        let sidebar = source(root, "ios/TwinDesk/UI/RootView.swift")
        let hero = source(root, "ios/TwinDesk/UI/HomeView.swift")
        let viewer = source(root, "ios/TwinDesk/UI/Pages.swift")
        let doctor = source(root, "ios/TwinDesk/UI/DoctorView.swift")
        for (name, text) in [("RootView", sidebar), ("HomeView", hero), ("Pages", viewer), ("DoctorView", doctor)] {
            check(text.contains("Transport.of("), "\(name) uses the shared rule")
        }
        check(!sidebar.contains("core.link.viaTailnet ? \"Tailscale\""), "RootView has no copy of the rule")
        check(!hero.contains("core.link.viaTailnet ? \"Tailscale\""), "HomeView has no copy of the rule")
        check(!viewer.contains("core.link.viaTailnet ? \"Tailscale\""), "Pages has no copy of the rule")
        check(!doctor.contains("doctorTransport("), "DoctorView has no copy of the rule")
        check(!source(root, "ios/TwinDesk/Core/Doctor.swift").contains("enum DoctorTransport"),
              "Doctor.swift keeps no second transport enum")
        // The sidebar puts the transport before the round trip, the Hero after it.
        check(sidebar.contains("[via, core.rttMs.map"), "sidebar keeps transport then RTT")
        check(hero.contains("[core.rttMs.map { \"\\($0) ms\" }, via]"), "Hero keeps RTT then transport")
        // Peer and disconnected states are unchanged.
        check(sidebar.contains("phone != nil ? tr(\"Phone · Connected\") : statusLine"), "sidebar keeps the phone state")
        check(sidebar.contains("tr(\"Not connected · Tap to connect\")"), "sidebar keeps the disconnected state")
        check(hero.contains("if core.peerMode { return tr(\"Phone\") }"), "Hero keeps the phone state")
        check(hero.contains("case \"connecting\": return tr(\"Connecting…\")"), "Hero keeps connecting")
        check(hero.contains("default: return tr(\"Not connected\")"), "Hero keeps the disconnected state")

        if failures != 0 {
            FileHandle.standardError.write(Data("transport-name: \(failures) failed\n".utf8))
            exit(1)
        }
        print("transport-name: Tailscale first, accurate ordinary routes, one label used by the sidebar, Hero and viewer.")
    }

    // The checkout this fixture runs in (docs/tests.md runs it from the repository root).
    private static func repoRoot() -> String {
        var dir = FileManager.default.currentDirectoryPath
        while dir != "/" {
            if FileManager.default.fileExists(atPath: dir + "/ios/TwinDesk/Core/Transport.swift") { return dir }
            dir = (dir as NSString).deletingLastPathComponent
        }
        return FileManager.default.currentDirectoryPath
    }

    private static func source(_ root: String, _ path: String) -> String {
        (try? String(contentsOfFile: root + "/" + path, encoding: .utf8)) ?? ""
    }
}
