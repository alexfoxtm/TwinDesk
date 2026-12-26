// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Photos page (Mac, PC and Linux): the phone's photos and videos, newest first, a page at a
// time; small pictures only for the tiles on screen; click one to see it big; Save copies the
// files here (into Downloads, as Send does); Remove deletes them from the phone (asks once more
// here; without All files access the phone shows Android's own confirmation too). On USB, Wi-Fi or Wi-Fi Direct; over Bluetooth it says
// so and loads nothing (thumbnails there slowed everything else down).
// On a computer that has it (hub.canMediaAlerts) with a phone that does (media.alerts): a switch for
// a notification here when the phone's camera takes a photo or a video (how many, nothing loaded).
'use strict';

(() => {
  const tr = (text, vars) => window.I18n ? window.I18n.t(text, vars)
    : text.replace(/\{(\w+)\}/g, (m, k) => vars && Object.prototype.hasOwnProperty.call(vars, k) ? String(vars[k]) : m);
  // Write only what changed: a state push repeats most of this page.
  const setText = (n, v) => { v = String(v == null ? '' : v); if (n.textContent !== v) n.textContent = v; };
  const setHidden = (n, v) => { v = !!v; if (n.hidden !== v) n.hidden = v; };
  const setDisabled = (n, v) => { v = !!v; if (n.disabled !== v) n.disabled = v; };

UI.tab({
  id: 'media',
  group: 'Phone',
  order: 7,
  title: tr('Photos'),
  icon: 'photo',
  color: 'linear-gradient(#ffd60a, #ff9f0a)',
  desc: tr('See your phone’s photos and videos and copy them here.'),
  for: ['android', 'ios'], // a phone's: Android, iPhone or iPad (shared/ui-kinds.js)
  wifiOnly: true, // pictures are too big for Bluetooth: Connect with Wi-Fi Direct on top, nothing loads
  master: { label: tr('Phone photos'), get: (s) => !!(s.hub && s.hub.media), set: (v) => UI.api.hub({ do: 'set', what: 'media', on: v }) },
  badge: (s) => (s.hub && s.hub.media ? 'on' : ''),
  build(body, page) {
    const { el } = UI;
    const winPc = /Win/.test(navigator.platform || navigator.userAgent);
    const top = UI.hubTop('media');
    let kind = 'all';
    const filter = UI.segmented([
      { value: 'all', label: tr('All') }, { value: 'photos', label: tr('Photos') }, { value: 'videos', label: tr('Videos') }, { value: 'screenshots', label: tr('Screenshots') },
    ], (v) => { kind = v; filter.set(v); reset(); });
    filter.set(kind);
    const MAX_SELECTED = 300; // matches shared/phonehub.js ask() ids() cap
    const MIN_ZOOM = 1;
    const MAX_ZOOM = 4;
    const DOUBLE_CLICK_ZOOM = 2;
    const DRAG_THRESHOLD = 6;
    const selectBtn = UI.button(tr('Select'), () => {
      cancelDrag();
      selecting = !selecting;
      anchor = '';
      if (!selecting) { chosen.clear(); pickedDay = ''; selectionLimitNote = false; }
      paint();
    }, 'small');
    const saveBtn = UI.button(tr('Save'), () => save([...chosen]), 'primary small');
    let moveStatus = null;
    const moveKey = () => UI.state?.hub?.photoMoveKey || '';
    const moveUnfinished = () => ['copying', 'partial', 'verified', 'armed', 'rechecking', 'checking', 'waiting'].includes(moveStatus?.state);
    const canActOnMove = () => !!moveKey() && moveStatus?.key === moveKey() && samePhone(phoneOf(), moveStatus.phone);
    const moveActive = () => canActOnMove() && moveUnfinished();
    const canStartMove = () => {
      const key = moveKey();
      return key && mediaReady() && selecting && chosen.size && samePhone(phoneOf(), galleryPhone) &&
        [...chosen].every((id) => items.some((item) => item.id === id && !item.video && item.moveKey === key));
    };
    const startMove = UI.button(tr('Save and move to Trash'), () => {
      if (canStartMove() && !moveActive()) UI.api.hub({ do: 'move', a: 'start', key: moveKey(), phone: galleryPhone, ids: [...chosen] });
    }, 'small');
    function moveAct(a) {
      if (!moveStatus?.op || !canActOnMove()) return;
      UI.api.hub({ do: 'move', a, op: moveStatus.op, key: moveStatus.key, phone: moveStatus.phone });
    }
    const moveTrash = UI.button(tr('Move to Trash'), () => moveAct('trash'), 'small');
    const moveKeep = UI.button(tr('Keep originals'), () => moveAct('end'), 'small');
    const moveRetry = UI.button(tr('Try again'), () => moveAct('retry'), 'small');
    const moveNote = el('span', { class: 'hint', attrs: { 'data-literal': '', role: 'status', 'aria-live': 'polite' } });
    const moveBar = el('div', { class: 'hub-media-bar', hidden: true }, [moveNote, moveTrash, moveKeep, moveRetry]);
    // Remove asks once more (its label turns into the question), as Files' Delete does.
    let confirmRemove = null;
    const removeBtn = UI.button(tr('Remove'), () => {
      confirmRemove = confirmDeletion([...chosen], confirmRemove);
      paintRemoveBtn();
    }, 'small');
    const canRemove = () => !!(UI.state && UI.state.hub && UI.state.hub.perm && UI.state.hub.perm.media && UI.state.hub.perm.media.remove);
    const samePhone = (a, b) => !!a && !!b && a.deviceId === b.deviceId && a.session === b.session;
    const mediaReady = (s = UI.state) => UI.hubReady(s, 'media') && !UI.onBle(s);
    const canTrash = () => canRemove() && !!(UI.state && UI.state.hub && UI.state.hub.perm && UI.state.hub.perm.media && UI.state.hub.perm.media.trash);
    const status = el('span', { class: 'hint hub-media-status', attrs: { 'data-literal': '', role: 'status', 'aria-live': 'polite' } });
    const daySelect = el('select', { class: 'hub-media-day-select', attrs: { 'aria-label': tr('Loaded day to select'), 'aria-describedby': 'hub-media-limit', 'data-literal': '' } });
    const dayOptions = new Map(); // day key -> its option, so a page or one removal touches only what changed
    daySelect.onchange = () => { pickedDay = daySelect.value; selectionLimitNote = false; paint(); };
    daySelect.onblur = () => paint();
    const dayBtn = UI.button(tr('Select loaded day'), () => selectDay(), 'small');
    dayBtn.title = tr('Select loaded items for the chosen day');
    const selectionLimit = el('span', { class: 'hint hub-media-limit', attrs: { id: 'hub-media-limit', 'data-literal': '', role: 'status' } });
    const dayWrap = el('span', { class: 'hub-media-day', hidden: true }, [daySelect, dayBtn]);
    const folderBtn = UI.saveFolderButton();
    const bar = el('div', { class: 'hub-media-bar' }, [filter.el, el('span', { class: 'hub-grow' }), status, dayWrap, folderBtn, removeBtn, saveBtn, selectBtn, selectionLimit, startMove]);
    const grid = el('div', { class: 'hub-grid' });
    const dragBox = el('div', { class: 'hub-drag-box', hidden: true, attrs: { 'aria-hidden': 'true' } });
    const sentinel = el('div', { class: 'hub-sentinel' });
    // Albums (a phone that lists them: media.albums): All, then each with its cover and count. The
    // filters above work inside the one picked.
    let album = ''; // '' all; else the album's id
    let albums = []; // {id, name, n, cover}
    const covers = new Set(); // cover ids still to get
    const albumList = el('div', { class: 'hub-albums', hidden: true, attrs: { role: 'listbox', 'aria-label': tr('Albums') } });
    const main = el('div', { class: 'hub-media-main' }, [bar, moveBar, grid, sentinel]);
    const wrap = el('div', { class: 'hub-media' }, [albumList, main]);
    function paintAlbums() {
      setHidden(albumList, !albums.length);
      wrap.classList.toggle('with-albums', !!albums.length);
      if (!albums.length) { albumList.replaceChildren(); return; }
      const total = albums.reduce((a, x) => a + x.n, 0);
      const row = (id, name, n, cover) => {
        const pic = el('span', { class: 'hub-album-pic' + (cover ? '' : ' all') });
        if (cover && thumbs.get(cover)) pic.style.backgroundImage = `url("${thumbs.get(cover)}")`;
        if (cover) pic.dataset.cover = cover;
        const b = el('button', { class: 'hub-album' + (album === id ? ' on' : ''), attrs: { role: 'option', 'aria-selected': String(album === id), 'data-literal': '' } }, [
          pic, el('span', { class: 'hub-album-text' }, [el('span', { class: 'hub-album-name', text: name }), el('span', { class: 'hub-album-n', text: String(n) })]),
        ]);
        b.onclick = () => { if (album === id) return; album = id; paintAlbums(); reset(); };
        return b;
      };
      albumList.replaceChildren(row('', tr('All'), total, ''), ...albums.map((a) => row(a.id, a.name, a.n, a.cover)));
    }

    // The viewer: one big, with its name and Save.
    const bigImg = el('img', { class: 'hub-big', alt: '', draggable: false });
    const bigName = el('div', { class: 'hub-big-name', attrs: { 'data-literal': '' } });
    const bigSub = el('div', { class: 'hint', attrs: { 'data-literal': '' } });
    // The glyphs are the visible labels; the names are the translated words, so a screen
    // reader says Previous and Next instead of the brackets.
    const prev = UI.button('‹', () => step(-1));
    prev.setAttribute('aria-label', tr('Previous'));
    const next = UI.button('›', () => step(1));
    next.setAttribute('aria-label', tr('Next'));
    const bigSave = UI.button(tr('Save'), () => viewing && save([viewing.id]), 'primary');
    const bigSaveAs = UI.button(tr('Save As…'), () => {
      if (viewing && !viewing.video && viewing.saveKey && !moveActive()) {
        UI.api.hub({ do: 'savePhotoAs', id: viewing.id, name: viewing.name, key: viewing.saveKey });
      }
    });
    setHidden(bigSaveAs, true);
    let confirmBig = null;
    const bigRemove = UI.button(tr('Remove'), () => {
      if (!viewing) return;
      confirmBig = confirmDeletion([viewing.id], confirmBig);
      paintBig();
    });
    // Copy and Share: the picture shown (the phone's large one, up to 1600 px), once it's here.
    let bigData = ''; // that picture, a data: URL ('' while it comes)
    const bigCopy = UI.button(tr('Copy'), () => {
      if (!viewing || !bigData) return;
      Promise.resolve(UI.api.hub({ do: 'copyImage', data: bigData })).then(() => {
        setText(bigCopy, tr('Copied'));
        setTimeout(() => { bigCopy.textContent = tr('Copy'); }, 1500);
      }).catch(() => {});
    });
    const bigShare = UI.button(tr('Share'), () => {
      if (!viewing || !bigData) return;
      UI.api.hub({ do: 'shareImage', data: bigData, name: viewing.name });
    });
    // Open: in this computer's own app for pictures; on Windows also Open with (its list of apps).
    const bigOpen = UI.button(tr('Open'), () => viewing && bigData && UI.api.hub({ do: 'openImage', data: bigData, name: viewing.name }));
    bigOpen.title = tr('Open it in this computer’s app for pictures');
    const bigOpenWith = UI.button(tr('Open with…'), () => viewing && bigData && UI.api.hub({ do: 'openImage', data: bigData, name: viewing.name, with: true }));
    const closeBtn = UI.button(tr('Close'), () => view(null));
    const viewerStage = el('div', { class: 'hub-viewer-stage' }, [prev, bigImg, next]);
    const viewer = el('div', { class: 'hub-viewer', hidden: true, attrs: { role: 'dialog', 'aria-modal': 'true', 'aria-label': tr('Photos') } }, [
      viewerStage,
      el('div', { class: 'hub-viewer-bar' }, [el('div', { class: 'hub-grow' }, [bigName, bigSub]), bigRemove, bigCopy, bigOpen, bigOpenWith, bigShare, bigSave, bigSaveAs, closeBtn]),
    ]);
    // A notification here for new camera photos and videos: off until switched on, and shown only
    // where it works (this computer shows them, the connected phone tells them).
    const alertSw = UI.switch((v) => UI.api.hub({ do: 'opt', mediaAlerts: v }), { label: tr('Notify about new photos and videos') });
    const alertCard = UI.card('', [UI.row(tr('Notify about new photos and videos'),
      tr('Shows a notification on {me} when the phone’s camera takes a photo or a video, not for screenshots or pictures saved from elsewhere. Nothing is copied here until you save it.'), [alertSw])]);
    setHidden(alertCard, true);
    // New camera photos into a folder on this Mac. Only the direct Mac window has state.photoBackup,
    // so mesh, Windows and Linux keep this card hidden. Save and the count notification are unchanged.
    const backup = (arg) => UI.api.photoBackup({ ...arg, generation: UI.state.photoBackup?.generation });
    const backupSw = UI.switch((v) => backup({ do: 'on', on: v }), { label: tr('Back up new camera photos') });
    const backupChoose = UI.button(tr('Choose…'), () => backup({ do: 'folder' }), 'small');
    const backupRow = UI.row(tr('Back up new camera photos'), '', [backupSw], { literalHint: true });
    const folderRow = UI.row(tr('Folder'), '', [backupChoose], { literalHint: true });
    const backupCard = UI.card('', [backupRow, folderRow]);
    setHidden(backupCard, true);
    // The viewer stays a direct child of the page body, beside the grid (#413). The page entry
    // animation (rise, fill both) is on each child of .page-body, and Chromium then holds a
    // position: fixed descendant inside that child. Inside the grid, the viewer covered only the
    // scrolled grid and the photo sat below it.
    body.append(top.el, alertCard, backupCard, wrap, viewer);

    let items = []; // {id, video, at, w, h, size, name, dur, album}
    let nextKey = '';
    let more = false;
    let asking = false;
    let selecting = false;
    let pickedDay = '';
    let daySig = '';
    let lastDayKey = ''; // the day of the last heading in the grid, so a next page adds no duplicate
    let selectionLimitNote = false;
    const chosen = new Set();
    let paintedChosen = new Set(); // what the tiles show as chosen, so a repaint touches only what changed
    let anchor = ''; // the id last chosen or let go: Shift-click does the same to every tile from it (#319)
    const thumbs = new Map(); // id -> data: URL ('' asked)
    let thumbsPhone = null;
    const tiles = new Map(); // id -> tile element
    let viewing = null;
    let viewerOpener = ''; // the id of the tile the viewer was opened from, to return the keyboard there
    let galleryPhone = null; // the phone and session that populated the current results
    let zoom = MIN_ZOOM;
    let panX = 0;
    let panY = 0;
    let panning = null;
    let drag = null;
    let suppressClick = false;
    const scrollRoot = document.getElementById('content');

    function isButtonTarget(target) {
      if (!target) return false;
      if (target === prev || target === next) return true;
      return typeof target.closest === 'function' ? !!target.closest('button') : target.tag === 'button' || target.tagName === 'BUTTON';
    }

    function applyZoom() {
      viewerStage.classList.toggle('zoomed', zoom > MIN_ZOOM);
      viewerStage.classList.toggle('panning', !!panning);
      if (zoom <= MIN_ZOOM) {
        bigImg.style.transform = '';
      } else {
        const px = Math.round(panX * 100) / 100;
        const py = Math.round(panY * 100) / 100;
        const z = Math.round(zoom * 1000) / 1000;
        bigImg.style.transform = `translate3d(${px}px, ${py}px, 0) scale(${z})`;
      }
    }

    function zoomMetrics() {
      const ir = typeof bigImg.getBoundingClientRect === 'function' ? bigImg.getBoundingClientRect() : null;
      const sr = typeof viewerStage.getBoundingClientRect === 'function' ? viewerStage.getBoundingClientRect() : null;
      const baseW = ir && ir.width > 0 ? ir.width / zoom : 0;
      const baseH = ir && ir.height > 0 ? ir.height / zoom : 0;
      const centerX = ir ? (ir.left + ir.width / 2) - panX : 0;
      const centerY = ir ? (ir.top + ir.height / 2) - panY : 0;
      const stageW = sr && sr.width > 0 ? sr.width : baseW;
      const stageH = sr && sr.height > 0 ? sr.height : baseH;
      return { baseW, baseH, centerX, centerY, stageW, stageH };
    }

    function clampPan(nx, ny, nz, m) {
      if (nz <= MIN_ZOOM || m.baseW <= 0 || m.baseH <= 0) return [0, 0];
      const maxX = Math.max(0, (m.baseW * nz - m.stageW) / 2);
      const maxY = Math.max(0, (m.baseH * nz - m.stageH) / 2);
      return [
        Math.max(-maxX, Math.min(maxX, nx)),
        Math.max(-maxY, Math.min(maxY, ny)),
      ];
    }

    function endPan() {
      if (!panning) return;
      const id = panning.id;
      panning = null;
      try { viewerStage.releasePointerCapture(id); } catch (_) {}
      applyZoom();
    }

    function resetZoom() {
      endPan();
      zoom = MIN_ZOOM;
      panX = 0;
      panY = 0;
      applyZoom();
    }

    function zoomAt(nextZoom, clientX, clientY) {
      const nz = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, nextZoom));
      if (nz < 1.01) { resetZoom(); return; }
      const m = zoomMetrics();
      let nx = panX;
      let ny = panY;
      if (m.baseW > 0 && m.baseH > 0 && Number.isFinite(clientX) && Number.isFinite(clientY)) {
        const dx = (clientX - m.centerX - panX) / zoom;
        const dy = (clientY - m.centerY - panY) / zoom;
        nx = clientX - m.centerX - nz * dx;
        ny = clientY - m.centerY - nz * dy;
      }
      [panX, panY] = clampPan(nx, ny, nz, m);
      zoom = nz;
      applyZoom();
    }

    viewerStage.addEventListener('wheel', (e) => {
      if (viewer.hidden || !viewing || isButtonTarget(e.target)) return;
      e.preventDefault();
      if (panning) return;
      const dy = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaMode === 2 ? e.deltaY * 400 : e.deltaY;
      if (!Number.isFinite(dy) || dy === 0) return;
      const factor = Math.exp(-Math.max(-240, Math.min(240, dy)) * 0.003);
      zoomAt(zoom * factor, e.clientX, e.clientY);
    }, { passive: false });

    viewerStage.addEventListener('dblclick', (e) => {
      if (viewer.hidden || !viewing || isButtonTarget(e.target)) return;
      e.preventDefault();
      if (zoom > MIN_ZOOM) resetZoom();
      else zoomAt(DOUBLE_CLICK_ZOOM, e.clientX, e.clientY);
    });

    viewerStage.addEventListener('pointerdown', (e) => {
      if (viewer.hidden || !viewing || zoom <= MIN_ZOOM || e.button !== 0 || isButtonTarget(e.target)) return;
      panning = { id: e.pointerId, startX: e.clientX, startY: e.clientY, basePanX: panX, basePanY: panY };
      try { viewerStage.setPointerCapture(e.pointerId); } catch (_) {}
      e.preventDefault();
      applyZoom();
    });

    viewerStage.addEventListener('pointermove', (e) => {
      if (!panning || e.pointerId !== panning.id) return;
      const m = zoomMetrics();
      [panX, panY] = clampPan(
        panning.basePanX + (e.clientX - panning.startX),
        panning.basePanY + (e.clientY - panning.startY),
        zoom,
        m,
      );
      applyZoom();
    });

    const stopPanEvent = (e) => {
      if (panning && (e.pointerId === undefined || e.pointerId === panning.id)) endPan();
    };
    viewerStage.addEventListener('pointerup', stopPanEvent);
    viewerStage.addEventListener('pointercancel', stopPanEvent);
    viewerStage.addEventListener('lostpointercapture', stopPanEvent);
    window.addEventListener('resize', () => {
      if (viewer.hidden || zoom <= MIN_ZOOM) return;
      const m = zoomMetrics();
      [panX, panY] = clampPan(panX, panY, zoom, m);
      applyZoom();
    });

    function clearDragHits() {
      if (!drag || !drag.hitIds) return;
      for (const id of drag.hitIds) tiles.get(id)?.classList.remove('drag-hit');
      drag.hitIds.clear();
    }

    function onDragScroll() {
      if (drag && drag.active) updateDrag(drag.lastX, drag.lastY);
    }

    function updateDrag(clientX, clientY) {
      if (!drag) return;
      const gr = typeof grid.getBoundingClientRect === 'function' ? grid.getBoundingClientRect() : null;
      if (!gr || gr.width <= 0 || gr.height <= 0) return;
      const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
      const x1 = clamp(gr.left + drag.anchorX, gr.left, gr.right);
      const y1 = clamp(gr.top + drag.anchorY, gr.top, gr.bottom);
      const x2 = clamp(clientX, gr.left, gr.right);
      const y2 = clamp(clientY, gr.top, gr.bottom);
      const left = Math.min(x1, x2);
      const right = Math.max(x1, x2);
      const top = Math.min(y1, y2);
      const bottom = Math.max(y1, y2);
      dragBox.style.left = `${left - gr.left}px`;
      dragBox.style.top = `${top - gr.top}px`;
      dragBox.style.width = `${right - left}px`;
      dragBox.style.height = `${bottom - top}px`;
      const add = [];
      for (const it of items) {
        const t = tiles.get(it.id);
        if (!t || typeof t.getBoundingClientRect !== 'function') continue;
        const r = t.getBoundingClientRect();
        if (!r || r.width <= 0 || r.height <= 0) continue;
        if (r.right > left && r.left < right && r.bottom > top && r.top < bottom) {
          if (!drag.baseChosen.has(it.id)) add.push(it.id);
        }
      }
      const exceeds = drag.baseChosen.size + add.length > MAX_SELECTED;
      clearDragHits();
      drag.add = add;
      drag.exceeds = exceeds;
      drag.hitIds = new Set(exceeds ? [] : add);
      for (const id of drag.hitIds) tiles.get(id)?.classList.add('drag-hit');
      warnSelectionLimit(exceeds);
    }

    function cancelDrag() {
      if (!drag) return;
      const id = drag.id;
      scrollRoot?.removeEventListener('scroll', onDragScroll);
      try { grid.releasePointerCapture(id); } catch (_) {}
      clearDragHits();
      setHidden(dragBox, true);
      grid.classList.remove('dragging');
      drag = null;
      paint();
    }

    function finishDrag() {
      if (!drag) return;
      const { id, active, add, exceeds } = drag;
      scrollRoot?.removeEventListener('scroll', onDragScroll);
      try { grid.releasePointerCapture(id); } catch (_) {}
      clearDragHits();
      setHidden(dragBox, true);
      grid.classList.remove('dragging');
      drag = null;
      if (!active) return;
      suppressClick = true;
      setTimeout(() => { suppressClick = false; }, 0);
      if (exceeds) {
        selectionLimitNote = true;
        paint();
        return;
      }
      const currentHits = add.filter((itemId) => tiles.has(itemId));
      if (currentHits.length) {
        for (const itemId of currentHits) chosen.add(itemId);
        selectionLimitNote = false;
        confirmRemove = null;
      }
      paint();
    }

    grid.addEventListener('click', (e) => {
      if (!suppressClick) return;
      suppressClick = false;
      e.stopPropagation();
      e.preventDefault();
    }, true);

    grid.addEventListener('pointerdown', (e) => {
      if (!selecting || e.button !== 0 || !items.length) return;
      const gr = typeof grid.getBoundingClientRect === 'function' ? grid.getBoundingClientRect() : null;
      if (!gr || gr.width <= 0 || gr.height <= 0) return;
      cancelDrag();
      drag = {
        id: e.pointerId,
        startX: e.clientX,
        startY: e.clientY,
        lastX: e.clientX,
        lastY: e.clientY,
        anchorX: e.clientX - gr.left,
        anchorY: e.clientY - gr.top,
        active: false,
        baseChosen: new Set(chosen),
        add: [],
        hitIds: new Set(),
        exceeds: false,
      };
    });

    grid.addEventListener('pointermove', (e) => {
      if (!drag || e.pointerId !== drag.id) return;
      if (!(e.buttons & 1)) return cancelDrag();
      drag.lastX = e.clientX;
      drag.lastY = e.clientY;
      if (!drag.active) {
        if (Math.hypot(e.clientX - drag.startX, e.clientY - drag.startY) < DRAG_THRESHOLD) return;
        drag.active = true;
        if (dragBox.parentNode !== grid) grid.append(dragBox);
        setHidden(dragBox, false);
        grid.classList.add('dragging');
        try { grid.setPointerCapture(drag.id); } catch (_) {}
        scrollRoot?.addEventListener('scroll', onDragScroll, { passive: true });
      }
      e.preventDefault();
      updateDrag(e.clientX, e.clientY);
    });

    grid.addEventListener('pointerup', (e) => {
      if (drag && e.pointerId === drag.id && e.button === 0) finishDrag();
    });

    const cancelDragEvent = (e) => {
      if (drag && (e.pointerId === undefined || e.pointerId === drag.id)) cancelDrag();
    };
    grid.addEventListener('pointercancel', cancelDragEvent);
    grid.addEventListener('lostpointercapture', cancelDragEvent);

    function dayKeyOf(it) {
      const n = Number(it && it.at);
      if (!Number.isFinite(n) || n <= 0) return '';
      const d = new Date(n);
      if (Number.isNaN(d.getTime())) return '';
      return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    }

    const dayLabels = new Map(); // day key -> label: every timestamp of one local day formats alike, so a repaint reuses it
    let dayLocale;
    let dayFormat;

    function dayLabelFor(key, at) {
      const locale = window.I18n?.locale;
      if (locale !== dayLocale) {
        dayLocale = locale;
        dayLabels.clear();
        dayFormat = null;
      }
      let label = dayLabels.get(key);
      if (label === undefined) {
        const d = new Date(Number(at));
        try {
          dayFormat ??= new Intl.DateTimeFormat(locale, { year: 'numeric', month: 'short', day: 'numeric' });
          label = dayFormat.format(d);
        } catch (_) {
          label = d.toLocaleDateString();
        }
        dayLabels.set(key, label);
      }
      return label;
    }

    // A full-row heading before the first loaded item of a local day. Items without a usable
    // timestamp keep their place and get no heading; list order is never changed.
    function dayHeading(it, key) {
      const h = el('div', {
        class: 'hub-day',
        text: dayLabelFor(key, it.at),
        attrs: { role: 'heading', 'aria-level': '2', 'data-literal': '' },
      });
      h.dataset.day = key;
      return h;
    }

    function appendItems(fresh) {
      dayFormat = null; // Share one formatter within a pass, picking up the current time zone on the next.
      try {
        for (const it of fresh) {
          const key = dayKeyOf(it);
          if (key && key !== lastDayKey) {
            grid.append(dayHeading(it, key));
            lastDayKey = key;
          }
          const t = tile(it);
          t.dataset.day = key;
          grid.append(t);
        }
      } finally {
        dayFormat = null;
      }
    }

    // After items leave, drop a heading with no item of its own day left in its run, so a
    // removed day leaves no empty title behind. Then merge headings that became adjacent for
    // one day (A/B/A minus B): the tiles between them are already that day or unknown, so one
    // title covers the run and every tile keeps its place.
    function pruneDayHeadings() {
      const keep = new Set();
      let heading = null;
      let own = 0;
      for (const node of grid.children) {
        if (node.classList && node.classList.contains('hub-day')) {
          if (heading && own) keep.add(heading);
          heading = node;
          own = 0;
        } else if (heading && node.classList && node.classList.contains('hub-tile') && node.dataset.day === heading.dataset.day) {
          own++;
        }
      }
      if (heading && own) keep.add(heading);
      let keptDay = null;
      for (const node of [...grid.children]) {
        if (!node.classList || !node.classList.contains('hub-day')) continue;
        if (!keep.has(node) || node.dataset.day === keptDay) node.remove();
        else keptDay = node.dataset.day;
      }
      const headings = [...grid.children].filter((node) => node.classList && node.classList.contains('hub-day'));
      lastDayKey = headings.length ? headings[headings.length - 1].dataset.day || '' : '';
    }

    // Group currently loaded items by local-calendar day without changing list order or fetching more pages.
    // Paging, removal and reset each replace the array. Selection alone keeps its day groups.
    const daysByList = new WeakMap();
    function loadedDays() {
      if (daysByList.has(items)) return daysByList.get(items);
      dayFormat = null;
      try {
        const byDay = new Map();
        for (const it of items) {
          const key = dayKeyOf(it);
          if (!key) continue;
          let g = byDay.get(key);
          if (!g) { g = { key, label: dayLabelFor(key, it.at), ids: [] }; byDay.set(key, g); }
          g.ids.push(it.id);
        }
        const days = [...byDay.values()].sort((a, b) => b.key.localeCompare(a.key));
        daysByList.set(items, days);
        return days;
      } finally {
        dayFormat = null;
      }
    }

    function daySelection(key, days) {
      const day = days.find((d) => d.key === key);
      const add = day ? day.ids.filter((id) => !chosen.has(id)) : [];
      return { add, exceeds: chosen.size + add.length > MAX_SELECTED };
    }

    function selectDay() {
      if (!selecting) return;
      const sel = daySelection(pickedDay, loadedDays());
      if (!sel.add.length) return;
      if (sel.exceeds) { paint(); return; }
      for (const id of sel.add) chosen.add(id);
      selectionLimitNote = false;
      confirmRemove = null;
      paint();
    }

    // A file's own name, without the folder it came from: a tile names what it shows.
    function fileName(name) {
      const text = String(name || '');
      const cut = Math.max(text.lastIndexOf('/'), text.lastIndexOf('\\'));
      return cut >= 0 ? text.slice(cut + 1) : text;
    }

    function tile(it) {
      const img = el('img', { alt: '', draggable: false });
      if (thumbs.get(it.id)) img.src = thumbs.get(it.id);
      // What the tile shows is what it is called: the file, and for a video its duration or
      // the Video fallback. The visible span keeps that same text.
      const durText = it.video ? (it.dur ? UI.duration(it.dur / 1000) : tr('Video')) : '';
      const name = fileName(it.name) || (it.video ? tr('Video') : tr('Photos'));
      const label = it.video && durText !== name ? `${name}, ${durText}` : name;
      const t = el('button', { class: 'hub-tile', attrs: { 'data-literal': '', 'aria-label': label }, title: `${it.name}\n${new Date(it.at).toLocaleString()}` }, [img,
        it.video ? el('span', { class: 'hub-dur', text: durText }) : null,
        el('span', { class: 'hub-check' })]);
      t.dataset.id = it.id;
      t.onclick = (e) => {
        if (!selecting) return view(it);
        const on = !chosen.has(it.id);
        const a = e?.shiftKey && anchor ? items.findIndex((x) => x.id === anchor) : -1;
        const b = items.indexOf(it);
        let capped = false;
        for (const x of a >= 0 && b >= 0 ? items.slice(Math.min(a, b), Math.max(a, b) + 1) : [it]) {
          if (on) {
            if (chosen.size >= MAX_SELECTED) { capped = true; break; }
            chosen.add(x.id);
          } else chosen.delete(x.id);
        }
        if (capped) {
          selectionLimitNote = true;
          warnSelectionLimit(true);
        } else selectionLimitNote = false;
        anchor = it.id;
        confirmRemove = null;
        paint();
      };
      tiles.set(it.id, t);
      seen.observe(t);
      return t;
    }

    function warnSelectionLimit(show) {
      setText(selectionLimit, show ? tr('Can’t select more than {max} items at once', { max: MAX_SELECTED }) : '');
    }

    function paintRemoveBtn() {
      setHidden(removeBtn, !selecting || !canRemove());
      setDisabled(removeBtn, !chosen.size);
      const count = confirmRemove?.ids.length;
      setText(removeBtn, confirmRemove
        ? tr(confirmRemove.trash
          ? (count === 1 ? 'Move 1 item to Trash?' : 'Move {count} items to Trash?')
          : (count === 1 ? 'Remove 1 item from the phone?' : 'Remove {count} items from the phone?'), { count })
        : tr(canTrash() ? 'Move to Trash' : 'Remove'));
      removeBtn.classList.toggle('danger', !!confirmRemove);
    }

    function paintMove() {
      setHidden(startMove, !canStartMove());
      setDisabled(startMove, moveActive());
      setHidden(moveBar, !moveStatus || !samePhone(phoneOf(), moveStatus.phone) || (moveUnfinished() && !canActOnMove()));
      if (moveBar.hidden) {
        setHidden(moveTrash, true); setHidden(moveKeep, true); setHidden(moveRetry, true);
        return;
      }
      const { state, done, total: count, folder } = moveStatus;
      const verified = state === 'verified' || state === 'armed';
      const canAct = canActOnMove();
      setHidden(moveTrash, !canAct || !verified);
      const trashLabel = count === 1
        ? (state === 'armed' ? 'Move 1 original to Trash on the phone?' : 'Move 1 original to Trash')
        : (state === 'armed' ? 'Move {count} originals to Trash on the phone?' : 'Move {count} originals to Trash');
      setText(moveTrash, tr(trashLabel, { count }));
      moveTrash.classList.toggle('danger', state === 'armed');
      setHidden(moveKeep, !canAct || !moveActive());
      setText(moveKeep, tr(state === 'checking' || state === 'waiting' ? 'Cancel request' : state === 'copying' ? 'Stop' : 'Keep originals'));
      setHidden(moveRetry, !canAct || state !== 'partial');
      const message = {
        copying: 'Saving and checking {done} of {count}…',
        partial: 'Saved and checked {done} of {count}. Originals kept.',
        verified: '{count} saved and checked in {folder}.',
        armed: '{count} saved and checked in {folder}.',
        rechecking: 'Checking the saved photos again…',
        checking: 'Checking the originals on the phone…',
        waiting: 'Tap the notification on the phone to move {count} to Trash',
        kept: 'Stopped. Originals kept.',
        stale: 'Photo Move stopped. Originals kept.',
        changedCopy: 'A saved copy changed. Originals kept.',
        changedOriginal: 'A photo on the phone changed. Originals kept.',
        refused: 'The phone couldn’t request Trash. Originals kept.',
        unconfirmed: 'Trash couldn’t be confirmed. Check Photos on the phone.',
        done: count === 1 ? '1 original moved to Trash on the phone.' : '{count} originals moved to Trash on the phone.',
        busy: 'Wait for the current photo transfer to finish.',
        destination: 'Couldn’t open the folder for saved photos.',
      }[state];
      setText(moveNote, message ? tr(message, { done, count, folder }) : '');
    }

    function paint() {
      wrap.classList.toggle('selecting', selecting);
      if (!selecting || !chosen.size) confirmRemove = null;
      const days = selecting ? loadedDays() : [];
      if (!days.some((d) => d.key === pickedDay)) pickedDay = days[0]?.key || '';
      if (selecting && document.activeElement !== daySelect) {
        const sig = days.map((d) => `${d.key}:${d.ids.length}:${d.label}`).join('|');
        if (sig !== daySig) {
          daySig = sig;
          // Keep the options whose day is still loaded and update their labels in place: a page
          // adds only its new days and a removal changes one count, instead of rebuilding all.
          const wanted = new Set(days.map((d) => d.key));
          for (const [key, option] of dayOptions) if (!wanted.has(key)) { option.remove(); dayOptions.delete(key); }
          const options = days.map((d) => {
            const text = tr('{day} ({count} loaded)', { day: d.label, count: d.ids.length });
            let option = dayOptions.get(d.key);
            if (!option) {
              option = el('option', { value: d.key, text });
              dayOptions.set(d.key, option);
            } else if (option.textContent !== text) option.textContent = text;
            return option;
          });
          // Put the picker in day order by moving only an option that is out of place, so a
          // page (whose days come after the loaded ones) attaches its new options and leaves
          // every loaded option where it is. A day that changes count or order is handled the
          // same way, and the selected option is never rebuilt.
          for (let i = 0; i < options.length; i++) {
            if (daySelect.children[i] === options[i]) continue;
            daySelect.insertBefore(options[i], daySelect.children[i] || null);
          }
        }
        daySelect.value = pickedDay;
      }
      const sel = selecting ? daySelection(pickedDay, days) : null;
      const exceeds = !!(sel && sel.exceeds);
      setHidden(dayWrap, !selecting || !days.length);
      setDisabled(dayBtn, !sel || !sel.add.length || exceeds);
      warnSelectionLimit(exceeds || selectionLimitNote);
      paintRemoveBtn();
      paintMove();
      setText(selectBtn, selecting ? tr('Done') : tr('Select'));
      setHidden(saveBtn, !selecting);
      setDisabled(saveBtn, !chosen.size);
      setText(saveBtn, chosen.size ? tr('Save {count} to {me}', { count: chosen.size, me: UI.fill('{me}') }) : tr('Save'));
      for (const id of paintedChosen) if (!chosen.has(id)) tiles.get(id)?.classList.remove('chosen');
      for (const id of chosen) if (!paintedChosen.has(id)) tiles.get(id)?.classList.add('chosen');
      paintedChosen = new Set(chosen);
      setText(status, items.length ? tr(kind === 'videos' ? '{count} videos' : kind === 'photos' ? '{count} photos' : kind === 'screenshots' ? '{count} screenshots' : '{count} items', { count: `${items.length}${more ? '+' : ''}` }) : '');
    }

    // The tiles on screen get their pictures, those first (what scrolled past is dropped).
    const visible = new Set();
    let thumbTimer = 0;
    const seen = new IntersectionObserver((entries) => {
      for (const e of entries) {
        if (e.isIntersecting) visible.add(e.target.dataset.id); else visible.delete(e.target.dataset.id);
      }
      clearTimeout(thumbTimer);
      thumbTimer = setTimeout(() => {
        if (!mediaReady()) return; // over Bluetooth, or gone: none
        const onScreen = [...visible];
        const ids = onScreen.filter((id) => !thumbs.has(id));
        // A little ahead too: the next row or two below.
        const lastId = onScreen.at(-1);
        const last = items.findIndex((x) => x.id === lastId);
        if (last >= 0) for (const x of items.slice(last + 1, last + 13)) if (!thumbs.has(x.id) && !ids.includes(x.id)) ids.push(x.id);
        for (const id of covers) if (!thumbs.get(id) && !ids.includes(id)) ids.push(id); // the albums' covers too, till they come
        for (const id of ids) if (!thumbs.has(id)) thumbs.set(id, '');
        if (ids.length) UI.hubAsk({ t: 'media.thumb', ids });
      }, 120);
    }, { root: document.getElementById('content'), rootMargin: '200px 0px' });
    const askCovers = () => {
      if (!mediaReady() || !covers.size) return;
      const ids = [...visible].filter((id) => !thumbs.get(id)).concat([...covers].filter((id) => !thumbs.get(id)));
      if (ids.length) UI.hubAsk({ t: 'media.thumb', ids });
    };

    const end = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting) && more && !asking) page1();
    }, { root: document.getElementById('content'), rootMargin: '600px 0px' });
    end.observe(sentinel);

    function page1() {
      if (!mediaReady()) return;
      asking = true;
      UI.hubAsk({ t: 'media.list', kind, before: nextKey, n: 120, ...(album ? { album } : {}) });
    }

    function reset(request = mediaReady()) {
      cancelDrag();
      resetZoom();
      clearTimeout(thumbTimer);
      items = [];
      galleryPhone = null;
      nextKey = '';
      more = false;
      pickedDay = '';
      daySig = '';
      lastDayKey = '';
      selectionLimitNote = false;
      confirmRemove = null;
      chosen.clear();
      for (const t of tiles.values()) seen.unobserve(t);
      tiles.clear();
      paintedChosen.clear();
      visible.clear();
      grid.replaceChildren();
      paint();
      if (request) page1();
    }

    function save(ids) {
      if (!ids.length) return;
      UI.hubAsk({ t: 'media.save', ids });
      setText(status, tr('Saving {count} to {me}’s {folder}…', { count: ids.length, me: UI.fill('{me}'), folder: UI.receivedName(UI.state) }));
      if (selecting) { cancelDrag(); selecting = false; chosen.clear(); pickedDay = ''; selectionLimitNote = false; }
      paint();
    }

    function phoneOf() {
      const { deviceId, session } = UI.state?.hub || {};
      return deviceId && Number.isSafeInteger(session) ? { deviceId, session } : null;
    }

    function confirmDeletion(ids, armed) {
      const phone = phoneOf();
      const trash = canTrash();
      if (!samePhone(phone, galleryPhone)) {
        view(null);
        clearThumbs();
        reset();
        return null;
      }
      if (!canRemove() || !ids.length) return null;
      if (!armed) return { phone, trash, ids };
      if (!samePhone(phone, armed.phone) || trash !== armed.trash ||
          ids.length !== armed.ids.length || ids.some((id, i) => id !== armed.ids[i])) return null;

      if (selecting) {
        cancelDrag();
        selecting = false;
        chosen.clear();
        pickedDay = '';
        selectionLimitNote = false;
      }
      confirmRemove = confirmBig = null;
      const hadFocus = document.activeElement === removeBtn;
      paint();
      paintBig();
      // Remove leaves with Select mode; a keyboard user stays on the bar, not on the body.
      if (hadFocus) selectBtn.focus();
      setText(status, tr(trash ? 'Moving {count} to Trash…' : 'Removing {count}…', { count: ids.length }));
      void remove(armed);
      return null;
    }

    // Apply exactly the action that was shown at confirmation. The main process rechecks phone.
    async function remove({ ids, phone, trash }) {
      let sent;
      try {
        sent = await UI.hubAsk({ t: 'media.delete', ids, phone, ...(trash ? { action: 'trash' } : {}) });
      } catch (_) {
        sent = false;
      }
      if (sent === false && samePhone(phone, phoneOf())) {
        setText(status, tr(trash ? '{count} couldn’t be moved to Trash' : '{count} couldn’t be removed', { count: ids.length }));
      }
    }

    function drop(ids) {
      const gone = new Set(ids);
      if (!gone.size) return;
      // A tile that leaves takes the keyboard with it: remember where it was so the focus
      // can go to the next remaining tile (or the one before it), never to a day heading.
      const active = document.activeElement;
      const focusedId = active && active.classList && active.classList.contains('hub-tile') ? active.dataset.id : '';
      const focusedAt = focusedId ? items.findIndex((x) => x.id === focusedId) : -1;
      // Choose the next survivor in the list as it is now, before the filter, the way the
      // viewer chooses its next item: the first survivor after the focused tile, else the
      // first before it. Indexing the filtered list instead would reach a later tile when
      // tiles before the focused one also left ([A,B,C,D] focused on B, A and B gone:
      // C survives, but B's old index 1 lands on D in [C,D]).
      const focusAfter = focusedAt >= 0 ? items.slice(focusedAt + 1).find((x) => !gone.has(x.id)) : null;
      const focusBefore = focusedAt >= 0 ? items.slice(0, focusedAt).reverse().find((x) => !gone.has(x.id)) : null;
      let switchedViewing = false;
      let closeViewing = false;
      if (viewing && gone.has(viewing.id)) {
        const i = items.indexOf(viewing);
        const nextIt = items.slice(i + 1).find((x) => !gone.has(x.id)) || items.slice(0, i).reverse().find((x) => !gone.has(x.id));
        // With no survivor the viewer closes after the removal, so returning its focus never
        // targets a tile that is leaving.
        if (nextIt) view(nextIt); else closeViewing = true;
        switchedViewing = true;
      }
      items = items.filter((x) => !gone.has(x.id));
      for (const id of gone) {
        const t = tiles.get(id);
        if (t) { seen.unobserve(t); t.remove(); }
        tiles.delete(id);
        thumbs.delete(id);
        visible.delete(id);
        chosen.delete(id);
      }
      pruneDayHeadings();
      // While the viewer is open it owns the keyboard: a removal must not move the focus to
      // another tile behind it. Closing the viewer then returns the focus itself.
      if (!viewing && focusedAt >= 0 && gone.has(focusedId) && !tiles.has(focusedId)) {
        const next = focusAfter || focusBefore;
        const target = (next && tiles.get(next.id)) || selectBtn; // a heading is never a target
        target.focus();
      }
      if (!items.length && !more) {
        grid.replaceChildren(el('div', { class: 'hub-empty', text: tr(kind === 'all' ? 'No photos or videos' : kind === 'videos' ? 'No videos' : kind === 'screenshots' ? 'No screenshots' : 'No photos') }));
        lastDayKey = '';
      }
      if (closeViewing) view(null);
      if (viewing) {
        paintSteps();
        if (switchedViewing) paintBig();
      }
    }

    // Closing hides the viewer's controls, and a removal may have taken the tile it was opened
    // from: the keyboard goes back to the grid in one order, the opener, else the picture last
    // shown, else Select, never to the page body or a neighbouring tile.
    function returnViewerFocus(last) {
      const opener = viewerOpener;
      viewerOpener = '';
      if (page.hidden) return;
      // A newer modal may hold the keyboard (the update prompt over the viewer): a removal that
      // closes the viewer must not pull the focus out of it.
      if (otherModalOpen()) return;
      (tiles.get(opener) || tiles.get(last && last.id) || selectBtn).focus();
    }

    function view(it) {
      const wasOpen = !viewer.hidden;
      const last = viewing;
      // The menu is a snapshot of the bar for the picture it was opened on: a new picture
      // (a removal switching to the next, a step) replaces its owner, so it closes first. A
      // closing viewer gives no keyboard back here; the close order below owns it.
      if (it !== viewing) closeMenu(!!it);
      resetZoom();
      viewing = it;
      setHidden(viewer, !it);
      confirmBig = null;
      bigData = '';
      paintBig();
      if (!it) {
        bigImg.removeAttribute('src');
        // The menu lives on the body, outside the viewer: closing the viewer by any route
        // (Escape, the Close control, a removal) takes it with it.
        closeMenu();
        if (wasOpen) returnViewerFocus(last);
        return;
      }
      // Only opening from the grid sets the opener: stepping or a later picture keeps it.
      if (!wasOpen) {
        const active = document.activeElement;
        viewerOpener = active && active.classList && active.classList.contains('hub-tile') ? active.dataset.id : '';
        // The viewer is a modal overlay: it takes the keyboard itself, so the tile behind it
        // does not keep the focus (Escape still returns there through returnViewerFocus).
        closeBtn.focus();
      }
      if (thumbs.get(it.id)) bigImg.src = thumbs.get(it.id); else bigImg.removeAttribute('src');
      setText(bigName, it.name);
      setText(bigSub, [new Date(it.at).toLocaleString(), it.w && it.h ? `${it.w} × ${it.h}` : '', UI.bytes(it.size || 0), it.album].filter(Boolean).join(', '));
      if (!UI.onBle(UI.state)) UI.hubAsk({ t: 'media.view', id: it.id });
      paintSteps();
    }

    // Copy and Share: photos only (a video's is a still), Share where this computer has one.
    function paintBig() {
      const focused = document.activeElement;
      const photo = !!viewing && !viewing.video;
      setHidden(bigRemove, !viewing || !canRemove());
      setText(bigRemove, tr(confirmBig
        ? (confirmBig.trash ? 'Move to Trash?' : 'Remove from the phone?')
        : (canTrash() ? 'Move to Trash' : 'Remove')));
      bigRemove.classList.toggle('danger', !!confirmBig);
      setDisabled(bigSaveAs, moveActive());
      setHidden(bigSaveAs, !photo || !viewing.saveKey || viewing.saveKey !== UI.state?.hub?.photoSaveKey);
      setHidden(bigCopy, !photo); setHidden(bigOpen, !photo);
      setHidden(bigOpenWith, !photo || !winPc);
      setDisabled(bigOpen, !bigData); setDisabled(bigOpenWith, !bigData);
      setHidden(bigShare, !photo || !(UI.state && UI.state.hub && UI.state.hub.shareSheet));
      setDisabled(bigCopy, !bigData); setDisabled(bigShare, !bigData);
      rehomeViewerFocus(focused);
    }

    // A repaint can hide or disable the control that holds the keyboard: a video has no Copy,
    // a new picture drops the copied data, a move disables Save As. A browser then drops the
    // focus to the page body, outside the modal. Put it on the nearest control still there,
    // after the lost one in reading order and then before it; a control that is still
    // available keeps the focus.
    function rehomeViewerFocus(focused) {
      if (viewer.hidden || !focused) return;
      const all = Array.from(viewer.querySelectorAll('button'));
      const at = all.indexOf(focused);
      if (at < 0) return; // not a viewer control: a tile behind the overlay, or the body
      const controls = viewerControls();
      if (controls.includes(focused) || !controls.length) return;
      const after = all.slice(at + 1).find((b) => controls.includes(b));
      const before = all.slice(0, at).reverse().find((b) => controls.includes(b));
      (after || before || controls[0]).focus();
    }

    // The step buttons follow the shown picture's place in the list. A removal can disable the
    // focused one (dropping the previous picture at the start, or the next at the end), so the
    // focus is read before the update and handed on after it, the same way in view and drop.
    function paintSteps() {
      const focused = document.activeElement;
      const i = viewing ? items.indexOf(viewing) : -1;
      setDisabled(prev, i <= 0);
      setDisabled(next, i < 0 || i >= items.length - 1);
      rehomeViewerFocus(focused);
    }

    function step(d) {
      const i = items.indexOf(viewing);
      const it = items[i + d];
      if (it) view(it);
      if (i + d >= items.length - 6 && more && !asking) page1();
    }

    // Right click or the keyboard's context menu key: what the bar does, and zoom. The menu
    // is anchored at the pointer, or at the picture's center when the keyboard opened it
    // (a keyboard event has no pointer position), and dismissing it gives the keyboard back
    // to the control it took it from, never to the viewer when that is closing or covered.
    let menu = null;
    let menuBack = null; // the control that had the keyboard when the menu opened

    function menuPoint(clientX, clientY) {
      // A pointer is already in the window. The keyboard's anchor is the picture's center, and
      // a deep pan can put that outside the window: pin both axes to the nearest edge so the
      // menu never opens offscreen (and a small window still shows it).
      const vw = window.innerWidth || Infinity;
      const vh = window.innerHeight || Infinity;
      const pin = (v, max) => Math.max(0, Math.min(max, v));
      if (Number.isFinite(clientX) && Number.isFinite(clientY) && (clientX || clientY)) return [pin(clientX, vw), pin(clientY, vh)];
      const ir = typeof bigImg.getBoundingClientRect === 'function' ? bigImg.getBoundingClientRect() : null;
      if (ir && ir.width > 0 && ir.height > 0) return [pin(ir.left + ir.width / 2, vw), pin(ir.top + ir.height / 2, vh)];
      const sr = typeof viewerStage.getBoundingClientRect === 'function' ? viewerStage.getBoundingClientRect() : null;
      if (sr && sr.width > 0 && sr.height > 0) return [pin(sr.left + sr.width / 2, vw), pin(sr.top + sr.height / 2, vh)];
      return [0, 0];
    }

    function closeMenu(giveBack) {
      if (!menu) return;
      const back = menuBack;
      menuBack = null;
      menu.remove();
      menu = null;
      if (!giveBack) return;
      // Escape or an item: back to the control the menu took the keyboard from. A menu that
      // closes with the viewer, a window blur or a newer modal leaves the keyboard where it
      // is: the close order (returnViewerFocus) or that modal owns it.
      if (viewer.hidden || otherModalOpen()) return;
      const controls = viewerControls();
      if (back && controls.includes(back)) back.focus();
      else if (controls.length) (controls.includes(closeBtn) ? closeBtn : controls[0]).focus();
    }

    function openMenu(clientX, clientY) {
      if (viewer.hidden || !viewing) return;
      const back = menu ? menuBack : document.activeElement;
      closeMenu();
      // The items act on the picture they were opened for, through the bar's buttons, which
      // are one set reused by every picture. They are fenced to this menu and this owner:
      // once the menu is detached (a new picture, a newer menu, a close) an item does nothing,
      // so a queued or late activation cannot save or remove the next picture instead.
      const owner = viewing;
      const [x, y] = menuPoint(clientX, clientY);
      const items = [
        [zoom > MIN_ZOOM ? tr('Actual size') : tr('Zoom in'), () => (zoom > MIN_ZOOM ? resetZoom() : zoomAt(2, x, y))],
        null,
        ...[[bigCopy, tr('Copy')], [bigOpen, tr('Open')], [bigOpenWith, tr('Open with…')], [bigShare, tr('Share')], [bigSave, bigSave.getAttribute('aria-label') || tr('Save')]]
          .filter(([b]) => !b.hidden).map(([b, label]) => [label, () => b.click(), b.disabled]),
        ...(bigRemove.hidden ? [] : [null, [tr('Remove from the phone'), () => {
          // The menu arms the toolbar's confirmation; it never removes. The armed toolbar button
          // is the confirmation, so an already armed one is left alone instead of clicked again.
          if (!confirmBig) bigRemove.click();
        }]]),
      ];
      const box = el('div', { class: 'hub-menu hub-viewer-menu', attrs: { role: 'menu' } }, items.map((item) => {
        if (!item) return el('div', { class: 'hub-menu-sep' });
        const b = el('button', { class: 'hub-menu-item', text: item[0], attrs: { role: 'menuitem' } });
        setDisabled(b, !!item[2]);
        b.onclick = () => {
          if (menu !== box || viewing !== owner) return;
          closeMenu(true);
          item[1]();
        };
        return b;
      }));
      menuBack = back;
      menu = box;
      // A newer modal (the update prompt) takes the keyboard over the menu. It calls this
      // before it captures its opener, so the menu gives the keyboard back to the control it
      // came from: the modal then returns there, never to a menu item it detached or to the
      // page body.
      box.dismissForModal = () => closeMenu(true);
      document.body.append(menu);
      // The menu is fixed above the viewer (shared/phonehub.css): keep it inside the window on
      // both axes, and when the window is smaller than the menu the margin wins so its top-left
      // stays visible instead of the clamp pushing it offscreen.
      const r = menu.getBoundingClientRect();
      const vw = window.innerWidth || Infinity;
      const vh = window.innerHeight || Infinity;
      const margin = 8;
      const maxX = Math.max(margin, vw - r.width - margin);
      const maxY = Math.max(margin, vh - r.height - margin);
      menu.style.left = Math.max(margin, Math.min(x, maxX)) + 'px';
      menu.style.top = Math.max(margin, Math.min(y, maxY)) + 'px';
      const first = Array.from(menu.querySelectorAll('button')).find((b) => !b.disabled);
      if (first) first.focus();
    }

    // The menu's enabled items, in order: the up/down arrows, Home and End move the keyboard
    // between them, and Enter or Space then activates the focused one natively (it is a
    // button), so the menu needs no activation code of its own.
    function menuItems() {
      return menu ? Array.from(menu.querySelectorAll('button')).filter((b) => !b.disabled) : [];
    }

    function moveMenuItem(key) {
      const list = menuItems();
      if (!list.length) return;
      const at = list.indexOf(document.activeElement);
      let next;
      if (key === 'Home') next = 0;
      else if (key === 'End') next = list.length - 1;
      else if (key === 'ArrowDown') next = at < 0 ? 0 : (at + 1) % list.length;
      else next = at < 0 ? list.length - 1 : (at - 1 + list.length) % list.length;
      list[next].focus();
    }

    viewerStage.addEventListener('contextmenu', (e) => {
      if (viewer.hidden || !viewing) return;
      e.preventDefault();
      openMenu(e.clientX, e.clientY);
    });
    document.addEventListener('mousedown', (e) => { if (menu && !menu.contains(e.target)) closeMenu(); }, true);
    // A blur takes the window away: the menu goes, but the keyboard is not pulled back.
    window.addEventListener('blur', () => closeMenu());

    // A modal opened above the viewer (the update prompt) owns the keyboard while it is shown:
    // its own controls take Tab and Escape, not the viewer's behind it. Visibility comes from
    // the layout (getClientRects), as ui-search.js reads its dialogs, so a hidden modal does not
    // count and the answer does not depend on where the focus is (the body included).
    function otherModalOpen() {
      return Array.from(document.querySelectorAll('[aria-modal="true"]')).some((m) => m !== viewer && m.getClientRects().length);
    }

    // A text field keeps its own Ctrl/Cmd keys: the photos page is not the only place a key can
    // land, and an input, textarea, select or editable element is editing text, not viewing.
    function textTarget(t) {
      if (!t) return false;
      if (t.isContentEditable) return true;
      const tag = String(t.tagName || t.tag || '').toLowerCase();
      return tag === 'input' || tag === 'textarea' || tag === 'select';
    }

    document.addEventListener('keydown', (e) => {
      if (page.hidden) return;
      // A handler that ran first (the update prompt is loaded before this page in some
      // builds) may have hidden its own modal and handled the key already.
      if (e.defaultPrevented) return;
      if (otherModalOpen()) return;
      if (drag && e.key === 'Escape') { cancelDrag(); return; }
      if (viewer.hidden) return;
      // Ctrl/Cmd with +, - or 0 zooms the shown photo, as the wheel and a double click do
      // (upstream InukaAsith/TwinDesk). The fork's own zoom math and limits apply. A video
      // keeps its still, a menu or a text field keeps the key, and the page never zooms too.
      if ((e.ctrlKey || e.metaKey) && viewing && !viewing.video && !menu && !textTarget(document.activeElement)) {
        if (e.key === '=' || e.key === '+') { e.preventDefault(); zoomAt(zoom * 1.25); return; }
        if (e.key === '-') { e.preventDefault(); zoomAt(zoom / 1.25); return; }
        if (e.key === '0') { e.preventDefault(); resetZoom(); return; }
      }
      if (e.key === 'Tab') { if (menu) closeMenu(); trapViewerTab(e); }
      // The menu owns Escape and the step arrows while it is open: the first Escape dismisses
      // it, the next one closes the viewer. Nothing steps the picture behind the menu.
      else if (e.key === 'Escape') { if (menu) closeMenu(true); else view(null); }
      // With the menu open the up/down arrows, Home and End walk its enabled items, so Save is
      // reachable without a pointer; Enter or Space then activates the focused one natively.
      else if (menu && (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Home' || e.key === 'End')) { e.preventDefault(); moveMenuItem(e.key); }
      else if (e.key === 'ArrowLeft') { if (!menu) step(-1); }
      else if (e.key === 'ArrowRight') { if (!menu) step(1); }
      // Shift+F10 and the Menu key are the keyboard's context menu: the same menu as a right
      // click, anchored at the picture because there is no pointer.
      else if ((e.key === 'F10' && e.shiftKey) || e.key === 'ContextMenu') { e.preventDefault(); openMenu(); }
    });

    // While the viewer is open it is the only thing the keyboard can reach: Tab and Shift+Tab
    // cycle its own controls, so the page behind the overlay is never a tab stop. Controls are
    // hidden or disabled as the picture changes, so the list is read on each press.
    function viewerControls() {
      return Array.from(viewer.querySelectorAll('button')).filter((b) => !b.hidden && !b.disabled);
    }
    function trapViewerTab(e) {
      const controls = viewerControls();
      e.preventDefault();
      if (!controls.length) return;
      const at = controls.indexOf(document.activeElement);
      const step = e.shiftKey ? -1 : 1;
      const next = at < 0
        ? (e.shiftKey ? controls[controls.length - 1] : controls[0])
        : controls[(at + step + controls.length) % controls.length];
      next.focus();
    }

    function clearThumbs() {
      thumbs.clear();
      thumbsPhone = null;
    }

    // The phone's pictures leave with it: the grid, the album covers and the open picture. A
    // reconnect starts empty, so it cannot show an old thumbnail before a new one arrives.
    function clearGallery(request = false) {
      view(null);
      clearThumbs();
      albums = [];
      covers.clear();
      paintAlbums();
      reset(request);
    }

    function currentMediaReply(m) {
      if (!mediaReady()) return false; // gone, or over Bluetooth: a reply from before does not refill the page
      if (!samePhone(phoneOf(), m.phone) || (galleryPhone && !samePhone(galleryPhone, m.phone))) return false;
      if (!samePhone(thumbsPhone, m.phone)) {
        clearThumbs();
        thumbsPhone = m.phone;
      }
      return true;
    }

    UI.hubOn('media.list', (m) => {
      if (m.kind !== kind || (m.before || '') !== nextKey || (m.album || '') !== album) return; // an answer for an older filter or album
      if (!currentMediaReply(m)) return;
      galleryPhone = m.phone;
      asking = false;
      let fresh = (m.items || []).filter((x) => x && x.id && !tiles.has(x.id));
      if (m.saveKey || m.moveKey) fresh = fresh.map((it) => ({ ...it, saveKey: m.saveKey, moveKey: m.moveKey }));
      items = items.concat(fresh);
      more = !!m.more;
      nextKey = m.next || nextKey;
      appendItems(fresh);
      if (!items.length) {
        grid.replaceChildren(el('div', { class: 'hub-empty', text: tr(kind === 'all' ? 'No photos or videos' : kind === 'videos' ? 'No videos' : kind === 'screenshots' ? 'No screenshots' : 'No photos') }));
        lastDayKey = '';
      }
      paint();
    });
    UI.hubOn('media.thumb', (m) => {
      if (!currentMediaReply(m)) return;
      if (!m.data) return;
      thumbs.set(m.id, m.data);
      if (covers.delete(m.id)) for (const p of albumList.querySelectorAll('[data-cover]')) if (p.dataset.cover === m.id) p.style.backgroundImage = `url("${m.data}")`;
      const t = tiles.get(m.id);
      if (t) t.querySelector('img').src = m.data;
      if (viewing && viewing.id === m.id && !bigImg.getAttribute('src')) bigImg.src = m.data;
    });
    UI.hubOn('media.albums', (m) => {
      if (!currentMediaReply(m)) return;
      albums = (Array.isArray(m.items) ? m.items : []).filter((a) => a && typeof a.id === 'string' && typeof a.name === 'string')
        .map((a) => ({ id: a.id.slice(0, 80), name: a.name.slice(0, 100), n: Math.max(0, Number(a.n) || 0), cover: typeof a.cover === 'string' ? a.cover.slice(0, 40) : '' }));
      if (album && !albums.some((a) => a.id === album)) { album = ''; reset(); }
      for (const a of albums) if (a.cover && !thumbs.get(a.cover)) covers.add(a.cover);
      paintAlbums();
      askCovers();
    });
    UI.hubOn('media.move', (m) => {
      if (!samePhone(m.phone, phoneOf())) return;
      moveStatus = m;
      paintMove();
      paintBig();
    });
    UI.hubOn('media.delete', (m) => {
      if (!currentMediaReply(m)) return;
      const ids = Array.isArray(m.ids) ? m.ids.filter((x) => typeof x === 'string') : [];
      const trash = m.action === 'trash';
      drop(ids);
      paint();
      const notes = [];
      if (m.confirm > 0) notes.push(tr(trash ? 'Tap the notification on the phone to move {count} to Trash' : 'Tap the notification on the phone to remove {count} more', { count: m.confirm }));
      if (m.failed > 0) notes.push(tr(trash ? '{count} couldn’t be moved to Trash' : '{count} couldn’t be removed', { count: m.failed }));
      if (notes.length) status.textContent = notes.join(' · ');
      if (albums.length && (ids.length || !trash)) UI.hubAsk({ t: 'media.albums' }); // their counts
    });
    UI.hubOn('media.view', (m) => {
      if (!currentMediaReply(m)) return;
      if (!viewing || viewing.id !== m.id || !m.data) return;
      resetZoom();
      bigImg.src = m.data;
      bigData = m.data;
      paintBig();
    });

    let loaded = false;
    let saveKey = '';
    let lastMoveKey = '';
    function clearGallery(request = false) {
      view(null);
      clearThumbs();
      albums = [];
      covers.clear();
      paintAlbums();
      reset(request);
    }

    // The shell renders the active tab only. A disconnect still clears a hidden Photos page.
    UI.api.onState?.((s) => {
      if ((loaded || thumbsPhone) && (page.hidden || document.visibilityState === 'hidden') && !mediaReady(s)) {
        setHidden(wrap, true);
        loaded = false;
        clearGallery();
      }
    });
    UI.onShown(page, (shown) => {
      if (!shown) { cancelDrag(); view(null); }
      else if (mediaReady() && !loaded) { loaded = true; reset(); UI.hubAsk({ t: 'media.albums' }); }
    });
    paint();
    UI.onDeviceChange(() => { // another device: its photos, not the previous one's
      album = '';
      moveStatus = null;
      selecting = false;
      loaded = !page.hidden && mediaReady();
      clearGallery(loaded);
      if (loaded) UI.hubAsk({ t: 'media.albums' });
    });

    function backupHint(b) {
      const name = b.name || '';
      if (b.peer === false) return tr('Update TwinDesk on {name} to back up camera photos.', { name });
      if (!b.on) return tr('New camera photos are copied into the folder you choose, by year and month, after you turn this on here and on {name}. The copy includes the photo’s location. Nothing is deleted or replaced.', { name });
      if (b.why === 'peer') return tr('Update TwinDesk on {name} to back up camera photos.', { name });
      if (b.why === 'api') return tr('Needs Android 11 or later.');
      if (b.why === 'partial' || b.why === 'media') return tr('Allow all photos on the phone. Selected photos can’t be backed up.');
      if (b.why === 'location') return tr('Allow photo locations on the phone. Backup copies that location with the photo.');
      if (b.why === 'transport') return tr('Connect over Wi-Fi or a cable.');
      if (b.why === 'consent') return tr('Turn backup on on {name} and choose a folder.', { name });
      if (b.why === 'folder') return tr('Choose a folder on this Mac.');
      if (b.why === 'disk') return tr('Couldn’t save the backup. Check the folder and free space.');
      if (b.why === 'wait') return tr('Waiting for the phone…');
      return tr('New camera photos are copied into the folder you choose, by year and month, after you turn this on here and on {name}. The copy includes the photo’s location. Nothing is deleted or replaced.', { name });
    }

    return (s) => {
      top.render(s);
      folderBtn.update(s);
      setText(bigSave, tr('Save to {me}', { me: UI.fill('{me}') }));
      setHidden(alertCard, !(s.hub && s.hub.canMediaAlerts && UI.hubReady(s, 'media') && s.hub.perm.media.alerts && s.hub.perm.media.perm === 'ok')); // not with only chosen photos allowed
      alertSw.set(!!(s.hub && s.hub.mediaAlerts));
      const b = s.photoBackup;
      setHidden(backupCard, !b);
      if (b) {
        backupSw.set(!!b.on);
        backupSw.disable(!b.available && !b.on);
        setDisabled(backupChoose, !b.available);
        backupRow.setHint(backupHint(b));
        folderRow.setHint(b.folder || tr('Choose a folder on this Mac.'));
      }
      const key = s.hub?.photoSaveKey || '';
      const nextMoveKey = s.hub?.photoMoveKey || '';
      const owner = galleryPhone || thumbsPhone;
      const ready = mediaReady(s); // over Bluetooth: the Wi-Fi Direct note only
      setHidden(wrap, !ready);
      if (!ready || saveKey !== key || lastMoveKey !== nextMoveKey || (owner && !samePhone(phoneOf(), owner))) {
        saveKey = key;
        lastMoveKey = nextMoveKey;
        loaded = false;
        clearGallery();
      }
      if (!ready) { cancelDrag(); return; }
      paintRemoveBtn();
      paintMove();
      paintBig();
      if (!loaded) { loaded = true; reset(); UI.hubAsk({ t: 'media.albums' }); }
    };
  },
});

})();
