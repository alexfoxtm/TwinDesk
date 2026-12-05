// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Terminal, this Mac -> the other computer (a PC, a Mac or Linux): send this Mac's key with
// `ssh.key`; when the other side answers `ssh.info {enabled}`, write a pinned `Host alexfoxtm-twindesk`
// entry into ~/.ssh/config so `ssh alexfoxtm-twindesk` works with no password and no "trust this host?"
// Upstream's `Host twindesk` block and macshare_* key files are left in place.
// Multi-device writes `Host alexfoxtm-twindesk-<name>` and `alexfoxtm_twindesk_known_hosts-<that name>`.
// The selected device is also `Host alexfoxtm-twindesk`. That default is not upstream's `Host twindesk`.
// question.
//
// Events: 'change' — this.view changed.
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile, execFileSync } = require('child_process');
const { EventEmitter } = require('events');
const P = require('../shared/protocol.js');
const SshConfig = require('../shared/sshconfig.js');

const SSH_DIR = path.join(os.homedir(), '.ssh');
const SSH_SCOPE = 'fork';
const KEY = path.join(SSH_DIR, 'alexfoxtm_twindesk_ed25519');
const KNOWN = path.join(SSH_DIR, 'alexfoxtm_twindesk_known_hosts');
const safe = (s) => /^[A-Za-z0-9._@ -]{1,100}$/.test(s);

// Last SshClient to write each fork host block and pin. Two mesh devices can share a name, and
// then aliasFor gives them one alias and one pin path. Removal is allowed for the writer, so the
// other device's disconnect leaves that block and pin in place.
const installedBy = new Map();
const claim = (key, owner) => { if (key) installedBy.set(key, owner); };
const mayRemove = (key, owner) => {
  const who = installedBy.get(key);
  return who == null || who === owner;
};
const release = (key, owner) => { if (installedBy.get(key) === owner) installedBy.delete(key); };

class SshClient extends EventEmitter {
  // mesh (Multi-device, one per device): { alias (its `Host alexfoxtm-twindesk-<name>`, or the
  // upstream `twindesk-<name>` this method remaps), enabled() (its pair's switch, shared/consent.js),
  // isDefault() (it's the selected device: `ssh alexfoxtm-twindesk` is it too) }
  constructor(server, getSettings, mesh = null) {
    super();
    this.server = server;
    this.getSettings = getSettings;
    this.alias = (mesh && mesh.alias) || SshConfig.ALIAS;
    this.enabledFn = mesh && mesh.enabled;
    this.isDefault = mesh && mesh.isDefault;
    this.known = KNOWN;
    this.host = null; // the entry written last (takeDefault)
    this.hostKeys = null;
    this._syncKnownPath();
    this.status = { ready: false, why: null, user: null };
    server.on('client', () => this._offer());
    // Through Bluetooth the session's address is the pipe's own end (127.0.0.1: ssh would reach
    // this Mac): not ready there; on Wi-Fi again, asked again for the new address.
    server.on('transport', () => this._offer());
    // The mesh route emits 'closed' when this device disconnects (shared/hub-route.js). Without
    // this, a ready unit keeps its fork block and pin after the peer is gone.
    // Direct mode installs the replacement connection before the old socket finishes closing
    // (server.js authenticate). peer.js forwards that authenticated close; it is ignored when
    // it is not the connection that installed the SSH state.
    server.on('closed', (ctx) => this._onClosed(ctx));
    server.on(`t:${P.T.SSH_INFO}`, (m, ctx) => this._onInfo(m, ctx));
  }

  get enabled() {
    return this.enabledFn ? !!this.enabledFn() : !!this.getSettings().terminal.connectPc;
  }

  // Host name this unit may write. Direct mode's `twindesk` and a mesh `twindesk-<name>` become
  // `alexfoxtm-twindesk` and `alexfoxtm-twindesk-<name>`. An alias that is already a fork name stays.
  // The bare upstream name is never returned: setHost would treat it as upstream's block.
  _configAlias() {
    const forkDefault = SshConfig.alias(SSH_SCOPE);
    const raw = this.alias || SshConfig.ALIAS;
    if (raw === SshConfig.ALIAS || raw === forkDefault) return forkDefault;
    if (raw.startsWith(`${forkDefault}-`)) return raw;
    if (raw.startsWith(`${SshConfig.ALIAS}-`)) return forkDefault + raw.slice(SshConfig.ALIAS.length);
    return `${forkDefault}-${raw}`;
  }

