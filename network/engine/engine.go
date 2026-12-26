// Package engine owns the embedded TwinDesk node and the native JSON ABI.
package engine

import (
	"context"
	"encoding/json"
	"errors"
	"io/fs"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"sync"
	"time"

	"tailscale.com/client/local"
	"tailscale.com/control/controlclient"
	"tailscale.com/feature/buildfeatures"
	"tailscale.com/hostinfo"
	"tailscale.com/ipn"
	"tailscale.com/ipn/ipnstate"
	"tailscale.com/logpolicy"
	"tailscale.com/net/netmon"
	"tailscale.com/net/tsdial"
	"tailscale.com/tsd"
	"tailscale.com/tsnet"
	"tailscale.com/types/key"
	"tailscale.com/types/logger"
	"tailscale.com/types/logid"
	"tailscale.com/types/persist"
	"tailscale.com/wgengine/netstack"
	"twindesk.local/embedded/mobileif"
)

const (
	appPort    = 47800
	apiTimeout = 5 * time.Second
	maxRequest = 16 * 1024
	// Sign-out opens its own control connection, about six round trips. With
	// up to 5 s to close the node, it must stay under the Mac's 20 s limit.
	revokeTimeout = 10 * time.Second
)

var defaultEngine = newEngine("")

// Call handles one native ABI request. Failure replies never contain backend
// error text, which can include credentials, peer details or state paths.
func Call(request string) string {
	return defaultEngine.call(request)
}

// EncodeDesktopReply writes the stdio envelope and its reply in one pass.
// The mobile ABI still needs Call's standalone JSON string.
func EncodeDesktopReply(out *json.Encoder, id uint64, raw string) error {
	bp := getReplyBuf()
	buf := appendReply((*bp)[:0], desktopReply(raw))
	err := out.Encode(struct {
		ID    uint64          `json:"id"`
		Reply json.RawMessage `json:"reply"`
	}{ID: id, Reply: buf})
	*bp = buf
	putReplyBuf(bp)
	return err
}

func desktopReply(raw string) reply {
	if raw == `{"op":"status"}` {
		return defaultEngine.dispatch(request{Op: "status"})
	}
	// Reject a value of the wrong JSON type before Unmarshal. Call still
	// decodes through encoding/json, so this only shortens the stdio path.
	if len(raw) > maxRequest || requestDecodeFails(raw) {
		return failed("bad-request")
	}
	var req request
	if json.Unmarshal([]byte(raw), &req) != nil {
		return failed("bad-request")
	}
	return defaultEngine.dispatch(req)
}

type request struct {
	Op          string `json:"op"`
	Dir         string `json:"dir"`
	Role        string `json:"role"`
	DisplayName string `json:"displayName"`
	Port        int    `json:"port"`
	Peer        string `json:"peer"`
	Handle      string `json:"handle"`
	SourcePort  int    `json:"sourcePort"`
	Generation  string `json:"generation"`
}

type reply struct {
	OK            bool        `json:"ok"`
	Error         string      `json:"error,omitempty"`
	State         string      `json:"state,omitempty"`
	Peers         []peerLabel `json:"peers,omitzero"`
	Name          string      `json:"name,omitempty"`
	DisplayName   string      `json:"displayName,omitempty"`
	SelfID        string      `json:"selfID,omitempty"`
	Account       string      `json:"account,omitempty"`
	Tailnet       string      `json:"tailnet,omitempty"`
	AuthURL       string      `json:"authURL,omitempty"`
	Port          int         `json:"port,omitempty"`
	Handle        string      `json:"handle,omitempty"`
	Token         string      `json:"token,omitempty"`
	Peer          string      `json:"peer,omitempty"`
	Generation    string      `json:"generation,omitempty"`
	RemoteRevoked *bool       `json:"remoteRevoked,omitempty"`
	Warning       string      `json:"warning,omitempty"`
}

