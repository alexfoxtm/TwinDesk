package engine

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"net"
	"net/http"
	"os"
	"testing"

	"golang.org/x/sys/unix"
	"tailscale.com/client/local"
	"tailscale.com/ipn/ipnstate"
	"tailscale.com/tailcfg"
	"tailscale.com/types/key"
)

func TestDesktopReply(t *testing.T) {
	const id = ^uint64(0)
	var buf bytes.Buffer
	out := json.NewEncoder(&buf)
	for _, raw := range []string{`{"op":"status"}`, `{"op":3}`} {
		legacy := func() {
			buf.Reset()
			if err := out.Encode(struct {
				ID    uint64          `json:"id"`
				Reply json.RawMessage `json:"reply"`
			}{id, json.RawMessage(Call(raw))}); err != nil {
				t.Fatal(err)
			}
		}
		direct := func() {
			buf.Reset()
			if err := EncodeDesktopReply(out, id, raw); err != nil {
				t.Fatal(err)
			}
		}
		before := testing.AllocsPerRun(100, legacy)
		want := buf.String()
		after := testing.AllocsPerRun(100, direct)
		if buf.String() != want || after >= before {
			t.Fatalf("reply %q, want %q; allocations %v -> %v", buf.String(), want, before, after)
		}
	}
}

// Use the real LocalClient decoder with fixed LocalAPI responses, without
// timing the backend's own work to assemble and encode the peer map.
type statusTransport struct{ full, self []byte }

func (s statusTransport) RoundTrip(r *http.Request) (*http.Response, error) {
	data := s.full
	if r.URL.Query().Get("peers") == "false" {
		data = s.self
	}
	return &http.Response{StatusCode: 200, Body: io.NopCloser(bytes.NewReader(data))}, nil
}

func TestStatusPeerScope(t *testing.T) {
	st := statusWith(macPeer(t))
	st.User = map[tailcfg.UserID]tailcfg.UserProfile{7: {ID: 7, LoginName: "owner@example.invalid"}}
	st.CurrentTailnet = &ipnstate.TailnetStatus{Name: "test.invalid"}
	full, err := json.Marshal(st)
	if err != nil {
		t.Fatal(err)
	}
	st.Peer = nil
	self, err := json.Marshal(st)
	if err != nil {
		t.Fatal(err)
	}
	for _, role := range []string{"mac", "android", "ipad"} {
		// Only the expected LocalAPI request gets a valid response.
		transport := statusTransport{full: full}
		if role == "mac" {
			transport = statusTransport{self: self}
		}
		n := &node{
			spec: installation{role: role}, ctx: t.Context(), state: "running",
			local: &local.Client{OmitAuth: true, Transport: transport},
		}
		r := n.status()
		if !r.OK || r.SelfID != "self" || r.Account != "owner@example.invalid" || r.Tailnet != "test.invalid" {
			t.Fatalf("%s lost local identity", role)
		}
		if role == "mac" {
			if r.Peers == nil || len(r.Peers) != 0 {
				t.Fatal("Mac must return an empty peer array")
			}
		} else if len(r.Peers) != 1 || r.Peers[0].ID != "mac" {
			t.Fatalf("%s lost eligible Mac", role)
		}
	}
}

func BenchmarkMacStatus(b *testing.B) {
	for _, count := range []int{1, 32} {
		b.Run(fmt.Sprintf("%dPeers", count), func(b *testing.B) {
			st := statusWith(nil)
			st.User = map[tailcfg.UserID]tailcfg.UserProfile{7: {ID: 7, LoginName: "owner@example.invalid"}}
			st.CurrentTailnet = &ipnstate.TailnetStatus{Name: "test.invalid"}
			encode := func() []byte {
				data, err := json.MarshalIndent(st, "", "\t")
				if err != nil {
					b.Fatal(err)
				}
				return data
			}
			self := encode()
			for i := range count {
				var k key.NodePublic
				if err := k.UnmarshalText(fmt.Appendf(nil, "nodekey:%064x", i+1)); err != nil {
					b.Fatal(err)
				}
				st.Peer[k] = &ipnstate.PeerStatus{
					ID: tailcfg.StableNodeID(fmt.Sprintf("peer-%d", i)), PublicKey: k,
					HostName: fmt.Sprintf("twindesk-android-phone-%016x", i),
					UserID:   7, Online: true, InNetworkMap: true,
				}
			}
			n := &node{
				spec: installation{role: "mac"}, ctx: b.Context(), state: "running",
				name:  "twindesk-mac-studio-0123456789abcdef",
				local: &local.Client{OmitAuth: true, Transport: statusTransport{encode(), self}},
			}
			for b.Loop() {
				r := n.status()
				if !r.OK || r.SelfID != "self" || r.Account != "owner@example.invalid" ||
					r.Tailnet != "test.invalid" || r.DisplayName != "studio" || r.Peers == nil || len(r.Peers) != 0 {
					b.Fatal("unexpected status")
				}
			}
		})
	}
}

// Stream socket pairs exercise both half-closes without exhausting ephemeral
// TCP ports across repeated runs. Include socket creation in the measurement.
func relaySockets(b *testing.B) (*net.UnixConn, *net.UnixConn) {
	fds, err := unix.Socketpair(unix.AF_UNIX, unix.SOCK_STREAM, 0)
	if err != nil {
		b.Fatal(err)
	}
	var pair [2]*net.UnixConn
	for i, fd := range fds {
		file := os.NewFile(uintptr(fd), "relay")
		conn, err := net.FileConn(file)
		file.Close()
		if err != nil {
			b.Fatal(err)
		}
		pair[i] = conn.(*net.UnixConn)
	}
	return pair[0], pair[1]
}

func BenchmarkRelay(b *testing.B) {
	request := bytes.Repeat([]byte("x"), 2048)
	response := bytes.Repeat([]byte("y"), 2048)
	got := make([]byte, len(request))
	send := func(c *net.UnixConn, data []byte) {
		if _, err := c.Write(data); err != nil || c.CloseWrite() != nil {
			b.Fatal("failed to send payload")
		}
	}
	receive := func(c *net.UnixConn, want []byte) {
		if _, err := io.ReadFull(c, got); err != nil || !bytes.Equal(got, want) {
			b.Fatal("incomplete transfer")
		}
		c.Close()
	}
	for b.Loop() {
		client, incoming := relaySockets(b)
		server, backend := relaySockets(b)
		send(client, request)
		send(server, response)
		t := newTunnel(b.Context(), nil)
		t.attach(incoming)
		t.attach(backend)
		copyTraffic(t, incoming, backend)
		receive(client, response)
		receive(server, request)
	}
}
