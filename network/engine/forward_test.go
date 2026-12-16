package engine

import (
	"io"
	"net"
	"net/netip"
	"testing"
	"time"

	"tailscale.com/ipn/ipnstate"
	"tailscale.com/tailcfg"
	"tailscale.com/types/key"
	"tailscale.com/types/views"
)

func TestCopyTrafficDeliversReplyAfterHalfClose(t *testing.T) {
	client, incoming := forwardingSockets(t)
	server, backend := forwardingSockets(t)
	bridge := newTunnel(t.Context(), nil)
	bridge.attach(incoming)
	bridge.attach(backend)
	finished := make(chan struct{})
	go func() {
		defer close(finished)
		copyTraffic(bridge, incoming, backend)
	}()
	t.Cleanup(func() {
		bridge.close()
		<-finished
	})

	if _, err := io.WriteString(client, "request"); err != nil {
		t.Fatal(err)
	}
	if err := client.CloseWrite(); err != nil {
		t.Fatal(err)
	}
	request, err := io.ReadAll(server)
	if err != nil || string(request) != "request" {
		t.Fatalf("request after FIN = %q, %v", request, err)
	}
	if _, err := io.WriteString(server, "final reply"); err != nil {
		t.Fatal(err)
	}
	if err := server.CloseWrite(); err != nil {
		t.Fatal(err)
	}
	response, err := io.ReadAll(client)
	if err != nil || string(response) != "final reply" {
		t.Fatalf("reply after FIN = %q, %v", response, err)
	}
	<-finished
	bridge.mu.Lock()
	left := len(bridge.conns)
	bridge.mu.Unlock()
	if left != 0 {
		t.Fatalf("copyTraffic left %d connections attached after it returned", left)
	}
}

func TestAuthenticateBridgeSkipsAbandonedAndWrongProofs(t *testing.T) {
	listener := forwardingListener(t)
	// The abandoned connection would occupy a serial reader until expiry.
	expires := time.Now().Add(proofReadTimeout / 2)
	if err := listener.SetDeadline(expires); err != nil {
		t.Fatal(err)
	}
	bridge := newTunnel(t.Context(), listener)
	t.Cleanup(bridge.close)

	abandoned := forwardingClient(t, listener)
	if _, err := abandoned.Write([]byte{0}); err != nil {
		t.Fatal(err)
	}
	wrong := forwardingClient(t, listener)
	if _, err := wrong.Write(make([]byte, 32)); err != nil {
		t.Fatal(err)
	}
	var token [32]byte
	token[0] = 1
	valid := forwardingClient(t, listener)
	if _, err := valid.Write(append(token[:], 'x')); err != nil {
		t.Fatal(err)
	}

	winner := authenticateBridge(bridge, listener, token, expires)
	if winner == nil || winner.RemoteAddr().String() != valid.LocalAddr().String() {
		t.Fatal("the connection with the valid proof did not win")
	}
	if err := winner.SetReadDeadline(time.Now().Add(time.Second)); err != nil {
		t.Fatal(err)
	}
	var payload [1]byte
	if _, err := io.ReadFull(winner, payload[:]); err != nil || payload[0] != 'x' {
		t.Fatalf("bytes after the local proof = %q, %v", payload, err)
	}
	bridge.mu.Lock()
	kept := len(bridge.conns)
	bridge.mu.Unlock()
	if kept != 1 {
		t.Fatalf("authenticateBridge kept %d connections, want only the winner", kept)
	}
}

func forwardingSockets(t *testing.T) (*net.TCPConn, *net.TCPConn) {
	t.Helper()
	listener := forwardingListener(t)
	client := forwardingClient(t, listener)
	server, err := listener.AcceptTCP()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = server.Close() })
	deadline := time.Now().Add(5 * time.Second)
	for _, conn := range []*net.TCPConn{client, server} {
		if err := conn.SetDeadline(deadline); err != nil {
			t.Fatal(err)
		}
	}
	return client, server
}