type peerLabel struct {
	ID          string `json:"id"`
	Name        string `json:"name"`
	DisplayName string `json:"displayName,omitempty"`
	Online      bool   `json:"online"`
}

var success = reply{OK: true}

func failed(code string) reply { return reply{Error: code} }

type engine struct {
	mu         sync.Mutex
	lifecycle  sync.Mutex
	node       *node
	last       installation
	controlURL string
	revokeHook func(*profile) bool // replaces the control request in unit tests
}

// controlURL is injected only by same-package tests. The ABI has no override.
func newEngine(controlURL string) *engine {
	if controlURL == "" {
		controlURL = ipn.DefaultControlURL
	}
	return &engine{controlURL: controlURL}
}

func (e *engine) call(raw string) string {
	req, ok := decodeRequest(raw)
	if !ok {
		return `{"ok":false,"error":"bad-request"}`
	}
	return marshalReply(e.dispatch(req))
}

func decodeRequest(raw string) (request, bool) {
	// Only the exact, parameterless poll skips JSON decoding. Dispatch still
	// reads the current node and applies the usual lifecycle checks.
	if raw == `{"op":"status"}` {
		return request{Op: "status"}, true
	}
	var req request
	ok := len(raw) <= maxRequest && json.Unmarshal([]byte(raw), &req) == nil
	return req, ok
}

// requestDecodeFails reports that raw cannot decode into request.
// A false result means the caller should use encoding/json.
func requestDecodeFails(raw string) bool {
	i := skipJSONSpace(raw, 0)
	if i >= len(raw) {
		return true
	}
	if raw[i] != '{' {
		return raw[i] != 'n'
	}
	i++
	for {
		i = skipJSONSpace(raw, i)
		if i >= len(raw) {
			return true
		}
		if raw[i] == '}' {
			return skipJSONSpace(raw, i+1) != len(raw)
		}
		key, next, clean := skipJSONString(raw, i)
		if next < 0 {
			return true
		}
		i = skipJSONSpace(raw, next)
		if i >= len(raw) || raw[i] != ':' {
			return true
		}
		i = skipJSONSpace(raw, i+1)
		kind, next := skipJSONValue(raw, i)
		if next < 0 {
			return true
		}
		if clean && requestFieldRejects(key, kind) {
			return true
		}
		i = skipJSONSpace(raw, next)
		if i >= len(raw) {
			return true
		}
		switch raw[i] {
		case ',':
			i++
		case '}':
			return skipJSONSpace(raw, i+1) != len(raw)
		default:
			return true
		}
	}
}

func requestFieldRejects(key string, kind byte) bool {
	stringBad := kind != 's' && kind != '0'
	intBad := kind != 'd' && kind != '0'
	switch {
	case strings.EqualFold(key, "op"), strings.EqualFold(key, "dir"), strings.EqualFold(key, "role"),
		strings.EqualFold(key, "displayName"), strings.EqualFold(key, "peer"),
		strings.EqualFold(key, "handle"), strings.EqualFold(key, "generation"):
		return stringBad
	case strings.EqualFold(key, "port"), strings.EqualFold(key, "sourcePort"):
		return intBad
	default:
		return false
	}
}

func skipJSONSpace(s string, i int) int {
	for i < len(s) {
		switch s[i] {
		case ' ', '\n', '\r', '\t':
			i++
		default:
			return i
		}
	}
	return i
}

// skipJSONString returns the raw contents, the index after the quote, and
// whether those contents have no escapes. next is -1 when the string is invalid.
func skipJSONString(s string, i int) (string, int, bool) {
	if i >= len(s) || s[i] != '"' {
		return "", -1, false
	}
	i++
	start := i
	clean := true
	for i < len(s) {
		switch s[i] {
		case '"':
			return s[start:i], i + 1, clean
		case '\\':
			clean = false
			i++
			if i >= len(s) {
				return "", -1, false
			}
			if s[i] == 'u' {
				if i+4 >= len(s) {
					return "", -1, false
				}
				i += 5
				continue
			}
			i++
		default:
			if s[i] < 0x20 {
				return "", -1, false
			}
			i++
		}
	}
	return "", -1, false
}

