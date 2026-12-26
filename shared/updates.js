// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Update check for all three apps: asks GitHub for the latest release of TwinDesk, compares its
// tag with this app's version and picks the download for this platform and CPU. Where this copy
// can update itself (shared/selfupdate.js: the Mac app, the Windows installer, an AppImage or a
// .deb) Update downloads the file and installs it in place; elsewhere it opens the download.
//
// new Updates({ current, platform: 'mac'|'win'|'linux', getSettings, save, notify, onChange, getLanguage, isBusy })
//   settings.updates = { auto, notified, skipped, install }: check on start and every 6 hours when
//   auto is on; install: a new version is downloaded by itself and installed once nothing is going
//   on (no session, isBusy() false, and no one at this computer for a few minutes).
//   notify(title, body, onClick) once per new version; open() installs (or shows the download).
'use strict';

const crypto = require('crypto');
const fs = require('fs');
const I18n = require('./i18n.js');
const REPO = 'InukaAsith/TwinDesk';
const MAC_FORK_REPO = 'alexfoxtm/twindesk';
const API = `https://api.github.com/repos/${REPO}/releases/latest`;
const RELEASES = `https://github.com/${REPO}/releases`;
// The fork publishes every build as a prerelease, so GitHub's Latest is never the newest one:
// its recent releases are read instead (newest first) and the highest build is taken.
const FORK_PER_PAGE = 30;
const FIRST_DELAY = 15 * 1000;
const EVERY = 6 * 60 * 60 * 1000;
const CHECK_MS = 15000;

