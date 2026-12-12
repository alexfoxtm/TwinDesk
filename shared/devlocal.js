// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// This computer's own controls, for the other device's Overview (shared/devctl.js): ring until
// stopped, lock, sleep, Bluetooth on or off, Do not disturb, the output volume. Each platform's
// way, with what it can't do left out of can() (an older system, a missing tool):
//   Windows: PowerShell (a looping alarm sound, LockWorkStation, SetSuspendState, the WinRT Radio
//     API, the toast setting Do not disturb uses, the Core Audio endpoint volume).
//   Mac: afplay, CGSession / pmset, blueutil when it's installed (Homebrew), osascript's volume.
//     Focus has no interface for apps: no Do not disturb.
//   Linux: paplay / canberra, loginctl, systemctl suspend, bluetoothctl, GNOME's show-banners,
//     wpctl or pactl.
// new DevLocal() → {can(), state() → Promise<{bluetooth?, dnd?, volume?, ringing}>, do(cmd) → Promise}
'use strict';

const { spawn, execFile } = require('child_process');
const fs = require('fs');
const path = require('path');

const run = (cmd, args, timeout = 8000) => new Promise((resolve) => {
  execFile(cmd, args, { timeout, windowsHide: true }, (err, out) => resolve({ ok: !err, out: String(out || '').trim(), err }));
});
const ps = (script, timeout) => run('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script], timeout);
const which = (name) => (process.env.PATH || '').split(path.delimiter).some((d) => { try { return fs.statSync(path.join(d, name)).isFile(); } catch (_) { return false; } });
const clamp01 = (v) => Math.max(0, Math.min(1, Number(v) || 0));

// Windows: the default output's volume through Core Audio (IAudioEndpointVolume), compiled once per call.
const WIN_VOL = `
Add-Type -TypeDefinition @'
using System; using System.Runtime.InteropServices;
[Guid("5CDF2C82-841E-4546-9722-0CF74078229A"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IAudioEndpointVolume { int f(); int g(); int h(); int i(); int SetMasterVolumeLevelScalar(float l, Guid c); int j(); int GetMasterVolumeLevelScalar(out float l); }
[Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IMMDevice { int Activate(ref Guid id, int ctx, IntPtr p, [MarshalAs(UnmanagedType.IUnknown)] out object o); }
[Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IMMDeviceEnumerator { int f(); int GetDefaultAudioEndpoint(int flow, int role, out IMMDevice d); }
[ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")] class MMDeviceEnumeratorCom {}
public static class TdVol {
  static IAudioEndpointVolume Ep() { var e = (IMMDeviceEnumerator)(new MMDeviceEnumeratorCom()); IMMDevice d; e.GetDefaultAudioEndpoint(0, 1, out d);
    var id = typeof(IAudioEndpointVolume).GUID; object o; d.Activate(ref id, 23, IntPtr.Zero, out o); return (IAudioEndpointVolume)o; }
  public static float Get() { float l; Ep().GetMasterVolumeLevelScalar(out l); return l; }
  public static void Set(float l) { Ep().SetMasterVolumeLevelScalar(l, Guid.Empty); }
}
'@`;
// Windows: the Bluetooth radio through WinRT (no administrator rights needed).
const WIN_BT = `
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$await = ([System.WindowsRuntimeSystemExtensions].GetMethods() | ? { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation\`1' })[0]
function Await($op, $t) { $task = $await.MakeGenericMethod($t).Invoke($null, @($op)); $task.Wait(-1) | Out-Null; $task.Result }
[Windows.Devices.Radios.Radio,Windows.System.Devices,ContentType=WindowsRuntime] | Out-Null
$radios = Await ([Windows.Devices.Radios.Radio]::GetRadiosAsync()) ([System.Collections.Generic.IReadOnlyList[Windows.Devices.Radios.Radio]])
$bt = $radios | ? { $_.Kind -eq 'Bluetooth' } | Select-Object -First 1`;
const WIN_DND_KEY = 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Notifications\\Settings';

// {battery, charging} for dev.state's laptop battery (Overview's hero), or {} when there's none.
function battery(level, charging) {
  const n = Math.round(Number(level));
  return Number.isFinite(n) && n >= 0 && n <= 100 ? { battery: n, charging: !!charging } : {};
}

// Only a successful pmset can identify a desktop (null). A failure can leave partial output.
// seen(out): the raw output of a successful read, for the low-battery sample (macPowerSample).
async function macBattery(seen) {
  const p = await run('pmset', ['-g', 'batt']);
  if (!p.ok) throw p.err;
  if (seen) seen(p.out);
  const m = /InternalBattery[^\n]*?(\d+)%;\s*([a-z ]+)/i.exec(p.out);
  return m ? battery(Number(m[1]), !/discharging/i.test(m[2]) && /AC Power/.test(p.out)) : null;
}

// The strict sample the low laptop battery alert uses (shared/laptop-power.js): exactly one
// InternalBattery record and one known source header, with a recognised, consistent state. A UPS, a
// peripheral whose name contains InternalBattery, a partial read, an explicit `present: false` or a
// contradiction is null. startedAt is when the read began; atMs is the sample time the phone checks
// (the caller passes the start, the conservative wire time, so a late callback cannot look fresh).
const POWER_STATES = ['charging', 'discharging', 'charged', 'not charging', 'ac attached', 'finishing charge'];

function macPowerSample(out, startedAt, atMs) {
  const text = String(out || '');
  const src = [...text.matchAll(/Now drawing from '([^']+)'/g)];
  if (src.length !== 1) return null; // no source, or conflicting headers
  const lines = text.split(/\r?\n/).filter((l) => /InternalBattery/i.test(l));
  if (lines.length !== 1) return null; // no battery, or more than one: ambiguous
  const line = lines[0];
  // Exactly one internal record: the name may carry pmset's `(id=N)`, never another device's suffix
  // (a peripheral named InternalBattery-0-Peripheral is not the computer's battery).
  const rec = /^\s*-InternalBattery-\d+(?:\s+\(id=\d+\))?\s+(\d{1,3})%;\s*([^;]*)(?:;|$)/.exec(line);
  if (!rec) return null;
  if (/\bpresent:\s*false\b/i.test(line)) return null; // explicitly absent
  // One percentage, once: a malformed fraction followed by another level cannot splice them.
  if ((line.match(/\d+(?:\.\d+)?%/g) || []).length !== 1) return null;
  const level = Number(rec[1]);
  if (!Number.isInteger(level) || level < 0 || level > 100) return null;
  // One complete state, then any further state words must agree with it. A prefix ('charging?',
  // 'discharging unknown') is not a state.
  const state = rec[2].trim().toLowerCase();
  if (!POWER_STATES.includes(state)) return null;
  const states = [state];
  for (const seg of line.slice(rec.index + rec[0].length).split(';')) {
    const t = seg.trim().toLowerCase();
    if (!t) continue;
    const word = POWER_STATES.find((w) => t === w);
    if (word) { states.push(word); continue; }
    const prefixed = POWER_STATES.find((w) => t.startsWith(w));
    if (prefixed) return null; // a suffixed state is ambiguous
  }
  const charging = states.some((w) => w === 'charging' || w === 'finishing charge');
  const discharging = states.includes('discharging');
  if (charging && discharging) return null;
  if (states.includes('charged') && (charging || discharging)) return null;
  const source = src[0][1];
  if (/^AC Power$/i.test(source)) {
    if (discharging) return null;
    return { level, source: 'ac', charging, discharging: false, startedAt, atMs };
  }
  if (!/^Battery Power$/i.test(source)) return null;
  if (charging || !discharging) return null;
  return { level, source: 'battery', charging: false, discharging: true, startedAt, atMs };
}

// A successful read on AC with no internal battery at all: a desktop, never probed again. A
// Battery Power header alone is not a desktop (a laptop's battery line may just be unreadable).
function macNoBattery(out) {
  const text = String(out || '');
  const src = [...text.matchAll(/Now drawing from '([^']+)'/g)];
  return src.length === 1 && /^AC Power$/i.test(src[0][1]) && !/InternalBattery/i.test(text);
}

// Linux: the kernel's power_supply files (no process): the first battery's capacity and status.
function linuxBattery(root = '/sys/class/power_supply') {
  try {
    for (const d of fs.readdirSync(root)) {
      const at = (f) => { try { return fs.readFileSync(path.join(root, d, f), 'utf8').trim(); } catch { return ''; } };
      if (at('type') !== 'Battery' || at('scope') === 'Device') continue; // a mouse's or a headset's battery isn't the computer's
      const cap = at('capacity');
      if (cap === '') continue;
      return battery(cap, /^(Charging|Full)$/.test(at('status')));
    }
  } catch {}
  return {};
}

// How often the mesh manager's battery line is read again: Linux reads files; a process elsewhere.
const BATT_MS = { linux: 60 * 1000, darwin: 2 * 60 * 1000, win32: 5 * 60 * 1000 };
// The controls tick bounds a battery-only read; the wire accepts a sample no older than 75 s
// (shared/laptop-power.js), so a sample that would expire before the next tick is refreshed now.
const POWER_TICK_MS = 60 * 1000;
const POWER_FRESH_MS = 75 * 1000;

// A watch owner is a phone's primary socket: it counts until that socket starts closing. A
// synthetic owner without a state (a test) counts as live.
function ownerLive(o) {
  const st = o && o.readyState;
  return st === undefined || st === (o.OPEN ?? 1);
}

class DevLocal {
  constructor({ macLock } = {}) {
    this.os = process.platform;
    this.macLock = macLock;
    this.ringer = null; // the ringing process
    this.macBatteryRead = 0;
    this.macBatteryConfirmed = 0;
    // The low laptop battery sample (shared/laptop-power.js): the last strict reading, the owners
    // watching it, and the minute that bounds a battery-only read. powerGen rises at every read
    // start; only the newest started read may install a sample (powerApplied is the last one that
    // did). That orders reads by start, independent of wall time and of completion order.
    this.powerSample = null; // never `power`: that is the mesh manager's power(act) method
    this.powerAt = 0;
    this.powerGen = 0;
    this.powerApplied = 0;
    this.powerWatch = new Map(); // owner -> {since, gen}: when its watch began, and the read floor
    this.caps = this._caps();
  }

  _caps() {
    if (this.os === 'win32') return { ring: true, lock: true, sleep: true, bluetooth: true, dnd: true, volume: true };
    if (this.os === 'darwin') return { ring: true, lock: true, sleep: true, bluetooth: which('blueutil') || fs.existsSync('/opt/homebrew/bin/blueutil') || fs.existsSync('/usr/local/bin/blueutil'), dnd: false, volume: true };
    const gnome = /GNOME|Unity|Pantheon|Budgie/i.test(process.env.XDG_CURRENT_DESKTOP || '') && which('gsettings');
    return {
      ring: which('paplay') || which('pw-play') || which('canberra-gtk-play'),
      lock: which('loginctl'), sleep: which('systemctl'), bluetooth: which('bluetoothctl'),
      dnd: !!gnome, volume: which('wpctl') || which('pactl'),
    };
  }

  can() {
    return { ...this.caps };
  }

  // The battery line on phones' Overview › Computers (shared/mesh-view.js): the last level known, read again in the
  // background at most every BATT_MS (Linux reads the kernel's files; the Mac runs pmset; Windows one
  // PowerShell). A computer that has no battery the first time is never asked again. state() keeps it
  // current too, while Overview is open.
  batteryNow() {
    const now = Date.now();
    // A confirmed desktop (strict verdict, whichever caller proved it) is never asked again.
    if (this.battNone || (this.os === 'darwin' && this.hasBattery === false) || this.battBusy || now - (this.battAt || 0) < (BATT_MS[this.os] || BATT_MS.linux)) return this.batt || {};
    this.battAt = now;
    if (this.os === 'linux') { const b = linuxBattery(); this._battSeen(b, Object.keys(b).length === 0); return this.batt || {}; }
    this.battBusy = true;
    const darwin = this.os === 'darwin';
    const read = darwin ? ++this.macBatteryRead : null;
    const gen = darwin ? this._beginPower() : 0;
    this._readBattery(gen).then((b) => {
      // On the Mac only a confirmed desktop latches the roster; another platform keeps its old rule.
      if (read === null || this._acceptMacBattery(read)) this._battSeen(b, !darwin || this.hasBattery === false);
    }, () => {
      // A failed pmset tells us nothing for the display. Keep the last sample until the next
      // scheduled read, but retire the in-flight low-battery read.
      if (darwin) this._endPower(gen, '', 0, false);
      else this._battSeen({});
    }).finally(() => { this.battBusy = false; });
    return this.batt || {};
  }

  // Overview and the roster share a cache. Order pmset calls by start, but only a
  // successful read can supersede one still in flight.
  _acceptMacBattery(read) {
    if (read < this.macBatteryConfirmed) return false;
    this.macBatteryConfirmed = read;
    return true;
  }

  // none: the read proved there is no battery at all. An inconclusive read keeps the last display
  // value and does not latch a desktop (a later Overview read may still find the battery).
  _battSeen(b, none = false) {
    const has = b && Number.isInteger(b.battery);
    if (!has && this.batt === undefined && none) this.battNone = true;
    this.batt = has ? { battery: b.battery, charging: !!b.charging } : {};
  }

  async _readBattery(gen) {
    if (this.os === 'darwin') {
      const started = Date.now();
      return macBattery((out) => this._endPower(gen, out, started, true));
    }
    if (this.os === 'win32') {
      const r = await ps('$b = Get-CimInstance Win32_Battery -ErrorAction SilentlyContinue | Select-Object -First 1; if ($b) { "$([int]$b.EstimatedChargeRemaining) $([int]$b.BatteryStatus)" }', 15000);
      const m = /^(\d+) (\d+)/.exec((r.ok && r.out) || '');
      return m ? battery(Number(m[1]), [2, 3, 6, 7, 8, 9].includes(Number(m[2]))) : {};
    }
    return linuxBattery();
  }

  // The low laptop battery watch (shared/laptop-power.js): one owner per route. Its read floor is
  // the generation current when it began, so a read already in flight for an earlier watch cannot
  // supply this one, even in the same millisecond. With no watch, the minute tick starts no
  // battery-only read.
  watchPower(owner, on, since) {
    if (on) this.powerWatch.set(owner, { since: Number.isFinite(since) ? since : Date.now(), gen: this.powerGen });
    else {
      this.powerWatch.delete(owner);
      // The last live watch is gone: no in-flight read should repopulate its sample.
      if (!this._liveWatches().length) this.powerChanged();
    }
  }

  // The watches whose owner socket is still live: a closing route holds no lease.
  _liveWatches() {
    const out = [];
    for (const [owner, w] of this.powerWatch) if (ownerLive(owner)) out.push(w);
    return out;
  }

  // Whether a ping may advertise laptopPowerV: a Mac whose internal battery is known. A confirmed
  // desktop (or another OS) never advertises, and is never probed again. The display roster's
  // latch is not consulted: only the strict hardware verdict from a successful read.
  powerSupported() {
    if (this.os !== 'darwin') return false;
    if (this.hasBattery === false) return false;
    return this.hasBattery === true || !!this.powerSample;
  }

  // A synchronous copy of the last strict sample, never restamped. A caller checks its age. A read
  // is in flight, or one began before this recipient's watch, makes it ineligible: an uncertain
  // sample is left out rather than risk a superseded low. Eligibility is per recipient (the
  // watching socket), so one phone's new watch cannot suppress another's readable sample.
  batterySnapshot(owner) {
    if (!this.powerSample) return null;
    if (this.powerGen > this.powerApplied) return null;
    if (owner !== undefined && owner !== null) {
      const w = this.powerWatch.get(owner);
      if (w && (this.powerSample.gen <= w.gen || !ownerLive(owner))) return null;
      return { ...this.powerSample };
    }
    for (const w of this.powerWatch.values()) if (this.powerSample.gen <= w.gen) return null;
    return { ...this.powerSample };
  }

  // The next read's generation. Every read that can feed the sample takes one at its start.
  _beginPower() {
    return ++this.powerGen;
  }

  // Complete one read. Only the newest started read may change the sample or the hardware
  // verdict, so a late callback never overwrites a newer failure, sleep or replacement. A
  // successful pmset is the minute's read; a failure tells us nothing about the hardware.
  _endPower(gen, out, started, ok) {
    if (gen !== this.powerGen) return; // a newer read started
    this.powerApplied = gen;
    if (!ok) { this.powerSample = null; return; }
    this.powerAt = Date.now();
    const sample = macPowerSample(out, started, started); // the start is the conservative wire time
    if (sample) {
      sample.gen = gen;
      this.hasBattery = true;
      this.powerSample = sample;
      return;
    }
    this.powerSample = null;
    if (macNoBattery(out)) this.hasBattery = false;
    // Else inconclusive: hardware stays unknown (or as known), so it can be read again.
  }

  // AC plugged or unplugged, or the Mac slept: a sample taken before is not trustworthy, and a
  // read in flight is retired. The watch itself is consent and stays until its route goes.
  powerChanged() {
    this.powerSample = null;
    this.powerGen++;
    this.powerApplied = this.powerGen;
  }

  // The existing DevCtl minute tick (shared/devctl.js): while watched, fill a gap with at most one
  // battery-only read; while a phone is connected and hardware is still unknown, learn it once.
  // A confirmed desktop, an unwatched battery and a read already in flight start nothing.
  powerTick(phoneConnected) {
    if (this.os !== 'darwin') return;
    if (this.powerGen > this.powerApplied) return; // one read at a time
    const now = Date.now();
    if (now - (this.powerAt || 0) < POWER_TICK_MS) return;
    const watched = this._liveWatches().length > 0;
    const need = watched ? !this._powerFresh(now)
      : (phoneConnected && this.hasBattery === undefined);
    if (!need) return;
    this.powerAt = now;
    this._readPower();
  }

  // Fresh for every live watch: from after the newest watch began, and fresh through the next
  // tick. The tick is a minute and a sample lives 75 s, so one older than 15 s would expire before
  // the next chance to refresh it, leaving a quiet client's due ping without a sample.
  _powerFresh(now) {
    if (!this.powerSample || this.powerGen > this.powerApplied) return false;
    let since = 0;
    let floor = 0;
    for (const w of this._liveWatches()) {
      if (w.since > since) since = w.since;
      if (w.gen > floor) floor = w.gen;
    }
    return this.powerSample.gen > floor && now + POWER_TICK_MS - this.powerSample.atMs <= POWER_FRESH_MS
      && this.powerSample.startedAt >= since;
  }

  // A battery-only pmset read. Its generation orders it against every other read.
  _readPower() {
    const started = Date.now();
    const gen = this._beginPower();
    run('pmset', ['-g', 'batt']).then((p) => {
      this._endPower(gen, p.out, started, p.ok);
    }, () => this._endPower(gen, '', started, false));
  }

  get ringing() {
    return !!this.ringer;
  }

  async state() {
    const s = { ringing: this.ringing };
    try {
      if (this.os === 'win32') {
        const r = await ps(`${WIN_BT}
$o = @{}; if ($bt) { $o.bt = [string]$bt.State }; $v = (Get-ItemProperty -Path '${WIN_DND_KEY}' -Name NOC_GLOBAL_SETTING_TOASTS_ENABLED -ErrorAction SilentlyContinue).NOC_GLOBAL_SETTING_TOASTS_ENABLED; $o.dnd = ($v -eq 0)
$b = Get-CimInstance Win32_Battery -ErrorAction SilentlyContinue | Select-Object -First 1; if ($b) { $o.batt = [int]$b.EstimatedChargeRemaining; $o.plug = [int]$b.BatteryStatus }
$o | ConvertTo-Json -Compress`, 15000);
        const v = await ps(`${WIN_VOL}\n[TdVol]::Get()`, 15000);
        const j = r.ok && r.out ? JSON.parse(r.out) : {};
        if (j.bt) s.bluetooth = j.bt === 'On';
        else this.caps.bluetooth = false;
        s.dnd = !!j.dnd;
        if (v.ok && v.out !== '') s.volume = clamp01(parseFloat(v.out.replace(',', '.')));
        // A laptop's battery (Win32_Battery: 1 discharging, 2 on AC, 3 full, 6–9 charging).
        if (Number.isFinite(j.batt)) Object.assign(s, battery(j.batt, [2, 3, 6, 7, 8, 9].includes(j.plug)));
        else if (this.batt === undefined) this.battNone = true;
      } else if (this.os === 'darwin') {
        const v = await run('osascript', ['-e', 'output volume of (get volume settings)']);
        if (v.ok) s.volume = clamp01(Number(v.out) / 100);
        if (this.caps.bluetooth) {
          const b = await run(this._blueutil(), ['-p']);
          if (b.ok) s.bluetooth = b.out === '1';
        }
        if (this.hasBattery !== false) {
          const read = ++this.macBatteryRead;
          const started = Date.now();
          const gen = this._beginPower();
          let b;
          try {
            b = await macBattery((out) => this._endPower(gen, out, started, true));
          } catch (e) {
            this._endPower(gen, '', started, false);
            throw e;
          }
          if (b) Object.assign(s, b);
          if (!this._acceptMacBattery(read)) return s; // Reply to this caller without changing the newer cache.
        }
      } else {
        if (this.caps.volume) {
          const v = which('wpctl') ? await run('wpctl', ['get-volume', '@DEFAULT_AUDIO_SINK@']) : await run('pactl', ['get-sink-volume', '@DEFAULT_SINK@']);
          const m = /Volume:\s*([\d.]+)/.exec(v.out) || /(\d+)%/.exec(v.out);
          if (m) s.volume = clamp01(m[0].includes('%') ? Number(m[1]) / 100 : Number(m[1]));
        }
        if (this.caps.bluetooth) {
          const b = await run('bluetoothctl', ['show']);
          if (b.ok && /Powered:/.test(b.out)) s.bluetooth = /Powered:\s*yes/.test(b.out);
          else this.caps.bluetooth = false; // no controller
        }
        if (this.caps.dnd) {
          const d = await run('gsettings', ['get', 'org.gnome.desktop.notifications', 'show-banners']);
          if (d.ok) s.dnd = d.out === 'false';
        }
        Object.assign(s, linuxBattery());
      }
    } catch (e) { /* left out: not reported */ }
    if (Number.isInteger(s.battery)) { this.batt = { battery: s.battery, charging: !!s.charging }; this.battAt = Date.now(); }
    return s;
  }

  _blueutil() {
    return ['/opt/homebrew/bin/blueutil', '/usr/local/bin/blueutil'].find((p) => fs.existsSync(p)) || 'blueutil';
  }

  // cmd: {do: 'ring'|'ringStop'|'lock'|'sleep'|'bluetooth'|'dnd'|'volume', on?, level?}
  async do(cmd) {
    const c = cmd || {};
    if (!this.caps[c.do === 'ringStop' ? 'ring' : c.do]) return;
    switch (c.do) {
      case 'ring': return this._ring(true);
      case 'ringStop': return this._ring(false);
      case 'lock':
        if (this.os === 'win32') return run('rundll32.exe', ['user32.dll,LockWorkStation']);
        if (this.os === 'darwin') {
          if (this.macLock) return this.macLock();
          const cg = '/System/Library/CoreServices/Menu Extras/User.menu/Contents/Resources/CGSession';
          return fs.existsSync(cg) ? run(cg, ['-suspend']) : run('pmset', ['displaysleepnow']);
        }
        return run('loginctl', ['lock-session']);
      case 'sleep':
        this._ring(false);
        if (this.os === 'win32') return ps("Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.Application]::SetSuspendState('Suspend', $false, $false)");
        if (this.os === 'darwin') return run('pmset', ['sleepnow']);
        return run('systemctl', ['suspend']);
      case 'bluetooth': {
        const on = !!c.on;
        if (this.os === 'win32') return ps(`${WIN_BT}; if ($bt) { Await ($bt.SetStateAsync([Windows.Devices.Radios.RadioState]::${on ? 'On' : 'Off'})) ([Windows.Devices.Radios.RadioAccessStatus]) | Out-Null }`, 15000);
        if (this.os === 'darwin') return run(this._blueutil(), ['-p', on ? '1' : '0']);
        return run('bluetoothctl', ['power', on ? 'on' : 'off']);
      }
      case 'dnd': {
        const on = !!c.on;
        if (this.os === 'win32') return ps(`New-Item -Path '${WIN_DND_KEY}' -Force | Out-Null; Set-ItemProperty -Path '${WIN_DND_KEY}' -Name NOC_GLOBAL_SETTING_TOASTS_ENABLED -Type DWord -Value ${on ? 0 : 1}`);
        return run('gsettings', ['set', 'org.gnome.desktop.notifications', 'show-banners', on ? 'false' : 'true']);
      }
      case 'volume': {
        const l = clamp01(c.level);
        if (this.os === 'win32') return ps(`${WIN_VOL}\n[TdVol]::Set(${l.toFixed(3)})`, 15000);
        if (this.os === 'darwin') return run('osascript', ['-e', `set volume output volume ${Math.round(l * 100)}`]);
        return which('wpctl') ? run('wpctl', ['set-volume', '@DEFAULT_AUDIO_SINK@', l.toFixed(2)]) : run('pactl', ['set-sink-volume', '@DEFAULT_SINK@', Math.round(l * 100) + '%']);
      }
      default:
    }
  }

  // Rings until stopped (or two minutes), at the volume the computer is at.
  _ring(on) {
    if (this.ringer) {
      try { this.ringer.kill(); } catch (_) { /* gone */ }
      this.ringer = null;
      clearTimeout(this.ringTimer);
    }
    this._pop(false);
    if (!on) return;
    let p;
    if (this.os === 'win32') {
      const wav = ['Alarm01.wav', 'Ring01.wav', 'notify.wav'].map((f) => path.join(process.env.SystemRoot || 'C:\\Windows', 'Media', f)).find((f) => fs.existsSync(f));
      if (!wav) return;
      p = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `$p = New-Object Media.SoundPlayer '${wav}'; $p.PlayLooping(); Start-Sleep -Seconds 120`], { windowsHide: true, stdio: 'ignore' });
    } else if (this.os === 'darwin') {
      p = spawn('/bin/sh', ['-c', 'while :; do afplay /System/Library/Sounds/Sosumi.aiff; done'], { stdio: 'ignore', detached: true });
    } else {
      const snd = ['/usr/share/sounds/freedesktop/stereo/phone-incoming-call.oga', '/usr/share/sounds/freedesktop/stereo/bell.oga', '/usr/share/sounds/freedesktop/stereo/complete.oga'].find((f) => fs.existsSync(f));
      const player = which('pw-play') ? 'pw-play' : which('paplay') ? 'paplay' : null;
      const line = snd && player ? `${player} '${snd}'` : 'canberra-gtk-play -i phone-incoming-call';
      p = spawn('/bin/sh', ['-c', `while :; do ${line}; sleep 0.3; done`], { stdio: 'ignore', detached: true });
    }
    this.ringer = p;
    p.on('exit', () => { if (this.ringer === p) { this.ringer = null; this._pop(false); if (this.onStop) this.onStop(); } });
    this._pop(true);
    this.ringTimer = setTimeout(() => this._ring(false), 120000);
    // The shell loops on Mac and Linux: the whole group goes when it's stopped.
    if (this.os !== 'win32') {
      const kill = p.kill.bind(p);
      p.kill = () => { try { process.kill(-p.pid, 'SIGTERM'); } catch (_) { kill(); } };
    }
  }

  // The ring alone (a Mesh device that rang goes, while other phones still watch the sampler).
  stopRing() {
    this._ring(false);
  }

  // Everything: the ring, every watch, and any read still in flight.
  stop() {
    this.stopRing();
    this.powerWatch.clear();
    this.powerChanged();
  }

  // A mesh manager's power actions (shared/mesh-mgr.js), apart from Overview's dev.do: restart and shut
  // down. Unlock isn't one of them any more: a phone's say-so isn't enough, so it is Full KVM's Biometric
  // unlock, which the service checks itself (shared/fullkvm/unlock-host.js). Each platform's own command, no shell:
  //   Windows shutdown.exe; Mac System Events (asks for Automation once); Linux systemctl / loginctl.
  powerCan({ fullKvm = false } = {}) {
    if (this.os === 'win32') return { restart: true, shutdown: true, unlock: false };
    if (this.os === 'darwin') return { restart: true, shutdown: true, unlock: false };
    void fullKvm;
    return { restart: which('systemctl'), shutdown: which('systemctl'), unlock: false };
  }

  async power(act) {
    this._ring(false);
    if (this.os === 'win32') {
      if (act === 'restart') return run('shutdown.exe', ['/r', '/t', '5', '/d', 'p:0:0', '/c', 'TwinDesk: restart asked from a mesh manager']);
      if (act === 'shutdown') return run('shutdown.exe', ['/s', '/t', '5', '/d', 'p:0:0', '/c', 'TwinDesk: shut down asked from a mesh manager']);
      return null;
    }
    if (this.os === 'darwin') {
      if (act === 'restart') return run('osascript', ['-e', 'tell application "System Events" to restart']);
      if (act === 'shutdown') return run('osascript', ['-e', 'tell application "System Events" to shut down']);
      return null;
    }
    if (act === 'restart') return run('systemctl', ['reboot']);
    if (act === 'shutdown') return run('systemctl', ['poweroff']);
    return null;
  }

  // While it rings: a notification that stays, Stop on it (or a click), so it can be stopped here
  // too, not only from the device that rang. ringFrom: that device's name (DevCtl sets it).
  _pop(on) {
    if (this.note) { const n = this.note; this.note = null; try { n.close(); } catch (_) { /* gone */ } }
    if (!on) return;
    let Notification;
    try { ({ Notification } = require('electron')); } catch (_) { return; } // not in Electron (tests)
    if (!Notification || !Notification.isSupported()) return;
    const stop = () => { this._ring(false); if (this.onStop) this.onStop(); };
    const n = new Notification({
      title: 'Ringing',
      body: (this.ringFrom ? this.ringFrom : 'Another device') + ' is ringing this computer. Click to stop.',
      silent: true,
      timeoutType: 'never',
      urgency: 'critical',
      actions: [{ type: 'button', text: 'Stop' }],
    });
    n.on('click', stop);
    n.on('action', stop);
    this.note = n;
    n.show();
  }
}

module.exports = { DevLocal, battery, linuxBattery, macPowerSample, macNoBattery };
