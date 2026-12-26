package engine

import (
	"bytes"
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"testing"
	"testing/synctest"
	"time"

	"tailscale.com/ipn"
	"tailscale.com/types/key"
	"tailscale.com/types/persist"
)

func TestLogoutLeavesSymlinkTargetIntact(t *testing.T) {
	parent := t.TempDir()
	outside := filepath.Join(parent, "outside")
	if err := os.Mkdir(outside, 0700); err != nil {
		t.Fatal(err)
	}
	sentinel := filepath.Join(outside, "unrelated")
	if err := os.WriteFile(sentinel, []byte("fixture"), 0600); err != nil {
		t.Fatal(err)
	}
	spec, err := installationAt(filepath.Join(parent, "installation"), "mac")
	if err != nil {
		t.Fatal(err)
	}
	p, err := spec.openProfile(context.Background(), "")
	if err != nil {
		t.Fatal(err)
	}
	p.close()
	if err := os.Remove(p.accountPath); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(outside, p.accountPath); err != nil {
		t.Fatal(err)
	}

	e := newEngine("")
	req, err := json.Marshal(request{Op: "logout", Dir: spec.dir, Role: spec.role})
	if err != nil {
		t.Fatal(err)
	}
	var got reply
	if err := json.Unmarshal([]byte(e.call(string(req))), &got); err != nil {
		t.Fatal(err)
	}
	if !got.OK || got.RemoteRevoked == nil || *got.RemoteRevoked || got.Warning != "remote-revocation-unconfirmed" {
		t.Fatal("stopped logout must report local success and unconfirmed remote revocation")
	}
	if _, err := os.Stat(sentinel); err != nil {
		t.Fatalf("logout reached outside its private account tree: %v", err)
	}
	if _, err := os.Lstat(p.accountPath); !os.IsNotExist(err) {
		t.Fatalf("stale private account link remains: %v", err)
	}
}

func writeSyntheticAccountState(t *testing.T, accountPath string, loggedOut bool) []byte {
	t.Helper()
	prefs := ipn.NewPrefs()
	prefs.LoggedOut = loggedOut
	prefs.Persist = &persist.Persist{
		PrivateNodeKey: key.NewNode(),
	}
	prefsBytes, err := json.Marshal(prefs)
	if err != nil {
		t.Fatal(err)
	}
	machineKey, err := key.NewMachine().MarshalText()
	if err != nil {
		t.Fatal(err)
	}
	profiles, err := json.Marshal(map[ipn.ProfileID]ipn.LoginProfile{
		"fixture": {ID: "fixture", Key: "profile-fixture"},
	})
	if err != nil {
		t.Fatal(err)
	}
	state := map[ipn.StateKey][]byte{
		ipn.KnownProfilesStateKey:       profiles,
		ipn.MachineKeyStateKey:          machineKey,
		ipn.CurrentProfileStateKey:      []byte("profile-fixture"),
		ipn.StateKey("profile-fixture"): prefsBytes,
	}
	raw, err := json.Marshal(state)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(accountPath, stateFileName), raw, 0600); err != nil {
		t.Fatal(err)
	}
	return raw
}

