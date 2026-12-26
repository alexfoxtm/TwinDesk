//go:build darwin && ts_omit_logtail && ts_omit_portmapper

package engine

import (
	"bytes"
	"encoding/json"
	"errors"
	"io"
	"io/fs"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"tailscale.com/ipn"
	"tailscale.com/logpolicy"
	"tailscale.com/logtail"
	"tailscale.com/tailcfg"
	"tailscale.com/tstest/integration/testcontrol"
	"tailscale.com/types/key"
)

// registrationWitness records what control receives, per exact node key.
// The stock fixture ignores a logout's Expiry, so it applies it here.
type registrationWitness struct {
	mu      sync.Mutex
	keys    map[key.NodePublic]int // non-logout registrations
	logouts map[key.NodePublic]int // logouts control processed
	logID   string                 // log ID sent with the last processed logout
	// before may refuse a logout with a status. after runs once control has
	// applied it, while the client still waits for the response. login runs
	// before control handles any other registration.
	before func(*http.Request) int
	after  func(*http.Request)
	login  func(*http.Request)
}

func witnessRegistrations(control *testcontrol.Server) *registrationWitness {
	w := &registrationWitness{keys: map[key.NodePublic]int{}, logouts: map[key.NodePublic]int{}}
	// MaybeRejectRequest runs after Noise decryption.
	control.MaybeRejectRequest = func(r *http.Request) (int, string, string) {
		if r.URL.Path != "/machine/register" {
			return 0, "", ""
		}
		body, err := io.ReadAll(r.Body)
		r.Body = io.NopCloser(bytes.NewReader(body))
		var req tailcfg.RegisterRequest
		if err != nil || json.Unmarshal(body, &req) != nil {
			return http.StatusBadRequest, "", "fixture"
		}
		w.mu.Lock()
		before, after, login := w.before, w.after, w.login
		logout := !req.Expiry.IsZero() && req.Expiry.Before(time.Now())
		if !logout {
			w.keys[req.NodeKey]++
		}
		w.mu.Unlock()
		if !logout {
			if login != nil {
				login(r)
			}
			return 0, "", ""
		}
		if before != nil {
			if status := before(r); status != 0 {
				return status, "", "fixture"
			}
		}
		if node := control.Node(req.NodeKey); node != nil {
			node.KeyExpiry = req.Expiry
			control.UpdateNode(node)
		}
		w.mu.Lock()
		w.logouts[req.NodeKey]++
		w.logID = req.Hostinfo.BackendLogID
		w.mu.Unlock()
		if after != nil {
			after(r)
		}
		return 0, "", ""
	}
	return w
}

func (w *registrationWitness) hold(before func(*http.Request) int, after func(*http.Request)) {
	w.mu.Lock()
	defer w.mu.Unlock()
	w.before, w.after = before, after
}

func (w *registrationWitness) holdLogin(login func(*http.Request)) {
	w.mu.Lock()
	defer w.mu.Unlock()
	w.login = login
}

// offline keeps every logout unanswered until the client gives up.
func (w *registrationWitness) offline() {
	w.hold(func(r *http.Request) int {
		<-r.Context().Done()
		return http.StatusServiceUnavailable
	}, nil)
}

// totals returns the number of distinct registered keys and processed logouts.
func (w *registrationWitness) totals() (keys, logouts int) {
	w.mu.Lock()
	defer w.mu.Unlock()
	for _, count := range w.logouts {
		logouts += count
	}
	return len(w.keys), logouts
}

func (w *registrationWitness) loggedOut(k key.NodePublic) int {
	w.mu.Lock()
	defer w.mu.Unlock()
	return w.logouts[k]
}

func liveNodes(control *testcontrol.Server) int {
	n := 0
	for _, node := range control.AllNodes() {
		if node.KeyExpiry.IsZero() || node.KeyExpiry.After(time.Now()) {
			n++
		}
	}
	return n
}

// kill ends the engine process without any cleanup (SIGKILL).
func (p *isolatedNode) kill() {
	p.t.Helper()
	if err := p.cmd.Process.Kill(); err != nil {
		p.t.Fatal(err)
	}
	p.input.Close()
	_ = p.cmd.Wait()
	p.cmd = nil
}

func (p *isolatedNode) waitError() {
	p.t.Helper()
	deadline := time.Now().Add(8 * time.Second)
	for {
		state := p.ok(request{Op: "status"}).State
		if state == "error" {
			return
		}
		if time.Now().After(deadline) || state == "running" || state == "needsLogin" {
			p.t.Fatalf("want startup error, got state %q", state)
		}
		time.Sleep(20 * time.Millisecond)
	}
}