  _syncKnownPath() {
    const name = this._configAlias();
    this.known = name === SshConfig.alias(SSH_SCOPE)
      ? KNOWN
      : path.join(SSH_DIR, `alexfoxtm_twindesk_known_hosts-${name}`);
  }

  // macshare_* files belong to upstream TwinDesk. Rename and clear must not delete one, including
  // when an older build stored this device's keys under that name. Windows and Linux terminal.js
  // still use their own known_hosts files; this Mac build only removes alexfoxtm_twindesk_known_hosts*.
  _removeKnown(file) {
    if (!file) return;
    const base = path.basename(file);
    if (base.startsWith('macshare')) return;
    if (!base.startsWith('alexfoxtm_twindesk_known_hosts')) return;
    if (path.resolve(path.dirname(file)) !== path.resolve(SSH_DIR)) return;
    const key = `pin:${path.resolve(file)}`;
    if (!mayRemove(key, this)) return;
    try { fs.rmSync(file, { force: true }); }
    catch { return; }
    release(key, this);
  }

  _writeKnown(text) {
    fs.mkdirSync(SSH_DIR, { recursive: true, mode: 0o700 });
    const body = text.endsWith('\n') ? text : `${text}\n`;
    fs.writeFileSync(this.known, body, { mode: 0o600 });
    claim(`pin:${path.resolve(this.known)}`, this);
  }

  // Every Host block this Mac writes. Routes that pass a host or a clear:
  //   _writeSsh, rename, takeDefault (the default alias only), _clearHostBlocks,
  //   and mac/mesh/services.js when the selection has no terminal unit (scope 'fork').
  // An unscoped call edits upstream TwinDesk's `Host twindesk`. Windows and Linux terminal.js
  // still make that call. This file is the fork build (SSH_SCOPE) and must not: `ssh alexfoxtm-twindesk`
  // is the selected device, and a per-device alias stays under that prefix.
  _setHost(host) {
    this.host = host;
    const deviceAlias = this._configAlias();
    const forkDefault = SshConfig.alias(SSH_SCOPE);
    const entry = host ? { ...host, knownHostsFile: this.known } : null;
    this._writeAlias(entry, deviceAlias, deviceAlias);
    if (deviceAlias !== forkDefault && this._ownsForkBlock()) this._writeAlias(entry, SSH_SCOPE, forkDefault);
  }

  // scopeName is what setHost already accepts ('fork', or a per-device alias). keyName is the
  // alias the block is for, so a shared name has one owner.
  _writeAlias(entry, scopeName, keyName) {
    const key = `host:${keyName}`;
    if (!entry && !mayRemove(key, this)) return;
    SshConfig.setHost(entry, scopeName);
    if (entry) claim(key, this);
    else release(key, this);
  }

  // The connection object that last installed this unit's SSH state. A later close for an
  // earlier object is the socket the replacement already took over.
  _noteInstalled(ctx) {
    if (!ctx || typeof ctx !== 'object') return;
    if (!this._sessionCtxs) this._sessionCtxs = new WeakSet();
    this._sessionCtxs.add(ctx);
    this._installedCtx = ctx;
  }

  _staleClose(ctx) {
    if (!ctx || typeof ctx !== 'object') return false;
    const current = this.server && this.server.current;
    if (current && current !== ctx) return true;
    return !!(this._installedCtx && ctx !== this._installedCtx && this._sessionCtxs && this._sessionCtxs.has(ctx));
  }

  // Multi-device: its nickname changed (shared/term-names.js): `ssh alexfoxtm-twindesk-<new>` instead, the old entry gone.
  rename(alias) {
    if (!alias || alias === this.alias || this.alias === SshConfig.ALIAS) return;
    const previous = this._configAlias();
    const oldKnown = this.known;
    const previousKey = `host:${previous}`;
    if (mayRemove(previousKey, this)) {
      try { SshConfig.setHost(null, previous); } catch { /* config not writable */ }
      release(previousKey, this);
    }
    this.alias = alias;
    this._syncKnownPath();
    const dropOld = () => {
      if (path.resolve(oldKnown) !== path.resolve(this.known)) this._removeKnown(oldKnown);
    };
    if (!this.status.ready || !this.host || !this.hostKeys) return dropOld();
    try {
      this._writeKnown(this._knownText(this.hostKeys));
      this._setHost({ ...this.host, knownHostsFile: this.known });
      dropOld();
    } catch { /* config not writable */ }
  }

