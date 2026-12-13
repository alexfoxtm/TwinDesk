// TwinDesk — GPL-3.0, see LICENSE.
// The Ethernet flag for a session's peer: with wired and Wi-Fi both up, exactly one matching
// subnet decides, so an unrelated wired adapter cannot rename a Wi-Fi session. Synthetic
// interface records only: no live network. Run from the repository root:
//   xcrun swiftc -o "$TMPDIR/discovery-ethernet" ios/TwinDesk/Core/Proto.swift \
//     ios/TwinDesk/Core/Discovery.swift ios/test/discovery-ethernet.swift && "$TMPDIR/discovery-ethernet"
import Foundation

@main
struct DiscoveryEthernetTest {
    static func main() {
        func iface(_ name: String, _ address: String, _ mask: UInt32) -> Discovery.Iface {
            Discovery.Iface(name: name, address: Discovery.ipv4(address)!, mask: mask)
        }
        let wifi = iface("en0", "192.0.2.2", 0xFFFF_FF00)
        let wired = iface("en2", "198.51.100.2", 0xFFFF_FF00)
        let sameNetWired = iface("en3", "192.0.2.3", 0xFFFF_FF00)

        // One interface: its kind is the answer.
        expect(!Discovery.ethernet(peer: "192.0.2.1", on: [wifi]), "Wi-Fi only")
        expect(Discovery.ethernet(peer: "198.51.100.5", on: [wired]), "Ethernet only")
        expect(!Discovery.ethernet(peer: nil, on: [wifi]), "no wired adapter at all")

        // Both up: the peer's one matching subnet decides, not the wired preference.
        expect(!Discovery.ethernet(peer: "192.0.2.1", on: [wifi, wired]),
               "a Wi-Fi peer is not renamed by an unrelated wired adapter")
        expect(Discovery.ethernet(peer: "198.51.100.5", on: [wifi, wired]), "a wired peer is Ethernet")
        expect(!Discovery.ethernet(peer: "192.0.2.1", on: [wired, wifi]), "the same, in the other order")
        expect(Discovery.ethernet(peer: nil, on: [wifi, wired]), "an unknown peer keeps the old preference")
        expect(Discovery.ethernet(peer: "203.0.113.9", on: [wifi, wired]),
               "a peer on neither subnet keeps the old preference")
        expect(Discovery.ethernet(peer: "192.0.2.1", on: [wifi, wired, sameNetWired]),
               "two matching subnets are ambiguous: the old preference stands")

        // Attribution uses the interface's own netmask; only the discovery sweep is bounded.
        let wideWifi = iface("en0", "10.1.2.3", 0xFFFF_0000)
        let wideWired = iface("en2", "10.2.2.3", 0xFFFF_0000)
        expect(!Discovery.ethernet(peer: "10.1.3.5", on: [wideWifi, wired]),
               "a /16 Wi-Fi peer stays Wi-Fi beside an unrelated wired adapter")
        expect(!Discovery.ethernet(peer: "10.1.3.5", on: [wired, wideWifi]),
               "the same, in the other order")
        expect(Discovery.ethernet(peer: "10.2.3.5", on: [wifi, wideWired]),
               "a /16 wired peer is Ethernet")
        // Build 165 used the local /24 only for networks wider than /22. Check every
        // nonzero prefix, including the /31 and /32 with no unicast candidates.
        let address = Discovery.ipv4("10.1.2.3")!
        for prefix in 1...32 {
            let mask = UInt32.max << (32 - prefix)
            let record = Discovery.Iface(name: "en0", address: address, mask: mask)
            let size: UInt32 = 1 << (prefix < 22 ? 8 : 32 - prefix)
            let first = address / size * size
            let targets = (1..<max(1, size - 1)).map { Discovery.ipString(first + $0) }
            expect(record.mask == mask && record.net == address & mask, "/\(prefix) retains the actual subnet")
            expect(record.broadcast == Discovery.ipString(first + (size - 1)), "/\(prefix) broadcast")
            expect(record.hosts == targets, "/\(prefix) sweep addresses")
        }

        print("discovery-ethernet: peer subnet decides between wired and Wi-Fi; Tailscale stays first elsewhere.")
    }

    static func expect(_ condition: Bool, _ what: String) {
        if !condition {
            FileHandle.standardError.write(Data("discovery-ethernet: \(what)\n".utf8))
            exit(1)
        }
    }
}