func isRunning(r reply) bool { return r.State == "running" }

type lifecycleLab struct {
	control *testcontrol.Server
	witness *registrationWitness
	launch  func(string, ...childMode) *isolatedNode
	mode    childMode
	phone   *isolatedNode
	id      *tailcfg.Node // the phone's first enrolled identity
}

// Each lab has private listeners, scratch storage and sandboxed engine
// processes. Long-running lifecycle cases can overlap across labs.
func newBareLab(t *testing.T) *lifecycleLab {
	t.Helper()
	control, _ := startPrivateControl(t, true, true)
	w := witnessRegistrations(control)
	return &lifecycleLab{control: control, witness: w, launch: privateProcessLauncher(t, control, 9)}
}

// newLab enrolls and approves one running phone.
func newLab(t *testing.T) *lifecycleLab {
	t.Helper()
	l := newBareLab(t)
	l.phone = l.started("android")
	l.id = fixtureIdentity(t, l.control, approvePrivateNode(t, l.phone, l.control, false).Name)
	return l
}

func start(p *isolatedNode, role string) {
	p.t.Helper()
	p.ok(request{Op: "start", Dir: p.profile, Role: role})
}

func (l *lifecycleLab) started(role string) *isolatedNode {
	p := l.launch(role, l.mode)
	start(p, role)
	return p
}

func (l *lifecycleLab) logout() reply {
	l.phone.t.Helper()
	return l.phone.ok(request{Op: "logout", Dir: l.phone.profile, Role: "android"})
}

func (l *lifecycleLab) accountPath() string {
	return filepath.Join(l.phone.profile, profileName, accountName)
}

// retained asserts the restarted phone is still the enrolled node.
func (l *lifecycleLab) retained(t *testing.T, status reply) {
	t.Helper()
	got := fixtureIdentity(t, l.control, status.Name)
	keys, logouts := l.witness.totals()
	if got.Key != l.id.Key || got.Machine != l.id.Machine || got.StableID != l.id.StableID ||
		l.control.NumNodes() != 1 || keys != 1 || logouts != 0 {
		t.Fatalf("identity changed: sameKey=%v sameMachine=%v sameStable=%v nodes=%d keys=%d logouts=%d",
			got.Key == l.id.Key, got.Machine == l.id.Machine, got.StableID == l.id.StableID, l.control.NumNodes(), keys, logouts)
	}
}

func (l *lifecycleLab) accountGone(t *testing.T) {
	t.Helper()
	if _, err := os.Lstat(l.accountPath()); !errors.Is(err, fs.ErrNotExist) {
		t.Errorf("account directory survived sign-out: %v", err)
	}
}

func (l *lifecycleLab) report(t *testing.T, r reply) {
	t.Helper()
	keys, logouts := l.witness.totals()
	t.Logf("reply revoked=%v warning=%q; control: live=%d nodes=%d keys=%d logouts=%d",
		r.RemoteRevoked != nil && *r.RemoteRevoked, r.Warning, liveNodes(l.control), l.control.NumNodes(), keys, logouts)
}

// revoked asserts a confirmed sign-out of the only enrolled node.
func (l *lifecycleLab) revoked(t *testing.T, r reply) {
	t.Helper()
	l.report(t, r)
	keys, logouts := l.witness.totals()
	if r.RemoteRevoked == nil || !*r.RemoteRevoked || r.Warning != "" {
		t.Error("sign-out was not confirmed")
	}
	if keys != 1 || logouts != 1 || l.witness.loggedOut(l.id.Key) != 1 || liveNodes(l.control) != 0 {
		t.Error("the enrolled node key was not the one and only key revoked")
	}
	l.accountGone(t)
}

// signIn enrolls the signed-out phone again as a new node.
func (l *lifecycleLab) signIn(t *testing.T) *tailcfg.Node {
	t.Helper()
	start(l.phone, "android")
	id := fixtureIdentity(t, l.control, approvePrivateNode(t, l.phone, l.control, false).Name)
	if id.Key == l.id.Key || id.Machine == l.id.Machine || id.StableID == l.id.StableID || liveNodes(l.control) != 1 {
		t.Errorf("sign-in after sign-out: newKey=%v newMachine=%v newStable=%v live=%d",
			id.Key != l.id.Key, id.Machine != l.id.Machine, id.StableID != l.id.StableID, liveNodes(l.control))
	}
	return id
}

