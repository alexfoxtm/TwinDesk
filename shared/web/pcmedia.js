// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// What plays on this computer, for TwinDesk Web's Now playing (shared/web/webhub.js opts.media) and
// its lock-screen controls: read every few seconds while a web device is open (active(true)), and
// Play, Pause, Next and Previous sent as the media keys (any player takes them).
//   macOS: any app macOS shows in its own Now Playing (a browser's YouTube too), with the artwork:
//   mac-helper's libtwindesk-nowplaying.dylib loaded into /usr/bin/perl (MediaRemote answers only
//   Apple's own processes), which streams each change and takes the controls. Without it: Music
//   and Spotify through AppleScript (only when they're running; nothing is launched).
// new PcMedia({key(code)}) — key presses one media key (MediaPlayPause, MediaTrackNext, …).
// state() → {title, artist, album, playing, app} or {}; art() → a data: URL or ''; do(cmd); active(on).
// Events: 'change'.
'use strict';

const fs = require('fs');
const path = require('path');
const { execFile, spawn } = require('child_process');
const { EventEmitter } = require('events');

const NOWPLAYING = path.join(__dirname, '..', '..', 'mac-helper', '.build', 'release', 'libtwindesk-nowplaying.dylib');
const PERL_LOAD = 'require DynaLoader; DynaLoader::dl_load_file($ARGV[0], 0) or die DynaLoader::dl_error(); sleep 1 while 1';

const POLL_MS = 3000;
const str = (v, n = 300) => (typeof v === 'string' ? v.slice(0, n) : '');

const MAC_SCRIPT = `
function run() {
  const se = Application('System Events');
  const out = [];
  for (const [name, id] of [['Music', 'com.apple.Music'], ['Spotify', 'com.spotify.client']]) {
    if (!se.processes.whose({ bundleIdentifier: id }).length) continue;
    try {
      const a = Application(id);
      const st = String(a.playerState());
      if (st === 'stopped') continue;
      const t = a.currentTrack;
      out.push({ app: name, title: String(t.name() || ''), artist: String(t.artist() || ''), album: String(t.album() || ''), playing: st === 'playing' });
    } catch (e) {}
  }
  out.sort((x, y) => Number(y.playing) - Number(x.playing));
  return JSON.stringify(out[0] || {});
}`;


function readMac() {
  return new Promise((resolve) => execFile('/usr/bin/osascript', ['-l', 'JavaScript', '-e', MAC_SCRIPT], { timeout: 4000 }, (err, out) => resolve(err ? '{}' : out)));
}

const KEYS = { toggle: 'MediaPlayPause', play: 'MediaPlayPause', pause: 'MediaPlayPause', next: 'MediaTrackNext', previous: 'MediaTrackPrevious' };

class PcMedia extends EventEmitter {
  constructor({ key, platform = process.platform } = {}) {
    super();
    this.key = key;
    this.read = platform === 'darwin' ? readMac : null;
    this.now = {};
    this.last = '{}';
    this.timer = null;
    this.busy = false;
    this.artUrl = '';
    this.proc = null; // macOS: the Now Playing stream (perl + the dylib), while active
    this.streamOk = platform === 'darwin' && fs.existsSync(NOWPLAYING) && fs.existsSync('/usr/bin/perl');
  }

  active(on) {
    this.wanted = !!on; // leave EventEmitter.on available
    if (this.streamOk) {
      this.watchMacPlayback(on);
      if (this.proc || !on) return;
    }
    if (!this.read || !!on === !!this.timer) return;
    if (!on) {
      clearInterval(this.timer);
      this.timer = null;
      return;
    }
    this.timer = setInterval(() => this.poll(), POLL_MS);
    this.timer.unref?.();
    this.poll();
  }

  // Call-time automation needs the macOS stream and explicit transport commands.
  watchMacPlayback(on) {
    if (on && this.streamOk && !this.proc) this._stream();
    if (!on && this.proc) {
      const p = this.proc;
      this.proc = null;
      try { p.kill(); } catch (_) {}
    }
    return !!this.proc;
  }