// Escape HTML entities to prevent any injection in release notes.
function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// Convert GitHub markdown release notes into clean, safe HTML for the in-app updater.
function formatReleaseNotes(raw) {
  if (!raw || typeof raw !== 'string' || !raw.trim()) {
    return '<p class="updater-empty-notes">No release notes provided for this version.</p>';
  }

  const lines = raw.split(/\r?\n/);
  const html = [];
  let inList = false;

  const closeList = () => {
    if (inList) {
      html.push('</ul>');
      inList = false;
    }
  };

  const formatInline = (text) => {
    let s = escapeHtml(text);
    // Inline code `...`
    s = s.replace(/`([^`]+)`/g, '<code class="mono">$1</code>');
    // Bold **...**
    s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    // Italic *...*
    s = s.replace(/\*([^*]+)\*/g, '<em>$1</em>');
    // PR / issue references #123
    s = s.replace(/(^|[\s(])#(\d+)([\s),.]|$)/g, '$1<span class="updater-issue">#$2</span>$3');
    // User mentions @username
    s = s.replace(/(^|[\s(])@([a-zA-Z0-9_-]+)([\s),.]|$)/g, '$1<span class="updater-mention">@$2</span>$3');
    // Links stay text: this window doesn't open new windows, so a click would open a bare one
    s = s.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '$1 ($2)');
    return s;
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) {
      closeList();
      continue;
    }

    // Headings: #, ##, ###, ####
    const hMatch = line.match(/^(#{1,4})\s+(.+)$/);
    if (hMatch) {
      closeList();
      const level = Math.min(hMatch[1].length + 2, 5); // ### -> h5, ## -> h4
      html.push(`<h${level} class="updater-heading">${formatInline(hMatch[2])}</h${level}>`);
      continue;
    }

    // List item: - or *
    const liMatch = line.match(/^[-*]\s+(.+)$/);
    if (liMatch) {
      if (!inList) {
        html.push('<ul class="updater-list">');
        inList = true;
      }
      html.push(`<li>${formatInline(liMatch[1])}</li>`);
      continue;
    }

    // Paragraph
    closeList();
    html.push(`<p class="updater-p">${formatInline(line)}</p>`);
  }

  closeList();
  return html.join('\n');
}

// "v1.2.3" / "1.2" / "1.2.3-beta.1" / the fork's "1.2.3-168" build tag -> {nums, pre, build};
// null when it isn't a version.
function parse(v) {
  const m = /^v?(\d+(?:\.\d+){0,3})(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/i.exec(String(v || '').trim());
  if (!m) return null;
  const nums = m[1].split('.').map(Number);
  if (!nums.every(Number.isSafeInteger) || (m[2] || '').split('.').some((p) => /^0\d+$/.test(p))) return null;
  let pre = m[2] || '';
  let build = null;
  // A numeric suffix is the fork's build number, not a pre-release ("-beta.1" stays one).
  if (pre && /^\d+$/.test(pre)) { build = Number(pre); pre = ''; }
  return { nums, pre, build };
}

// > 0 when a is newer than b. A pre-release is older than the same version without one, and the
// fork's build number is newer than the same marketing version without one (and follows its order).
function compare(a, b) {
  const x = parse(a);
  const y = parse(b);
  if (!x || !y) return 0;
  // The fork build number is global and monotonic: when both sides carry one it decides first,
  // and the marketing version only orders equal builds (3.3.5-1 is not above 3.3.4-172).
  if (x.build !== null && y.build !== null && x.build !== y.build) return x.build > y.build ? 1 : -1;
  for (let i = 0; i < Math.max(x.nums.length, y.nums.length); i++) {
    const d = (x.nums[i] || 0) - (y.nums[i] || 0);
    if (d) return d;
  }
  if (x.pre !== y.pre) {
    if (!x.pre) return 1;
    if (!y.pre) return -1;
    const aParts = x.pre.split('.');
    const bParts = y.pre.split('.');
    for (let i = 0; i < Math.max(aParts.length, bParts.length); i++) {
      const a = aParts[i], b = bParts[i];
      if (a === undefined) return -1;
      if (b === undefined) return 1;
      if (a === b) continue;
      const an = /^\d+$/.test(a), bn = /^\d+$/.test(b);
      if (an && bn) return BigInt(a) < BigInt(b) ? -1 : 1;
      if (an !== bn) return an ? -1 : 1;
      return a < b ? -1 : 1;
    }
    return 0;
  }
  if (x.pre) return 0;
  if (x.build === null && y.build === null) return 0;
  const xb = x.build || 0;
  const yb = y.build || 0;
  return xb === yb ? 0 : xb > yb ? 1 : -1;
}

function forkBuildVersion(version) {
  const m = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)-([1-9]\d{0,3})$/.exec(version);
  // The fork uses one build counter across marketing versions; accept the same canonical
  // 1–9999 build range as its release scripts and Android client.
  return m && m[0] === version && m.slice(1, 4).every((n) => Number(n) <= 2147483647) ? Number(m[4]) : null;
}

// The installed side of an update check: the app's version plus its fork build ("3.3.4-172"), so a
// release tag with an older build is not newer. Without a usable build (an upstream-only or older
// bundle) it stays the marketing version, exactly as before.
function installedVersion(version, build) {
  const v = String(version || '').trim();
  const n = Number(build);
  const p = parse(v);
  if (!p || p.pre || p.build !== null || !Number.isSafeInteger(n) || n <= 0) return v;
  return `${v}-${n}`;
}

// An asset is this repository's own file for that exact release tag when its download URL is
// https://github.com/<repo>/releases/download/<tag>/<file>. Another tag, repository or host is not
// this release's file, however it is named.
function assetFromTag(asset, repo, tag) {
  if (!asset || typeof asset.browser_download_url !== 'string' || !tag) return false;
  return asset.browser_download_url.startsWith(`https://github.com/${repo}/releases/download/${tag}/`);
}

const ARCH_WORDS = {
  arm64: /arm64|aarch64|apple|silicon|universal/i,
  x64: /x64|x86_64|amd64|intel|universal/i,
  ia32: /ia32|x86(?!_64)|i386|i686/i,
};
const OTHER_ARCH = {
  arm64: /x64|x86_64|amd64|intel|ia32|i386|i686/i,
  x64: /arm64|aarch64|armv7|ia32|i386|i686/i,
  ia32: /arm64|aarch64|x64|x86_64|amd64/i,
};

