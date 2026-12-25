// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Verifies Usb.cableParameters(), Usb.isLoopbackEndpoint(_:), and Usb.arrived(_:)
// enforce loopback-only access for USB cable handshakes on port 47820.
import Foundation
import Network
import Darwin

private func waitUntil(_ timeout: TimeInterval = 5, _ condition: () -> Bool) -> Bool {
    let deadline = Date().addingTimeInterval(timeout)
    while !condition() && Date() < deadline {
        RunLoop.main.run(until: Date().addingTimeInterval(0.02))
    }
    return condition()
}

private func firstNonLoopbackIPv4() -> String? {
    var addrs: UnsafeMutablePointer<ifaddrs>?
    guard getifaddrs(&addrs) == 0, let first = addrs else { return nil }
    defer { freeifaddrs(first) }
    var cur: UnsafeMutablePointer<ifaddrs>? = first
    while let p = cur {
        let flags = Int32(p.pointee.ifa_flags)
        if (flags & IFF_UP) != 0 && (flags & IFF_LOOPBACK) == 0,
           let sa = p.pointee.ifa_addr, sa.pointee.sa_family == UInt8(AF_INET) {
            var buf = [CChar](repeating: 0, count: Int(INET_ADDRSTRLEN))
            let sin = UnsafeRawPointer(sa).assumingMemoryBound(to: sockaddr_in.self)
            var addr = sin.pointee.sin_addr
            if inet_ntop(AF_INET, &addr, &buf, socklen_t(INET_ADDRSTRLEN)) != nil {
                return String(cString: buf)
            }
        }
        cur = p.pointee.ifa_next
    }
    return nil
}

