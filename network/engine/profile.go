package engine

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"syscall"
	"time"

	"golang.org/x/sys/unix"
	"tailscale.com/ipn"
	"tailscale.com/types/key"
	"tailscale.com/types/persist"
)

const (
	profileName    = "twindesk-tsnet"
	identityName   = "installation-name"
	accountName    = "account"
	stateFileName  = "tailscaled.state"
	maxDeviceLabel = 28
)

var (
	// Must exceed the 3 s after which the Mac kills a slow outgoing helper,
	// which still holds the lock. Stop and logout cancel a starting node's wait.
	lockWaitTimeout  = 4 * time.Second
	lockPollInterval = 25 * time.Millisecond
)

var deviceLabelSeparator = regexp.MustCompile(`[^a-z0-9]+`)

type installation struct {
	dir  string
	role string
}

func installationAt(dir, role string) (installation, error) {
	if role != "mac" && role != "ipad" && role != "android" {
		return installation{}, errors.New("invalid role")
	}
	if !filepath.IsAbs(dir) || dir != filepath.Clean(dir) || dir == "/" || len(dir) > 4096 || strings.ContainsRune(dir, 0) {
		return installation{}, errors.New("invalid private directory")
	}
	if info, err := os.Lstat(dir); err == nil {
		if !private(info, true) {
			return installation{}, errors.New("invalid directory permissions")
		}
	} else if !errors.Is(err, fs.ErrNotExist) {
		return installation{}, err
	}
	resolved, err := canonicalPath(dir)
	if err != nil {
		return installation{}, err
	}
	return installation{dir: resolved, role: role}, nil
}

// Resolve existing ancestors even when the platform's private app directory
// does not exist yet, so start and a later logout agree on its identity.
func canonicalPath(path string) (string, error) {
	resolved, err := filepath.EvalSymlinks(path)
	if !errors.Is(err, fs.ErrNotExist) || path == "/" {
		return resolved, err
	}
	parent, err := canonicalPath(filepath.Dir(path))
	if err != nil {
		return "", err
	}
	return filepath.Join(parent, filepath.Base(path)), nil
}

func private(info fs.FileInfo, dir bool) bool {
	st, ok := info.Sys().(*syscall.Stat_t)
	if !ok || st.Uid != uint32(os.Geteuid()) || info.Mode().Perm()&0077 != 0 || info.Mode()&(fs.ModeSetuid|fs.ModeSetgid|fs.ModeSticky) != 0 {
		return false
	}
	if dir {
		return info.IsDir()
	}
	return info.Mode().IsRegular() && st.Nlink == 1
}

type profile struct {
	root        *os.Root
	lock        *os.File
	name        string
	accountPath string
}

func (i installation) openProfile(ctx context.Context, displayName string) (*profile, error) {
	return i.open(ctx, true, sanitizeDeviceLabel(displayName))
}