func TestProfileRestartLockHandoverAndStoppedLogoutRevokesOwnedNode(t *testing.T) {
	parent := t.TempDir()
	sibling := filepath.Join(parent, "peer-sentinel")
	if err := os.WriteFile(sibling, []byte("keep"), 0600); err != nil {
		t.Fatal(err)
	}
	spec, err := installationAt(filepath.Join(parent, "installation"), "mac")
	if err != nil {
		t.Fatal(err)
	}
	p1, err := spec.openProfile(context.Background(), "Desk Mac")
	if err != nil {
		t.Fatal(err)
	}
	savedState := writeSyntheticAccountState(t, p1.accountPath, false)
	firstName := p1.name

	// Release only once the incoming open is blocked on its retry timer.
	// The lock is real, but the retry interval runs on the test clock.
	var p2 *profile
	synctest.Test(t, func(t *testing.T) {
		opened := make(chan struct{})
		go func() {
			p2, err = spec.openProfile(context.Background(), "Desk Mac")
			close(opened)
		}()
		synctest.Wait()
		p1.close()
		select {
		case <-opened:
			t.Fatal("openProfile returned before lock handover")
		default:
		}
		<-opened
	})
	if err != nil {
		t.Fatalf("openProfile during lock handover failed: %v", err)
	}
	if p2.name != firstName {
		p2.close()
		t.Fatalf("restart changed installation identity: got %q, want %q", p2.name, firstName)
	}
	gotState, err := os.ReadFile(filepath.Join(p2.accountPath, stateFileName))
	if err != nil || !bytes.Equal(gotState, savedState) {
		p2.close()
		t.Fatalf("restart altered persisted tailscaled.state: err=%v", err)
	}
	p2.close()

	// Explicit sign-out while stopped must revoke ONLY this owned profile before
	// deleting account/, leaving sibling files and installation-name intact.
	e := newEngine("http://127.0.0.1:1")
	revokedCount := 0
	var revokedPath, revokedName string
	e.revokeHook = func(p *profile) bool {
		revokedCount++
		revokedPath = p.accountPath
		revokedName = p.name
		return true
	}
	req, err := json.Marshal(request{Op: "logout", Dir: spec.dir, Role: spec.role})
	if err != nil {
		t.Fatal(err)
	}
	var got reply
	if err := json.Unmarshal([]byte(e.call(string(req))), &got); err != nil {
		t.Fatal(err)
	}
	if !got.OK || got.RemoteRevoked == nil || !*got.RemoteRevoked || got.Warning != "" {
		t.Fatalf("stopped logout did not confirm remote revocation: %+v", got)
	}
	if revokedCount != 1 || revokedPath != p2.accountPath || revokedName != firstName {
		t.Fatalf("unexpected stopped revocation call: count=%d path=%q name=%q", revokedCount, revokedPath, revokedName)
	}
	if _, err := os.Lstat(p2.accountPath); !os.IsNotExist(err) {
		t.Fatalf("account directory survived logout: %v", err)
	}
	if _, err := os.Stat(sibling); err != nil {
		t.Fatalf("logout disturbed unrelated sibling file: %v", err)
	}
}

func TestProfileFailsClosedOnCorruptEmptyStateAndContendedLock(t *testing.T) {
	parent := t.TempDir()
	spec, err := installationAt(filepath.Join(parent, "installation"), "mac")
	if err != nil {
		t.Fatal(err)
	}
	p, err := spec.openProfile(context.Background(), "Desk Mac")
	if err != nil {
		t.Fatal(err)
	}
	statePath := filepath.Join(p.accountPath, stateFileName)
	p.close()

	// 1. Zero-byte tailscaled.state must fail closed and stay untouched (never reset to {}).
	if err := os.WriteFile(statePath, nil, 0600); err != nil {
		t.Fatal(err)
	}
	if bad, err := spec.openProfile(context.Background(), "Desk Mac"); err == nil {
		bad.close()
		t.Fatal("openProfile accepted a zero-byte tailscaled.state")
	}
	if info, err := os.Stat(statePath); err != nil || info.Size() != 0 {
		t.Fatalf("zero-byte tailscaled.state was modified on failed open: err=%v", err)
	}

	// 2. An enrolled account missing tailscaled.state must fail closed without creating one.
	if err := os.Remove(statePath); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(filepath.Join(p.accountPath, "profile-data", "0000", "netmap-cache"), 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(p.accountPath, "tailscaled.log.conf"), []byte("x"), 0600); err != nil {
		t.Fatal(err)
	}
	if bad, err := spec.openProfile(context.Background(), "Desk Mac"); err == nil {
		bad.close()
		t.Fatal("openProfile accepted an initialized account directory missing tailscaled.state")
	}
	if _, err := os.Lstat(statePath); !os.IsNotExist(err) {
		t.Fatalf("failed open created a fresh tailscaled.state: %v", err)
	}

	// 3. Corrupt JSON tailscaled.state must fail closed.
	if err := os.WriteFile(statePath, []byte("{corrupt"), 0600); err != nil {
		t.Fatal(err)
	}
	if bad, err := spec.openProfile(context.Background(), "Desk Mac"); err == nil {
		bad.close()
		t.Fatal("openProfile accepted a corrupt tailscaled.state")
	}

	// 4. Failed engine start must not wedge subsequent retries on engine-error.
	e := newEngine("http://127.0.0.1:1")
	startReq, err := json.Marshal(request{Op: "start", Dir: spec.dir, Role: spec.role, DisplayName: "Desk Mac"})
	if err != nil {
		t.Fatal(err)
	}
	var first reply
	if err := json.Unmarshal([]byte(e.call(string(startReq))), &first); err != nil || !first.OK {
		t.Fatalf("first start call failed unexpectedly: %+v, %v", first, err)
	}
	deadline := time.Now().Add(2 * time.Second)
	for {
		var st reply
		if err := json.Unmarshal([]byte(e.call(`{"op":"status"}`)), &st); err != nil {
			t.Fatal(err)
		}
		if st.State == "error" {
			break
		}
		if time.Now().After(deadline) {
			t.Fatalf("expected corrupt state to transition engine to error, got %q", st.State)
		}
		time.Sleep(10 * time.Millisecond)
	}
	var retry reply
	if err := json.Unmarshal([]byte(e.call(string(startReq))), &retry); err != nil {
		t.Fatal(err)
	}
	if !retry.OK || retry.Error == "engine-error" {
		t.Fatalf("retry after startup error wedged instead of replacing failed node: %+v", retry)
	}
	e.call(`{"op":"stop"}`)

	// 5. Sustained lock contention must fail closed after bounded wait.
	_ = writeSyntheticAccountState(t, p.accountPath, false)
	holder, err := spec.openProfile(context.Background(), "Desk Mac")
	if err != nil {
		t.Fatalf("expected valid restored state to open cleanly: %v", err)
	}
	defer holder.close()
	synctest.Test(t, func(t *testing.T) {
		start := time.Now()
		if contended, err := spec.openProfile(context.Background(), "Desk Mac"); err == nil {
			contended.close()
			t.Fatal("concurrent openProfile succeeded while another holder kept the lock")
		}
		if waited := time.Since(start); waited != lockWaitTimeout {
			t.Fatalf("lock wait took %v, want %v", waited, lockWaitTimeout)
		}
	})
}