// skipJSONValue returns the value class and the index after it.
// Classes are s string, 0 null, d integer, f other number, b bool, o object, a array.
// next is -1 when the value is not valid JSON.
func skipJSONValue(s string, i int) (byte, int) {
	if i >= len(s) {
		return 0, -1
	}
	switch s[i] {
	case '"':
		_, next, _ := skipJSONString(s, i)
		return 's', next
	case 'n':
		if strings.HasPrefix(s[i:], "null") {
			return '0', i + 4
		}
	case 't':
		if strings.HasPrefix(s[i:], "true") {
			return 'b', i + 4
		}
	case 'f':
		if strings.HasPrefix(s[i:], "false") {
			return 'b', i + 5
		}
	case '{':
		next := skipJSONContainer(s, i)
		return 'o', next
	case '[':
		next := skipJSONContainer(s, i)
		return 'a', next
	default:
		next, integer := skipJSONNumber(s, i)
		if next < 0 {
			return 0, -1
		}
		if integer {
			return 'd', next
		}
		return 'f', next
	}
	return 0, -1
}

func skipJSONContainer(s string, i int) int {
	if i >= len(s) || (s[i] != '{' && s[i] != '[') {
		return -1
	}
	open, close := s[i], byte('}')
	if open == '[' {
		close = ']'
	}
	depth := 0
	inString := false
	escaped := false
	for ; i < len(s); i++ {
		c := s[i]
		if inString {
			if escaped {
				escaped = false
				continue
			}
			switch c {
			case '\\':
				escaped = true
			case '"':
				inString = false
			}
			continue
		}
		switch c {
		case '"':
			inString = true
		case open:
			depth++
		case close:
			depth--
			if depth == 0 {
				return i + 1
			}
		}
	}
	return -1
}

func skipJSONNumber(s string, i int) (int, bool) {
	integer := true
	if i < len(s) && s[i] == '-' {
		i++
	}
	if i >= len(s) || s[i] < '0' || s[i] > '9' {
		return -1, false
	}
	if s[i] == '0' {
		i++
	} else {
		for i < len(s) && s[i] >= '0' && s[i] <= '9' {
			i++
		}
	}
	if i < len(s) && s[i] == '.' {
		integer = false
		i++
		if i >= len(s) || s[i] < '0' || s[i] > '9' {
			return -1, false
		}
		for i < len(s) && s[i] >= '0' && s[i] <= '9' {
			i++
		}
	}
	if i < len(s) && (s[i] == 'e' || s[i] == 'E') {
		integer = false
		i++
		if i < len(s) && (s[i] == '+' || s[i] == '-') {
			i++
		}
		if i >= len(s) || s[i] < '0' || s[i] > '9' {
			return -1, false
		}
		for i < len(s) && s[i] >= '0' && s[i] <= '9' {
			i++
		}
	}
	return i, integer
}

func (e *engine) dispatch(req request) reply {
	switch req.Op {
	case "start":
		return e.start(req.Dir, req.Role, req.DisplayName)
	case "stop":
		return e.stop(false, installation{})
	case "logout":
		if req.Dir == "" && req.Role == "" {
			return e.stop(true, installation{})
		}
		spec, err := installationAt(req.Dir, req.Role)
		if err != nil {
			return failed("invalid-installation")
		}
		return e.stop(true, spec)
	}

	e.mu.Lock()
	n := e.node
	e.mu.Unlock()
	if req.Op == "status" {
		if n == nil {
			return statusReply("stopped", "")
		}
		return n.status()
	}
	switch req.Op {
	case "login", "serve", "dial", "claimIngress":
		if n == nil {
			return failed("not-started")
		}
	case "unserve", "close":
		if n == nil {
			return success
		}
	default:
		return failed("bad-operation")
	}
	switch req.Op {
	case "login":
		return n.login()
	case "serve":
		return n.serve(req.Port)
	case "unserve":
		n.unserve()
	case "dial":
		return n.dial(req.Peer)
	case "claimIngress":
		return n.claimIngress(req.Port, req.SourcePort, req.Generation)
	case "close":
		n.closeBridge(req.Handle)
	}
	return success
}