func (i installation) open(ctx context.Context, create bool, label string) (*profile, error) {
	if create {
		if err := os.MkdirAll(i.dir, 0700); err != nil {
			return nil, err
		}
	}
	info, err := os.Lstat(i.dir)
	if err != nil {
		return nil, err
	}
	if !private(info, true) {
		return nil, errors.New("unsafe private directory")
	}
	base, err := os.OpenRoot(i.dir)
	if err != nil {
		return nil, err
	}
	defer base.Close()
	actual, err := base.Stat(".")
	if err != nil || !os.SameFile(info, actual) {
		return nil, errors.New("private directory changed")
	}
	if create {
		if err := base.Mkdir(profileName, 0700); err != nil && !errors.Is(err, fs.ErrExist) {
			return nil, err
		}
	}
	dirInfo, err := base.Lstat(profileName)
	if err != nil {
		return nil, err
	}
	if !private(dirInfo, true) {
		return nil, errors.New("unsafe profile directory")
	}
	root, err := base.OpenRoot(profileName)
	if err != nil {
		return nil, err
	}
	var lock *os.File
	done := false
	defer func() {
		if !done {
			if lock != nil {
				lock.Close()
			}
			root.Close()
		}
	}()
	actual, err = root.Stat(".")
	if err != nil || !os.SameFile(dirInfo, actual) {
		return nil, errors.New("profile directory changed")
	}
	flags := os.O_RDWR | unix.O_NOFOLLOW | unix.O_NONBLOCK
	if create {
		flags |= os.O_CREATE
	}
	lock, err = root.OpenFile("lock", flags, 0600)
	if err != nil {
		return nil, accountMetadataError(root, err, create)
	}
	if lockInfo, err := lock.Stat(); err != nil || !private(lockInfo, false) {
		return nil, errors.New("unsafe profile lock")
	}
	if err := acquireLock(ctx, lock); err != nil {
		return nil, err
	}

	name, err := i.profileIdentity(root, create, label)
	if err != nil {
		return nil, accountMetadataError(root, err, create)
	}
	if create {
		if err := root.Mkdir(accountName, 0700); err != nil && !errors.Is(err, fs.ErrExist) {
			return nil, err
		}
		if _, err := readAccount(root, true); err != nil {
			return nil, err
		}
	}
	done = true
	return &profile{root: root, lock: lock, name: name, accountPath: filepath.Join(i.dir, profileName, accountName)}, nil
}

// Missing metadata is harmless only when there is no account state to clear.
func accountMetadataError(root *os.Root, err error, create bool) error {
	if !create && errors.Is(err, fs.ErrNotExist) {
		if _, accountErr := root.Lstat(accountName); !errors.Is(accountErr, fs.ErrNotExist) {
			return errors.New("account without installation metadata")
		}
	}
	return err
}

func sanitizeDeviceLabel(raw string) string {
	label := strings.Trim(deviceLabelSeparator.ReplaceAllString(strings.ToLower(raw), "-"), "-")
	if len(label) > maxDeviceLabel {
		label = strings.TrimRight(label[:maxDeviceLabel], "-")
	}
	return label
}

// profileIdentity and eligibleMac already checked the hostname. Keep all
// internal hyphens in the optional label between the role and node suffix.
func validatedDeviceLabel(name string) string {
	_, rest, _ := strings.Cut(name, "-")
	_, rest, _ = strings.Cut(rest, "-")
	end := strings.LastIndexByte(rest, '-')
	if end < 0 {
		return ""
	}
	return rest[:end]
}

// parseInstallationName matches
// twindesk-(mac|ipad|android)-[label-] + 16 lowercase hex digits.
// The label, when present, is 1 to 28 characters: ends are [a-z0-9], the middle may contain hyphens.
func parseInstallationName(name string) (role, label, suffix string, ok bool) {
	const prefix = "twindesk-"
	if !strings.HasPrefix(name, prefix) {
		return "", "", "", false
	}
	rest := name[len(prefix):]
	switch {
	case strings.HasPrefix(rest, "android-"):
		role, rest = "android", rest[len("android-"):]
	case strings.HasPrefix(rest, "ipad-"):
		role, rest = "ipad", rest[len("ipad-"):]
	case strings.HasPrefix(rest, "mac-"):
		role, rest = "mac", rest[len("mac-"):]
	default:
		return "", "", "", false
	}
	if len(rest) < 16 || !hex16(rest[len(rest)-16:]) {
		return "", "", "", false
	}
	suffix = rest[len(rest)-16:]
	labelPart := rest[:len(rest)-16]
	if len(labelPart) == 0 {
		return role, "", suffix, true
	}
	if labelPart[len(labelPart)-1] != '-' || !validInstallationLabel(labelPart[:len(labelPart)-1]) {
		return "", "", "", false
	}
	return role, labelPart[:len(labelPart)-1], suffix, true
}

func hex16(s string) bool {
	if len(s) != 16 {
		return false
	}
	for i := 0; i < 16; i++ {
		c := s[i]
		if (c < '0' || c > '9') && (c < 'a' || c > 'f') {
			return false
		}
	}
	return true
}