  // Multi-device: this device was just selected; `ssh alexfoxtm-twindesk` is it now
  // (or nothing, while it isn't ready). Does not remove this device's own alias.
  // The default write does not depend on isDefault(): the caller is making this unit the default,
  // and a stale flag would otherwise leave `ssh alexfoxtm-twindesk` on the previous computer.
  // If this unit is ready but its pin file or host block cannot be written, the fork default is
  // removed so `ssh alexfoxtm-twindesk` does not keep reaching the previous computer.
  takeDefault() {
    const forkDefault = SshConfig.alias(SSH_SCOPE);
    const defaultKey = `host:${forkDefault}`;
    // A failed pin write clears ready. The peer is still connected and authorized, and this
    // unit still has the host it learned, so selecting it again retries that local install.
    const retry = !!(this._retryInstall && this.host && this.server && this.server.current);
    if (!(this.status.ready && this.host) && !retry) {
      this._retryInstall = false;
      try { SshConfig.setHost(null, SSH_SCOPE); } catch { /* config not writable */ }
      release(defaultKey, this);
      return;
    }
    try {
      if (this.hostKeys) this._writeKnown(this._knownText(this.hostKeys, true));
      const entry = { ...this.host, knownHostsFile: this.known };
      this._setHost(entry);
      if (this._configAlias() !== forkDefault) {
        SshConfig.setHost(entry, SSH_SCOPE);
        claim(defaultKey, this);
      }
      this._retryInstall = false;
      if (!this.status.ready) {
        this.status = { ready: true, why: null, user: this.status.user };
        this.emit('change');
      }
    } catch (e) {
      try { SshConfig.setHost(null, SSH_SCOPE); }
      catch (clearErr) { console.error(`[ssh] could not clear ${forkDefault}: ${clearErr.message}`); }
      release(defaultKey, this);
      console.error(`[ssh] could not install ${forkDefault} for ${this._configAlias()}: ${e.message}`);
      this._retryInstall = !!(this.host && this.server && this.server.current);
      this.status = { ready: false, why: e.message, user: this.status.user };
      this.emit('change');
    }
  }