func (l *lifecycleLab) stopAndExit() {
	l.phone.t.Helper()
	l.phone.ok(request{Op: "stop"})
	l.phone.exit()
}

func TestLifecycleRestart(t *testing.T) {
	t.Parallel()
	l := newLab(t)
	for range 3 {
		l.stopAndExit()
		l.phone = l.started("android")
		l.retained(t, l.phone.waitFor(isRunning))
	}
}

func TestLifecycleKilledProcess(t *testing.T) {
	l := newLab(t)
	l.phone.kill()
	l.phone = l.started("android")
	l.retained(t, l.phone.waitFor(isRunning))
}

func TestLifecycleLockHandover(t *testing.T) {
	t.Parallel()
	// The Mac kills a slow outgoing helper after 3 s.
	for _, held := range []time.Duration{400 * time.Millisecond, 2900 * time.Millisecond} {
		t.Run(held.String(), func(t *testing.T) {
			l := newLab(t)
			next := l.started("android")
			time.Sleep(held)
			l.phone.exit()
			l.retained(t, next.waitFor(isRunning))
		})
	}
}

func TestLifecycleDamagedState(t *testing.T) {
	t.Parallel()
	for _, kind := range []string{"empty", "missing", "truncated"} {
		t.Run(kind, func(t *testing.T) {
			l := newLab(t)
			l.stopAndExit()
			state := filepath.Join(l.accountPath(), stateFileName)
			saved, err := os.ReadFile(state)
			if err != nil {
				t.Fatal(err)
			}
			// Keep the account directory initialized when the state is gone.
			if err := os.WriteFile(filepath.Join(l.accountPath(), "tailscaled.log.conf"), []byte("{}"), 0600); err != nil {
				t.Fatal(err)
			}
			switch kind {
			case "empty":
				err = os.WriteFile(state, nil, 0600)
			case "missing":
				err = os.Remove(state)
			case "truncated":
				err = os.WriteFile(state, saved[:len(saved)/2], 0600)
			}
			if err != nil {
				t.Fatal(err)
			}
			l.phone = l.started("android")
			l.phone.waitError()
			if err := os.WriteFile(state, saved, 0600); err != nil {
				t.Fatal(err)
			}
			start(l.phone, "android")
			l.retained(t, l.phone.waitFor(isRunning))
		})
	}
}

// tsnet writes tailscaled.log.conf before it creates tailscaled.state. A start
// that ends in between has no node to lose and must not block later starts.
func TestLifecycleInterruptedFirstStart(t *testing.T) {
	for _, signedOut := range []bool{false, true} {
		name := "new"
		if signedOut {
			name = "after sign-out"
		}
		t.Run(name, func(t *testing.T) {
			var l *lifecycleLab
			if signedOut {
				l = newLab(t)
				l.revoked(t, l.logout())
				l.phone.exit()
			} else {
				l = newBareLab(t)
			}
			l.mode = childMode{shippedSDK: true, denyState: true}
			l.phone = l.started("android")
			l.phone.waitError()
			l.phone.exit()
			entries, err := os.ReadDir(l.accountPath())
			if err != nil || len(entries) != 1 || entries[0].Name() != "tailscaled.log.conf" {
				t.Fatalf("fixture did not stop between the two files: %v %v", entries, err)
			}
			l.mode = childMode{shippedSDK: true}
			l.phone = l.started("android")
			approvePrivateNode(t, l.phone, l.control, false)
			if live := liveNodes(l.control); live != 1 {
				t.Errorf("live nodes after recovery: %d", live)
			}
		})
	}
}

