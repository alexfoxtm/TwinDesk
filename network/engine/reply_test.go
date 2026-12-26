package engine

import (
	"bytes"
	"encoding/json"
	"regexp"
	"sync"
	"testing"
)

func TestAppendReplyMatchesJSON(t *testing.T) {
	revoked := true
	unconfirmed := false
	peers := []peerLabel{
		{ID: "b", Name: "twindesk-mac-0123456789abcdef", Online: true},
		{ID: "a", Name: studioName, DisplayName: "home-studio", Online: false},
		{ID: "q", Name: "name \"quoted\" <tag> &\u2028\u2029", DisplayName: "a\nb\tc", Online: true},
	}
	samples := []reply{
		{},
		{OK: true},
		failed("bad-request"),
		statusReply("stopped", ""),
		statusReply("starting", studioName),
		statusReply("running", studioName),
		{OK: true, RemoteRevoked: &revoked},
		{OK: true, RemoteRevoked: &unconfirmed, Warning: "remote-revocation-unconfirmed"},
		{OK: true, Port: 47821, Handle: "ab", Token: "cd", Peer: "node", Generation: "gen-1"},
		{OK: true, State: "running", Peers: peers, Name: "n", DisplayName: "d", SelfID: "s", Account: "a@b", Tailnet: "t", AuthURL: "https://login.tailscale.com/a/abc_DEF-1"},
		{OK: true, Error: "x<y>&\"\\\n\r\t\b\f\x01\u2028\u2029"},
		{OK: false, State: "bad\xffutf8"},
		{OK: true, Peers: []peerLabel{}},
		{OK: true, Peers: nil},
		{OK: true, Port: -1},
		{OK: true, Name: "", DisplayName: "", Warning: ""},
	}
	for i, sample := range samples {
		want, err := json.Marshal(&sample)
		if err != nil {
			t.Fatal(err)
		}
		if got := appendReply(nil, sample); !bytes.Equal(got, want) {
			t.Fatalf("sample %d:\n got %s\nwant %s", i, got, want)
		}
		if got := marshalReply(sample); got != string(want) {
			t.Fatalf("pooled sample %d:\n got %s\nwant %s", i, got, want)
		}
	}
	if failed("bad-request").Error == "" || marshalReply(failed("bad-request")) != `{"ok":false,"error":"bad-request"}` {
		t.Fatal("bad-request wire changed")
	}
}

func TestMarshalReplyConcurrent(t *testing.T) {
	e := newEngine("")
	e.node = &node{state: "starting", name: studioName}
	want := e.call(`{"op":"status"}`)
	const legacy = `{"ok":true,"state":"starting","peers":[],"name":"twindesk-mac-home-studio-0123456789abcdef","displayName":"home-studio"}`
	if want != legacy {
		t.Fatalf("status wire = %s", want)
	}
	var wg sync.WaitGroup
	for range 8 {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for range 100 {
				if got := e.call(`{"op":"status"}`); got != want {
					t.Errorf("concurrent status = %s", got)
					return
				}
				if got := e.call(`{"op":"nope"}`); got != `{"ok":false,"error":"bad-operation"}` {
					t.Errorf("concurrent reject = %s", got)
					return
				}
			}
		}()
	}
	wg.Wait()
}

func TestInstallationNameMatchesRegexp(t *testing.T) {
	// The production parser replaced this expression. Keep it here as the oracle.
	re := regexp.MustCompile(`^twindesk-(mac|ipad|android)-(?:([a-z0-9](?:[a-z0-9-]{0,26}[a-z0-9])?)-)?([0-9a-f]{16})$`)
	suffix := "0123456789abcdef"
	var names []string
	for _, role := range []string{"mac", "ipad", "android", "macos", "tv"} {
		names = append(names, "twindesk-"+role+"-"+suffix)
		for _, label := range []string{"a", "ab", "a-b", "a--b", "phone", "home-studio", "a-", "-a", "A", "toolongtoolongtoolongtoolongx", "0123456789abcdef"} {
			names = append(names, "twindesk-"+role+"-"+label+"-"+suffix)
		}
	}
	names = append(names,
		"", "twindesk", "twindesk-mac", "twindesk-mac-", "twindesk-mac-"+suffix+"0",
		"twindesk-mac-"+suffix[:15], "twindesk-Mac-"+suffix, "twindesk-mac-studio-invalid",
		"twindesk-android-phone-0123456789ABCDEF", " prefix-twindesk-mac-"+suffix,
	)
	for _, name := range names {
		parts := re.FindStringSubmatch(name)
		role, label, suffix, ok := parseInstallationName(name)
		if parts == nil {
			if ok {
				t.Fatalf("%q parsed as %s %s %s", name, role, label, suffix)
			}
			continue
		}
		if !ok || role != parts[1] || label != parts[2] || suffix != parts[3] {
			t.Fatalf("%q got %q %q %q ok=%v, want %#v", name, role, label, suffix, ok, parts)
		}
	}
	var wg sync.WaitGroup
	for range 4 {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for _, name := range names {
				parseInstallationName(name)
			}
		}()
	}
	wg.Wait()
}

func TestRequestDecodeFailsOnlyRejectsBadJSON(t *testing.T) {
	samples := []string{
		`{"op":3}`, `{"op": 3}`, " \t{\"op\":3}\n", `{"op":"status"}`, `{"op":"start","dir":"/tmp"}`,
		`null`, `{}`, `{"op":null}`, `{"port":1}`, `{"port":1.0}`, `{"port":1e2}`, `{"port":"1"}`,
		`{"nope":1}`, `{"op":true}`, `[]`, ``, `{"port":-2}`, `{"Op":3}`, `{"displayName":1}`,
		`{"sourcePort":false}`, `{"op":"a","port":1}`, `{"op":"a",}`, `{`, `{"op":}`,
		`{"peer":{"a":1}}`, `{"dir":["x"]}`, `{"op":"a","extra":{"n":1}}`, `{"handle":null,"generation":"g"}`,
		`{"port":01}`, `{"op":"\u0073tart"}`, `null x`, `{"sourcePort":null}`, `{"dir":"a\\b"}`,
	}
	for _, raw := range samples {
		var req request
		err := json.Unmarshal([]byte(raw), &req)
		if requestDecodeFails(raw) && err == nil {
			t.Fatalf("rejected valid JSON %q -> %+v", raw, req)
		}
	}
	if !requestDecodeFails(`{"op":3}`) {
		t.Fatal("number op was not rejected")
	}
	var sink bool
	if n := testing.AllocsPerRun(100, func() { sink = requestDecodeFails(`{"op":3}`) }); n != 0 {
		t.Fatalf("reject allocated %.2f", n)
	}
	if !sink {
		t.Fatal("reject did not fire")
	}
}
