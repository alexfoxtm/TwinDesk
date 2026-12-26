// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Quotio/Sparkle-style in-app updater notification:
// Presents a rich update modal with release notes, version comparison, asset details,
// "Skip this version", "Remind me later", and "Download & Install" actions.
// Also provides a sleek in-app banner at the top of content.
(function () {
  'use strict';

  const t = (key, vars) => window.I18n ? window.I18n.t(key, vars)
    : String(key).replace(/\{(\w+)\}/g, (match, name) => vars && Object.prototype.hasOwnProperty.call(vars, name) ? String(vars[name]) : match);

  let overlay = null;
  let banner = null;
  let opener = null; // the control the dialog was opened from, captured once on its first open
  let lastUpdates = null;
  let dismissedPromptFor = '';
  let bannerDismissedFor = '';
  let errorDismissed = false;

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function formatBytes(bytes) {
    if (!bytes || bytes <= 0) return '';
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1048576) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / 1048576).toFixed(1)} MB`;
  }

  function formatDate(isoStr) {
    if (!isoStr) return '';
    try {
      const d = new Date(isoStr);
      if (isNaN(d.getTime())) return '';
      return d.toLocaleDateString(window.I18n ? window.I18n.locale : undefined, { month: 'short', day: 'numeric', year: 'numeric' });
    } catch (_) {
      return '';
    }
  }

  function parseMarkdownNotes(raw) {
    if (!raw || typeof raw !== 'string' || !raw.trim()) {
      return `<p class="updater-empty-notes">${escapeHtml(t('No release notes provided for this version.'))}</p>`;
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
      s = s.replace(/`([^`]+)`/g, '<code class="mono">$1</code>');
      s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
      s = s.replace(/\*([^*]+)\*/g, '<em>$1</em>');
      s = s.replace(/(^|[\s(])#(\d+)([\s),.]|$)/g, '$1<span class="updater-issue">#$2</span>$3');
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

      const hMatch = line.match(/^(#{1,4})\s+(.+)$/);
      if (hMatch) {
        closeList();
        const level = Math.min(hMatch[1].length + 2, 5);
        html.push(`<h${level} class="updater-heading">${formatInline(hMatch[2])}</h${level}>`);
        continue;
      }

      const liMatch = line.match(/^[-*]\s+(.+)$/);
      if (liMatch) {
        if (!inList) {
          html.push('<ul class="updater-list">');
          inList = true;
        }
        html.push(`<li>${formatInline(liMatch[1])}</li>`);
        continue;
      }

      closeList();
      html.push(`<p class="updater-p">${formatInline(line)}</p>`);
    }

    closeList();
    return html.join('\n');
  }

  function createElements() {
    if (overlay) return;

    // --- Modal Overlay ---
    overlay = document.createElement('div');
    overlay.className = 'updater-overlay';
    overlay.hidden = true;
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.setAttribute('aria-label', t('Software Update'));

    const modal = document.createElement('div');
    modal.className = 'updater-pop';

    // Head
    const head = document.createElement('div');
    head.className = 'updater-head';

    const icon = document.createElement('div');
    icon.className = 'updater-icon';
    icon.setAttribute('role', 'img');
    icon.setAttribute('aria-label', t('TwinDesk icon'));

    const titleBox = document.createElement('div');
    titleBox.className = 'updater-title-box';

    const title = document.createElement('h2');
    title.className = 'updater-title';
    title.textContent = t('A new version of TwinDesk is available!');

    const subtitle = document.createElement('p');
    subtitle.className = 'updater-subtitle';

    const badges = document.createElement('div');
    badges.className = 'updater-badges';

    const pillNew = document.createElement('span');
    pillNew.className = 'updater-pill';

    const pillDate = document.createElement('span');
    pillDate.className = 'updater-pill-subtle';

    const pillCur = document.createElement('span');
    pillCur.className = 'updater-pill-current';

    badges.append(pillNew, pillCur, pillDate);
    titleBox.append(title, subtitle, badges);
    head.append(icon, titleBox);

    // Asset Info Bar
    const assetBar = document.createElement('div');
    assetBar.className = 'updater-asset';
    const assetName = document.createElement('span');
    assetName.className = 'updater-asset-name';
    assetName.setAttribute('data-literal', '');
    const assetSize = document.createElement('span');
    assetSize.className = 'updater-asset-size';
    assetBar.append(assetName, assetSize);

    // Why the update can't go on (no file for this computer, a failed download or install): kept
    // in the dialog, with the button still usable, never a silent no-op (#220).
    const errorEl = document.createElement('p');
    errorEl.className = 'updater-error';
    errorEl.hidden = true;
    errorEl.setAttribute('role', 'alert');

    // Release Notes
    const notesWrap = document.createElement('div');
    notesWrap.className = 'updater-notes-wrap';
    const notesLabel = document.createElement('div');
    notesLabel.className = 'updater-notes-label';
    notesLabel.textContent = t('Release Notes');
    const notesBox = document.createElement('div');
    notesBox.className = 'updater-notes selectable';
    notesBox.setAttribute('data-literal', '');
    notesWrap.append(notesLabel, notesBox);

    // Actions Footer
    const actions = document.createElement('div');
    actions.className = 'updater-actions';

    const leftActions = document.createElement('div');
    leftActions.className = 'updater-actions-left';

    const skipBtn = document.createElement('button');
    skipBtn.className = 'btn updater-btn-skip';
    skipBtn.textContent = t('Skip This Version');

    const linkBtn = document.createElement('button');
    linkBtn.className = 'btn updater-btn-link';
    linkBtn.textContent = t('View on GitHub ↗');

    leftActions.append(skipBtn, linkBtn);

    const rightActions = document.createElement('div');
    rightActions.className = 'updater-actions-right';

    const laterBtn = document.createElement('button');
    laterBtn.className = 'btn updater-btn-later';
    laterBtn.textContent = t('Remind Me Later');

    const updateBtn = document.createElement('button');
    updateBtn.className = 'btn primary updater-btn-update';
    updateBtn.textContent = t('Update Now');

    rightActions.append(laterBtn, updateBtn);
    actions.append(leftActions, rightActions);

    modal.append(head, assetBar, errorEl, notesWrap, actions);
    overlay.append(modal);
    document.body.append(overlay);

    // Event Listeners
    laterBtn.onclick = () => hide();
    skipBtn.onclick = () => {
      const u = lastUpdates;
      if (u && u.latest && window.macshare && window.macshare.skipUpdate) {
        window.macshare.skipUpdate(u.latest);
      }
      hide();
      if (banner) banner.hidden = true;
    };
    linkBtn.onclick = () => {
      const u = lastUpdates;
      const url = (u && u.releaseUrl) || 'https://github.com/alexfoxtm/TwinDesk/releases';
      if (window.macshare && window.macshare.openLink) {
        window.macshare.openLink(u && u.canInstall ? 'downloadUpdate' : 'updateRelease');
      } else {
        window.open(url, '_blank');
      }
    };
    updateBtn.onclick = () => {
      const u = lastUpdates;
      if (window.macshare && window.macshare.openUpdate) {
        window.macshare.openUpdate();
      }
      // A browser launch can still fail. Keep its error and retry button in view.
      if (u && u.installable) hide();
    };

    overlay.onclick = (e) => {
      if (e.target === overlay) hide();
    };

    document.addEventListener('keydown', (e) => {
      if (overlay.hidden) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        hide();
        return;
      }
      if (e.key !== 'Tab') return;
      // Keep Tab and Shift+Tab inside the dialog by wrapping at its ends. The notes
      // box is capped by CSS and is a native focus stop once its body overflows, in
      // either direction: a long body scrolls down, and a wide unbroken line (a digest)
      // scrolls sideways with the same height. It sits before the buttons, so an
      // overflowing one is the dialog's first stop. Only what a person can reach
      // counts: a hidden or disabled button is not an end, and a notes body that fits
      // both ways is not a stop.
      const notes = overlay._refs && overlay._refs.notesBox;
      const items = [];
      if (notes && (notes.scrollHeight > notes.clientHeight || notes.scrollWidth > notes.clientWidth)) items.push(notes);
      items.push(...Array.from(overlay.querySelectorAll('button'))
        .filter((btn) => !btn.disabled && !btn.hidden));
      if (!items.length) return;
      const index = items.indexOf(document.activeElement);
      if (e.shiftKey) {
        if (index <= 0) {
          e.preventDefault();
          items[items.length - 1].focus();
        }
      } else if (index === -1 || index === items.length - 1) {
        e.preventDefault();
        items[0].focus();
      }
    });

    // Save references on overlay for easy populating
    overlay._refs = {
      title,
      subtitle,
      pillNew,
      pillCur,
      pillDate,
      assetBar,
      assetName,
      assetSize,
      notesBox,
      updateBtn,
      linkBtn,
      errorEl,
    };

    // --- Top In-App Banner ---
    createBanner();
  }

  function createBanner() {
    if (banner) return;
    const content = document.getElementById('content');
    if (!content) return;

    banner = document.createElement('section');
    banner.className = 'updater-banner';
    banner.hidden = true;
    banner.setAttribute('role', 'region');
    banner.setAttribute('aria-label', t('Software update notification'));

    const text = document.createElement('div');
    text.className = 'updater-banner-text';

    const spark = document.createElement('span');
    spark.className = 'updater-banner-spark';
    spark.textContent = '✨';

    const lead = document.createElement('span');
    lead.className = 'updater-banner-lead';
    lead.setAttribute('role', 'status');

    const sub = document.createElement('span');
    sub.className = 'updater-banner-sub';

    text.append(spark, lead, sub);

    const bannerActions = document.createElement('div');
    bannerActions.className = 'updater-banner-actions';

    const viewBtn = document.createElement('button');
    viewBtn.className = 'btn small';
    viewBtn.textContent = t('Release notes');
    viewBtn.onclick = () => show();

    const getBtn = document.createElement('button');
    getBtn.className = 'btn small primary';
    getBtn.textContent = t('Download');
    getBtn.onclick = () => {
      if (window.macshare && window.macshare.openUpdate) {
        window.macshare.openUpdate();
      }
    };

    const closeBtn = document.createElement('button');
    closeBtn.className = 'updater-banner-close';
    closeBtn.textContent = '✕';
    closeBtn.title = t('Dismiss banner');
    closeBtn.setAttribute('aria-label', t('Dismiss banner'));
    closeBtn.onclick = () => {
      banner.hidden = true;
      errorDismissed = !!lastUpdates?.installError;
      if (lastUpdates && lastUpdates.latest) {
        bannerDismissedFor = lastUpdates.latest;
      }
    };

    bannerActions.append(viewBtn, getBtn, closeBtn);
    banner.append(text, bannerActions);

    banner._refs = { lead, sub, getBtn };

    const firstChild = content.firstElementChild;
    content.insertBefore(banner, firstChild);
  }

  function show(updatesState) {
    createElements();
    const u = updatesState || lastUpdates;
    if (!u) return;

    const {
      title, subtitle, pillNew, pillCur, pillDate,
      assetBar, assetName, assetSize, notesBox, updateBtn, errorEl,
    } = overlay._refs;

    const latest = u.latest ? `v${u.latest}` : t('New Version');
    const current = u.current ? `v${u.current}` : '';

    title.textContent = t('TwinDesk {version} is available', { version: u.latest || '' });
    subtitle.textContent = current ? t('A new version of TwinDesk is ready to download and install (you have {version}).', { version: current })
      : t('A new version of TwinDesk is ready to download and install.');

    pillNew.textContent = latest;
    pillCur.textContent = current ? t('Current: {version}', { version: current }) : '';
    pillCur.hidden = !current;

    const dateStr = formatDate(u.publishedAt);
    pillDate.textContent = dateStr ? t('Released: {date}', { date: dateStr }) : '';
    pillDate.hidden = !dateStr;

    // Asset
    if (u.download && u.download.name) {
      assetBar.hidden = false;
      assetName.innerHTML = `📦 <span>${escapeHtml(u.download.name)}</span>`;
      assetSize.textContent = formatBytes(u.download.size);
      updateBtn.textContent = u.installable ? t('Install now') : t('Download');
    } else {
      assetBar.hidden = true;
      updateBtn.textContent = t('Update Now');
    }

    // The reason an update can't go on is part of the dialog, not a hidden failure.
    const problem = u.installError || u.error || '';
    errorEl.textContent = problem;
    errorEl.hidden = !problem;
    updateBtn.disabled = u.stage === 'downloading' || u.stage === 'installing';
    overlay._refs.linkBtn.disabled = updateBtn.disabled;

    // In place: Install now, and the release on GitHub to download by hand.
    overlay._refs.linkBtn.textContent = u.canInstall ? t('Download from GitHub ↗') : t('View on GitHub ↗');

    // Release Notes
    notesBox.innerHTML = parseMarkdownNotes(u.releaseNotes);

    // Only the first open captures the opener: a later show() (a state sync, the banner's
    // Release notes) runs while the dialog is already up, when the focused control is one of
    // its own, not the one the person came from.
    if (overlay.hidden) {
      const active = document.activeElement;
      // A menu is a snapshot of the control it came from. It dismisses itself for the dialog
      // first, handing the keyboard back to that control, so the opener captured below is one
      // that stays, never a menu item this dialog detached or the page body.
      const menu = active && typeof active.closest === 'function' ? active.closest('[role="menu"]') : null;
      if (menu && typeof menu.dismissForModal === 'function') menu.dismissForModal();
      // Menus also register a collapse hook, because the keyboard need not be on an item: a
      // click on the menu's padding or a Tab away leaves it open with nothing focused inside.
      // A hook that throws is skipped: it must not stop the dialog from opening.
      const dismissers = window.__menuDismissers;
      if (dismissers && typeof dismissers.forEach === 'function') {
        dismissers.forEach((fn) => { try { fn(); } catch (_) {} });
      }
      // Whatever has the keyboard after the menus collapsed is the opener: a menu item's menu
      // has already given it back to its trigger.
      const now = document.activeElement;
      opener = now && now !== document.body && typeof now.focus === 'function' ? now : null;
    }
    overlay.hidden = false;
    updateBtn.focus();
  }

  const RETURN_KEY = 'data-return-key';
  const RETURN_FALLBACK = 'data-return-fallback';

  // A control a redraw rebuilds (the Deck's Add space trigger) is found again by its stable
  // key, never by the node captured before the redraw. When that control is detached, hidden,
  // disabled or has no box, a marked control that is still in the page takes the keyboard
  // instead; the page body never does.
  function returnTarget(node) {
    if (!node || typeof node.getAttribute !== 'function') return node;
    const key = node.getAttribute(RETURN_KEY);
    if (!key) return node;
    if (typeof document.querySelector !== 'function') return null;
    const quoted = String(key).replace(/\\/g, '\\\\').replace(/"/g, '\\"');
    const live = document.querySelector(`[${RETURN_KEY}="${quoted}"]`);
    if (canFocus(live)) return live;
    const fallback = document.querySelector(`[${RETURN_FALLBACK}="${quoted}"]`);
    return canFocus(fallback) ? fallback : null;
  }

  function canFocus(node) {
    if (!node || typeof node.focus !== 'function') return false;
    if (typeof node.isConnected === 'boolean') { if (!node.isConnected) return false; }
    else if (typeof document.contains === 'function' && !document.contains(node)) return false;
    if (node.disabled) return false;
    if (typeof node.closest === 'function' && node.closest('[hidden], [inert]')) return false;
    if (typeof node.getClientRects === 'function' && node.getClientRects().length === 0) return false;
    return true;
  }

  // A modal dialog gives the keyboard back when it leaves. The opener may have been replaced
  // or hidden while it was open: then nothing is focused rather than some unrelated control.
  // A newer modal (the Photos viewer is underneath, but another prompt can be above) that
  // holds the keyboard keeps it.
  function restoreOpener() {
    let target = opener;
    opener = null;
    if (!target) return;

    const active = document.activeElement;
    if (active && active !== document.body) {
      if (typeof active.closest === 'function') {
        const owner = active.closest('[aria-modal="true"]');
        if (owner && owner !== overlay && shown(owner)) return;
      } else if (typeof document.querySelectorAll === 'function') {
        const modals = Array.from(document.querySelectorAll('[aria-modal="true"]'));
        if (modals.some((m) => m !== overlay && shown(m) && typeof m.contains === 'function' && m.contains(active))) return;
      }
    }

    target = returnTarget(target);
    if (!target) return;

    let connected = true;
    if (typeof target.isConnected === 'boolean') connected = target.isConnected;
    else if (typeof document.contains === 'function') connected = document.contains(target);
    if (!connected) return;
    if (target.disabled || (typeof target.closest === 'function' && target.closest('[hidden], [inert]'))) return;

    // Keep the page where it was: returning the keyboard must not scroll to the opener.
    try { target.focus({ preventScroll: true }); } catch (_) { target.focus(); }
  }

  function shown(node) {
    if (!node || node.hidden) return false;
    if (typeof node.getClientRects === 'function') return node.getClientRects().length > 0;
    return true;
  }

  function hide() {
    if (!overlay || overlay.hidden) return;
    overlay.hidden = true;
    restoreOpener();
  }

  function syncState(state) {
    if (!state || !state.updates) return;
    const u = state.updates;
    // A retry can fail with the same message before the renderer sees the error clear.
    if (u.installErrorSeq !== lastUpdates?.installErrorSeq ||
        u.latest !== lastUpdates?.latest || u.installError !== lastUpdates?.installError) {
      errorDismissed = false;
    }
    lastUpdates = u;

    createElements();

    // Check banner visibility
    if (banner && banner._refs) {
      const showBanner = u.available && !u.skipped &&
        (u.installError ? !errorDismissed : bannerDismissedFor !== u.latest);
      banner.hidden = !showBanner;
      if (showBanner) {
        const lead = u.installError || t('TwinDesk {version} is available.', { version: u.latest });
        if (banner._refs.lead.textContent !== lead) banner._refs.lead.textContent = lead;
        banner._refs.sub.textContent = !u.installError && u.current ? t('(current: v{version})', { version: u.current }) : '';
        banner._refs.getBtn.textContent = u.installable ? t('Install now') : u.download ? t('Download') : t('Update');
        banner._refs.getBtn.disabled = u.stage === 'downloading' || u.stage === 'installing';
      }
    }

    // The dialog, while it is up, follows the same state: the error it shows and its button.
    if (overlay && !overlay.hidden && overlay._refs) {
      const refs = overlay._refs;
      const problem = u.installError || u.error || '';
      if (refs.errorEl.textContent !== problem) refs.errorEl.textContent = problem;
      if (refs.errorEl.hidden !== !problem) refs.errorEl.hidden = !problem;
      refs.updateBtn.disabled = u.stage === 'downloading' || u.stage === 'installing';
      refs.linkBtn.disabled = refs.updateBtn.disabled;
    }

    // Auto-prompt modal if newly available and not dismissed yet
    if (u.available && !u.skipped && u.promptUpdate && dismissedPromptFor !== u.latest) {
      dismissedPromptFor = u.latest;
      show(u);
    }
  }

  // Listen to IPC event 'show-update'
  if (window.macshare && window.macshare.onShowUpdate) {
    window.macshare.onShowUpdate(() => {
      show();
    });
  }

  window.addEventListener('macshare-show-update', () => show());

  // Hook state changes
  if (window.macshare && window.macshare.onState) {
    window.macshare.onState((s) => syncState(s));
  }

  // Public API
  window.UpdaterModal = {
    show,
    hide,
    sync: syncState,
  };

  // Ensure DOM is ready before creating banner/modal
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', createElements);
  } else {
    createElements();
  }
})();