@main
struct UsbLoopbackTest {
    static func main() {
        let port = NWEndpoint.Port(rawValue: 50000)!

        // 1. cableParameters() pins the listener to loopback.
        let params = Usb.cableParameters()
        precondition(params.requiredInterfaceType == .loopback,
                     "cableParameters must require the loopback interface")
        precondition(params.allowLocalEndpointReuse,
                     "cableParameters must keep local endpoint reuse enabled")

        // 2. isLoopbackEndpoint(_:) accepts IPv4/IPv6 loopback and IPv4-mapped loopback.
        let accepted: [(String, NWEndpoint)] = [
            ("127.0.0.1 (.loopback)", .hostPort(host: .ipv4(.loopback), port: port)),
            ("127.0.0.1 (parsed)", .hostPort(host: .ipv4(IPv4Address("127.0.0.1")!), port: port)),
            ("::1 (.loopback)", .hostPort(host: .ipv6(.loopback), port: port)),
            ("::1 (parsed)", .hostPort(host: .ipv6(IPv6Address("::1")!), port: port)),
            ("::ffff:127.0.0.1", .hostPort(host: .ipv6(IPv6Address("::ffff:127.0.0.1")!), port: port)),
        ]
        for (label, ep) in accepted {
            precondition(Usb.isLoopbackEndpoint(ep), "expected loopback endpoint to be accepted: \(label)")
        }
        if let scoped = IPv6Address("::1%lo0") {
            precondition(Usb.isLoopbackEndpoint(.hostPort(host: .ipv6(scoped), port: port)),
                         "expected interface-scoped ::1%lo0 to be accepted")
        }

        // 3. isLoopbackEndpoint(_:) rejects all non-loopback IPs, hostnames, and other endpoints.
        let rejected: [(String, NWEndpoint)] = [
            ("192.168.1.5", .hostPort(host: .ipv4(IPv4Address("192.168.1.5")!), port: port)),
            ("10.0.0.2", .hostPort(host: .ipv4(IPv4Address("10.0.0.2")!), port: port)),
            ("172.16.0.1", .hostPort(host: .ipv4(IPv4Address("172.16.0.1")!), port: port)),
            ("169.254.1.1", .hostPort(host: .ipv4(IPv4Address("169.254.1.1")!), port: port)),
            ("0.0.0.0", .hostPort(host: .ipv4(IPv4Address("0.0.0.0")!), port: port)),
            ("8.8.8.8", .hostPort(host: .ipv4(IPv4Address("8.8.8.8")!), port: port)),
            ("fe80::1", .hostPort(host: .ipv6(IPv6Address("fe80::1")!), port: port)),
            ("::", .hostPort(host: .ipv6(IPv6Address("::")!), port: port)),
            ("2001:db8::1", .hostPort(host: .ipv6(IPv6Address("2001:db8::1")!), port: port)),
            ("::ffff:192.168.1.5", .hostPort(host: .ipv6(IPv6Address("::ffff:192.168.1.5")!), port: port)),
            ("::ffff:10.0.0.2", .hostPort(host: .ipv6(IPv6Address("::ffff:10.0.0.2")!), port: port)),
            ("::ffff:8.8.8.8", .hostPort(host: .ipv6(IPv6Address("::ffff:8.8.8.8")!), port: port)),
            ("hostname localhost", .hostPort(host: .name("localhost", nil), port: port)),
            ("hostname attacker.local", .hostPort(host: .name("attacker.local", nil), port: port)),
            ("service endpoint", .service(name: "TwinDesk", type: "_twindesk._tcp", domain: "local.", interface: nil)),
            ("unix endpoint", .unix(path: "/tmp/twindesk-usb-test")),
        ]
        for (label, ep) in rejected {
            precondition(!Usb.isLoopbackEndpoint(ep), "expected non-loopback endpoint to be rejected: \(label)")
        }

        // 4. arrived(_:) immediately cancels non-loopback connections before starting or reading.
        let core = Core()
        let usb = Usb(core, listen: false)
        let q = DispatchQueue(label: "td.usb.test")

        let spoofed = NWConnection(host: .ipv4(IPv4Address("192.168.1.5")!),
                                   port: NWEndpoint.Port(rawValue: Usb.appPort)!,
                                   using: .tcp)
        var spoofedProgressed = false
        spoofed.stateUpdateHandler = { st in
            switch st {
            case .preparing, .waiting, .ready:
                spoofedProgressed = true
            default:
                break
            }
        }
        usb.arrived(spoofed)
        precondition(spoofed.state == .setup,
                     "arrived must cancel a non-loopback connection without calling start")
        // Starting an already-cancelled connection must not enter preparing/waiting/ready.
        spoofed.start(queue: q)
        Thread.sleep(forTimeInterval: 0.15)
        precondition(!spoofedProgressed,
                     "cancelled non-loopback connection must never prepare, wait, or connect")
        precondition(usb.linkAsk == nil && usb.unpaired == nil && usb.computerId == nil,
                     "rejected connection must not alter Usb state")
        precondition(Notifier.shared.usbLinkAsks.isEmpty,
                     "rejected connection must not trigger link prompt")

        // 5. Live NWListener using Usb.cableParameters() accepts IPv4 127.0.0.1 and IPv6 ::1
        //    (and handles TDUSB1 / TDLINK1 via Usb.arrived), while refusing LAN addresses.
        let listener = try! NWListener(using: Usb.cableParameters(), on: .any)
        let readySem = DispatchSemaphore(value: 0)
        var boundPort: NWEndpoint.Port?
        var acceptedEndpoints: [NWEndpoint] = []
        let acceptLock = NSLock()

        listener.stateUpdateHandler = { st in
            if case .ready = st {
                boundPort = listener.port
                readySem.signal()
            }
        }
        listener.newConnectionHandler = { c in
            acceptLock.lock()
            acceptedEndpoints.append(c.endpoint)
            acceptLock.unlock()
            precondition(Usb.isLoopbackEndpoint(c.endpoint),
                         "every connection accepted by cableParameters listener must be loopback, got \(c.endpoint)")
            usb.arrived(c)
        }
        listener.start(queue: q)
        precondition(readySem.wait(timeout: .now() + 5) == .success, "loopback listener must become ready")
        guard let livePort = boundPort else { fatalError("listener ready without port") }

        // 5a. IPv4 127.0.0.1 -> TDUSB1
        let c4 = NWConnection(host: .ipv4(.loopback), port: livePort, using: .tcp)
        c4.start(queue: q)
        c4.send(content: "TDUSB1 0123456789abcdef LoopbackMac\n".data(using: .utf8),
                completion: .contentProcessed { _ in })
        precondition(waitUntil(5) { usb.unpaired?.id == "0123456789abcdef" && usb.unpaired?.name == "LoopbackMac" },
                     "IPv4 loopback TDUSB1 handshake must be accepted")

        // 5b. IPv6 ::1 -> TDLINK1
        let c6 = NWConnection(host: .ipv6(.loopback), port: livePort, using: .tcp)
        c6.start(queue: q)
        c6.send(content: "TDLINK1 fedcba9876543210 IPv6Mac\n".data(using: .utf8),
                completion: .contentProcessed { _ in })
        precondition(waitUntil(5) { usb.linkAsk?.name == "IPv6Mac" && Notifier.shared.usbLinkAsks == ["IPv6Mac"] },
                     "IPv6 loopback TDLINK1 handshake must be accepted")

        // 5c. Non-loopback local IPv4 address (if present on host) must be refused by the kernel,
        //     and a real non-loopback connection handed directly to Usb.arrived(_:) must be dropped.
        if let lanIP = firstNonLoopbackIPv4() {
            acceptLock.lock()
            let before = acceptedEndpoints.count
            acceptLock.unlock()

            let lanSem = DispatchSemaphore(value: 0)
            var lanReady = false
            let lanConn = NWConnection(host: NWEndpoint.Host(lanIP), port: livePort, using: .tcp)
            lanConn.stateUpdateHandler = { st in
                switch st {
                case .ready:
                    lanReady = true
                    lanSem.signal()
                case .waiting, .failed:
                    lanSem.signal()
                default:
                    break
                }
            }
            lanConn.start(queue: q)
            _ = lanSem.wait(timeout: .now() + 2)
            lanConn.cancel()
            precondition(!lanReady, "cableParameters listener must not accept connections on LAN IP \(lanIP)")

            acceptLock.lock()
            let after = acceptedEndpoints.count
            acceptLock.unlock()
            precondition(after == before, "LAN connection must never reach newConnectionHandler")

            // Defense-in-depth: even if an unrestricted listener hands a LAN connection to arrived(_:),
            // arrived(_:) must cancel it without reading TDUSB1/TDLINK1 or altering Usb state.
            let usb2 = Usb(Core(), listen: false)
            let anyListener = try! NWListener(using: .tcp, on: .any)
            let anyReady = DispatchSemaphore(value: 0)
            var anyPort: NWEndpoint.Port?
            anyListener.stateUpdateHandler = { st in
                if case .ready = st {
                    anyPort = anyListener.port
                    anyReady.signal()
                }
            }
            let sawLan = DispatchSemaphore(value: 0)
            anyListener.newConnectionHandler = { incoming in
                precondition(!Usb.isLoopbackEndpoint(incoming.endpoint),
                             "expected non-loopback endpoint for LAN defense-in-depth test, got \(incoming.endpoint)")
                usb2.arrived(incoming)
                sawLan.signal()
            }
            anyListener.start(queue: q)
            precondition(anyReady.wait(timeout: .now() + 5) == .success, "LAN test listener must become ready")

            let spoofClient = NWConnection(host: NWEndpoint.Host(lanIP), port: anyPort!, using: .tcp)
            let clientClosed = DispatchSemaphore(value: 0)
            spoofClient.stateUpdateHandler = { st in
                switch st {
                case .ready:
                    spoofClient.send(content: "TDUSB1 deadbeefdeadbeef AttackerMac\n".data(using: .utf8),
                                     completion: .contentProcessed { _ in })
                    spoofClient.receive(minimumIncompleteLength: 1, maximumLength: 64) { _, _, isComplete, err in
                        if isComplete || err != nil { clientClosed.signal() }
                    }
                case .failed, .cancelled:
                    clientClosed.signal()
                default:
                    break
                }
            }
            spoofClient.start(queue: q)
            precondition(sawLan.wait(timeout: .now() + 5) == .success, "LAN test listener must see spoof client")
            precondition(clientClosed.wait(timeout: .now() + 5) == .success,
                         "arrived(_:) must close the rejected non-loopback socket")
            Thread.sleep(forTimeInterval: 0.1)
            RunLoop.main.run(until: Date().addingTimeInterval(0.05))
            precondition(usb2.unpaired == nil && usb2.computerId == nil && usb2.linkAsk == nil,
                         "rejected LAN TDUSB1 must not mutate Usb state")
            spoofClient.cancel()
            anyListener.cancel()
        }

        c4.cancel()
        c6.cancel()
        listener.cancel()
        print("usb loopback: ok")
    }
}