// The best download for this computer from a release's assets, or null. One release carries every
// edition: the Full KVM build (full) takes only TwinDesk-FullKVM-* files, the normal one never does,
// and TwinDesk Portable's .exe goes only to TwinDesk Portable (prefer 'portable').
function pickAsset(assets, platform, arch, prefer, full = false) {
  const kinds = {
    mac: [/\.dmg$/i, /(mac|darwin|osx).*\.zip$/i],
    win: prefer === 'portable' ? [/portable.*\.exe$/i, /setup.*\.exe$/i, /\.exe$/i] : [/setup.*\.exe$/i, /\.exe$/i, /\.msi$/i], // portable: TwinDesk Portable (windows/portable.js)
    linux: prefer === 'deb' ? [/\.deb$/i, /\.AppImage$/i] : [/\.AppImage$/i, /\.deb$/i],
  }[platform] || [];
  const list = (assets || []).filter((a) => a && a.name && a.browser_download_url)
    .filter((a) => /fullkvm/i.test(a.name) === !!full)
    .filter((a) => prefer === 'portable' || !/portable/i.test(a.name));
  for (const kind of kinds) {
    const fit = list.filter((a) => kind.test(a.name));
    if (!fit.length) continue;
    const mine = fit.find((a) => ARCH_WORDS[arch] && ARCH_WORDS[arch].test(a.name));
    const neutral = fit.find((a) => !(OTHER_ARCH[arch] || /$^/).test(a.name));
    const a = mine || neutral;
    if (a) return { name: a.name, url: a.browser_download_url, size: a.size || 0, digest: typeof a.digest === 'string' ? a.digest : '' };
  }
  return null;
}

// The immutable identity of a release's file: its tag, URL, SHA-256 and size. A ready download is
// reused only for exactly this file; the same tag and URL with new bytes (an asset replaced on the
// release) is a different download, never the old one.
function assetIdentity(d, tag) {
  return JSON.stringify([String(tag || ''), String(d.url || ''), String(d.digest || '').toLowerCase(), Number(d.size) || 0]);
}

// The file on disk is the release's asset: its size, and its SHA-256 when the release published one.
// A digest that is named but can't be read is never replaced by the size.
async function fileMatches(file, d) {
  const want = ((/^sha256:([0-9a-f]{64})$/i.exec(String((d && d.digest) || '')) || [])[1] || '').toLowerCase();
  const named = String((d && d.digest) || '');
  if (named && !want) return false;
  let st;
  try { st = fs.statSync(file); } catch { return false; }
  if (!st.isFile() || (d && d.size && st.size !== d.size)) return false;
  if (!want) return !!(d && d.size);
  const h = crypto.createHash('sha256');
  await new Promise((resolve, reject) => fs.createReadStream(file).on('data', (c) => h.update(c)).on('end', resolve).on('error', reject));
  return h.digest('hex') === want;
}

function defaultFetch() {
  try {
    const { net } = require('electron');
    if (net && typeof net.fetch === 'function') return (url, opts) => net.fetch(url, opts); // system proxy
  } catch (_) { /* not in Electron */ }
  return (url, opts) => fetch(url, opts);
}

