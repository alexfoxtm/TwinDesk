// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Terminal, this Mac -> the other computer (a PC, a Mac or Linux): send this Mac's key with
// `ssh.key`; when the other side answers `ssh.info {enabled}`, write a pinned `Host alexfoxtm-twindesk`
// entry into ~/.ssh/config so `ssh alexfoxtm-twindesk` works with no password and no "trust this host?"
// Upstream's `Host twindesk` block and macshare_* key files are left in place.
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

class SshClient extends EventEmitter {
  // mesh (Multi-device, one per device): { alias (its `Host twindesk-<name>`), enabled() (its pair's
  // switch, shared/consent.js), isDefault() (it's the selected device: `ssh twindesk` is it too) }
  constructor(server, getSettings, mesh = null) {
    super();
    this.server = server;
    this.getSettings = getSettings;
    this.alias = (mesh && mesh.alias) || SshConfig.ALIAS;
    this.enabledFn = mesh && mesh.enabled;
    this.isDefault = mesh && mesh.isDefault;
    this.known = this.alias === SshConfig.ALIAS ? KNOWN : path.join(SSH_DIR, `macshare_known_hosts-${this.alias}`);
    this.host = null; // the entry written last (takeDefault)
    this.status = { ready: false, why: null, user: null };
    server.on('client', () => this._offer());
    // Through Bluetooth the session's address is the pipe's own end (127.0.0.1: ssh would reach
    // this Mac): not ready there; on Wi-Fi again, asked again for the new address.
    server.on('transport', () => this._offer());
    server.on(`t:${P.T.SSH_INFO}`, (m, ctx) => this._onInfo(m, ctx));
  }

  get enabled() {
    return this.enabledFn ? !!this.enabledFn() : !!this.getSettings().terminal.connectPc;
  }

  _setHost(host) {
    this.host = host;
    SshConfig.setHost(host, this.alias);
    if (this.alias !== SshConfig.ALIAS && this.isDefault && this.isDefault()) SshConfig.setHost(host); // `ssh twindesk` too
  }

  // Multi-device: its nickname changed (shared/term-names.js): `ssh twindesk-<new>` instead, the old entry gone.
  rename(alias) {
    if (!alias || alias === this.alias || this.alias === SshConfig.ALIAS) return;
    try { SshConfig.setHost(null, this.alias); } catch { /* config not writable */ }
    const old = this.known;
    this.alias = alias;
    this.known = path.join(SSH_DIR, `macshare_known_hosts-${alias}`);
    try { fs.rmSync(old, { force: true }); } catch { /* gone */ }
    if (!this.status.ready || !this.host || !this.hostKeys) return;
    try {
      fs.writeFileSync(this.known, SshConfig.knownHosts(this.hostKeys, [...new Set([this.alias, SshConfig.ALIAS])]), { mode: 0o600 });
      this._setHost({ ...this.host, knownHostsFile: this.known });
    } catch { /* config not writable */ }
  }

  // Multi-device: this device was just selected; `ssh twindesk` is it now (or nothing, while it isn't ready).
  takeDefault() {
    try { SshConfig.setHost(this.status.ready ? this.host : null); } catch { /* config not writable */ }
  }

  _pub() {
    if (!fs.existsSync(KEY)) {
      fs.mkdirSync(SSH_DIR, { recursive: true, mode: 0o700 });
      execFileSync('/usr/bin/ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-C', `alexfoxtm-twindesk@${os.hostname().replace(/\.local$/, '')}`, '-f', KEY]);
    }
    return fs.readFileSync(`${KEY}.pub`, 'utf8').trim();
  }

  _offer() {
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
    this._writeSsh(ctx, user, port, keys);
    this.status = { ready: true, why: null, user };
    this.emit('change');
  }

  _forkAlias() {
    try {
      return typeof SshConfig.alias === 'function' ? SshConfig.alias(SSH_SCOPE) : 'alexfoxtm-twindesk';
    } catch {
      return 'alexfoxtm-twindesk';
    }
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

  _writeSsh(ctx, user, port, keys) {
    const names = [this.alias];
    if (this.alias !== SshConfig.ALIAS) names.push(SshConfig.ALIAS);
    const fork = this._ownsForkBlock();
    if (fork && this.known === KNOWN) names.push(SSH_SCOPE);
    fs.writeFileSync(this.known, this._knownLines(keys, names), { mode: 0o600 });
    const host = { address: ctx.address, port, user, identityFile: KEY, knownHostsFile: this.known };
    this._setHost(host);
    if (!fork) return;
    if (this.known !== KNOWN) {
      let prev = '';
      try { prev = fs.readFileSync(KNOWN, 'utf8'); } catch { /* none yet */ }
      const label = this._aliasLabel(SSH_SCOPE);
      const kept = prev.split('\n').filter((l) => l && !l.startsWith(`${label} `)).join('\n');
      const body = `${kept ? kept.replace(/\n*$/, '\n') : ''}${this._knownLines(keys, [SSH_SCOPE])}`;
      fs.writeFileSync(KNOWN, body.endsWith('\n') ? body : `${body}\n`, { mode: 0o600 });
    }
    SshConfig.setHost({ address: ctx.address, port, user, identityFile: KEY, knownHostsFile: KNOWN }, SSH_SCOPE);
  }

  _clearHostBlocks() {
    try { this._setHost(null); } catch { /* config not writable */ }
    if (this._ownsForkBlock()) {
      try { SshConfig.setHost(null, SSH_SCOPE); } catch { /* config not writable */ }
    }
  }

  _clearSsh() {
    this._clearHostBlocks();
    try { fs.rmSync(this.known, { force: true }); } catch { /* already gone */ }
    if (this._ownsForkBlock() && this.known !== KNOWN) {
      try { fs.rmSync(KNOWN, { force: true }); } catch { /* already gone */ }
    }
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
    const name = this.alias !== SshConfig.ALIAS ? this.alias : this._forkAlias();
    execFile('/usr/bin/osascript', ['-e', `tell application "Terminal" to do script "ssh ${name}"`, '-e', 'tell application "Terminal" to activate'], () => {});
  }

  get view() {
    const forkAlias = this._forkAlias();
    const alias = this.alias !== SshConfig.ALIAS ? this.alias : forkAlias;
    return { ...this.status, alias, upstreamAlias: SshConfig.ALIAS, forkAlias };
  }
}

module.exports = { SshClient };