// The counterpart: an enrolled account that lost only its state must not
// register a second node. The SDK's profile-data directory tells them apart.
func TestLifecycleLostStateFailsClosed(t *testing.T) {
	t.Parallel()
	for _, missing := range []ipn.StateKey{"file", "all", ipn.CurrentProfileStateKey, ipn.KnownProfilesStateKey, "prefs", ipn.MachineKeyStateKey} {
		t.Run(string(missing), func(t *testing.T) {
			l := newBareLab(t)
			l.mode = childMode{shippedSDK: true}
			l.phone = l.started("android")
			approvePrivateNode(t, l.phone, l.control, false)
			l.stopAndExit()
			path := filepath.Join(l.accountPath(), stateFileName)
			saved, err := os.ReadFile(path)
			if err != nil {
				t.Fatal(err)
			}
			var state map[ipn.StateKey][]byte
			if err := json.Unmarshal(saved, &state); err != nil {
				t.Fatal(err)
			}
			var damaged []byte
			if missing == "file" {
				err = os.Remove(path)
			} else {
				switch missing {
				case "all":
					clear(state)
				case "prefs":
					delete(state, ipn.StateKey(state[ipn.CurrentProfileStateKey]))
				default:
					delete(state, missing)
				}
				damaged, err = json.Marshal(state)
				if err == nil {
					err = os.WriteFile(path, damaged, 0600)
				}
			}
			if err != nil {
				t.Fatal(err)
			}
			l.phone = l.started("android")
			l.phone.waitError()
			got, readErr := os.ReadFile(path)
			if (damaged == nil && !errors.Is(readErr, fs.ErrNotExist)) || (damaged != nil && (readErr != nil || !bytes.Equal(got, damaged))) {
				t.Fatal("startup changed damaged state")
			}
			if keys, _ := l.witness.totals(); keys != 1 || l.control.NumNodes() != 1 {
				t.Errorf("a lost state registered another node: keys=%d nodes=%d", keys, l.control.NumNodes())
			}
		})
	}
}

func TestLifecycleLiveLogout(t *testing.T) {
	l := newLab(t)
	l.revoked(t, l.logout())
	l.signIn(t)
}

func TestLifecycleStoppedLogout(t *testing.T) {
	l := newLab(t)
	l.phone.ok(request{Op: "stop"})
	l.revoked(t, l.logout())
	l.signIn(t)
}

func TestLifecycleStoppedLogoutColdProcess(t *testing.T) {
	l := newLab(t)
	l.stopAndExit()
	// The SDK skips this file in test binaries. Shipped builds always have it.
	conf := logpolicy.NewConfig(logtail.CollectionNode)
	if err := conf.Save(filepath.Join(l.accountPath(), "tailscaled.log.conf")); err != nil {
		t.Fatal(err)
	}
	l.phone = l.launch("android")
	l.revoked(t, l.logout())
	l.witness.mu.Lock()
	logID := l.witness.logID
	l.witness.mu.Unlock()
	if logID != conf.PublicID.String() {
		t.Error("sign-out did not identify itself with the installation's log ID")
	}
	l.signIn(t)
}

func TestLifecycleLogoutDuringStartup(t *testing.T) {
	l := newLab(t)
	l.stopAndExit()
	l.phone = l.started("android")
	l.revoked(t, l.logout())
	l.signIn(t)
}

// killDuringLogout signs out, kills the engine while the request is in flight,
// and leaves a cold process (the iOS restore path) ready to retry.
func (l *lifecycleLab) killDuringLogout(t *testing.T, processed bool) {
	t.Helper()
	reached, release := make(chan struct{}), make(chan struct{})
	var once sync.Once
	wait := func(r *http.Request) {
		once.Do(func() { close(reached) })
		select {
		case <-release:
		case <-r.Context().Done():
		}
	}
	if processed {
		l.witness.hold(nil, wait)
	} else {
		l.witness.hold(func(r *http.Request) int {
			wait(r)
			return http.StatusServiceUnavailable
		}, nil)
	}
	if err := l.phone.encode.Encode(request{Op: "logout", Dir: l.phone.profile, Role: "android"}); err != nil {
		t.Fatal(err)
	}
	select {
	case <-reached:
	case <-time.After(8 * time.Second):
		t.Fatal("control never received the logout")
	}
	l.phone.kill()
	l.witness.hold(nil, nil)
	close(release)
	l.phone = l.launch("android")
}

func TestLifecycleInterruptedLogoutBeforeControl(t *testing.T) {
	l := newLab(t)
	l.killDuringLogout(t, false)
	l.revoked(t, l.logout())
	l.signIn(t)
}

func TestLifecycleInterruptedLogoutAfterControl(t *testing.T) {
	l := newLab(t)
	l.killDuringLogout(t, true)
	r := l.logout()
	l.report(t, r)
	if r.RemoteRevoked == nil || !*r.RemoteRevoked || r.Warning != "" {
		t.Error("retry did not confirm the revocation control had already applied")
	}
	if keys, _ := l.witness.totals(); keys != 1 || l.control.NumNodes() != 1 {
		t.Errorf("retry registered a new node key: keys=%d nodes=%d", keys, l.control.NumNodes())
	}
	if liveNodes(l.control) != 0 {
		t.Error("revoked node came back")
	}
	l.accountGone(t)
	l.signIn(t)
}