class Updates {
  constructor(opts) {
    this.current = opts.current;
    this.platform = opts.platform;
    this.arch = opts.arch || process.arch;
    this.prefer = opts.prefer || '';
    const repo = typeof opts.repo === 'string' && /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(opts.repo) ? opts.repo : REPO;
    this.repo = repo;
    this.strictMacFork = this.platform === 'mac' && repo.toLowerCase() === MAC_FORK_REPO;
    // The upstream path keeps asking for Latest; the Mac fork reads the recent releases, where
    // its newest build is a prerelease.
    this.api = `https://api.github.com/repos/${repo}/releases/latest`;
    this.forkApi = `https://api.github.com/repos/${repo}/releases?per_page=${FORK_PER_PAGE}`;
    this.releasesPage = `https://github.com/${repo}/releases`;
    this.full = !!opts.full;
    this.getSettings = opts.getSettings;
    this.save = opts.save || (() => {});
    this.notify = opts.notify || (() => {});
    this.getLanguage = opts.getLanguage || (() => 'en');
    this.onChange = opts.onChange || (() => {});
    this.fetch = opts.fetch || defaultFetch();
    // Every update step goes here: in the app that is TwinDesk.log (shared/applog.js), so a
    // silent failure leaves a line behind.
    this.log = opts.log || ((...a) => console.log('[update]', ...a));
    this.timeoutMs = opts.timeoutMs || CHECK_MS;
    this.openUrl = opts.openUrl || ((url) => require('electron').shell.openExternal(url));
    this.onShowModal = opts.onShowModal || (() => this.open());
    this.isBusy = opts.isBusy || (() => false);
    // The Microsoft Store's copy (windows/storepkg.js): the Store updates it. Nothing is checked,
    // downloaded or installed here.
    this.store = opts.store === true;
    this.self = this.store ? null : opts.selfUpdate === undefined ? makeSelf(opts.platform, this.fetch, this.log) : opts.selfUpdate;
    // This version is up: an update waiting to know keeps it (the Mac's swap, #204); one that didn't start is logged.
    if (this.self && typeof this.self.markStarted === 'function') this.self.markStarted();
    this.idleTimer = null;
    this.status = {
      checking: false,
      latest: null,
      name: '',
      available: false,
      error: '',
      checkedAt: 0,
      releaseUrl: this.releasesPage,
      releaseNotes: '',
      publishedAt: '',
      download: null,
      noReleases: false,
      skipped: false,
      promptUpdate: false,
      // In place: stage '' | 'downloading' | 'ready' (downloaded, waiting to install) | 'installing'.
      canInstall: !!(this.self && this.self.kind),
      stage: '',
      progress: 0,
      installError: '',
      installErrorSeq: 0,
      store: this.store,
    };
    this.file = '';
    this.readyIdentity = '';
    this.operation = null;
    this.browserAttempt = null;
    this.pendingAutomatic = false;
    this.timer = null;
    this.first = null;
  }

  get cfg() {
    const s = this.getSettings();
    if (!s.updates || typeof s.updates !== 'object') s.updates = { auto: true, notified: '', skipped: '', install: false };
    if (typeof s.updates.skipped !== 'string') s.updates.skipped = '';
    if (typeof s.updates.install !== 'boolean') s.updates.install = false;
    return s.updates;
  }

  // Start (or stop) the automatic checks after the setting changed.
  start() {
    if (this.store) return;
    clearTimeout(this.first);
    clearInterval(this.timer);
    this.first = null;
    this.timer = null;
    if (this.self && this.self.check) this.self.check().then(() => this._set({ canInstall: !!this.self.kind }), () => {});
    if (this.cfg.auto === false) return;
    this.first = setTimeout(() => this.check(false), FIRST_DELAY);
    this.timer = setInterval(() => this.check(false), EVERY);
    if (this.timer.unref) this.timer.unref();
  }

  // Skip a specific release so automatic updates don't nag the user again for it.
  skip(version) {
    const v = String(version || this.status.latest || '').replace(/^v/i, '');
    if (!v) return;
    this.cfg.skipped = v;
    this.save();
    this._set({ skipped: this.status.latest === v, promptUpdate: false });
  }

  // Restore skipped updates.
  unskip() {
    this.cfg.skipped = '';
    this.save();
    this._set({ skipped: false });
  }

  // Trigger modal display (from tray, menu, notification, or manual action).
  showModal() {
    this.onShowModal();
  }