func (e *engine) start(dir, role, displayName string) reply {
	spec, err := installationAt(dir, role)
	if err != nil {
		return failed("invalid-installation")
	}
	e.lifecycle.Lock()
	defer e.lifecycle.Unlock()

	e.mu.Lock()
	existing := e.node
	e.mu.Unlock()
	if existing != nil {
		if existing.spec != spec {
			return failed("already-started")
		}
		existing.mu.Lock()
		isFailed := existing.state == "error"
		existing.mu.Unlock()
		if !isFailed {
			return success
		}
		// Retire the failed node so a retry reuses the same installation
		// instead of wedging on engine-error and forcing a sign-out.
		existing.mu.Lock()
		existing.closing = true
		existing.revokeLocked()
		existing.cancel()
		existing.mu.Unlock()
		<-existing.ready
		existing.shutdown(nil)
		e.mu.Lock()
		e.node = nil
		e.mu.Unlock()
	}
	ctx, cancel := context.WithCancel(context.Background())
	n := &node{
		spec: spec, state: "starting", ctx: ctx, cancel: cancel,
		ready: make(chan struct{}), bridges: make(map[string]*tunnel),
	}
	e.mu.Lock()
	e.node = n
	e.last = spec
	e.mu.Unlock()
	go n.start(e.controlURL, displayName)
	return success
}

func (e *engine) stop(logout bool, requested installation) reply {
	e.lifecycle.Lock()
	defer e.lifecycle.Unlock()

	e.mu.Lock()
	n, spec := e.node, e.last
	e.mu.Unlock()
	if requested.dir != "" {
		if spec.dir != "" && spec != requested {
			return failed("installation-mismatch")
		}
		spec = requested
	}
	var remoteRevoked bool
	var logoutErr error
	var accountRemoved bool
	if n != nil {
		n.mu.Lock()
		n.closing = true
		n.revokeLocked()
		n.cancel()
		n.mu.Unlock()
		<-n.ready
		if logout {
			n.shutdown(e.signOut)
		} else {
			n.shutdown(nil)
		}

		remoteRevoked = n.remoteRevoked
		logoutErr = n.logoutErr
		accountRemoved = n.accountRemoved

		e.mu.Lock()
		e.node = nil
		e.mu.Unlock()
	}
	if logout && !accountRemoved && spec.dir != "" {
		revoked, err := e.logoutStopped(spec)
		if err != nil {
			return failed("logout-state")
		}
		remoteRevoked = revoked
	}
	if logout {
		if logoutErr != nil {
			return failed("logout-state")
		}
		result := reply{OK: true, RemoteRevoked: &remoteRevoked}
		if !remoteRevoked {
			result.Warning = "remote-revocation-unconfirmed"
		}
		return result
	}
	return success
}

func (e *engine) logoutStopped(spec installation) (bool, error) {
	p, err := spec.open(context.Background(), false, "")
	if errors.Is(err, fs.ErrNotExist) {
		return false, nil
	}
	if err != nil {
		return false, err
	}
	defer p.close()
	return e.signOut(p)
}

// signOut revokes the profile's persisted node in control, then removes the
// account even when control could not confirm it. The profile's own server
// must already be closed.
func (e *engine) signOut(p *profile) (revoked bool, err error) {
	if machine, node := persistedNode(p.root); node != nil {
		if e.revokeHook != nil {
			revoked = e.revokeHook(p)
		} else {
			revoked = e.revoke(p, machine, *node)
		}
	}
	return revoked, p.removeAccount()
}

