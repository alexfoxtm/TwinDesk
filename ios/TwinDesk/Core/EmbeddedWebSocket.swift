// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
import Foundation
import Network
import Security

/// The bridge consumes a one-use proof before the Mac's ordinary TLS and WebSocket handshakes.
final class EmbeddedWebSocket {
    private let bridge: EmbeddedNetwork.Bridge
    private let connection: NWConnection
    private final class Verification { var rejected = false }
    private let verification = Verification()
    private var closed = false

    init(bridge: EmbeddedNetwork.Bridge, fingerprint: String, queue: DispatchQueue, mediaKey: String? = nil) {
        self.bridge = bridge
        let tls = NWProtocolTLS.Options()
        let websocket = NWProtocolWebSocket.Options()
        websocket.autoReplyPing = true
        websocket.maximumMessageSize = mediaKey == nil ? Proto.maxPayload : 32768
        if let mediaKey { websocket.setAdditionalHeaders([("X-TwinDesk-Media", mediaKey)]) }
        sec_protocol_options_set_verify_block(tls.securityProtocolOptions, { [verification] _, trust, finish in
            let matches = Link.leafFingerprint(sec_trust_copy_ref(trust).takeRetainedValue()) == fingerprint
            verification.rejected = !matches
            finish(matches)
        }, queue)
        let parameters = EmbeddedBridgeFramer.parameters(token: bridge.token, tls: tls, websocket: websocket)
        // Network.framework needs a URL endpoint to generate the WebSocket request path.
        let path = mediaKey == nil ? "/" : "/embedded/turn"
        let endpoint = URL(string: "wss://127.0.0.1:\(bridge.port)\(path)")!
        connection = NWConnection(to: .url(endpoint), using: parameters)
    }

    func start(on queue: DispatchQueue, ready: @escaping () -> Void,
               text: @escaping (String) -> Void, failed: @escaping (String?) -> Void) {
        begin(on: queue, ready: { [weak self] in
            ready()
            self?.receive(text: text, failed: failed)
        }, failed: failed)
    }

    private func begin(on queue: DispatchQueue, ready: @escaping () -> Void, failed: @escaping (String?) -> Void) {
        connection.stateUpdateHandler = { [weak self] state in
            guard let self, !self.closed else { return }
            switch state {
            case .ready:
                ready()
            case .failed, .waiting:
                failed(self.verification.rejected ? "identity" : tr("Couldn’t connect over Tailscale."))
            case .cancelled:
                failed(nil)
            default: break
            }
        }
        connection.start(queue: queue)
    }

    private func receive(text: @escaping (String) -> Void, failed: @escaping (String?) -> Void) {
        guard !closed else { return }
        connection.receiveMessage { [weak self] data, context, _, error in
            guard let self, !self.closed else { return }
            guard error == nil, let metadata = context?.protocolMetadata(definition: NWProtocolWebSocket.definition)
                    as? NWProtocolWebSocket.Metadata, metadata.opcode != .close else { return failed(nil) }
            if metadata.opcode == .text || metadata.opcode == .binary,
               let data, let value = String(data: data, encoding: .utf8) { text(value) }
            self.receive(text: text, failed: failed)
        }
    }

    func send(_ text: String, complete: @escaping (Error?) -> Void) {
        let metadata = NWProtocolWebSocket.Metadata(opcode: .text)
        let context = NWConnection.ContentContext(identifier: "twindesk", metadata: [metadata])
        connection.send(content: Data(text.utf8), contentContext: context, isComplete: true,
                        completion: .contentProcessed { error in complete(error) })
    }

    // One in-flight write per direction. Each completion releases exactly one more read.
    func relay(_ local: NWConnection, on queue: DispatchQueue, ended: @escaping () -> Void) {
        begin(on: queue, ready: { [weak self] in
            self?.readLocal(local, ended)
            self?.readRemote(local, ended)
        }, failed: { _ in ended() })
    }

    private func readLocal(_ local: NWConnection, _ ended: @escaping () -> Void) {
        guard !closed else { return }
        local.receive(minimumIncompleteLength: 1, maximumLength: 32768) { [weak self] data, _, eof, error in
            guard let self, !self.closed else { return }
            guard error == nil, let data, !data.isEmpty else { return ended() }
            let frame = NWProtocolWebSocket.Metadata(opcode: .binary)
            let context = NWConnection.ContentContext(identifier: "turn", metadata: [frame])
            self.connection.send(content: data, contentContext: context, isComplete: true, completion: .contentProcessed { [weak self] error in
                if error != nil || eof { ended() } else { self?.readLocal(local, ended) }
            })
        }
    }

    private func readRemote(_ local: NWConnection, _ ended: @escaping () -> Void) {
        guard !closed else { return }
        connection.receiveMessage { [weak self] data, context, complete, error in
            guard let self, !self.closed else { return }
            guard error == nil, complete, let frame = context?.protocolMetadata(definition: NWProtocolWebSocket.definition)
                    as? NWProtocolWebSocket.Metadata else { return ended() }
            if frame.opcode == .ping || frame.opcode == .pong { return self.readRemote(local, ended) }
            guard frame.opcode == .binary, let data, (1...32768).contains(data.count) else { return ended() }
            local.send(content: data, completion: .contentProcessed { [weak self] error in
                if error != nil { ended() } else { self?.readRemote(local, ended) }
            })
        }
    }