  async check(manual = true) {
    if (this.store || this.status.checking) return;
    this.log(`checking for updates (${manual ? 'asked' : 'automatic'})`);
    this._set({ checking: true, error: '', promptUpdate: false });
    try {
      const base = this.strictMacFork ? this.forkApi : this.api;
      const url = `${base}${base.includes('?') ? '&' : '?'}_=${Date.now()}`;
      const res = await this.fetch(url, {
        headers: { Accept: 'application/vnd.github+json', 'User-Agent': `TwinDesk/${this.current}` },
        cache: 'no-store',
        signal: AbortSignal.timeout(this.timeoutMs),
      });
      if (res.status === 404) {
        this._forgetStaleReady(null, '');
        return this._set({
          checking: false, latest: null, name: '', available: false, download: null,
          releaseUrl: this.releasesPage, releaseNotes: '', publishedAt: '', noReleases: true,
          checkedAt: Date.now(), skipped: false, promptUpdate: false,
        });
      }
      if (!res.ok) throw new Error(res.status === 403 ? 'GitHub is busy, try again later' : `GitHub answered ${res.status}`);
      const answer = await res.json();
      const r = this.strictMacFork ? this._forkRelease(answer) : answer;
      if (this.strictMacFork && r === null) {
        // Nothing recent is a canonical fork build above this one: no offer, not even a download.
        this._forgetStaleReady(null, '');
        return this._set({
          checking: false, latest: null, name: '', available: false, download: null,
          releaseUrl: this.releasesPage, releaseNotes: '', publishedAt: '', noReleases: false,
          checkedAt: Date.now(), skipped: false, promptUpdate: false,
          error: manual && forkBuildVersion(this.current) === null ? 'Couldn’t verify the installed and release build numbers' : '',
        });
      }
      // The exact tag the release really has (the v stays for the asset path), and its display form.
      const rawTag = typeof r.tag_name === 'string' ? r.tag_name : '';
      const tag = rawTag.trim();
      const latest = String(tag || r.name || '').replace(/^v/i, '');
      if (!parse(latest)) {
        if (this.strictMacFork) {
          this._forgetStaleReady(null, '');
          this._set({ latest: null, available: false, download: null, releaseUrl: this._releasePage(r.html_url) });
        }
        throw new Error('The latest release has no version number');
      }
      const offeredBuild = this.strictMacFork && rawTag[0] === 'v' ? forkBuildVersion(rawTag.slice(1)) : null;
      const installedBuild = this.strictMacFork ? forkBuildVersion(this.current) : null;
      const comparable = offeredBuild !== null && installedBuild !== null;
      const available = this.strictMacFork ? comparable && offeredBuild > installedBuild : compare(latest, this.current) > 0;
      // Only this repository's files for that exact tag: an asset from another release is not offered.
      // An unverified fork version may be inspected on its release page, but isn't a download offer.
      const assets = (r.assets || []).filter((a) => assetFromTag(a, this.repo, tag || latest));
      const download = !this.strictMacFork || available ? pickAsset(assets, this.platform, this.arch, this.prefer, this.full) : null;
      // A release with no file this Mac can install is never an offer: its Download would have
      // nothing to fetch. It is named, with the reason, instead of failing silently (#220).
      const missing = this.strictMacFork && available && !download;
      const offer = available && !missing;
      const skipped = this.cfg.skipped === latest;
      const isNewVersion = this.cfg.notified !== latest;
      const promptUpdate = offer && !skipped && (manual || isNewVersion);
      this._forgetStaleReady(offer ? download : null, latest);

      this._set({
        checking: false,
        latest,
        name: String(r.name || `TwinDesk ${latest}`),
        available: offer,
        download,
        releaseUrl: this._releasePage(r.html_url),
        releaseNotes: String(r.body || ''),
        publishedAt: r.published_at || '',
        error: missing ? 'This release has no Mac download yet'
          : this.strictMacFork && !comparable && manual ? 'Couldn’t verify the installed and release build numbers' : '',
        noReleases: false,
        checkedAt: Date.now(),
        skipped,
        promptUpdate,
      });
      this.log(`check: ${latest}: ${offer ? `offering ${download ? download.name : 'the release page'}` : missing ? 'no Mac download, not offered' : 'not newer'}`);

      if (offer && !skipped && this.cfg.install === true) this._autoInstall();
      if (offer && isNewVersion) {
        this.cfg.notified = latest;
        this.save();
        if (!skipped) {
          const i18n = I18n.create(this.getLanguage());
          this.notify(
            i18n.t('TwinDesk {version} is available', { version: latest }),
            manual ? i18n.t('Click to view update details.') : i18n.t('You have {version}. Click to view update details and release notes.', { version: this.current }),
            () => this.onShowModal(),
          );
        }
      }
    } catch (e) {
      const message = (e && e.message) || 'Couldn’t reach GitHub';
      this.log('check failed:', message);
      this._set({
        checking: false,
        error: manual ? message : '',
        checkedAt: this.status.checkedAt,
        promptUpdate: false,
      });
    }
  }