func forwardingListener(t *testing.T) *net.TCPListener {
	t.Helper()
	listener, err := net.ListenTCP("tcp4", &net.TCPAddr{IP: net.IPv4(127, 0, 0, 1)})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = listener.Close() })
	return listener
}

func forwardingClient(t *testing.T, listener *net.TCPListener) *net.TCPConn {
	t.Helper()
	client, err := net.DialTCP("tcp4", nil, listener.Addr().(*net.TCPAddr))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = client.Close() })
	return client
}

// Who gets in: these pin the predicates that decide which node is a dial
// target, which address belongs to a node, and which local connection may
// claim an ingress. They are pure decisions; the integration test covers the
// processes around them.

func macPeer(t *testing.T) *ipnstate.PeerStatus {
	t.Helper()
	return &ipnstate.PeerStatus{
		ID: "mac", PublicKey: key.NewNode().Public(), HostName: "twindesk-mac-studio-0123456789abcdef",
		UserID: 7, Online: true, InNetworkMap: true,
		TailscaleIPs: []netip.Addr{netip.MustParseAddr("100.64.0.2"), netip.MustParseAddr("fd7a:115c:a1e0::2")},
	}
}

func TestEligibleMacAdmitsOnlyAnOwnedUntaggedMac(t *testing.T) {
	tagged := views.SliceOf([]string{"tag:server"})
	emptyTags := views.SliceOf([]string{})
	tests := []struct {
		name string
		peer *ipnstate.PeerStatus
		want bool
	}{
		{"a plain Mac", macPeer(t), true},
		{"no peer", nil, false},
		{"not in the network map", func() *ipnstate.PeerStatus { p := macPeer(t); p.InNetworkMap = false; return p }(), false},
		{"expired", func() *ipnstate.PeerStatus { p := macPeer(t); p.Expired = true; return p }(), false},
		{"a shared-in node", func() *ipnstate.PeerStatus { p := macPeer(t); p.ShareeNode = true; return p }(), false},
		{"no public key", func() *ipnstate.PeerStatus { p := macPeer(t); p.PublicKey = key.NodePublic{}; return p }(), false},
		{"a tagged node", func() *ipnstate.PeerStatus { p := macPeer(t); p.Tags = &tagged; return p }(), false},
		{"an untagged node with an empty tag list", func() *ipnstate.PeerStatus { p := macPeer(t); p.Tags = &emptyTags; return p }(), true},
		{"a phone", func() *ipnstate.PeerStatus {
			p := macPeer(t)
			p.HostName = "twindesk-android-galaxy-0123456789abcdef"
			return p
		}(), false},
		{"a Mac with no device label", func() *ipnstate.PeerStatus { p := macPeer(t); p.HostName = "twindesk-mac-0123456789abcdef"; return p }(), true},
		{"a short node suffix", func() *ipnstate.PeerStatus {
			p := macPeer(t)
			p.HostName = "twindesk-mac-studio-0123456789abcde"
			return p
		}(), false},
		{"a long node suffix", func() *ipnstate.PeerStatus {
			p := macPeer(t)
			p.HostName = "twindesk-mac-studio-0123456789abcdef0"
			return p
		}(), false},
		{"an empty label", func() *ipnstate.PeerStatus { p := macPeer(t); p.HostName = "twindesk-mac--0123456789abcdef"; return p }(), false},
		{"an uppercase label", func() *ipnstate.PeerStatus {
			p := macPeer(t)
			p.HostName = "twindesk-mac-Studio-0123456789abcdef"
			return p
		}(), false},
		{"a foreign prefix", func() *ipnstate.PeerStatus { p := macPeer(t); p.HostName = "other-mac-0123456789abcdef"; return p }(), false},
		{"a label over the limit", func() *ipnstate.PeerStatus {
			p := macPeer(t)
			p.HostName = "twindesk-mac-abcdefghijklmnopqrstuvwxyz012-0123456789abcdef"
			return p
		}(), false},
	}
	for _, test := range tests {
		if got := eligibleMac(test.peer); got != test.want {
			t.Errorf("%s: eligibleMac = %v, want %v", test.name, got, test.want)
		}
	}
}