// Earlier builds signed out through the SDK, which persists LoggedOut before
// control answers. A process killed in between leaves a node still to revoke.
func TestLogoutRevokesNodeMarkedLoggedOut(t *testing.T) {
	spec, err := installationAt(filepath.Join(t.TempDir(), "installation"), "mac")
	if err != nil {
		t.Fatal(err)
	}
	p, err := spec.openProfile(context.Background(), "")
	if err != nil {
		t.Fatal(err)
	}
	writeSyntheticAccountState(t, p.accountPath, true)
	p.close()

	e := newEngine("http://127.0.0.1:1")
	revocations := 0
	e.revokeHook = func(*profile) bool { revocations++; return true }
	got := e.dispatch(request{Op: "logout", Dir: spec.dir, Role: spec.role})
	if revocations != 1 || !got.OK || got.RemoteRevoked == nil || !*got.RemoteRevoked {
		t.Fatalf("interrupted sign-out was not revoked on retry: revocations=%d reply=%+v", revocations, got)
	}
}

func TestAccountWithoutState(t *testing.T) {
	const conf = "tailscaled.log.conf"
	for _, tc := range []struct {
		name  string
		files map[string]string
		fresh bool
	}{
		{"initial empty store", map[string]string{stateFileName: "{}"}, true},
		{"log config only", map[string]string{conf: "{}"}, true},
		{"interrupted log config", map[string]string{conf + ".tmp1": ""}, true},
		{"interrupted first state", map[string]string{conf: "{}", stateFileName + ".tmp1": "{}"}, true},
		{"interrupted later state", map[string]string{conf: "{}", stateFileName + ".tmp1": `{"_machinekey":""}`}, false},
		{"profile data", map[string]string{conf: "{}", "profile-data/0000/x": ""}, false},
		{"unknown file", map[string]string{conf: "{}", "other": ""}, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			spec, err := installationAt(filepath.Join(t.TempDir(), "installation"), "mac")
			if err != nil {
				t.Fatal(err)
			}
			p, err := spec.openProfile(context.Background(), "")
			if err != nil {
				t.Fatal(err)
			}
			p.close()
			for name, data := range tc.files {
				path := filepath.Join(p.accountPath, name)
				if err := os.MkdirAll(filepath.Dir(path), 0700); err != nil {
					t.Fatal(err)
				}
				if err := os.WriteFile(path, []byte(data), 0600); err != nil {
					t.Fatal(err)
				}
			}
			p, err = spec.openProfile(context.Background(), "")
			if err == nil {
				p.close()
			}
			if (err == nil) != tc.fresh {
				t.Fatalf("open error %v, want accepted %v", err, tc.fresh)
			}
		})
	}
}