  // The newest canonical fork build above the installed one, from the fork's recent releases
  // (a single release answer is read as a one-entry list). null when none qualifies. A draft, a
  // tag that is not a strict fork build (v<marketing>-<build>, build 1..9999) and a build at or
  // below the installed one are never offered. Prereleases are the fork's normal releases, so
  // they count.
  _forkRelease(answer) {
    const list = Array.isArray(answer) ? answer : answer && typeof answer === 'object' ? [answer] : [];
    const installed = forkBuildVersion(this.current);
    if (installed === null) return null;
    let best = null;
    let bestBuild = installed;
    for (const r of list) {
      if (!r || typeof r !== 'object' || r.draft === true) continue;
      const raw = typeof r.tag_name === 'string' ? r.tag_name : '';
      if (raw[0] !== 'v') continue;
      const build = forkBuildVersion(raw.slice(1));
      if (build === null || build <= bestBuild) continue;
      best = r;
      bestBuild = build;
    }
    return best;
  }

  // The fork's release page, else its releases list: a release URL from elsewhere is never opened.
  _releasePage(raw) {
    const prefix = this.releasesPage;
    return typeof raw === 'string' && (raw === prefix || raw.startsWith(prefix + '/')) ? raw : prefix;
  }

  // The URL to open for "Download": this platform's file, else the release page.
  get url() {
    return this.status.available && this.status.download ? this.status.download.url : this.status.releaseUrl;
  }

  // Open the matching release asset in the browser without starting the in-app installer.
  async openDownload({ releasePage = false } = {}) {
    const prefix = this.releasesPage + '/';
    const url = releasePage ? this.status.releaseUrl : this.url;
    // The IPC callers don't await us. Only the latest click can report an error, and
    // retrying clears just that error, leaving any installer result intact.
    const retry = this.browserAttempt?.error;
    const attempt = {};
    this.browserAttempt = attempt;
    if (retry) this.onChange();
    try {
      await this.openUrl(typeof url === 'string' && url.startsWith(prefix) ? url : this.releasesPage);
    } catch {
      // Electron's error can include the URL and local details.
      const message = 'Couldn’t open the browser. Check your default browser and try again.';
      this.log('update failed:', message);
      if (this.browserAttempt !== attempt || this.operation || this.status.stage === 'installing') return;
      attempt.error = message;
      this.status.installErrorSeq++;
      this.onChange();
    }
  }

  // Update: installed in place where this copy can be, else the download (or release page) opened.
  open() {
    if (this.store) return this.openUrl('ms-windows-store://pdp/?ProductId=9NXNB01FXJ5N');
    if (this._installable()) return this.install();
    // Nothing to install for this release: say why, and keep the dialog's button usable.
    if (this.strictMacFork && this.status.available && !this.status.download) return this._fail('This release has no Mac download yet');
    this.log('opening update in browser');
    return this.openDownload();
  }