func statusWith(peer *ipnstate.PeerStatus) *ipnstate.Status {
	st := &ipnstate.Status{
		BackendState: "Running",
		TailscaleIPs: []netip.Addr{netip.MustParseAddr("100.64.0.1"), netip.MustParseAddr("fd7a:115c:a1e0::1")},
		Self: &ipnstate.PeerStatus{ID: "self", UserID: 7,
			TailscaleIPs: []netip.Addr{netip.MustParseAddr("100.64.0.1"), netip.MustParseAddr("fd7a:115c:a1e0::1")}},
		Peer: map[key.NodePublic]*ipnstate.PeerStatus{},
	}
	if peer != nil {
		st.Peer[peer.PublicKey] = peer
	}
	return st
}

func TestPickTargetRequiresAnEligibleOnlinePeerOfThisOwner(t *testing.T) {
	tests := []struct {
		name   string
		status *ipnstate.Status
		id     tailcfg.StableNodeID
		want   bool
		ip     string
	}{
		{"an eligible peer", statusWith(macPeer(t)), "mac", true, "100.64.0.2"},
		{"an unknown id", statusWith(macPeer(t)), "other", false, ""},
		{"the engine's own node", statusWith(macPeer(t)), "self", false, ""},
		{"no id", statusWith(macPeer(t)), "", false, ""},
		{"not running", func() *ipnstate.Status { s := statusWith(macPeer(t)); s.BackendState = "NeedsLogin"; return s }(), "mac", false, ""},
		{"no self", func() *ipnstate.Status { s := statusWith(macPeer(t)); s.Self = nil; return s }(), "mac", false, ""},
		{"an offline peer", func() *ipnstate.Status { p := macPeer(t); p.Online = false; return statusWith(p) }(), "mac", false, ""},
		{"another owner", func() *ipnstate.Status { p := macPeer(t); p.UserID = 8; return statusWith(p) }(), "mac", false, ""},
		{"a tagged peer", func() *ipnstate.Status {
			p := macPeer(t)
			tags := views.SliceOf([]string{"tag:server"})
			p.Tags = &tags
			return statusWith(p)
		}(), "mac", false, ""},
		{"no source address in the peer's family", func() *ipnstate.Status {
			s := statusWith(func() *ipnstate.PeerStatus {
				p := macPeer(t)
				p.TailscaleIPs = []netip.Addr{netip.MustParseAddr("fd7a:115c:a1e0::2")}
				return p
			}())
			s.Self.TailscaleIPs = []netip.Addr{netip.MustParseAddr("100.64.0.1")}
			s.TailscaleIPs = []netip.Addr{netip.MustParseAddr("100.64.0.1")}
			return s
		}(), "mac", false, ""},
		{"IPv4 is preferred over IPv6", func() *ipnstate.Status {
			p := macPeer(t)
			p.TailscaleIPs = []netip.Addr{netip.MustParseAddr("fd7a:115c:a1e0::2"), netip.MustParseAddr("100.64.0.2")}
			return statusWith(p)
		}(), "mac", true, "100.64.0.2"},
	}
	for _, test := range tests {
		got, ok := pickTarget(test.status, test.id)
		if ok != test.want {
			t.Errorf("%s: pickTarget ok = %v, want %v", test.name, ok, test.want)
			continue
		}
		if ok && got.ip.String() != test.ip {
			t.Errorf("%s: pickTarget ip = %s, want %s", test.name, got.ip, test.ip)
		}
	}
}