// Control sees the logout before a login the engine sent earlier. The SDK
// answers an expired key with a new one, so no login may outlive the sign-out.
func TestLifecycleLogoutOvertakesLogin(t *testing.T) {
	for _, stopped := range []bool{false, true} {
		name := "startup"
		if stopped {
			name = "stopped"
		}
		t.Run(name, func(t *testing.T) {
			l := newLab(t)
			l.stopAndExit()
			loginSent, processed := make(chan struct{}), make(chan struct{})
			var sent, done sync.Once
			l.witness.holdLogin(func(r *http.Request) {
				sent.Do(func() { close(loginSent) })
				select {
				case <-processed:
				case <-r.Context().Done():
				}
			})
			l.witness.hold(nil, func(*http.Request) {
				done.Do(func() { close(processed) })
				time.Sleep(200 * time.Millisecond) // let the held login finish first
			})
			if stopped {
				l.phone = l.launch("android")
			} else {
				l.phone = l.started("android")
				select {
				case <-loginSent:
				case <-time.After(8 * time.Second):
					t.Fatal("startup sent no login")
				}
			}
			r := l.logout()
			select {
			case <-loginSent:
				if stopped {
					t.Error("a stopped sign-out logged in first")
				}
			default:
			}
			l.witness.hold(nil, nil)
			l.witness.holdLogin(nil)
			l.revoked(t, r)
			l.signIn(t)
		})
	}
}

// slowLink proxies control and adds rtt/2 each way, plus one rtt to a
// connection's first bytes for the TCP handshake loopback does not charge.
func slowLink(t *testing.T, to string, rtt *atomic.Int64) string {
	t.Helper()
	listener, err := net.Listen("tcp4", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { listener.Close() })
	pump := func(dst, src net.Conn, first time.Duration) {
		type chunk struct {
			at   time.Time
			data []byte
		}
		queue := make(chan chunk, 1024)
		go func() {
			for c := range queue {
				time.Sleep(time.Until(c.at))
				_, _ = dst.Write(c.data)
			}
			dst.Close()
		}()
		for {
			data := make([]byte, 32<<10)
			n, err := src.Read(data)
			if n > 0 {
				queue <- chunk{time.Now().Add(first + time.Duration(rtt.Load())/2), data[:n]}
			}
			if err != nil {
				close(queue)
				return
			}
		}
	}
	go func() {
		for {
			client, err := listener.Accept()
			if err != nil {
				return
			}
			server, err := net.Dial("tcp4", to)
			if err != nil {
				client.Close()
				continue
			}
			go pump(server, client, time.Duration(rtt.Load()))
			go pump(client, server, 0)
		}
	}()
	return "http://" + listener.Addr().String()
}

// Sign-out takes about six control round trips, so at 1 s it outlasts the
// 5 s the engine allows its other calls and must still be confirmed.
func TestLifecycleSlowLinkLogout(t *testing.T) {
	t.Parallel()
	control, _ := startPrivateControl(t, true, true)
	var rtt atomic.Int64
	control.ExplicitBaseURL = slowLink(t, control.HTTPTestServer.Listener.Addr().String(), &rtt)
	l := &lifecycleLab{control: control, witness: witnessRegistrations(control), launch: privateProcessLauncher(t, control, 9)}
	l.phone = l.started("android")
	l.id = fixtureIdentity(t, l.control, approvePrivateNode(t, l.phone, l.control, false).Name)
	time.Sleep(300 * time.Millisecond) // let enrollment traffic settle
	rtt.Store(int64(time.Second))
	began := time.Now()
	r := l.logout()
	took := time.Since(began)
	t.Logf("sign-out at 1000 ms round trip took %v", took.Round(10*time.Millisecond))
	if took <= apiTimeout {
		t.Errorf("the link was not slow enough to exercise the sign-out limit: %v", took)
	}
	l.revoked(t, r)
}

// Known limitation: with control unreachable, sign-out wipes this device and
// warns, but the node stays registered until removed in the Tailscale admin.
func TestLifecycleOfflineLogoutKnownLimitation(t *testing.T) {
	t.Parallel()
	for _, stopped := range []bool{false, true} {
		name := "live"
		if stopped {
			name = "stopped"
		}
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			l := newLab(t)
			if stopped {
				l.phone.ok(request{Op: "stop"})
			}
			l.witness.offline()
			began := time.Now()
			r := l.logout()
			took := time.Since(began)
			l.report(t, r)
			t.Logf("offline sign-out took %v", took.Round(100*time.Millisecond))
			if r.RemoteRevoked == nil || *r.RemoteRevoked || r.Warning != "remote-revocation-unconfirmed" {
				t.Error("offline sign-out did not warn that revocation is unconfirmed")
			}
			if took >= revokeTimeout+3*time.Second {
				t.Errorf("offline sign-out took %v", took)
			}
			if keys, logouts := l.witness.totals(); keys != 1 || logouts != 0 || liveNodes(l.control) != 1 {
				t.Errorf("unexpected control state: keys=%d logouts=%d live=%d", keys, logouts, liveNodes(l.control))
			}
			l.accountGone(t)
		})
	}
}