  // A failure the person can see: the dialog and About show the text, and the log keeps it.
  _fail(message) {
    this.log('update failed:', message);
    this._set({ installError: message, stage: this.file ? 'ready' : '' });
  }

  _installable() {
    const s = this.status;
    return !!(this.self && this.self.kind && s.available && s.download && this.self.fits(s.download));
  }

  // One owner from the first file read/write through install dispatch. An automatic download for a
  // new release waits for the old operation's cleanup, rather than publishing its stage into it.
  _startOperation(kind, tx) {
    const op = { kind, tx, promise: null };
    this.operation = op;
    op.promise = Promise.resolve().then(async () => {
      const file = await this._fetchFile(tx);
      if (kind === 'prepare') {
        this._armAutomatic(tx);
        return;
      }

      if (!(await fileMatches(file, tx.asset))) {
        if (this.file === file && this.readyIdentity === tx.identity) this._forgetStaleReady(null, '');
        throw new Error('The downloaded update doesn’t match the release’s file');
      }
      // Another release check may have run while downloading or hashing. Only dispatch the file
      // and metadata owned by this operation, and only if that identity is still eligible.
      if (!this._sameTransaction(tx) || this.file !== file || this.readyIdentity !== tx.identity) {
        throw new Error('The update changed while it was being checked. Try again.');
      }
      this._set({ stage: 'installing', installError: '' });
      await this.self.install(file, tx.version);
      // A canceled Windows UAC prompt leaves the original app open.
      if (this.platform === 'win') setTimeout(() => {
        if (this.status.stage === 'installing') this._set({ stage: this.file ? 'ready' : '' });
      }, 120000);
    }).catch((e) => {
      // No newer file operation can start until this operation finishes cleaning up.
      const message = (e && e.message) || 'The update didn’t install';
      this.log(`${kind} failed:`, message);
      // A release check can replace the offer while this operation finishes. Only a
      // same-version replacement needs a retry hint, never the old file's error.
      const sameVersion = this.status.available && this.status.latest === tx.version;
      const installError = this._sameTransaction(tx) ? message
        : sameVersion ? 'The update changed while it was being checked. Try again.' : '';
      this._set({ stage: this.file ? 'ready' : '', installError });
    }).finally(() => {
      this.operation = null;
      if (this.pendingAutomatic) {
        this.pendingAutomatic = false;
        if (this.cfg.install && !this.status.skipped) this._autoInstall();
      }
    });
    return op.promise;
  }

  install() {
    const tx = this._transaction();
    if (!tx) {
      // No file, or a file this copy cannot install: the reason is shown, not swallowed.
      const s = this.status;
      if (s.available && !s.download) return this._fail('This release has no Mac download yet');
      if (s.available && s.download) return this._fail('This copy of TwinDesk can’t install that file');
      this.log('install: nothing to install');
      return;
    }
    const op = this.operation;
    if (op) {
      if (op.kind === 'install' && op.tx.identity === tx.identity) return op.promise;
      // A click for another release, or while a background download is preparing it, waits.
      // Multiple clicks for the same release subsequently join the same install.
      return op.promise.then(() => {
        if (this._sameTransaction(tx)) return this.install();
      });
    }
    if (this.status.stage === 'installing') return;
    this.log(`installing ${tx.version} from ${tx.asset.name}`);
    return this._startOperation('install', tx);
  }

  _transaction() {
    const s = this.status;
    const d = s.download;
    const version = String(s.latest || '');
    if (!this._installable() || !version || !d || !d.url) return null;
    const asset = Object.freeze({
      name: String(d.name || ''),
      url: String(d.url),
      size: Number(d.size) || 0,
      digest: String(d.digest || '').toLowerCase(),
    });
    return Object.freeze({ version, asset, identity: assetIdentity(asset, version) });
  }