// revoke sends the SDK's logout request and nothing else. A tsnet server would
// log in first. If that login meets an expired key, because an interrupted
// sign-out had reached control or because this logout overtook it, the SDK
// registers a replacement node key.
func (e *engine) revoke(p *profile, machine key.MachinePrivate, node persist.Persist) bool {
	if checkRuntimeSafety(e.controlURL) != nil {
		return false
	}
	monitor := netmon.NewStatic()
	if monitor.InterfaceState() == nil {
		return false
	}
	dialer := tsdial.NewDialer(monitor)
	dialer.Logf = logger.Discard
	defer dialer.Close()
	sys := tsd.NewSystem()
	defer sys.Bus.Get().Close()

	// The SDK does not register without a log ID, even with uploads compiled out.
	var logID logid.PublicID
	if conf, err := logpolicy.ConfigFromFile(filepath.Join(p.accountPath, "tailscaled.log.conf")); err == nil {
		logID = conf.PublicID
	}
	info := hostinfo.New()
	info.Hostname = p.name
	info.BackendLogID = logID.String()

	client, err := controlclient.NewDirect(controlclient.Options{
		Persist:              node,
		GetMachinePrivateKey: func() (key.MachinePrivate, error) { return machine, nil },
		ServerURL:            e.controlURL,
		Hostinfo:             info,
		Logf:                 logger.Discard,
		HealthTracker:        sys.HealthTracker.Get(),
		Dialer:               dialer,
		Bus:                  sys.Bus.Get(),
	})
	if err != nil {
		return false
	}
	defer client.Close()
	ctx, cancel := context.WithTimeout(context.Background(), revokeTimeout)
	defer cancel()
	// The SDK also reports success when control answers that the key has already
	// expired. Success means key expiry; roster deletion is a separate operation.
	return client.TryLogout(ctx) == nil
}

type node struct {
	spec   installation
	ctx    context.Context
	cancel context.CancelFunc
	ready  chan struct{}

	// The startup goroutine sets these before closing ready. Access from
	// live operations is synchronized by mu and shutdown waits for ready.
	profile *profile
	server  *tsnet.Server
	local   *local.Client
	stack   *netstack.Impl

	mu             sync.Mutex
	state          string
	name           string
	closing        bool
	loginPending   bool
	loginRequested bool
	serveSession   *serveSession
	bridges        map[string]*tunnel
	active         sync.WaitGroup
	shutdownOnce   sync.Once
	accountRemoved bool
	remoteRevoked  bool
	logoutErr      error
}

func (n *node) start(controlURL, displayName string) {
	if err := n.initialize(controlURL, displayName); err != nil {
		n.setState("error")
		close(n.ready)
		n.shutdown(nil)
		return
	}
	close(n.ready)
	n.watch()
}

func checkRuntimeSafety(controlURL string) error {
	if buildfeatures.HasLogTail {
		return errors.New("embedded builds must omit logtail")
	}
	if controlURL == ipn.DefaultControlURL && buildfeatures.HasPortMapper {
		return errors.New("embedded builds must omit port mapping")
	}
	// tsnet reads these when no explicit credentials are configured.
	// Refuse inherited credentials instead of ever sending them to control.
	for _, key := range []string{
		"TS_AUTHKEY", "TS_AUTH_KEY", "TS_CLIENT_SECRET",
		"TS_CLIENT_ID", "TS_ID_TOKEN", "TS_AUDIENCE", "TSNET_FORCE_LOGIN",
	} {
		if os.Getenv(key) != "" {
			return errors.New("unexpected inherited provision credentials")
		}
	}
	return nil
}