func validInstallationLabel(label string) bool {
	n := len(label)
	if n < 1 || n > maxDeviceLabel || !installAlnum(label[0]) || !installAlnum(label[n-1]) {
		return false
	}
	for i := 1; i < n-1; i++ {
		if c := label[i]; c != '-' && !installAlnum(c) {
			return false
		}
	}
	return true
}

func installAlnum(c byte) bool {
	return (c >= '0' && c <= '9') || (c >= 'a' && c <= 'z')
}

func (i installation) profileIdentity(root *os.Root, create bool, label string) (string, error) {
	info, err := root.Lstat(identityName)
	if errors.Is(err, fs.ErrNotExist) && create {
		if _, err := root.Lstat(accountName); !errors.Is(err, fs.ErrNotExist) {
			return "", errors.New("account without installation identity")
		}
		var id [8]byte
		rand.Read(id[:])
		return i.writeIdentity(root, label, hex.EncodeToString(id[:]))
	}
	if err != nil {
		return "", err
	}
	if !private(info, false) || info.Size() > 63 {
		return "", errors.New("unsafe profile identity")
	}
	value, err := root.ReadFile(identityName)
	if err != nil {
		return "", err
	}
	name := string(value)
	role, existing, suffix, ok := parseInstallationName(name)
	if !ok || role != i.role {
		return "", errors.New("profile identity role mismatch")
	}
	if create && label != "" && existing == "" {
		return i.writeIdentity(root, label, suffix)
	}
	return name, nil
}

func (i installation) writeIdentity(root *os.Root, label, suffix string) (string, error) {
	name := "twindesk-" + i.role + "-"
	if label != "" {
		name += label + "-"
	}
	name += suffix
	tempName := identityName + "-" + rand.Text()
	f, err := root.OpenFile(tempName, os.O_WRONLY|os.O_CREATE|os.O_EXCL|unix.O_NOFOLLOW, 0600)
	if err != nil {
		return "", err
	}
	defer root.Remove(tempName)
	_, writeErr := f.WriteString(name)
	if err := errors.Join(writeErr, f.Close()); err != nil {
		return "", err
	}
	if err := root.Rename(tempName, identityName); err != nil {
		return "", err
	}
	return name, nil
}

func acquireLock(ctx context.Context, lock *os.File) error {
	deadline := time.Now().Add(lockWaitTimeout)
	for {
		err := unix.Flock(int(lock.Fd()), unix.LOCK_EX|unix.LOCK_NB)
		if err == nil {
			return nil
		}
		if errors.Is(err, unix.EINTR) {
			continue
		}
		if !errors.Is(err, unix.EWOULDBLOCK) && !errors.Is(err, unix.EAGAIN) {
			return err
		}
		remaining := time.Until(deadline)
		if remaining <= 0 {
			return err
		}
		timer := time.NewTimer(min(lockPollInterval, remaining))
		select {
		case <-ctx.Done():
			timer.Stop()
			return ctx.Err()
		case <-timer.C:
		}
	}
}

func readStateMap(root *os.Root) (map[ipn.StateKey][]byte, error) {
	statePath := filepath.Join(accountName, stateFileName)
	info, err := root.Lstat(statePath)
	if err != nil {
		return nil, err
	}
	if !private(info, false) || info.Size() == 0 {
		return nil, errors.New("invalid account state file")
	}
	raw, err := root.ReadFile(statePath)
	if err != nil {
		return nil, err
	}
	if len(raw) == 0 {
		return nil, errors.New("empty account state file")
	}
	var state map[ipn.StateKey][]byte
	if err := json.Unmarshal(raw, &state); err != nil || state == nil {
		return nil, errors.New("corrupt account state file")
	}
	return state, nil
}

