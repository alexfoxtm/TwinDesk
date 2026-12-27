// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Files tab: drag and drop and network drives, both directions in equal places.
'use strict';

// Two rows that read the same (one file sent twice, two sends of "2 items") would give their
// Pause the same accessible name. A duplicate gets its place among the rows that have a Pause,
// in display order. A real name can already end like an ordinal (a file named "report (1 of 2)"),
// so if two final labels still match, every pausable row is numbered by its place among all of
// them instead. A screen reader collapses runs of whitespace, so "a  b" and "a b" read the same:
// matching uses a trimmed, run-collapsed key, while each label is still emitted as it came.
// Either way it is stable across redraws, and only a number, never a path or an id.
const spokenKey = (label) => String(label).replace(/\s+/g, ' ').trim();
const ordinalLabels = (labels, t) => {
  const keys = labels.map(spokenKey);
  const total = new Map();
  for (const k of keys) total.set(k, (total.get(k) || 0) + 1);
  const seen = new Map();
  const named = labels.map((l, i) => {
    const k = keys[i];
    if (total.get(k) < 2) return l;
    const n = (seen.get(k) || 0) + 1;
    seen.set(k, n);
    return l + t(' ({index} of {count})', { index: n, count: total.get(k) });
  });
  if (new Set(named.map(spokenKey)).size === named.length) return named;
  return labels.map((l, i) => l + t(' ({index} of {count})', { index: i + 1, count: labels.length }));
};