func TestOwnedAddressRefusesSharedTaggedAndInexactNodes(t *testing.T) {
	addr := netip.MustParseAddr("100.64.0.5")
	node := func() *tailcfg.Node {
		return &tailcfg.Node{Addresses: []netip.Prefix{netip.PrefixFrom(addr, addr.BitLen())}}
	}
	tests := []struct {
		name string
		node *tailcfg.Node
		addr netip.Addr
		want bool
	}{
		{"the exact address", node(), addr, true},
		{"another address", node(), netip.MustParseAddr("100.64.0.6"), false},
		{"a wider prefix", &tailcfg.Node{Addresses: []netip.Prefix{netip.MustParsePrefix("100.64.0.0/24")}}, addr, false},
		{"a shared-in node", func() *tailcfg.Node { n := node(); n.Sharer = 9; return n }(), addr, false},
		{"a tagged node", func() *tailcfg.Node { n := node(); n.Tags = []string{"tag:server"}; return n }(), addr, false},
		{"an exact IPv6 address", &tailcfg.Node{Addresses: []netip.Prefix{netip.MustParsePrefix("fd7a:115c:a1e0::5/128")}}, netip.MustParseAddr("fd7a:115c:a1e0::5"), true},
	}
	for _, test := range tests {
		if got := isOwnedAddress(test.node, test.addr); got != test.want {
			t.Errorf("%s: isOwnedAddress = %v, want %v", test.name, got, test.want)
		}
	}
}

func TestIngressWitnessChecksTheConnectedPeerPort(t *testing.T) {
	backend := forwardingListener(t)
	client := forwardingClient(t, backend)
	accepted, err := backend.AcceptTCP()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = accepted.Close() })
	raw, err := client.SyscallConn()
	if err != nil {
		t.Fatal(err)
	}
	binding := ingress{socket: raw}
	port := backend.Addr().(*net.TCPAddr).Port
	if !binding.connectedTo(port) {
		t.Fatal("a loopback connection to the backend did not witness its port")
	}
	if binding.connectedTo(port + 1) {
		t.Fatal("the witness accepted a port the socket is not connected to")
	}
	_ = client.Close()
	if binding.connectedTo(port) {
		t.Fatal("a closed socket still witnessed a route")
	}
	listener := forwardingListener(t)
	listenerRaw, err := listener.SyscallConn()
	if err != nil {
		t.Fatal(err)
	}
	if (ingress{socket: listenerRaw}).connectedTo(listener.Addr().(*net.TCPAddr).Port) {
		t.Fatal("an unconnected listener witnessed a route")
	}
}

func proofPair(t *testing.T) (*net.TCPConn, *net.TCPConn) {
	t.Helper()
	listener := forwardingListener(t)
	client := forwardingClient(t, listener)
	server, err := listener.AcceptTCP()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = server.Close() })
	return client, server
}

func TestBridgeProofNeedsTheWholeTokenBeforeExpiry(t *testing.T) {
	token := [32]byte{1, 2, 3}
	expires := time.Now().Add(time.Second)
	write := func(conn *net.TCPConn, data []byte) {
		t.Helper()
		if _, err := conn.Write(data); err != nil {
			t.Fatal(err)
		}
	}

	good, goodServer := proofPair(t)
	write(good, token[:])
	if !readBridgeProof(goodServer, token, expires) {
		t.Fatal("the exact token was refused")
	}
	wrong, wrongServer := proofPair(t)
	bad := token
	bad[0] ^= 1
	write(wrong, bad[:])
	if readBridgeProof(wrongServer, token, expires) {
		t.Fatal("a wrong token was accepted")
	}
	late, lateServer := proofPair(t)
	write(late, token[:])
	if readBridgeProof(lateServer, token, time.Now().Add(-time.Second)) {
		t.Fatal("a token was accepted after the bridge expired")
	}
	short, shortServer := proofPair(t)
	write(short, token[:31])
	_ = short.Close()
	if readBridgeProof(shortServer, token, expires) {
		t.Fatal("a truncated token was accepted")
	}
}