// Startup needs a profile the SDK can resume. Explicit logout can still revoke
// a persisted node when the SDK's profile index has been lost.
func readAccount(root *os.Root, startup bool) (map[ipn.StateKey][]byte, error) {
	neverStarted, hasProfileData := true, false
	err := fs.WalkDir(root.FS(), accountName, func(path string, entry fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		info, err := entry.Info()
		if err != nil {
			return err
		}
		if !private(info, entry.IsDir()) {
			return errors.New("unsafe account entry")
		}
		if path == accountName+"/profile-data" {
			hasProfileData = true
		}
		if path != accountName && !beforeState(entry.Name(), info) {
			neverStarted = false
		}
		return nil
	})
	if err != nil || neverStarted {
		return nil, err
	}
	state, err := readStateMap(root)
	if err != nil || !startup {
		return state, err
	}
	// The initial store is {} before the first login. Once a profile exists,
	// an empty store or a missing current profile makes tsnet start a new login.
	_, indexed := state[ipn.KnownProfilesStateKey]
	_, selected := state[ipn.CurrentProfileStateKey]
	if (hasProfileData || indexed || selected) && !canResumeProfile(state) {
		return nil, errors.New("incomplete enrolled account state")
	}
	return state, nil
}

func canResumeProfile(state map[ipn.StateKey][]byte) bool {
	current := ipn.StateKey(state[ipn.CurrentProfileStateKey])
	var profiles map[ipn.ProfileID]ipn.LoginProfile
	var machine key.MachinePrivate
	if current == "" || json.Unmarshal(state[ipn.KnownProfilesStateKey], &profiles) != nil ||
		machine.UnmarshalText(state[ipn.MachineKeyStateKey]) != nil || machine.IsZero() {
		return false
	}
	for id, profile := range profiles {
		if profile.Key == current && id != "" && profile.ID == id {
			var prefs ipn.Prefs
			return json.Unmarshal(state[current], &prefs) == nil &&
				prefs.Persist != nil && !prefs.Persist.PrivateNodeKey.IsZero()
		}
	}
	return false
}

// beforeState reports whether tsnet writes this entry before it first creates
// tailscaled.state. Both files are written through a temporary name.
func beforeState(name string, info fs.FileInfo) bool {
	if !info.Mode().IsRegular() {
		return false
	}
	return name == "tailscaled.log.conf" || strings.HasPrefix(name, "tailscaled.log.conf.tmp") ||
		// The first state is "{}". A larger one belonged to a real node.
		strings.HasPrefix(name, stateFileName+".tmp") && info.Size() <= 2
}

// persistedNode returns the keys of the node this account registered, or a nil
// node when there is none to revoke.
func persistedNode(root *os.Root) (key.MachinePrivate, *persist.Persist) {
	var machine key.MachinePrivate
	state, err := readAccount(root, false)
	if err != nil || machine.UnmarshalText(state[ipn.MachineKeyStateKey]) != nil || machine.IsZero() {
		return machine, nil
	}
	current := ipn.StateKey(strings.TrimSpace(string(state[ipn.CurrentProfileStateKey])))
	for _, k := range []ipn.StateKey{current, ipn.LegacyGlobalDaemonStateKey} {
		var prefs ipn.Prefs
		if json.Unmarshal(state[k], &prefs) != nil {
			continue
		}
		// LoggedOut is not checked: the SDK can persist it before control expires
		// the key, so it does not show that the node was revoked.
		if prefs.Persist != nil && !prefs.Persist.PrivateNodeKey.IsZero() {
			return machine, prefs.Persist
		}
	}
	return machine, nil
}

func (p *profile) removeAccount() error {
	return p.root.RemoveAll(accountName)
}

func (p *profile) close() {
	_ = p.lock.Close()
	_ = p.root.Close()
}

func (i installation) removeAccount() error {
	p, err := i.open(context.Background(), false, "")
	if errors.Is(err, fs.ErrNotExist) {
		return nil
	}
	if err != nil {
		return err
	}
	defer p.close()
	return p.removeAccount()
}