UI.tab({
  id: 'files',
  group: 'Share',
  order: 50,
  title: I18n.t('File Sharing'),
  icon: 'globe',
  desc: I18n.t('Drag files between your computers, or share a folder.'),
  color: 'linear-gradient(#64d2ff, #0a84ff)',
  featureArt: false, // the description is the explanation; the controls come first (HIG: onboarding stays out of the way)
  badge: (s) => (s.files && s.files.acceptDrops ? 'on' : ''),
  build(body) {
    const { el, api } = UI;
    const tilde = (p) => String(p || '').replace(/^\/Users\/[^/]+/, '~');

    // Mac -> PC
        const shareSw = UI.switch((v) => api.setShareMac(v), { label: I18n.t('Share a folder') });
    const chooseBtn = UI.button(I18n.t('Choose…'), () => api.chooseShareFolder(), 'small');
    const shareRow = UI.row(I18n.t('Share a folder with {name}'), '', [chooseBtn, shareSw], { literalHint: true });
    // PC -> Mac
    const acceptSw = UI.switch((v) => api.setFiles({ acceptDrops: v }), { label: I18n.t('Accept files') });
    const acceptRow = UI.row(I18n.t('Accept files from {name}'), '', [acceptSw]);
    const pcSw = UI.switch((v) => api.setSmb({ connectPc: v }), { label: I18n.t('Connect the shared folder') });
    const openBtn = UI.button(I18n.t('Open'), () => api.openPcShare(), 'small');
    const pcRow = UI.row(I18n.t('Open {name}’s shared folder'), '', [openBtn, pcSw], { literalHint: true });
    // Multi-device: every other device's folder connected here, each with its Open (smb view().drives).
    const drivesBox = el('div');
    let drivesKey = '';
    const drawDrives = (list) => {
      const key = JSON.stringify(list);
      if (key === drivesKey) return;
      drivesKey = key;
      drivesBox.replaceChildren(...list.map((d) => {
        const r = UI.row(I18n.t('Open {device}’s shared folder', { device: d.name }), d.drive || d.path || '', [UI.button(I18n.t('Open'), () => api.openDrive(d.id), 'small')], { literal: true });
        return r;
      }));
    };
    // shared
    const dragSw = UI.switch((v) => api.setFiles({ dragEdge: v }), { label: I18n.t('Drag files across the screen edge') });
    const dragRow = UI.row(I18n.t('Drag files between computers'), '', [dragSw], { literalHint: true });
    // Unencrypted file transfers (shared/fastfile.js fxPlain): the switch is on while they're encrypted.
    const encryptSw = UI.switch((v) => api.setFiles({ plain: !v }), { label: I18n.t('Encrypt file transfers') });
    const encryptRow = UI.row(I18n.t('Encrypt file transfers'), '', [encryptSw], { literalHint: true });
    // Unencrypted transfers are one-to-one only: Multi-device's file engine has no plain key
    // (docs/mesh.md), so this switch could not change anything there. Hide it when the row is
    // made, not only in a render: Search indexes a page by its rows and can read one that never
    // rendered (its Settings tab was remembered). The window's mode is fixed for its life
    // (multi.json is read at start; turning it on restarts), so this value cannot change later.
    encryptRow.hidden = !!(UI.inMesh && UI.inMesh());
    const reveal = UI.switch((v) => api.setFiles({ reveal: v }), { label: I18n.t('Show in Finder') });
    const clipSw = UI.switch((v) => api.setFiles({ clipReceived: v }), { label: I18n.t('Copy to clipboard') });
    const folderRow = UI.row(I18n.t('Save to'), '', [UI.button(I18n.t('Choose…'), () => api.pickDropFolder(), 'small'), UI.button(I18n.t('Downloads'), () => api.resetDropFolder(), 'small')], { literalHint: true });
    const progress = el('div');
    // Recent files is a table (HIG › Lists and tables): a header row, one row per transfer, and
    // the keyboard on its rows (↑/↓/Home/End, Return for Show, ⌘C for the name and path).
    const list = el('div', { class: 'history', attrs: { role: 'table', 'aria-label': I18n.t('Recent files') } });
    const listHead = el('div', { class: 'hist-head', attrs: { role: 'row' } }, [
      el('span', { class: 'hist-col-dir', attrs: { role: 'presentation' } }),
      el('span', { class: 'hist-col-name', attrs: { role: 'columnheader' }, text: I18n.t('Name') }),
      el('span', { class: 'hist-col-act', attrs: { role: 'columnheader' }, text: I18n.t('Actions') }),
    ]);
    const histRows = () => [...list.querySelectorAll('.hist-item')];
    const histOf = (row) => [row.dataset.name, row.dataset.path].filter(Boolean).join('\n');
    const copyHist = (row) => {
      const text = histOf(row);
      if (!text) return;
      if (typeof api.copyText === 'function') api.copyText(text);
      else if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).catch(() => {});
    };
    const histKeyDown = (e, row) => {
      // Only the row itself: a key pressed on a control inside it (today its Show button, later
      // a second one) is that control's own.
      if (e.target && e.target !== row) return;
      if (e.altKey) return;
      if ((e.metaKey || e.ctrlKey) && String(e.key).toLowerCase() === 'c') { e.preventDefault(); copyHist(row); return; }
      const rows = histRows();
      const i = rows.indexOf(row);
      if (i < 0) return;
      if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) {
        e.preventDefault();
        const to = e.key === 'Home' ? 0 : e.key === 'End' ? rows.length - 1
          : Math.min(rows.length - 1, Math.max(0, i + (e.key === 'ArrowDown' ? 1 : -1)));
        const next = rows[to];
        if (next) { for (const r of rows) r.tabIndex = r === next ? 0 : -1; next.focus(); }
      } else if (e.key === 'Enter') {
        const btn = row.querySelector('.btn');
        if (btn) { e.preventDefault(); btn.click(); }
      }
    };
    // TwinDesk Drive (shared/ui-drive.js): one-to-one and Multi-device alike; hidden where the state has none.
    const drive = UI.driveCard ? UI.driveCard(api, { tilde, manager: 'Finder' }) : null;
    // Waiting to send (shared/ui-outbox.js): sent while away, paused, cut off.
    const outbox = UI.outboxCard ? UI.outboxCard(api) : null;

    // Additional folders are shared only with explicitly chosen paired phones.
    const tr = (text, vars) => I18n.t(text, vars);
    const sharedList = el('div');
    const sharedStatus = el('div', { class: 'row hint', hidden: true, attrs: { role: 'status', 'aria-live': 'polite' } });
    let sharedState = null, sharedKey = '', editingFolder = '', selectedDevices = new Set(), sharedBusy = false;
    const manage = async (request) => {
      if (sharedBusy || !api.manageSharedFolders) return;
      sharedBusy = true;
      paintShares();
      let result;
      try { result = await api.manageSharedFolders(request); } catch (_) { result = { ok: false }; }
      sharedBusy = false;
      const messages = {
        duplicate: tr('This folder is already in the list.'),
        limit: tr('You can share up to 10 folders.'),
        invalid: tr('The folder or selected devices are no longer available.'),
      };
      sharedStatus.textContent = result?.ok || result?.why === 'cancelled' ? ''
        : messages[result?.why] || tr('Couldn’t update shared folders. Try again.');
      sharedStatus.hidden = !sharedStatus.textContent;
      if (result?.ok && request.do !== 'add') editingFolder = '';
      paintShares();
    };
    const addSharedFolder = UI.button(tr('Add folder…'), () => manage({ do: 'add' }), 'small');
    const sharedCard = UI.card(tr('Shared folders for phones'), [sharedList, sharedStatus], { actions: [addSharedFolder], cls: 'keep-on' });
    sharedCard.hidden = true;
    function paintShares() {
      if (!sharedState) return;
      const shares = sharedState.sharedFolderShares || [];
      const devices = sharedState.sharedFolderDevices || [];
      addSharedFolder.disabled = sharedBusy || shares.length >= 10;
      if (editingFolder && !shares.some((share) => share.id === editingFolder)) editingFolder = '';
      const rows = [];
      for (const share of shares) {
        const names = share.devices.map((id) => devices.find((device) => device.id === id)?.name || tr('Unavailable device'));
        const edit = UI.button(tr('Devices…'), () => {
          editingFolder = editingFolder === share.id ? '' : share.id;
          selectedDevices = new Set(share.devices);
          paintShares();
        }, 'small');
        edit.disabled = sharedBusy;
        edit.setAttribute('aria-expanded', String(editingFolder === share.id));
        const remove = UI.button(tr('Stop sharing'), () => manage({ do: 'remove', id: share.id }), 'small danger');
        remove.disabled = sharedBusy;
        rows.push(UI.row(share.folder.split('/').filter(Boolean).pop() || share.folder,
          `${tilde(share.folder)} · ${names.length ? names.join(', ') : tr('No devices selected')}`, [edit, remove], { literal: true }));
        if (editingFolder !== share.id) continue;
        for (const device of devices) {
          const check = el('input', { type: 'checkbox', attrs: { 'aria-label': device.name } });
          check.checked = selectedDevices.has(device.id);
          check.disabled = sharedBusy;
          check.onchange = () => { if (check.checked) selectedDevices.add(device.id); else selectedDevices.delete(device.id); };
          rows.push(el('label', { class: 'row', attrs: { 'data-literal': '' } }, [el('span', { class: 'text', text: device.name }), check]));
        }
        if (!devices.length) rows.push(UI.row(tr('No paired phones available'), ''));
        const save = UI.button(tr('Save'), () => manage({ do: 'setDevices', id: share.id, devices: [...selectedDevices] }), 'small primary');
        const cancel = UI.button(tr('Cancel'), () => { editingFolder = ''; paintShares(); }, 'small');
        save.disabled = sharedBusy;
        cancel.disabled = sharedBusy;
        rows.push(UI.row('', tr('Only selected phones can open this folder.'), [cancel, save]));
      }
      if (!shares.length) rows.push(UI.row(tr('Add a folder, then choose the phones that can open it.'), ''));
      sharedList.replaceChildren(...rows);
    }

    // Send files: drop zone + Choose…
    const zoneText = el('div', { class: 'big', text: I18n.t('Drop files or folders here') });
    const zone = el('div', { class: 'dropzone' }, [el('div', {}, [zoneText, el('div', { class: 'hint', text: I18n.t('Saved to Downloads on the other device') })])]);
    const sendBtn = UI.button(I18n.t('Choose…'), () => api.chooseSendFiles(sendIds()), 'small');
    const cancelSendBtn = UI.button(I18n.t('Cancel'), () => api.cancelSend(), 'small'); // what's on its way (not a drag)
    const sendRow = UI.row(I18n.t('Send files'), '', [cancelSendBtn, sendBtn], { literalHint: true });
    const sendBar = el('div', { class: 'bar' }, [el('span')]);
    sendBar.hidden = true;
    sendRow.querySelector('.text').append(sendBar);
    let canSend = false;
    zone.ondragover = (e) => { e.preventDefault(); if (canSend) zone.classList.add('over'); };
    zone.ondragleave = () => zone.classList.remove('over');
    zone.ondrop = (e) => {
      e.preventDefault();
      zone.classList.remove('over');
      // As an array: a FileList reaches the preload as a plain object, which can't be iterated.
      if (canSend) api.sendFiles(api.pathsOf([...e.dataTransfer.files]), sendIds());
    };
    // Dropping anywhere else in the window must not open the file.
    window.addEventListener('dragover', (e) => e.preventDefault());
    window.addEventListener('drop', (e) => e.preventDefault());

    // Copy and paste files with shortcuts
    const keysSw = UI.switch((v) => api.setFiles({ shortcuts: v }), { label: I18n.t('Copy and paste files') });
    const copyRec = UI.keyRecorder((v) => api.setFiles({ copyKeys: v }));
    const pasteRec = UI.keyRecorder((v) => api.setFiles({ pasteKeys: v }));
    const keysRow = UI.row(I18n.t('Copy and paste files'), '', [keysSw], { literalHint: true });
    const copyRow = UI.row(I18n.t('Copy'), '', [copyRec]);
    const pasteRow = UI.row(I18n.t('Paste'), '', [pasteRec], { literalHint: true });

    // Multi-device: who this computer takes files from, whose shared folders connect here, and which devices Send goes to.
    const kept = (k, d) => { try { const v = JSON.parse(localStorage.getItem(k) || 'null'); return v === 'all' || Array.isArray(v) ? v : d; } catch (_) { return d; } };
    const keepIt = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (_) { /* this window only */ } };
    const meshDevs = (s) => (UI.meshDevices ? UI.meshDevices(s, 'files', { in: !!(s.files && s.files.acceptDrops) }) : []);
    const recvPick = UI.pickRow ? UI.pickRow({
      label: I18n.t('Receive files from'), title: I18n.t('Receive files from'), devices: meshDevs,
      get: (s) => UI.takesFrom(meshDevs(s), !!(s.files && s.files.acceptDrops), kept('td.pick.files.in', 'all')), // what's really taken (#728)
      save: (sel, s) => {
        keepIt('td.pick.files.in', sel);
        if (sel === 'all') api.setFiles({ acceptDrops: true });
        for (const d of meshDevs(s)) { const want = sel === 'all' || sel.includes(d.id); if (d.in !== want) api.setConsent(d.id, 'files', 'in', want); }
      },
    }) : null;
    const foldersPick = UI.pickRow ? UI.pickRow({
      label: I18n.t('Show shared folders from'), title: I18n.t('Show shared folders from'), devices: meshDevs,
      get: (s) => ((s.smb || {}).from) || 'all',
      save: (sel) => api.setSmb({ from: sel }),
    }) : null;
    let sendSel = kept('td.pick.files.send', null);
    const sendPick = UI.pickRow ? UI.pickRow({
      label: I18n.t('Send to'), title: I18n.t('Send files to'), devices: meshDevs,
      get: (s) => sendSel || [((s.peers || []).find((p) => p.selected) || {}).id].filter(Boolean),
      save: (sel) => { sendSel = sel; keepIt('td.pick.files.send', sel); },
    }) : null;
    function sendIds() {
      if (!UI.inMesh || !UI.inMesh() || !lastFiles) return undefined;
      if (sendSel === 'all') return meshDevs(lastFiles).filter((d) => d.connected).map((d) => d.id);
      return Array.isArray(sendSel) ? sendSel : undefined;
    }
    let lastFiles = null;
    const meshFolders = UI.card(I18n.t('Across devices'), [recvPick && recvPick.el, foldersPick && foldersPick.el].filter(Boolean), { cls: 'keep-on' });
    const netFolders = UI.titled(I18n.t('Network folders'), UI.pair(
      UI.dir('m2w', [shareRow]),
      UI.dir('w2m', [acceptRow, pcRow, drivesBox]),
    ));
    const shelf = UI.shelfTab ? UI.shelfTab(api) : null;
    // File Sharing › Folder sync: one Galaxy folder into one Mac folder (mac/drop.js).
    let fsApproval = null;
    const fsSw = UI.switch((v) => {
      if (fsApproval) api.folderSync({ do: 'on', on: v, ...fsApproval });
    }, { label: I18n.t('Receive a folder') });
    const fsChoose = UI.button(I18n.t('Choose…'), () => api.folderSync({ do: 'folder' }), 'small');
    const fsRow = UI.row(I18n.t('Folder sync'), '', [fsChoose, fsSw], { literalHint: true });
    const fsNote = UI.row('', I18n.t('Changes on the Galaxy replace the Mac files. Deletions there leave the Mac copies.'));
    const fsCard = UI.card(I18n.t('Folder sync'), [fsRow, fsNote]);

    // Four tabs listed beside the page: File Sharing, TwinDesk Drive, Shared folders, Settings.
    // LocalSend-compatible devices (shared/ui-localsend.js) sit on File Sharing; phone folders on Shared folders.
    const lan = UI.localsend ? UI.localsend() : null;
    const sections = UI.tabbed('files', [
      { id: 'share', title: I18n.t('File Sharing'), cards: [
        UI.card(I18n.t('Send'), [...(sendPick ? [sendPick.el] : []), sendRow, zone, progress], { cls: 'keep-on' }),
        netFolders,
        fsCard,
        meshFolders,
        outbox ? outbox.card : null,
        ...(lan ? lan.els : []),
        UI.card(I18n.t('Recent'), [list], { actions: [
          UI.button(I18n.t('File Shelf'), () => api.showFileShelf(), 'small'),
          UI.button(I18n.t('Clear'), () => api.clearFiles(), 'small'),
        ] }),
      ] },
      { id: 'shelf', title: I18n.t('File Shelf'), cards: [shelf ? shelf.card : null] }, // shared/ui-shelf.js
      { id: 'drive', title: I18n.t('TwinDesk Drive'), cards: [drive ? drive.card : null] },
      { id: 'folders', title: I18n.t('Shared folders'), cards: [
        sharedCard,
        ...(drive ? [drive.folders, drive.invites] : []),
      ] },
      { id: 'settings', title: I18n.t('Settings'), cards: [
        UI.card(I18n.t('Shortcuts'), [keysRow, copyRow, pasteRow], { cls: 'keep-on' }),
        UI.card(I18n.t('Transfers'), [dragRow, encryptRow], { cls: 'keep-on' }),
        UI.card(I18n.t('Received files'), [
          folderRow,
          UI.row(I18n.t('Show in Finder'), '', [reveal]),
          UI.row(I18n.t('Put received files on the clipboard'), I18n.t('Files sent here are ready to paste with ⌘V'), [clipSw]),
        ]),
      ] },
    ]);
    body.append(sections);
    if (UI.shelfTabNew) UI.shelfTabNew(body, I18n.t('File Shelf')); // New until the tab is opened

    // State pushes carry fresh arrays. Compare the fields used by the table before
    // copying and sorting them, including changes that share a millisecond.
    const sameHistory = (items, prev) => items.length === prev.length && items.every((r, i) => {
      const p = prev[i];
      return r.at === p.at && r.name === p.name && r.ok === p.ok && r.path === p.path &&
        r.where === p.where && r.error === p.error;
    });
    let history = null;
    let progressLines = [], progressLocale;
    return (s) => {
      sharedState = s;
      const sharedHide = !api.manageSharedFolders || !Array.isArray(s.sharedFolderShares);
      if (sharedCard.hidden !== sharedHide) sharedCard.hidden = sharedHide;
      const nextSharedKey = JSON.stringify([s.sharedFolderShares, s.sharedFolderDevices]);
      if (nextSharedKey !== sharedKey) {
        sharedKey = nextSharedKey;
        paintShares();
      }
      if (lan) lan.update(s);
      const f = s.files;
      const m = s.smb;
      if (!f || !m) return;
      sections.spy();
      lastFiles = s;
      const inMesh = !!(UI.inMesh && UI.inMesh());
      if (netFolders.hidden !== inMesh) netFolders.hidden = inMesh; // Multi-device: Across devices says it per device
      if (meshFolders.hidden !== !inMesh) meshFolders.hidden = !inMesh;
      // Unencrypted transfers (fxPlain) are one-to-one only: Multi-device's file engine has no
      // plain key (docs/mesh.md), so this switch could not change anything there. The row is
      // hidden when it is made; the window's mode is fixed, so only a differing value is written.
      if (encryptRow.hidden !== inMesh) encryptRow.hidden = inMesh;
      for (const r of [recvPick, foldersPick, sendPick]) if (r) r.render(s);
      if (drive) drive.update(s);
      if (shelf) shelf.update(s);
      if (outbox) outbox.update(f);
      const pc = UI.peer(s).name;
      const fss = s.folderSync;
      fsApproval = fss?.pair ? { pair: fss.pair, sel: fss.selected } : null;
      if (fsCard.hidden !== !fss) fsCard.hidden = !fss;
      if (fss) {
        fsSw.set(fss.on);
        // Approval is for the folder the Galaxy announced; nothing to approve until it does.
        fsSw.disable(!fsApproval || !fss.folder || (!fss.on && !fss.selected));
        fsRow.setHint(!fss.folder ? I18n.t('Choose a folder on this Mac')
          : fss.changed ? I18n.t('The Galaxy chose another folder. Turn this on to allow it.')
            : !fss.on && !fss.selected ? I18n.t('Turn on Folder sync on the Galaxy first.') : tilde(fss.folder));
        fsRow.hint.classList.toggle('bad', fss.on && !fss.approved);
        if (fsNote.hidden !== !fss.peer) fsNote.hidden = !fss.peer;
      }
      // Send files
      canSend = !!s.client;
      // Not connected: they wait for the device last connected (shared/outbox.js), when that's on.
      const later = !s.client && f.outboxHours !== 0 && !!f.outboxPeer;
      zone.classList.toggle('off', !canSend && !later);
      const zoneTextNow = canSend ? I18n.t('Drop files or folders here') : later ? I18n.t('Drop files here: they go when {device} connects', { device: f.outboxPeer }) : I18n.t('Connect to send files');
      if (zoneText.textContent !== zoneTextNow) zoneText.textContent = zoneTextNow;
      canSend = canSend || later;
      if (sendBtn.disabled !== !canSend) sendBtn.disabled = !canSend;
      // A batch is one entry (mac/filesend.js): its files left and its bytes.
      const outB = f.outBatches || [];
      // A batch of one shows its file; of several, its item count. Two rows can read the same,
      // so each Pause's accessible name adds its place among the pausable rows when it does.
      const outFile = (b) => (b.items > 1 ? I18n.t('{count} items', { count: b.items }) : b.name);
      const out = outB.reduce((a, b) => [a[0] + b.sent, a[1] + b.bytes], f.sending.reduce((a, r) => [a[0] + r.sent, a[1] + r.size], [0, 0]));
      const outCount = f.sending.length + (f.sendingMore || 0) + outB.reduce((n, b) => n + b.left, 0);
      if (sendBar.hidden !== !outCount) sendBar.hidden = !outCount;
      const cancelHide = !(outB.length || f.sending.length || f.sendingMore);
      if (cancelSendBtn.hidden !== cancelHide) cancelSendBtn.hidden = cancelHide;
      sendBar.firstChild.style.width = `${Math.floor((100 * out[0]) / Math.max(1, out[1]))}%`;
      sendRow.setHint(outCount ? I18n.t(outCount === 1 ? 'Sending {count} file to {device}' : 'Sending {count} files to {device}', { count: outCount, device: pc }) : canSend ? I18n.t('To {device}', { device: pc }) : '');
      // Shortcuts
      const ck = f.clip || {};
      keysSw.set(f.shortcuts !== false);
      copyRec.set(f.copyKeys);
      pasteRec.set(f.pasteKeys);
      keysRow.setHint(ck.error || I18n.t('Select files, press {copy}, then {paste} on {device}', { copy: UI.keysLabel(f.copyKeys), paste: UI.keysLabel(f.pasteKeys), device: pc }));
      keysRow.hint.classList.toggle('bad', !!ck.error);
      pasteRow.setHint(ck.pasting ? I18n.t('Pasting…')
        : ck.incoming ? I18n.t('{device} copied {items} · press {keys}', { device: pc, items: ck.incoming.name || I18n.t('{count} items', { count: ck.incoming.items }), keys: UI.keysLabel(f.pasteKeys) })
          : I18n.t('Into the app in front (a chat, a mail…), or the Finder folder in front, else the Desktop'));
      dragSw.set(f.dragEdge !== false);
      encryptSw.set(f.plain !== true);
      encryptRow.setHint(f.plain === true ? I18n.t('Off: files cross the network unencrypted, so others on it can read them (changes are still caught). Turn it off on both computers; a phone follows its computer.') : I18n.t('Files are encrypted on the way, like everything else'));
      encryptRow.hint.classList.toggle('bad', f.plain === true);
      dragRow.setHint(f.dragEdge !== false && !f.peerDrag ? I18n.t('Turned off on {device}', { device: pc }) : I18n.t('Drag through the screen edge and drop anywhere'));
      shareSw.set(m.sharing);
      shareSw.disable(m.shareBusy);
      if (chooseBtn.disabled !== !!m.shareBusy) chooseBtn.disabled = !!m.shareBusy;
      shareRow.setHint(m.shareBusy ? I18n.t('Waiting for your password…')
        : m.shareError ? I18n.t('Couldn’t share: {error}', { error: m.shareError })
          : tilde(m.folder || m.defaultFolder));
      acceptSw.set(f.acceptDrops);
      pcSw.set(m.connectPc);
      if (openBtn.hidden !== (!m.mounted && !m.wifi)) openBtn.hidden = !m.mounted && !m.wifi;
      drawDrives(api.openDrive && Array.isArray(m.drives) ? m.drives.filter((d) => (d.drive || d.path) && !d.selected) : []);
      pcRow.setHint(!m.connectPc ? ''
        : m.mounted ? I18n.t('In Finder’s sidebar')
          : m.mounting ? I18n.t('Connecting…')
            : m.wifi ? I18n.t('Over Bluetooth: Open connects it with Wi-Fi Direct')
            : m.mountError ? I18n.t('Couldn’t connect: {error}', { error: m.mountError })
              : I18n.t('Waiting for {device} to share a folder', { device: pc }));
      reveal.set(f.reveal);
      clipSw.set(!!f.clipReceived);
      folderRow.setHint(tilde(f.folder || f.defaultFolder));
      // Files on their way: a batch as one line, a few single files, the rest counted. Redrawn only
      // when a line changes (10,000 small files made it jump for each one).
      const pctOf = (n, of) => Math.min(99, Math.floor((100 * n) / Math.max(1, of)));
      const lines = [
        ...(f.inBatches || []).map((b) => I18n.t(b.kind === 'paste' ? (b.count === 1 ? 'Pasting {count} file from {name} · {percent} %' : 'Pasting {count} files from {name} · {percent} %')
          : b.count === 1 ? 'Receiving {count} file from {name} · {percent} %' : 'Receiving {count} files from {name} · {percent} %',
        { count: b.count, name: pc, percent: b.bytes ? pctOf(b.got, b.bytes) : pctOf(b.done, b.count) })),
        ...f.receiving.map((r) => I18n.t('Receiving {file}  {progress}%', { file: r.name, progress: pctOf(r.got, r.size) })),
        ...(f.receivingMore ? [I18n.t('{count} more files waiting', { count: f.receivingMore })] : []),
        ...outB.map((b) => {
          const file = outFile(b);
          const text = I18n.t('Sending {file} to {name} · {percent} %', { file, name: pc, percent: pctOf(b.sent, b.bytes) });
          return b.canPause && b.id ? { text, pause: b.id, file } : text;
        }),
        ...f.sending.map((r) => I18n.t('Sending {file}  {progress}%', { file: r.name, progress: pctOf(r.sent, r.size) })),
        ...(f.sendingMore ? [I18n.t('{count} more files waiting', { count: f.sendingMore })] : []),
      ];
      // Plain progress notes can change in place. Rebuild controls only when their
      // rows change, and only then disambiguate the spoken names in display order.
      if (progressLocale === I18n.locale && lines.length === progressLines.length && lines.every((l, i) => {
        const old = progressLines[i];
        return typeof l === 'string' ? typeof old === 'string'
          : l.pause === old.pause && l.file === old.file && l.text === old.text;
      })) {
        lines.forEach((l, i) => {
          if (typeof l === 'string' && l !== progressLines[i]) progress.children[i].textContent = l;
        });
      } else {
        const labels = ordinalLabels(lines.filter((l) => typeof l !== 'string').map((l) => l.file), I18n.t);
        let labelIndex = 0;
        // Keep focus on the same batch's Pause, never on another transfer.
        const wasOn = document.activeElement && document.activeElement.dataset ? document.activeElement.dataset.pauseBatch : '';
        const pauses = new Map();
        // A Send files batch has Pause: the rest waits under Waiting to send.
        progress.replaceChildren(...lines.map((l) => {
          if (typeof l === 'string') return UI.note('info', l, { literal: true });
          const pause = UI.button(I18n.t('Pause'), () => api.pauseSend(l.pause), 'small');
          // Every Pause reads the same; the row's file (or its place among equal ones) names it.
          pause.setAttribute('aria-label', `${I18n.t('Pause')}: ${I18n.t('Sending {file}', { file: labels[labelIndex++] })}`);
          pause.dataset.pauseBatch = l.pause;
          pauses.set(l.pause, pause);
          return UI.row(l.text, '', [pause], { literal: true });
        }));
        if (wasOn && pauses.has(wasOn)) pauses.get(wasOn).focus({ preventScroll: true });
      }
      progressLines = lines;
      progressLocale = I18n.locale;

      const tick = Math.floor(Date.now() / 15000);
      if (history && history.pc === pc && history.locale === I18n.locale &&
          sameHistory(f.recent, history.recent) && sameHistory(f.sent, history.sent)) {
        // A clock tick changes only the age, never the row or its focused Show button.
        if (tick !== history.tick) {
          for (const { hint, where, at } of history.hints) {
            const text = `${where}, ${UI.ago(at)}`;
            if (hint.textContent !== text) hint.textContent = text;
          }
          history.tick = tick;
        }
        return;
      }
      const recent = f.recent.map((r, index) => ({ ...r, dir: 'in', index }));
      const sent = f.sent.map((r) => ({ ...r, dir: 'out' }));
      const items = [...recent, ...sent].sort((a, b) => b.at - a.at).slice(0, 30);
      const hints = [];
      // A rebuild must not move the keyboard: the row that had it gets it back, by identity.
      const active = document.activeElement;
      const activeRow = active?.closest('.hist-item');
      const activeKey = activeRow?.parentNode === list ? activeRow.dataset.histKey : '';
      const rows = items.map((r) => {
        const where = r.ok ? (r.dir === 'in' ? tilde(r.path) : r.where || pc) : I18n.t('Failed: {error}', { error: r.error });
        const show = r.dir === 'in' && r.ok
          ? UI.button(I18n.t('Show'), () => api.revealDrop(r.index), 'small') : null;
        const hint = el('div', { class: 'hint', text: `${where}, ${UI.ago(r.at)}` });
        hints.push({ hint, where, at: r.at });
        const row = el('div', { class: 'hist-item', attrs: { role: 'row' } }, [
          el('span', { class: `hist-dir ${r.dir}`, attrs: { role: 'cell', 'aria-hidden': 'true' }, title: UI.fill(r.dir === 'out' ? I18n.t('Sent to {name}') : I18n.t('From {name}')) }, [UI.icon(r.dir === 'out' ? 'up' : 'down')]),
          el('div', { class: 'hist-text', attrs: { role: 'cell' } }, [
            el('div', { class: 'hist-preview', text: r.name }),
            hint,
          ]),
          el('span', { attrs: { role: 'cell' } }, [show]),
        ]);
        row.dataset.histKey = `${r.dir}\u0000${r.at}\u0000${r.name}`;
        row.dataset.name = r.name || '';
        // What ⌘C copies is the real place, not the shortened one the row shows.
        row.dataset.path = r.ok ? (r.dir === 'in' ? r.path : r.where || pc) : `${I18n.t('Failed: {error}', { error: r.error })}`;
        row.addEventListener('keydown', (e) => histKeyDown(e, row));
        return row;
      });
      const again = activeKey && rows.find((r) => r.dataset.histKey === activeKey);
      for (const row of rows) row.tabIndex = row === (again || rows[0]) ? 0 : -1;
      list.replaceChildren(listHead, ...(rows.length ? rows : [UI.row(I18n.t('Nothing yet'), '')]));
      history = { recent, sent, pc, locale: I18n.locale, tick, hints };
      if (again) (active === activeRow ? again : again.querySelector('.btn') || again).focus({ preventScroll: true });
    };
  },
});