  _pub() {
    if (!fs.existsSync(KEY)) {
      fs.mkdirSync(SSH_DIR, { recursive: true, mode: 0o700 });
      execFileSync('/usr/bin/ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-C', `alexfoxtm-twindesk@${os.hostname().replace(/\.local$/, '')}`, '-f', KEY]);
    }
    return fs.readFileSync(`${KEY}.pub`, 'utf8').trim();
  }

  _offer() {
    // A new address is on its way. The previous local failure belongs to the answer we had.
    this._retryInstall = false;
    if (!this.enabled || !this.server.current) return;
    try {
      this.server.sendToClient({ t: P.T.SSH_KEY, pub: this._pub() });
      this.status = { ready: false, why: 'waiting', user: null };
    } catch (e) {
      this.status = { ready: false, why: `key: ${e.message}`, user: null };
    }
    this.emit('change');
  }

  _onInfo(m, ctx) {
    if (!this.enabled) return;
    if (!m.enabled) {
      // The peer refused the shell. Drop this unit's fork block and pin. The fork default
      // goes only when this unit is the selected one (see _ownsForkBlock).
      this._clearUnitFork();
      this.status = { ready: false, why: m.why || 'not_allowed', user: null };
      return this.emit('change');
    }
    if (ctx.transport === 'ble') {
      this._clearHostBlocks();
      this.status = { ready: false, why: 'bluetooth', user: null };
      return this.emit('change');
    }
    const user = String(m.user || '');
    const port = Number(m.port) || 22;
    const keys = (Array.isArray(m.hostKeys) ? m.hostKeys : []).map(String).filter((k) => /^[a-z0-9-]+ [A-Za-z0-9+/=]+$/.test(k));
    if (!safe(user) || !keys.length) {
      this.status = { ready: false, why: 'bad answer from the other computer', user: null };
      return this.emit('change');
    }
    try {
      this._writeSsh(ctx, user, port, keys);
    } catch (e) {
      console.error(`[ssh] could not write ${this._configAlias()}: ${e.message}`);
      this.status = { ready: false, why: e.message, user: null };
      return this.emit('change');
    }
    this._retryInstall = false;
    this._noteInstalled(ctx);
    this.status = { ready: true, why: null, user };
    this.emit('change');
  }

  // The selected device, or the only direct client, also owns Host alexfoxtm-twindesk.
  // Another mesh device must not replace that one block.
  _ownsForkBlock() {
    return typeof this.isDefault !== 'function' || this.isDefault();
  }

  _aliasLabel(name) {
    try {
      if (typeof SshConfig.alias === 'function') return SshConfig.alias(name);
    } catch { /* a name the shared helper does not accept yet */ }
    return name === SSH_SCOPE ? 'alexfoxtm-twindesk' : String(name);
  }

  // knownHosts(keys, names). A name missing from the rendered text is pinned here.
  _knownLines(keys, names) {
    let text = '';
    try {
      const rendered = SshConfig.knownHosts(keys, names);
      if (typeof rendered === 'string') text = rendered;
    } catch { /* pinned below */ }
    if (text && !text.endsWith('\n')) text += '\n';
    const extra = [];
    for (const name of names) {
      const label = this._aliasLabel(name);
      if (text.includes(`${label} `) || extra.some((l) => l.startsWith(`${label} `))) continue;
      for (const k of keys) extra.push(`${label} ${k}`);
    }
    return text + (extra.length ? `${extra.join('\n')}\n` : '');
  }

  // Direct mode pins `alexfoxtm-twindesk` only. A mesh device pins its own alias, and the
  // fork default too while that device is the selected one (or takeDefault just made it so).
  _knownText(keys, asDefault = this._ownsForkBlock()) {
    const deviceAlias = this._configAlias();
    if (deviceAlias === SshConfig.alias(SSH_SCOPE)) return SshConfig.knownHosts(keys, SSH_SCOPE);
    const names = [deviceAlias];
    if (asDefault) names.push(SSH_SCOPE);
    return this._knownLines(keys, names);
  }

  _writeSsh(ctx, user, port, keys) {
    this.hostKeys = keys;
    this._syncKnownPath();
    this._writeKnown(this._knownText(keys));
    this._setHost({ address: ctx.address, port, user, identityFile: KEY, knownHostsFile: this.known });
  }

  _clearHostBlocks() {
    const cleared = null;
    try { this._setHost(cleared); } catch { /* config not writable */ }
  }

  // This unit's fork host block and pin file. The fork default is included only while
  // _ownsForkBlock() is true, so another device's `ssh alexfoxtm-twindesk` stays.
  _clearUnitFork() {
    this._clearHostBlocks();
    this._removeKnown(this.known);
    this.hostKeys = null;
  }

  _onClosed(ctx) {
    if (this._staleClose(ctx)) return;
    this._clearUnitFork();
    this._installedCtx = null;
    this._retryInstall = false;
    this.status = { ready: false, why: null, user: null };
    this.emit('change');
  }

  _clearSsh() {
    this._clearHostBlocks();
    this._removeKnown(this.known);
  }

  // After the "Open shells there" switch changed.
  applySettings() {
    if (this.enabled) return this._offer();
    if (this.server.current) this.server.sendToClient({ t: P.T.SSH_FORGET });
    this._clearSsh();
    this.status = { ready: false, why: null, user: null };
    this.emit('change');
  }

  openShell() {
    if (!this.status.ready) return;
    const name = this._configAlias();
    execFile('/usr/bin/osascript', ['-e', `tell application "Terminal" to do script "ssh ${name}"`, '-e', 'tell application "Terminal" to activate'], () => {});
  }

  get view() {
    const forkAlias = SshConfig.alias(SSH_SCOPE);
    return { ...this.status, alias: this._configAlias(), upstreamAlias: SshConfig.ALIAS, forkAlias };
  }
}

module.exports = { SshClient };
