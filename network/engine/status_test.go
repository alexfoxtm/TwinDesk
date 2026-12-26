package engine

import (
	"encoding/json"
	"fmt"
	"strings"
	"testing"

	"tailscale.com/ipn/ipnstate"
	"tailscale.com/tailcfg"
	"tailscale.com/types/key"
)

const studioName = "twindesk-mac-home-studio-0123456789abcdef"

func TestStatusWire(t *testing.T) {
	e := newEngine("")
	e.node = &node{state: "starting", name: studioName}
	const poll = `{"op":"status"}`
	const starting = `{"ok":true,"state":"starting","peers":[],"name":"twindesk-mac-home-studio-0123456789abcdef","displayName":"home-studio"}`
	const bad = `{"ok":false,"error":"bad-request"}`
	for raw, want := range map[string]string{
		poll:                             starting,
		`{ "op" : "status" }`:            starting,
		`{"op":"status","op":"unknown"}`: `{"ok":false,"error":"bad-operation"}`,
		poll + "x":                       bad,
		poll + strings.Repeat(" ", maxRequest-len(poll)+1): bad,
	} {
		if got := e.call(raw); got != want {
			t.Errorf("request %.40q: got %s, want %s", raw, got, want)
		}
	}
	e.node = nil
	if got := e.call(poll); got != `{"ok":true,"state":"stopped","peers":[]}` {
		t.Fatalf("poll after stop = %s", got)
	}
}

func TestMacPeersWire(t *testing.T) {
	st := statusWith(nil)
	for id, name := range map[tailcfg.StableNodeID]string{
		"a": studioName, "b": "twindesk-mac-0123456789abcdef",
		"phone":   "twindesk-android-phone-0123456789abcdef",
		"invalid": "twindesk-mac-studio-invalid",
	} {
		p := macPeer(t)
		p.ID, p.HostName = id, name
		st.Peer[p.PublicKey] = p
	}
	got, err := json.Marshal(macPeers(st))
	const want = `[{"id":"b","name":"twindesk-mac-0123456789abcdef","online":true},` +
		`{"id":"a","name":"twindesk-mac-home-studio-0123456789abcdef","displayName":"home-studio","online":true}]`
	if err != nil || string(got) != want {
		t.Fatalf("peers = %s, %v", got, err)
	}
}

func BenchmarkStatusDecode(b *testing.B) {
	const raw = `{"op":"status"}`
	b.Run("JSON", func(b *testing.B) {
		for b.Loop() {
			var req request
			if len(raw) > maxRequest || json.Unmarshal([]byte(raw), &req) != nil || req.Op != "status" {
				b.Fatal("invalid poll")
			}
		}
	})
	b.Run("Poll", func(b *testing.B) {
		for b.Loop() {
			if req, ok := decodeRequest(raw); !ok || req.Op != "status" {
				b.Fatal("invalid poll")
			}
		}
	})
}

// Measure the native ABI without timing LocalAPI or a running tailnet.
func BenchmarkStatusCall(b *testing.B) {
	e := newEngine("")
	e.node = &node{state: "starting"}
	for b.Loop() {
		e.call(`{"op":"status"}`)
	}
}

func BenchmarkStatusReply(b *testing.B) {
	for b.Loop() {
		statusReply("running", studioName)
	}
}

func BenchmarkMacPeers(b *testing.B) {
	st := statusWith(nil)
	for i := range 16 {
		role := "android"
		if i == 0 {
			role = "mac"
		} else if i%2 == 0 {
			role = "ipad"
		}
		k := key.NewNode().Public()
		st.Peer[k] = &ipnstate.PeerStatus{
			ID: tailcfg.StableNodeID(fmt.Sprintf("peer-%d", i)), PublicKey: k,
			HostName: fmt.Sprintf("twindesk-%s-device-%016x", role, i),
			UserID:   7, Online: true, InNetworkMap: true,
		}
	}
	for b.Loop() {
		macPeers(st)
	}
}