  guardPlayback(action, revision) {
    if (!this.proc?.stdin.writable || !['play', 'pause'].includes(action) || !Number.isSafeInteger(revision) || revision <= 0) return false;
    try {
      this.proc.stdin.write(`${action} ${revision}\n`);
      return true;
    } catch (_) {
      return false;
    }
  }

  // macOS's Now Playing, a JSON line on each change (mac-helper/Sources/twindesk-nowplaying).
  _stream() {
    let p;
    try { p = spawn('/usr/bin/perl', ['-e', PERL_LOAD, NOWPLAYING], { stdio: ['pipe', 'pipe', 'ignore'] }); } catch (_) { this.streamOk = false; return; }
    this.proc = p;
    let buf = '';
    let got = false;
    p.stdout.on('data', (d) => {
      buf += d;
      let i;
      while (this.proc === p && (i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i);
        buf = buf.slice(i + 1);
        let m = {};
        try { m = JSON.parse(line) || {}; } catch (_) { continue; }
        if (m.error) continue;
        if (m.guarded) {
          this.emit('guarded', m.guarded, m.accepted === true);
          continue;
        }
        got = true;
        this.emit('playback', m.playback || null);
        this._set(m);
      }
      if (buf.length > 1000000) buf = '';
    });
    p.stdin.on('error', () => {});
    const ended = () => {
      if (this.proc !== p) return; // stopped
      this.proc = null;
      this.emit('playback', null);
      if (!got) this.streamOk = false; // it never worked here: AppleScript from now on
      if (this.wanted) setTimeout(() => this.wanted && this.active(true), got ? 2000 : 0);
    };
    p.on('exit', ended);
    p.on('error', ended);
  }

  _set(m, art = m.art) {
    const next = m.title ? { title: str(m.title), artist: str(m.artist), album: str(m.album), app: str(m.app, 100), playing: m.playing !== false && m.playing !== 0 } : {};
    if (art === undefined) art = this.artUrl;
    if (!next.title || typeof art !== 'string' || !art.startsWith('data:image/') || art.length >= 400000) art = '';
    if (next.title && Number.isFinite(m.duration) && m.duration > 0 && m.duration <= Number.MAX_SAFE_INTEGER / 1000
        && Number.isFinite(m.position) && m.position >= 0) {
      next.duration = m.duration;
      next.position = Math.min(m.position, m.duration);
      if (Number.isFinite(m.rate) && m.rate > 0 && m.rate <= 16) next.rate = m.rate;
    }
    const k = JSON.stringify(next);
    // A seek back to the previous sample can repeat its exact JSON after the clock advanced.
    if (k === this.last && art === this.artUrl && next.position === this.state().position) return;
    this.last = k;
    this.now = next;
    this.sampledAt = performance.now();
    this.artUrl = art;
    this.emit('change');
  }

  art() {
    return this.artUrl;
  }

  async poll() {
    // Notification sounds can request a poll. AppleScript has no cover or timeline to restore.
    if (this.proc || this.busy || !this.read) return;
    this.busy = true;
    let m = {};
    try { m = JSON.parse(String(await this.read()).trim() || '{}') || {}; } catch (_) { m = {}; }
    this.busy = false;
    if (!this.proc) this._set(m, '');
  }

  state() {
    const s = this.now;
    if (!s.playing || s.position === undefined) return s;
    const elapsed = Math.max(0, performance.now() - this.sampledAt) / 1000;
    return { ...s, position: Math.min(s.duration, s.position + elapsed * (s.rate || 1)) };
  }

  do(cmd) {
    // Play while playing (or Pause while paused) would toggle it the wrong way: nothing to do.
    if (cmd === 'play' && this.now.playing === true) return;
    if (cmd === 'pause' && this.now.playing === false) return;
    if (this.proc) {
      try { this.proc.stdin.write(`${cmd}\n`); } catch (_) {}
      return;
    }
    if (KEYS[cmd]) this.key(KEYS[cmd]);
    setTimeout(() => this.poll(), 600);
  }
}

module.exports = { PcMedia };