func (n *node) initialize(controlURL, displayName string) error {
	if err := checkRuntimeSafety(controlURL); err != nil {
		return err
	}
	p, err := n.spec.openProfile(n.ctx, displayName)
	if err != nil {
		return err
	}
	n.profile = p
	if err := n.ctx.Err(); err != nil {
		return err
	}
	n.server = &tsnet.Server{
		Dir: p.accountPath, Hostname: p.name, ControlURL: controlURL,
		UserLogf: logger.Discard, Logf: logger.Discard,
	}
	lc, err := startPrivateBackend(n.server, p.accountPath)
	if err != nil {
		return err
	}
	stack, ok := n.server.Sys().Netstack.Get().(*netstack.Impl)
	if !ok || !n.server.Sys().IsNetstack() {
		return errors.New("userspace stack unavailable")
	}
	mobileif.Attach(n.server.Sys().NetMon.Get())

	n.mu.Lock()
	n.name = p.name
	n.local = lc
	n.stack = stack
	n.mu.Unlock()
	return nil
}

// tsnet constructs its socket statistics logger synchronously during Start.
// Even when uploads are compiled out, its directory lookup otherwise touches
// the system state path or panics on Android, where there is no home or /tmp.
var sdkStartup sync.Mutex

func startPrivateBackend(server *tsnet.Server, privateDir string) (*local.Client, error) {
	sdkStartup.Lock()
	defer sdkStartup.Unlock()
	previous, existed := os.LookupEnv("TS_LOGS_DIR")
	if err := os.Setenv("TS_LOGS_DIR", privateDir); err != nil {
		return nil, err
	}
	defer func() {
		if existed {
			_ = os.Setenv("TS_LOGS_DIR", previous)
		} else {
			_ = os.Unsetenv("TS_LOGS_DIR")
		}
	}()
	return server.LocalClient()
}

func (n *node) watch() {
	flags := ipn.NotifyInitialState | ipn.NotifyNoPrivateKeys | ipn.NotifyNoNetMap
	watcher, err := n.local.WatchIPNBus(n.ctx, flags)
	if err == nil {
		defer watcher.Close()
		for {
			event, err := watcher.Next()
			if err != nil || event.ErrMessage != nil {
				break
			}
			if event.State != nil {
				state := backendState(event.State.String())
				if state == "error" {
					break
				}
				n.setState(state)
			}
		}
	}
	if n.ctx.Err() == nil {
		n.setState("error")
		n.shutdown(nil)
	}
}

func backendState(state string) string {
	switch state {
	case "NoState", "Starting":
		return "starting"
	case "NeedsLogin":
		return "needsLogin"
	case "NeedsMachineAuth":
		return "needsApproval"
	case "Running":
		return "running"
	case "Stopped":
		return "stopped"
	default:
		return "error"
	}
}

func (n *node) setState(state string) {
	n.mu.Lock()
	defer n.mu.Unlock()
	if n.closing {
		return
	}
	resumeLogin := state == "needsLogin" && n.loginPending
	n.state = state
	if state != "running" {
		n.revokeLocked()
	}
	if state != "needsLogin" && state != "starting" {
		n.loginRequested = false
	}
	if state != "starting" {
		n.loginPending = false
	}
	if resumeLogin {
		n.loginRequested = true
		n.active.Go(func() { _ = n.loginInteractive() })
	}
}

// shutdown closes the node once. A non-nil signOut runs after the server has
// closed, so no login is in flight, and while the profile lock is still held.
func (n *node) shutdown(signOut func(*profile) (bool, error)) {
	n.shutdownOnce.Do(func() {
		n.cancel()
		n.active.Wait()
		if n.server != nil {
			if sys := n.server.Sys(); sys != nil {
				if monitor, ok := sys.NetMon.GetOK(); ok {
					mobileif.Detach(monitor)
				}
			}
			_ = n.server.Close()
		}
		if signOut != nil && n.profile != nil {
			n.remoteRevoked, n.logoutErr = signOut(n.profile)
			n.accountRemoved = true
		}
		if n.profile != nil {
			n.profile.close()
		}
	})
}

func statusReply(state, name string) reply {
	return reply{OK: true, State: state, Name: name, DisplayName: validatedDeviceLabel(name), Peers: []peerLabel{}}
}