    func close() {
        closed = true
        connection.stateUpdateHandler = nil
        connection.cancel()
    }
}

private final class EmbeddedBridgeFramer: NWProtocolFramerImplementation {
    static let label = "TwinDesk bridge"
    private static let definition = NWProtocolFramer.Definition(implementation: EmbeddedBridgeFramer.self)
    private static let tokenKey = "token"
    private static let tlsKey = "tls"

    static func parameters(token: Data, tls: NWProtocolTLS.Options, websocket: NWProtocolWebSocket.Options) -> NWParameters {
        let proof = NWProtocolFramer.Options(definition: definition)
        proof[tokenKey] = token
        proof[tlsKey] = tls
        let tcp = NWProtocolTCP.Options()
        tcp.noDelay = true
        let parameters = NWParameters(tls: nil, tcp: tcp)
        parameters.preferNoProxies = true
        parameters.requiredInterfaceType = .loopback
        parameters.defaultProtocolStack.applicationProtocols = [websocket, proof]
        return parameters
    }

    required init(framer: NWProtocolFramer.Instance) {}

    func start(framer: NWProtocolFramer.Instance) -> NWProtocolFramer.StartResult {
        framer.async {
            guard let token = framer.options[Self.tokenKey] as? Data, token.count == 32,
                  let tls = framer.options[Self.tlsKey] as? NWProtocolTLS.Options else {
                framer.markFailed(error: .posix(.EINVAL))
                return
            }
            do {
                try framer.prependApplicationProtocol(options: tls)
            } catch {
                framer.markFailed(error: .posix(.EPROTO))
                return
            }
            framer.writeOutput(data: token)
            framer.passThroughInput()
            framer.passThroughOutput()
            framer.markReady()
        }
        return .willMarkReady
    }

    func handleInput(framer: NWProtocolFramer.Instance) -> Int { 0 }
    func handleOutput(framer: NWProtocolFramer.Instance, message: NWProtocolFramer.Message, messageLength: Int, isComplete: Bool) {}
    func wakeup(framer: NWProtocolFramer.Instance) {}
    func stop(framer: NWProtocolFramer.Instance) -> Bool { true }
    func cleanup(framer: NWProtocolFramer.Instance) {}
}

// WebKit speaks TURN/TCP to this one offer's loopback listener. Each accepted stream
// gets its own one-use bridge to the same Mac and the same pinned TLS verification.
final class EmbeddedTurn {
    private let listener: NWListener
    private var children: [ObjectIdentifier: (NWConnection, EmbeddedWebSocket?)] = [:]
    private var closed = false

    init(queue: DispatchQueue, node: String, fingerprint: String, key: String,
         current: @escaping () -> Bool, ready: @escaping (UInt16) -> Void, failed: @escaping () -> Void) throws {
        let tcp = NWProtocolTCP.Options()
        tcp.noDelay = true
        let parameters = NWParameters(tls: nil, tcp: tcp)
        parameters.requiredInterfaceType = .loopback
        parameters.requiredLocalEndpoint = .hostPort(host: .ipv4(.loopback), port: .any)
        listener = try NWListener(using: parameters)
        listener.stateUpdateHandler = { [weak self] state in
            guard let self, !self.closed, current() else { return }
            switch state {
            case .ready:
                guard let port = self.listener.port else { return failed() }
                ready(port.rawValue)
            case .failed, .cancelled: failed()
            default: break
            }
        }
        listener.newConnectionHandler = { [weak self] local in
            guard let self, !self.closed, current(), self.children.count < 6,
                  case .hostPort(.ipv4(let ip), _) = local.endpoint, ip == .loopback else { return local.cancel() }
            let id = ObjectIdentifier(local)
            self.children[id] = (local, nil)
            let ended = { [weak self, weak local] in
                guard let self, let local, self.children[id]?.0 === local else { return }
                self.children.removeValue(forKey: id)?.1?.close()
                local.stateUpdateHandler = nil
                local.cancel()
            }
            local.stateUpdateHandler = { state in
                switch state {
                case .failed, .cancelled: ended()
                default: break
                }
            }
            local.start(queue: queue)
            EmbeddedNetwork.dial(node, on: queue) { [weak self, weak local] bridge in
                guard let self, let local, self.children[id]?.0 === local else { return }
                guard let bridge, current(), !self.closed else { return ended() }
                let socket = EmbeddedWebSocket(bridge: bridge, fingerprint: fingerprint, queue: queue, mediaKey: key)
                self.children[id] = (local, socket)
                socket.relay(local, on: queue, ended: ended)
            }
        }
        listener.start(queue: queue)
    }

    func close() {
        closed = true
        listener.stateUpdateHandler = nil
        listener.newConnectionHandler = nil
        listener.cancel()
        for (local, socket) in children.values {
            local.stateUpdateHandler = nil
            local.cancel()
            socket?.close()
        }
        children.removeAll()
    }
}