func TestLifecycleSignOutCycles(t *testing.T) {
	l := newLab(t)
	id := l.id
	for cycle := 1; cycle <= 3; cycle++ {
		r := l.logout()
		l.report(t, r)
		if r.RemoteRevoked == nil || !*r.RemoteRevoked || l.witness.loggedOut(id.Key) != 1 || liveNodes(l.control) != 0 {
			t.Fatalf("cycle %d left an abandoned node", cycle)
		}
		id = l.signIn(t)
	}
	if keys, logouts := l.witness.totals(); keys != 4 || logouts != 3 || liveNodes(l.control) != 1 {
		t.Errorf("after cycles: keys=%d logouts=%d live=%d", keys, logouts, liveNodes(l.control))
	}
}

func TestLifecycleNeedsLoginLogout(t *testing.T) {
	for _, stopped := range []bool{false, true} {
		name := "live"
		if stopped {
			name = "stopped"
		}
		t.Run(name, func(t *testing.T) {
			l := newBareLab(t)
			l.phone = l.started("android")
			l.phone.waitFor(func(r reply) bool { return r.State == "needsLogin" })
			if stopped {
				l.phone.ok(request{Op: "stop"})
			}
			r := l.logout()
			l.report(t, r)
			if _, logouts := l.witness.totals(); logouts != 0 || l.control.NumNodes() > 1 {
				t.Errorf("sign-out before login reached control: logouts=%d nodes=%d", logouts, l.control.NumNodes())
			}
			l.accountGone(t)
		})
	}
}

func TestLifecycleNeedsApprovalLogout(t *testing.T) {
	for _, stopped := range []bool{false, true} {
		name := "live"
		if stopped {
			name = "stopped"
		}
		t.Run(name, func(t *testing.T) {
			l := newBareLab(t)
			l.phone = l.started("android")
			l.phone.waitFor(func(r reply) bool { return r.State == "needsLogin" })
			l.phone.ok(request{Op: "login"})
			deadline := time.Now().Add(5 * time.Second)
			for {
				if auth := l.phone.ok(request{Op: "fixture-auth-url"}).AuthURL; auth != "" && l.control.CompleteAuth(auth) {
					break
				}
				if time.Now().After(deadline) {
					t.Fatal("fixture did not issue an authorization URL")
				}
				time.Sleep(25 * time.Millisecond)
			}
			status := l.phone.waitFor(func(r reply) bool { return r.State == "needsApproval" })
			l.id = fixtureIdentity(t, l.control, status.Name)
			if stopped {
				l.phone.ok(request{Op: "stop"})
			}
			l.revoked(t, l.logout())
		})
	}
}

func TestLifecycleSiblingUnaffected(t *testing.T) {
	for _, stopped := range []bool{false, true} {
		name := "live"
		if stopped {
			name = "stopped"
		}
		t.Run(name, func(t *testing.T) {
			l := newLab(t)
			tablet := l.started("ipad")
			status := approvePrivateNode(t, tablet, l.control, false)
			sibling := fixtureIdentity(t, l.control, status.Name)
			if stopped {
				l.phone.ok(request{Op: "stop"})
			}
			r := l.logout()
			l.report(t, r)
			if r.RemoteRevoked == nil || !*r.RemoteRevoked || l.witness.loggedOut(l.id.Key) != 1 {
				t.Error("phone sign-out was not confirmed")
			}
			keys, logouts := l.witness.totals()
			if keys != 2 || logouts != 1 || l.witness.loggedOut(sibling.Key) != 0 || liveNodes(l.control) != 1 {
				t.Errorf("sibling disturbed: keys=%d logouts=%d live=%d", keys, logouts, liveNodes(l.control))
			}
			if got := tablet.ok(request{Op: "status"}); got.State != "running" {
				t.Errorf("sibling state %q", got.State)
			}
			l.accountGone(t)
		})
	}
}
