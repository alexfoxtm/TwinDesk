// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Phone Files page (Mac, PC and Linux): the phone's storage, folder by folder, through TwinDesk on
// the phone with All files access (Hub.kt, FsBrowse.kt there), so no ADB: Mount is the drive in the
// file manager, through ADB. Open a folder, Save files and folders here (into Downloads, as Send
// does), Upload into the folder that's open (or drop files on it), New folder, Rename, Move, Delete.
// On USB, Wi-Fi or Wi-Fi Direct; over Bluetooth it says so, with Connect with Wi-Fi Direct.
// Shared folders (shared/foldershare.js), both ways: the folder the phone shares opens here in the
// file manager, and a folder here shows in the phone's Files app.
'use strict';

(() => {
  const tr = (text, vars) => window.I18n ? window.I18n.t(text, vars)
    : text.replace(/\{(\w+)\}/g, (m, k) => vars && Object.prototype.hasOwnProperty.call(vars, k) ? String(vars[k]) : m);

UI.tab({
  id: 'pfiles',
  group: 'Phone',
  order: 8,
  title: tr('Phone Files'),
  icon: 'folder',
  color: 'linear-gradient(#64d2ff, #0a84ff)',
  desc: tr('Browse the phone’s storage and copy files both ways. No wireless debugging needed.'),
  for: ['android', 'ios'], // a phone's: Android, iPhone or iPad (shared/ui-kinds.js)
  badge: (s) => (s.hub && s.hub.files ? 'on' : ''),
  build(body, page) {
    const { el, api } = UI;
    const top = UI.hubTop('files');
    const wifi = UI.wifiGate();
    // The page's switch is a row of the page, with its label beside it (HIG: a switch has a
    // visible label), not a bare control in the header.
    const filesSw = UI.switch((v) => api.hub({ do: 'set', what: 'files', on: v }), { label: tr('Phone files') });
    // The phone's name, not the row's template: UI.fill would read {phone} from UI.peer, where
    // phone is a boolean (it would say "on true"). The hint is literal and refreshed on render.
    const masterRow = UI.row(tr('Phone files'), tr('Browse and copy files on {phone}', { phone: UI.phoneName(UI.state) }), [filesSw], { literalHint: true });

    let cwd = '';
    let items = []; // {name, dir, size, at, n}
    let hidden = false;
    let asking = null; // the fs.list request: { path, owner, epoch, pending }
    const chosen = new Set(); // names in cwd
    let anchor = null; // last plain-selected name in cwd for Shift-click range
    let confirmDelete = false;
    let editing = null; // { a, name, dir } for the inline rename or move field
    let paintedEditing = null; // the editing state the list was last drawn with
    let editorDraft = null; // { edit, id, value, start, end, direction }: what was typed, for the same field's rebuild
    let listEpoch = 0; // bumped when the device or folder changes: a name cannot carry focus across
    let refs = 0;
    let ownerKey = null; // the device and session the rows, selection and editor belong to
    let confirmOwner = null; // the owner an armed Delete was asked for

    function clearSelection() {
      chosen.clear();
      anchor = null;
      confirmDelete = false;
      confirmOwner = null;
      editing = null;
    }

    const crumbs = el('div', { class: 'hub-crumbs', attrs: { 'data-literal': '' } });
    const upBtn = UI.button('‹', () => cwd && open(cwd.split('/').slice(0, -1).join('/')), 'small');
    upBtn.title = tr('Up');
    const refreshBtn = UI.button(tr('Refresh'), () => open(cwd), 'small');
    const hiddenBtn = UI.button(tr('Hidden'), () => { hidden = !hidden; hiddenBtn.classList.toggle('on', hidden); open(cwd); }, 'small');
    hiddenBtn.title = tr('Show files whose names start with a dot');
    const mkdirBtn = UI.button(tr('New Folder'), () => { newRow.hidden = false; newName.value = tr('New Folder'); newName.select(); newName.focus(); }, 'small');
    const uploadBtn = UI.button(tr('Upload…'), () => {
      if (syncOwner()) return paint(); // the open folder may be the previous owner's
      api.hub({ do: 'upload', path: cwd });
    }, 'small primary');
    const fileControls = [upBtn, crumbs, el('span', { class: 'hub-grow' }), hiddenBtn, refreshBtn, mkdirBtn, uploadBtn];
    const gear = UI.gearButton(() => showSettings(true));
    const bar = el('div', { class: 'hub-media-bar' }, [...fileControls, gear]);

    // What's chosen: Save, Rename and Move (one), Delete (asks once more).
    const selText = el('span', { class: 'hint' });
    const saveBtn = UI.button(tr('Save'), () => save([...chosen]), 'small primary');
    const editChosen = (a) => {
      if (syncOwner()) return paint(); // the choice it would edit is not the new owner's
      const name = [...chosen][0];
      const it = items.find((x) => x.name === name);
      editing = { a, name, dir: !!(it && it.dir) };
      paint();
    };
    const renameBtn = UI.button(tr('Rename'), () => editChosen('rename'), 'small');
    const moveBtn = UI.button(tr('Move to…'), () => editChosen('move'), 'small');
    const deleteBtn = UI.button(tr('Delete'), () => {
      // A reconnect can change the owner before its redraw: retire the old rows, selection
      // and editor first, so neither this arming nor a second click can apply them.
      if (syncOwner()) return paint();
      if (!chosen.size) return paintChosen();
      if (!confirmDelete) { confirmDelete = true; confirmOwner = deviceKey(); return paint(); }
      // The rows it was armed for may belong to a phone or session that is gone, even before
      // the next redraw: never delete from the one that replaced it.
      if (confirmOwner !== deviceKey()) { confirmDelete = false; confirmOwner = null; return paintChosen(); }
      act({ a: 'delete', path: cwd, paths: [...chosen].map(join) });
      clearSelection();
      paintChosen();
    }, 'small');
    const allBtn = UI.button(tr('All'), () => chooseAll(), 'small');
    const clearBtn = UI.button(tr('Done'), () => { clearSelection(); paintChosen(); }, 'small');
    const folderBtn = UI.saveFolderButton();
    const folderRow = UI.saveFolderRow();
    const selBar = el('div', { class: 'hub-media-bar hub-fs-sel' }, [selText, el('span', { class: 'hub-grow' }), folderBtn, saveBtn, renameBtn, moveBtn, deleteBtn, allBtn, clearBtn]);

    // A new folder, named here.
    const newName = el('input', { class: 'hub-input hub-grow', type: 'text', attrs: { 'aria-label': tr('Folder name'), maxlength: '255' } });
    const newRow = el('div', { class: 'hub-media-bar hub-fs-new', hidden: true }, [UI.icon('folder', 'hub-fs-ico'), newName,
      UI.button(tr('Create'), () => mkdir(), 'small primary'), UI.button(tr('Cancel'), () => { newRow.hidden = true; }, 'small')]);
    newName.addEventListener('keydown', (e) => { if (e.key === 'Enter') mkdir(); else if (e.key === 'Escape') newRow.hidden = true; });

    // The phone's storage is a table (HIG › Lists and tables): a header row, then one row per
    // item. The checkbox cell selects; the name cell opens a folder or shows the item; the
    // actions cell saves it. Arrow keys move between rows, Return opens, ⌫ deletes the chosen
    // ones and ⌘C copies their names.
    const list = el('div', { class: 'hub-list hub-fs-list', attrs: { role: 'table', 'aria-label': tr('Files on {phone}', { phone: UI.phoneName(UI.state) }) } });
    const listHead = el('div', { class: 'hub-fs-head', attrs: { role: 'row' } }, [
      el('span', { class: 'hub-fs-col-name', attrs: { role: 'columnheader' }, text: tr('Name') }),
      el('span', { class: 'hub-fs-col-actions', attrs: { role: 'columnheader' }, text: tr('Actions') }),
    ]);
    // The status line keeps the exact text it shows, names and paths included. A separate polite
    // region announces the same events in generic words, so a screen reader never reads a file
    // name, a folder or a raw error aloud.
    const status = el('div', { class: 'hint hub-fs-status', attrs: { 'data-literal': '' } });
    const live = el('div', { class: 'hub-fs-live', attrs: { 'data-literal': '', role: 'status', 'aria-live': 'polite' } });
    const announce = (text) => { live.textContent = text; };
    const listCard = UI.card('', [list]); // the header row is the table's first row, drawn by paint()
    const browser = el('div', { class: 'hub-fs-browser', hidden: true }, [selBar, newRow, listCard, status, live]);
    const wrap = el('div', { class: 'hub-fs' }, [bar, browser]);
    // Shared folders work independently of the switch and All files access.
    const fm = navigator.platform.startsWith('Mac') ? 'Finder' : navigator.platform.startsWith('Win') ? tr('Explorer') : tr('the file manager');
    const openBtn = UI.button(tr('Open'), () => api.hub({ do: 'share', a: 'open' }), 'small primary');
    const ejectBtn = UI.button(tr('Eject'), () => api.hub({ do: 'share', a: 'unmount' }), 'small');
    const autoSw = UI.switch((v) => api.hub({ do: 'share', a: 'auto', on: v }), { label: tr('Open the phone’s shared folder when it shares one') });
    const phoneRow = UI.row(tr('The phone’s shared folder'), '', [openBtn, ejectBtn, autoSw], { literal: true });
    const chooseBtn = UI.button(tr('Choose…'), () => api.hub({ do: 'share', a: 'choose' }), 'small');
    const defaultBtn = UI.button(tr('Default'), () => api.hub({ do: 'share', a: 'default' }), 'small');
    const serveSw = UI.switch((v) => api.hub({ do: 'share', a: 'serve', on: v }), { label: tr('Share a folder with the phone') });
    const mineRow = UI.row(tr('Share a folder with the phone'), '', [chooseBtn, defaultBtn, serveSw], { literal: true });
    const shareCard = UI.card(tr('Shared folders'), [phoneRow, mineRow], { cls: 'keep-on' });
    const saveCard = UI.card(tr('Saving'), [folderRow], { cls: 'keep-on' });
    // Explorer's Import from phone (Windows: right-click a folder › TwinDesk): Save goes there.
    const importRow = UI.row('', tr('Choose files on the phone, then Import. They go into this folder.'), [UI.button(tr('Cancel'), () => api.importCancel && api.importCancel(), 'small')]);
    importRow.label.setAttribute('data-literal', '');
    const importCard = UI.card('', [importRow], { cls: 'import-card' });
    importCard.hidden = true;
    let importTo = null;
    const main = el('div', { class: 'gear-main' }, [masterRow, wifi.el, top.el, importCard, wrap]);
    const back = UI.button(tr('Back'), () => showSettings(false), 'small');
    const settings = el('div', { class: 'gear-settings', hidden: true }, [
      el('div', { class: 'feed-back' }, [back]), saveCard, shareCard,
    ]);
    function showSettings(on, focus = true) {
      settings.hidden = !on;
      main.hidden = on;
      if (focus) (on ? back : gear).focus();
    }
    body.append(main, settings);
    const tilde = (p) => String(p || '').replace(/^(\/Users\/[^/]+|\/home\/[^/]+|[A-Z]:\\Users\\[^\\]+)/, '~');
    function renderShare(s) {
      const sh = s.hub && s.hub.share;
      if (shareCard.hidden !== !sh) shareCard.hidden = !sh; // over Bluetooth too: Open moves the session onto Wi-Fi Direct first
      if (shareCard.hidden) return;
      const ph = UI.phoneName(s);
      const p = sh.phone;
      phoneRow.label.textContent = tr('{phone}’s shared folder', { phone: ph });
      autoSw.set(p.auto);
      openBtn.hidden = !p.offered;
      openBtn.disabled = !!p.busy;
      openBtn.textContent = p.mounted ? tr('Show in {manager}', { manager: fm === tr('the file manager') ? tr('Files') : tr(fm) }) : tr('Open');
      ejectBtn.hidden = !p.mounted;
      phoneRow.setHint(tr(p.message || '') || (p.busy === 'mounting' ? tr('Opening…') : p.busy === 'wifi' ? tr('Connecting with Wi-Fi Direct…')
        : p.wifi ? tr('“{folder}”: Open connects with Wi-Fi Direct and shows it in {manager}', { folder: p.name, manager: tr(fm) })
        : !p.offered ? tr('None shared: on {phone}, TwinDesk › File access › Share a folder', { phone: ph })
          : p.mounted ? tr(fm === 'Finder' ? '“{folder}”, in {manager} under Locations' : '“{folder}”, in {manager}', { folder: p.name, manager: tr(fm) }) : tr('“{folder}”: Open shows it in {manager}', { folder: p.name, manager: tr(fm) })));
      phoneRow.hint.classList.toggle('bad', !!p.message);
      const m = sh.mine;
      mineRow.label.textContent = tr('Share a folder with {phone}', { phone: ph });
      serveSw.set(m.on);
      mineRow.setHint(m.error ? tr('Couldn’t share: {error}', { error: m.error }) : m.on ? tr(UI.onBle(s) ? '{folder}: in {phone}’s Files app and file pickers, over Wi-Fi Direct (Open on the phone connects it)' : '{folder}: in {phone}’s Files app and file pickers', { folder: tilde(m.folder), phone: ph }) : tilde(m.folder));
      mineRow.hint.classList.toggle('bad', !!m.error);
    }

    const join = (name) => (cwd ? `${cwd}/${name}` : name);
    const ref = () => `fs${++refs}`;
    const act = (m) => {
      if (syncOwner()) return paint(); // an action from before the reconnect is not the new owner's
      UI.hubAsk({ t: 'fs.do', ref: ref(), ...m });
    };
    // The phone and the session identify the device: a reconnect is a new one for focus.
    const deviceKey = () => {
      const h = UI.state && UI.state.hub;
      return h ? `${h.deviceId || ''}\u0000${h.session == null ? '' : h.session}` : '';
    };
    // What an inline field belongs to. A rebuild keeps what was typed only when every
    // part matches, so a name that changes kind, another folder, or a new session of
    // the same phone (even without a device-change event) cannot carry it over.
    const editorId = (edit) => ({ device: deviceKey(), folder: cwd, epoch: listEpoch, name: edit.name, dir: edit.dir, a: edit.a });
    const sameEditorId = (x, y) => !!x && !!y && x.device === y.device && x.folder === y.folder && x.epoch === y.epoch
      && x.name === y.name && x.dir === y.dir && x.a === y.a;
    // Everything the page holds for a phone belongs to that phone and session. A reconnect is a
    // new owner even when its device id is the same, and it sends no device-change event: the
    // rows, the selection, the anchor, an armed Delete and the inline editor all go with it.
    function retireOwner() {
      ownerKey = deviceKey();
      items = [];
      rows = [];
      tabStop = null;
      listEpoch++;
      clearSelection();
      editorDraft = null;
      paintedEditing = null;
      // The old owner's folder is not a path on the new one: a request for it would
      // ask phone B for phone A's directory. Start again at this one's storage top.
      cwd = '';
      asking = null;
      newRow.hidden = true;
      loaded = false;
      // The rows, breadcrumbs and status line are the old owner's: take them out now, not at
      // the next paint, so nothing still attached can be clicked or read for the new one.
      list.replaceChildren();
      crumbs.replaceChildren();
      status.textContent = '';
      // An armed Delete and its prompt are the old owner's too: clear them now, so no
      // stale "Delete X?" is read or clicked while waiting for the next paint.
      selBar.hidden = true;
      paintDelete();
    }
    function syncOwner() {
      const key = deviceKey();
      if (ownerKey === null) { ownerKey = key; return false; }
      if (ownerKey === key) return false;
      retireOwner();
      return true;
    }

    // A row may act only while it is still in the list and still belongs to the owner and
    // folder drawn now: a reconnect can retire it before any redraw reaches the DOM.
    const rowLive = (r) => !!r && !!r._fsId && list.contains(r) && r._fsId.device === deviceKey()
      && r._fsId.folder === cwd && r._fsId.epoch === listEpoch;
    // A click on a row that is no longer live never acts for the new owner; it retires the
    // previous owner's rows and state first, as the redraw would have.
    function rowAct(r, fn) {
      if (rowLive(r)) return fn();
      if (syncOwner()) paint();
    }

    // A breadcrumb acts only while it is still the chain drawn for this owner and folder
    // generation: a reconnect or a repaint can retire it before it is clicked.
    const crumbLive = (b) => !!b && !!b._fsCrumb && crumbs.contains(b)
      && b._fsCrumb.device === deviceKey() && b._fsCrumb.epoch === listEpoch;
    function crumbAct(b, path) {
      if (crumbLive(b)) return open(path);
      if (syncOwner()) paint();
    }

    // One fs.list in flight, with what it was asked for. An answer carries only its path, so
    // the request's owner and folder generation are what tell it from the new owner's.
    function askList() {
      asking = { path: cwd, owner: deviceKey(), epoch: listEpoch, pending: true };
      UI.hubAsk({ t: 'fs.list', path: cwd, hidden });
    }

    function open(path) {
      if (syncOwner()) path = cwd; // a stale row's folder is not this owner's: its root is
      if (path !== cwd) { items = []; listEpoch++; } // the old rows belong to a different folder
      cwd = path;
      clearSelection();
      newRow.hidden = true;
      askList();
      paint();
    }

    function mkdir() {
      const name = newName.value.trim();
      if (!name || /[/\\]/.test(name)) return newName.focus();
      act({ a: 'mkdir', path: cwd, name });
      newRow.hidden = true;
    }

    function save(names) {
      if (syncOwner()) return paint(); // the rows it was chosen from may be gone
      // A name from a listing that is no longer open is not saved from it. One Set of the
      // open names keeps Save all linear in a 5000-entry folder.
      const openNames = new Set(items.map((x) => x.name));
      names = names.filter((n) => openNames.has(n));
      if (!names.length) return;
      UI.hubAsk({ t: 'fs.save', paths: names.map(join) });
      status.textContent = tr(names.length === 1 ? 'Saving {file} to {me}’s {folder}…' : 'Saving {count} items to {me}’s {folder}…', { file: names[0], count: names.length, me: UI.fill('{me}'), folder: UI.receivedName(UI.state) });
      announce(tr('Saving'));
      clearSelection();
      paintChosen();
    }

    function setChoice(name, selected) {
      if (selected) {
        chosen.add(name);
        anchor = name;
      } else {
        chosen.delete(name);
        if (anchor === name) anchor = null;
      }
      confirmDelete = false;
      paintChosen(name);
    }

    function toggleChoice(name) {
      setChoice(name, !chosen.has(name));
    }

    function shiftSelect(name) {
      const to = items.findIndex((x) => x.name === name);
      if (to < 0) return;
      const from = anchor ? items.findIndex((x) => x.name === anchor) : -1;
      if (from < 0) return setChoice(name, true);
      const lo = Math.min(from, to);
      const hi = Math.max(from, to);
      for (let i = lo; i <= hi; i++) chosen.add(items[i].name);
      confirmDelete = false;
      paintChosen();
    }

    function chooseAll() {
      if (syncOwner()) return paint(); // never choose the previous owner's rows
      for (const x of items) chosen.add(x.name);
      confirmDelete = false;
      paintChosen();
    }

    // Ctrl+A (⌘A) on this page chooses every row, unless typing in a field. A row checkbox
    // keeps focus after a selection, so it is not a typing field: it lets the shortcut
    // through, while the new-folder and rename inputs, a switch and editable content keep
    // their own select-all.
    document.addEventListener('keydown', (e) => {
      if (page.hidden || main.hidden || browser.hidden || !(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== 'a') return;
      const field = e.target.closest('input,textarea,[contenteditable]');
      if (field && !(field === e.target && field.classList.contains('hub-fs-check'))) return;
      if (!items.length) return;
      e.preventDefault();
      chooseAll();
    });

    // ---- the list as a table ----
    // Keep the array built by paint until the list is replaced or its owner retires.
    let rows = [];
    let tabStop = null;
    let activeRowName = ''; // the row that holds the list's one tab stop
    function moveTabStop(r) {
      if (r === tabStop || !list.contains(r)) return;
      if (tabStop) tabStop.tabIndex = -1;
      tabStop = r;
      tabStop.tabIndex = 0;
      activeRowName = r._fsName;
    }
    function moveRow(from, key) {
      const i = rows.indexOf(from);
      if (i < 0) return;
      const to = key === 'Home' ? 0 : key === 'End' ? rows.length - 1
        : Math.min(rows.length - 1, Math.max(0, i + (key === 'ArrowDown' ? 1 : -1)));
      const target = rows[to];
      target.focus();
      if (document.activeElement === target) moveTabStop(target);
    }
    // One tab stop for the table: the row the keyboard is on, else the last one it was on,
    // else the first. Called after every rebuild, which replaces the row nodes.
    function setRoving() {
      const focused = document.activeElement;
      tabStop = rows.find((r) => r.contains(focused)) || rows.find((r) => r._fsName === activeRowName) || rows[0];
      for (const r of rows) r.tabIndex = r === tabStop ? 0 : -1;
      if (tabStop) activeRowName = tabStop._fsName;
    }
    // ⌘C copies what is chosen, else the row under the keyboard: its name, one per line.
    // api.copyText is the window's clipboard; the browser's is the fallback.
    function copyNames(names) {
      const text = names.join('\n');
      if (!text) return;
      if (typeof api.copyText === 'function') api.copyText(text);
      else if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).catch(() => {});
      announce(tr('Copied'));
    }
    // The keyboard of one row: ↑/↓/Home/End move, Return opens a folder or saves a file,
    // ⌫ deletes what is chosen, ⌘C copies. Space stays the checkbox's own.
    function rowKeys(r, it, check) {
      return (e) => {
        // Only the row itself: a key pressed in a control inside it (the editor's field, its
        // Rename or Cancel, a folder's Open, a file's Save, the checkbox) belongs to that control.
        if (e.target && e.target !== r) return;
        if (e.altKey) return;
        const meta = e.metaKey || e.ctrlKey;
        if (meta) {
          if (String(e.key).toLowerCase() !== 'c') return;
          e.preventDefault();
          copyNames(chosen.size ? [...chosen] : [it.name]);
          return;
        }
        if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) {
          activeRowName = it.name;
          e.preventDefault();
          moveRow(r, e.key);
        } else if (e.key === 'Enter') {
          e.preventDefault();
          if (!rowLive(r)) { if (syncOwner()) paint(); return; }
          if (it.dir) open(join(it.name));
          else save([it.name]);
        } else if (e.key === 'Backspace' || e.key === 'Delete') {
          if (!chosen.size) return;
          e.preventDefault();
          deleteBtn.onclick();
        } else if (e.key === ' ') {
          // The row is the tab stop, so Space is its selection toggle (the checkbox's own key).
          e.preventDefault();
          check.checked = !check.checked;
          if (typeof check.onchange === 'function') check.onchange();
        }
      };
    }

    function row(it, draft) {
      const check = el('input', { type: 'checkbox', class: 'hub-fs-check', attrs: { 'data-literal': '', 'aria-label': tr('Choose {file}', { file: it.name }) } });
      check.checked = chosen.has(it.name);
      // A Shift-click ranges from the anchor. Its own toggle is left to happen: a prevented
      // checkbox click is reverted by the browser after this handler returns, which would
      // uncheck the range's endpoint. The change that follows does the range, not a toggle.
      let shiftClick = false;
      check.onclick = (e) => { shiftClick = e.shiftKey; };
      check.onchange = () => rowAct(r, () => {
        const shift = shiftClick;
        shiftClick = false;
        if (shift) shiftSelect(it.name);
        else setChoice(it.name, check.checked);
      });
      const when = it.at ? UI.clock(it.at) : '';
      const hint = it.dir ? [it.n != null ? tr(it.n === 1 ? '{count} item' : '{count} items', { count: it.n }) : tr('Folder'), when] : [UI.bytes(it.size || 0), when];
      let r;
      const edit = editing;
      if (edit?.name === it.name) {
        const moving = edit.a === 'move';
        const kept = draft && draft.edit === edit ? draft : null;
        const input = el('input', { class: 'hub-input hub-grow', type: 'text', value: kept ? kept.value : (moving ? '' : it.name), attrs: moving
          ? { 'aria-label': tr('Move to'), placeholder: tr('Storage'), maxlength: '1000' }
          : { 'aria-label': tr('New name'), maxlength: '255' } });
        const done = (ok) => {
          // A rebuild detaches the field, and a reconnect can retire it before the redraw:
          // only the field still in the list and still belonging to this owner may act.
          if (editing !== edit || !list.contains(input)) return;
          if (!sameEditorId(input._editorId, editorId(edit))) { retireOwner(); paint(); return; }
          let back = null;
          if (ok && moving) {
            const to = input.value;
            if (to.length > 1000 || to.includes('..') || /[\\\u0000-\u001f]/.test(to)
                || (to && !to.split('/').some((part) => part.trim() && part !== '.'))) return input.focus();
            act({ a: 'move', path: join(it.name), to });
            clearSelection();
          } else if (ok) {
            const name = input.value.trim();
            // An empty or slashed name is not a rename: keep the field open to correct it.
            if (name !== it.name && (!name || /[/\\]/.test(name))) return input.focus();
            if (name && name !== it.name) { act({ a: 'rename', path: join(it.name), name }); clearSelection(); }
            else back = renameBtn;
          } else {
            back = moving ? moveBtn : renameBtn;
          }
          editing = null;
          paint();
          if (back && !back.hidden) back.focus();
        };
        input._editor = edit; // this state's field, for a rebuild that must decide whether to keep focus
        input._editorId = editorId(edit); // and what it belongs to, for keeping what was typed
        input._keptDraft = kept;
        input.addEventListener('keydown', (e) => { if (e.key === 'Enter') done(true); else if (e.key === 'Escape') done(false); });
        r = UI.row('', '', [UI.button(tr(moving ? 'Move to' : 'Rename'), () => done(true), 'small primary'), UI.button(tr('Cancel'), () => done(false), 'small')]);
        r.querySelector('.text').replaceChildren(input);
        r._editorInput = input; // paint focuses it after insertion, synchronously
      } else {
        // A folder opens from a real button, so a keyboard reaches it: the row itself stays a
        // plain row, and its checkbox and pointer click keep working as before.
        const openBtn = it.dir ? el('button', { class: 'chev hub-fs-open', text: '›', attrs: { 'aria-label': tr('Open {folder}', { folder: it.name }), 'data-literal': '' } }) : null;
        if (openBtn) openBtn.onclick = () => rowAct(r, () => open(join(it.name)));
        r = UI.row(it.name, hint.filter(Boolean).join(', '), it.dir ? [openBtn] : [UI.button(tr('Save'), () => rowAct(r, () => save([it.name])), 'small')], {
          literal: true,
        });
        r.classList.add('clickable');
        r.onclick = (e) => {
          // The row may outlive the owner that drew it, before a redraw.
          if (!rowLive(r)) { if (syncOwner()) paint(); return; }
          if (e.target.closest('input,button,select')) return;
          if (e.shiftKey) return shiftSelect(it.name);
          if (it.dir) return open(join(it.name));
          toggleChoice(it.name);
        };
      }
      if (edit?.name !== it.name) { r.label.textContent = it.name; delete r.label.dataset.peer; } // a name as it is, braces too
      r.classList.add('hub-fs-row');
      r.classList.toggle('chosen', chosen.has(it.name));
      r.setAttribute('role', 'row');
      r.setAttribute('aria-selected', String(chosen.has(it.name)));
      const textCell = r.querySelector('.text');
      if (textCell) textCell.setAttribute('role', 'cell');
      const controlsCell = r.querySelector('.controls');
      if (controlsCell) controlsCell.setAttribute('role', 'cell');
      // The checkbox and the kind icon share the row's first cell; display: contents keeps
      // the row's own layout. The name and hint are the second, the controls the third.
      r.prepend(el('span', { class: 'hub-fs-lead', attrs: { role: 'cell' } }, [check, UI.icon(it.dir ? 'folder' : 'doc', `hub-fs-ico${it.dir ? ' dir' : ''}`)]));
      check.tabIndex = -1; // the row is the tab stop, not a second stop on its checkbox
      check.addEventListener('focus', () => moveTabStop(r));
      r.addEventListener('keydown', rowKeys(r, it, check));
      r._fsName = it.name; // identity for an in-place selection update, independent of the label
      // What focus may follow across a rebuild: the same device, folder, row and kind.
      r._fsId = { device: deviceKey(), folder: cwd, epoch: listEpoch, name: it.name, dir: !!it.dir };
      return r;
    }

    // The Delete prompt is state, not layout: an owner change can clear it without a
    // paint, so the two paint paths and the retire share this one update.
    function paintDelete() {
      deleteBtn.textContent = confirmDelete
        ? tr(chosen.size === 1 ? 'Delete {file}?' : 'Delete {count} items?', { file: [...chosen][0], count: chosen.size })
        : tr('Delete');
      deleteBtn.classList.toggle('danger', confirmDelete);
    }

    function paint() {
      syncOwner(); // a repaint never draws the previous owner's rows or editor
      const parts = cwd ? cwd.split('/') : [];
      crumbs.replaceChildren(...[{ label: tr('Storage'), path: '' }].concat(parts.map((p, i) => ({ label: p, path: parts.slice(0, i + 1).join('/') })))
        .flatMap((c, i, all) => {
          const b = el('button', { class: 'hub-crumb', text: c.label });
          b.disabled = i === all.length - 1;
          b._fsCrumb = { device: deviceKey(), epoch: listEpoch, path: c.path };
          b.onclick = () => crumbAct(b, c.path);
          return i ? [el('span', { class: 'hub-crumb-sep', text: '›' }), b] : [b];
        }));
      upBtn.disabled = !cwd;
      renameBtn.hidden = chosen.size !== 1;
      // iPhone and iPad only handle mkdir, rename and delete on this request.
      moveBtn.hidden = renameBtn.hidden || UI.deviceKind(UI.state) !== 'android';
      // An editor closes when its own button, its choice or its row's kind goes away, so a
      // later listing that brings the same name back cannot reopen a stale field, and a file
      // that comes back as a folder is not edited as one.
      if (editing) {
        const it = items.find((x) => x.name === editing.name);
        if ((editing.a === 'move' ? moveBtn : renameBtn).hidden || !chosen.has(editing.name)
            || !it || !!it.dir !== editing.dir) editing = null;
      }
      // What was typed and where the caret was survives the rebuild of the same field,
      // even while it is temporarily unfocused; any identity mismatch retires it.
      if (editing) {
        for (const r of list.children) {
          if (!r._editorInput) continue;
          const input = r._editorInput;
          if (input._editor === editing) {
            editorDraft = { edit: editing, id: input._editorId, value: input.value,
              start: input.selectionStart, end: input.selectionEnd, direction: input.selectionDirection };
          }
          break;
        }
      } else editorDraft = null;
      const draft = editing && editorDraft && editorDraft.edit === editing && sameEditorId(editorDraft.id, editorId(editing))
        ? editorDraft : null;
      if (editorDraft && !draft) editorDraft = null;
      // A rebuild is not a reason to move the keyboard. The row the person was on comes back
      // only on the same device, folder, row and kind, even while another row is edited: the
      // row itself (the table's tab stop) or the checkbox that had focus in it. A field takes
      // it back only if it had it, and a newly opened one takes it once.
      const focused = document.activeElement;
      const focusedRow = focused && focused.closest ? focused.closest('.hub-fs-row') : null;
      const keepOn = focusedRow && list.contains(focused)
        && (focused === focusedRow || (focused.matches && focused.matches('input') && focused.type === 'checkbox'))
        ? { id: focusedRow._fsId, row: focused === focusedRow } : null;
      const editorIsNew = !!editing && paintedEditing !== editing;
      const takeEditorFocus = !!editing && (editorIsNew || !!(focused && focused._editor === editing));
      rows = items.map((it) => row(it, draft));
      tabStop = null;
      list.replaceChildren(listHead, ...rows);
      const loading = !!asking && asking.pending && asking.path === cwd;
      if (!items.length) list.append(el('div', { class: 'hub-empty', text: loading ? tr('Loading…') : tr('This folder is empty') }));
      if (keepOn && keepOn.id.epoch === listEpoch
          && keepOn.id.device === deviceKey() && keepOn.id.folder === cwd) {
        // children is an HTMLCollection in the browser: iterate it, never call an Array method.
        let again = null;
        for (const c of list.children) {
          if (c._fsId && c._fsId.name === keepOn.id.name && c._fsId.dir === keepOn.id.dir) { again = c; break; }
        }
        const target = again && (keepOn.row ? again : again.querySelector('input'));
        if (target) target.focus();
      }
      let editorInput = null;
      for (const r of list.children) {
        if (r._editorInput) { editorInput = r._editorInput; break; }
      }
      if (editorInput && takeEditorFocus) editorInput.focus();
      if (editorInput && editorInput._keptDraft) {
        // Put back exactly what was typed and where the caret was, focused or not.
        const d = editorInput._keptDraft;
        editorInput.setSelectionRange(d.start, d.end, d.direction);
      } else if (editorInput && takeEditorFocus && editorIsNew && editing.a !== 'move') {
        // Only a field that just opened gets the default selection; a rebuild must not
        // move the caret of the one the person is already editing.
        const it = items.find((x) => x.name === editing.name);
        if (it) editorInput.setSelectionRange(0, it.dir ? it.name.length : it.name.replace(/\.[^.]*$/, '').length || it.name.length);
      }
      selBar.hidden = !chosen.size;
      selText.textContent = tr('{count} chosen', { count: chosen.size });
      saveBtn.setAttribute('data-literal', '');
      deleteBtn.setAttribute('data-literal', '');
      saveBtn.textContent = importTo ? tr('Import to {folder}', { folder: importTo.name }) : tr('Save to {me}', { me: UI.fill('{me}') });
      paintDelete();
      paintedEditing = editing;
      setRoving();
    }

    // A selection-only change updates the rows in place: the checkbox the person is on keeps
    // focus (a rebuild would detach it), and a 5000-entry folder is not redrawn for one click.
    // A full paint still runs whenever a row's own shape changes, i.e. an inline Rename or Move
    // editor opens or closes.
    function paintChosen(changedName) {
      if (syncOwner()) return paint(); // a selection from before the reconnect is not repainted
      if (editing || paintedEditing) return paint();
      renameBtn.hidden = chosen.size !== 1;
      moveBtn.hidden = renameBtn.hidden || UI.deviceKind(UI.state) !== 'android';
      for (const r of rows) {
        // A plain toggle affects only that name. Range and bulk actions still sync every row.
        if (changedName != null && r._fsName !== changedName) continue;
        const on = chosen.has(r._fsName);
        r.classList.toggle('chosen', on);
        r.setAttribute('aria-selected', String(on));
        const check = r.querySelector('input');
        if (check) check.checked = on;
      }
      selBar.hidden = !chosen.size;
      selText.textContent = tr('{count} chosen', { count: chosen.size });
      saveBtn.textContent = importTo ? tr('Import to {folder}', { folder: importTo.name }) : tr('Save to {me}', { me: UI.fill('{me}') });
      paintDelete();
    }

    UI.hubOn('fs.list', (m) => {
      const path = m.path || '';
      // An answer can arrive before the state push that announces a reconnect: the owner is
      // checked first, so its rows and folder are retired before its listing lands.
      if (syncOwner()) return; // the old owner's answer: retireOwner cleared the list
      const asked = asking;
      // An answer for a folder left since, or one this owner never asked for: a listing
      // from before a reconnect can arrive after it, at the same path.
      if (!asked || asked.path !== path || asked.owner !== deviceKey()
          || asked.epoch !== listEpoch || path !== cwd) return;
      asked.pending = false;
      loaded = true; // this answer is for the folder that's open
      if (m.error) {
        items = [];
        clearSelection();
        status.textContent = tr(m.error);
        announce(tr('That didn’t work'));
      } else {
        // A name that came back as another kind is another object: a chosen file that is now
        // a folder leaves the selection (and its anchor), and an armed Delete must be asked
        // again rather than apply to it.
        const wasDir = new Map(items.map((it) => [it.name, !!it.dir]));
        const compareNames = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' }).compare;
        items = (m.items || []).filter((x) => x && typeof x.name === 'string' && x.name)
          .sort((a, b) => (b.dir - a.dir) || compareNames(a.name, b.name));
        const byName = new Map(items.map((it) => [it.name, it])); // one pass, not a find per chosen name
        for (const name of chosen) {
          const it = byName.get(name);
          if (it && wasDir.get(name) === !!it.dir) continue;
          chosen.delete(name);
          if (name === anchor) anchor = null;
          confirmDelete = false;
        }
        const gb = (n) => `${(n / 1e9).toFixed(n >= 1e11 ? 0 : 1)} GB`;
        status.textContent = m.total ? tr('{free} free of {total}', { free: gb(m.free || 0), total: gb(m.total) }) : '';
        announce(status.textContent);
      }
      paint();
    });
    UI.hubOn('fs.done', (m) => {
      if (syncOwner()) return paint(); // a completion from the phone or session that is gone
      if (!m.ok) {
        status.textContent = tr(m.error || 'That didn’t work');
        announce(tr('That didn’t work'));
      }
      if ((m.path || '') === cwd) askList();
    });

    // Files dropped on the page go into the folder that's open.
    wrap.addEventListener('dragover', (e) => {
      if (main.hidden || browser.hidden || !e.dataTransfer.types.includes('Files')) return;
      e.preventDefault();
      wrap.classList.add('over');
    });
    wrap.addEventListener('dragleave', (e) => { if (!wrap.contains(e.relatedTarget)) wrap.classList.remove('over'); });
    wrap.addEventListener('drop', (e) => {
      wrap.classList.remove('over');
      if (main.hidden || browser.hidden) return;
      e.preventDefault();
      if (syncOwner()) return paint(); // the folder dropped on is the previous owner's
      // As an array: a FileList reaches the preload as a plain object, which can't be iterated.
      const paths = api.pathsOf ? api.pathsOf([...e.dataTransfer.files]) : [];
      if (paths.length) {
        api.hub({ do: 'upload', path: cwd, paths });
        status.textContent = tr(paths.length === 1 ? 'Sending a file to {folder}…' : 'Sending {count} items to {folder}…', { count: paths.length, folder: cwd || tr('Storage') });
        announce(tr('Sending…'));
      }
    });

    let loaded = false;
    UI.onShown(page, (shown) => {
      if (shown && UI.hubReady(UI.state, 'files') && !UI.onBle(UI.state) && !loaded) { loaded = true; open(cwd); }
    });
    paint();
    UI.onDeviceChange(() => { // another device: its folders, from the top
      retireOwner(); // the event and the state that sent it agree
      paint();
      if (!page.hidden && UI.hubReady(UI.state, 'files') && !UI.onBle(UI.state)) { loaded = true; open(cwd); }
    });

    function render(s) {
      syncOwner(); // a reconnect is a new owner, even without a device-change event
      const ble = UI.onBle(s);
      wifi.render(s, ble);
      filesSw.set(!!(s.hub && s.hub.files));
      // The phone can change under the page: the row and the table say the one connected now.
      const phoneName = UI.phoneName(s);
      masterRow.setHint(tr('Browse and copy files on {phone}', { phone: phoneName }));
      const listName = tr('Files on {phone}', { phone: phoneName });
      if (list.getAttribute('aria-label') !== listName) list.setAttribute('aria-label', listName);
      top.render(s);
      top.el.inert = ble;
      importCard.inert = ble;
      renderShare(s);
      const imp = (s.files && s.files.importTo) || null;
      if (importCard.hidden !== !imp) importCard.hidden = !imp;
      if (folderRow.hidden !== !!imp) folderRow.hidden = !!imp;
      folderRow.update(s);
      if (imp) {
        importRow.label.textContent = tr(imp.why === 'capture' ? 'Capturing into {folder}' : 'Importing into {folder}', { folder: imp.name });
        importRow.setHint(imp.why === 'capture' ? tr('Take photos with the phone’s camera. Each one comes into this folder.') : tr('Choose files on the phone, then Import. They go into this folder.'));
      }
      if (JSON.stringify(imp) !== JSON.stringify(importTo)) {
        importTo = imp;
        if (imp && !settings.hidden) showSettings(false, settings.contains(document.activeElement));
        if (loaded) paint();
      }
      const ready = UI.hubReady(s, 'files') && !ble;
      if (browser.hidden !== !ready) browser.hidden = !ready;
      for (const control of fileControls) if (control.hidden !== !ready) control.hidden = !ready;
      if (!ready) { loaded = false; return; }
      uploadBtn.setAttribute('data-literal', '');
      uploadBtn.textContent = tr('Upload from {me}…', { me: UI.fill('{me}') });
      if (!loaded && !page.hidden) { loaded = true; open(cwd); }
    }
    return render;
  },
});

})();