func (n *node) status() reply {
	n.mu.Lock()
	if n.closing {
		n.mu.Unlock()
		return statusReply("stopped", "")
	}
	if n.local == nil || n.state == "error" {
		result := statusReply(n.state, n.name)
		n.mu.Unlock()
		return result
	}
	n.active.Add(1)
	n.mu.Unlock()
	defer n.active.Done()

	ctx, cancel := context.WithTimeout(n.ctx, apiTimeout)
	defer cancel()
	// Only mobile callers list Macs. The peerless snapshot still includes
	// the local user's profile, tailnet, login URL and backend state.
	status := n.local.Status
	if n.spec.role == "mac" {
		status = n.local.StatusWithoutPeers
	}
	st, err := status(ctx)
	n.mu.Lock()
	defer n.mu.Unlock()
	if n.closing {
		return statusReply("stopped", "")
	}
	result := statusReply(n.state, n.name)
	if n.state == "error" || err != nil || st == nil || n.state != backendState(st.BackendState) {
		return result
	}
	if result.State == "needsLogin" && n.loginRequested && validAuthURL(st.AuthURL) {
		result.AuthURL = st.AuthURL
	}
	if result.State != "running" {
		return result
	}
	if st.CurrentTailnet != nil {
		result.Tailnet = st.CurrentTailnet.Name
	}
	if st.Self != nil {
		result.SelfID = string(st.Self.ID)
		result.Account = st.User[st.Self.UserID].LoginName
	}
	if n.spec.role != "mac" {
		result.Peers = macPeers(st)
	}
	return result
}

func (n *node) login() reply {
	n.mu.Lock()
	if n.closing {
		n.mu.Unlock()
		return failed("login-cancelled")
	}
	switch n.state {
	case "starting":
		n.loginPending = true
		n.mu.Unlock()
		return success
	case "running", "needsApproval":
		n.mu.Unlock()
		return success
	case "needsLogin":
		n.loginRequested = true
		n.active.Add(1)
	default:
		n.mu.Unlock()
		return failed("not-ready-for-login")
	}
	n.mu.Unlock()
	defer n.active.Done()
	return n.loginInteractive()
}

func (n *node) loginInteractive() reply {
	ctx, cancel := context.WithTimeout(n.ctx, apiTimeout)
	defer cancel()
	status, err := n.local.StatusWithoutPeers(ctx)
	if err != nil || status == nil {
		return failed("login-failed")
	}
	// A deferred request may run after an existing session restored.
	// Never turn that restore into an interactive reauthentication.
	if status.BackendState != "NeedsLogin" {
		return success
	}
	if err := n.local.StartLoginInteractive(ctx); err != nil {
		return failed("login-failed")
	}
	n.mu.Lock()
	defer n.mu.Unlock()
	if n.closing || n.state == "error" {
		return failed("login-cancelled")
	}
	if n.state == "needsLogin" {
		n.loginRequested = true
	}
	return success
}

var loginPath = regexp.MustCompile(`^/a/[A-Za-z0-9_-]{1,256}$`)

func validAuthURL(raw string) bool {
	u, err := url.Parse(raw)
	if err != nil || u.Scheme != "https" || u.User != nil ||
		u.RawQuery != "" || u.ForceQuery || strings.Contains(raw, "#") ||
		!loginPath.MatchString(u.EscapedPath()) {
		return false
	}
	return u.Host == "login.tailscale.com" || u.Host == "controlplane.tailscale.com"
}

func macPeers(st *ipnstate.Status) []peerLabel {
	peers := []peerLabel{}
	for _, p := range st.Peer {
		if !eligibleMac(p) || !p.Online || !sameOwner(st, p.UserID) || p.ID == "" || st.Self.ID == p.ID {
			continue
		}
		peers = append(peers, peerLabel{ID: string(p.ID), Name: p.HostName, DisplayName: validatedDeviceLabel(p.HostName), Online: true})
	}
	slices.SortFunc(peers, func(a, b peerLabel) int {
		if order := strings.Compare(a.Name, b.Name); order != 0 {
			return order
		}
		return strings.Compare(a.ID, b.ID)
	})
	return peers
}