  _sameTransaction(tx) {
    const s = this.status;
    return !!(tx && this._installable() && s.download && assetIdentity(s.download, s.latest) === tx.identity);
  }

  _forgetStaleReady(d, version) {
    if (d && this.readyIdentity === assetIdentity(d, version)) return;
    this.file = '';
    this.readyIdentity = '';
    if (this.status.stage === 'ready') this.status.stage = '';
  }

  async _fetchFile(tx) {
    if (!this._sameTransaction(tx)) throw new Error('The update changed before it could be downloaded. Try again.');
    if (this.file && this.readyIdentity === tx.identity) return this.file;
    this.log(`downloading ${tx.asset.name}`);
    this._set({ stage: 'downloading', progress: 0, installError: '' });
    const file = await this.self.download(tx.asset, (f) => this._set({ progress: f }));
    if (!this._sameTransaction(tx)) throw new Error('The update changed while it was downloading. Try again.');
    this.file = file;
    this.readyIdentity = tx.identity;
    this.log(`downloaded ${file}`);
    this._set({ stage: 'ready', progress: 1 });
    return file;
  }

  // Download now; install once the computer is idle, and only while the prepared asset still
  // matches this timer. An old timer cannot start a download or install for a different release.
  _armAutomatic(tx) {
    clearInterval(this.idleTimer);
    const tryNow = () => {
      if (!this.cfg.install || this.status.skipped || !this._sameTransaction(tx) ||
          this.readyIdentity !== tx.identity || this.status.stage !== 'ready') return clearInterval(timer);
      if (this.isBusy() || idleSeconds() < IDLE_S) return;
      clearInterval(timer);
      this.install();
    };
    const timer = setInterval(tryNow, 60 * 1000);
    this.idleTimer = timer;
    if (timer.unref) timer.unref();
    tryNow();
  }

  _autoInstall() {
    const tx = this._transaction();
    if (!tx || this.status.stage === 'installing') return;
    if (this.operation) {
      if (this.operation.tx.identity !== tx.identity) this.pendingAutomatic = true;
      return;
    }
    return this._startOperation('prepare', tx);
  }

  // Install updates automatically switched on: a version already found is fetched now.
  setInstall(on) {
    this.cfg.install = !!on;
    this.save();
    if (on && this.status.available && !this.status.skipped) this._autoInstall();
    this.onChange();
  }

  _set(fields) {
    // Refreshing the same offer must not swallow the result of a concurrent Download click.
    const changedOffer = 'latest' in fields && (
      fields.releaseUrl !== this.status.releaseUrl ||
      assetIdentity(fields.download || {}, fields.latest) !== assetIdentity(this.status.download || {}, this.status.latest)
    );
    if (changedOffer) this.status.installError = '';
    if (changedOffer || 'stage' in fields) this.browserAttempt = null;
    if (fields.installError) this.status.installErrorSeq++;
    Object.assign(this.status, fields);
    this.onChange();
  }

  get view() {
    return {
      current: this.current,
      auto: this.cfg.auto !== false,
      install: this.cfg.install === true,
      skippedVersion: this.cfg.skipped || '',
      ...this.status,
      installable: this._installable(),
      installError: this.browserAttempt?.error || this.status.installError,
    };
  }
}

// How long no one has used this computer, in seconds (0 when unknown: never idle then).
const IDLE_S = 5 * 60;
function idleSeconds() {
  try { return require('electron').powerMonitor.getSystemIdleTime(); } catch { return 0; }
}

function makeSelf(platform, fetchFn, log) {
  try {
    const { app } = require('electron');
    if (!app || !app.getPath) return null;
    const { SelfUpdate } = require('./selfupdate.js');
    const path = require('path');
    return new SelfUpdate({ platform, app, fetch: fetchFn, log, dir: path.join(app.getPath('userData'), 'updates') });
  } catch { return null; }
}

module.exports = { Updates, compare, pickAsset, parse, formatReleaseNotes, installedVersion, assetFromTag, REPO };
