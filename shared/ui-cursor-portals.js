// TwinDesk — Copyright (C) 2026 pengusto, inukaasith. GPL-3.0, see LICENSE.
// The Cursor portals card (Mouse, at the bottom), for one-to-one and Multi-device alike: a switch, and
// when it's on a drawing of this computer's displays and the other computer's. Click an edge on each side, drag
// the two handles to pick the part of it, choose the keys to hold, Add. The preview plays the crossing: the
// pointer comes close, the portal opens on that edge, it goes through and comes out on the other computer.
//
//   const p = CursorPortalsUI.create();  body.append(p.el);  p.update(state)
//   state.input.portals (the Mac) or state.kvmState.portals (Windows, Linux) = { supported, on, mine: [displays], peers: [{ id, name, os, displays, rules }] }
//   api.setPortals({ rules, peer }) saves one computer's list; api.setKvm({ portalsOn }) the switch.
// Phones never show: a portal leads to a computer.
'use strict';

const CursorPortalsUI = {
  create() {
    const { el, api } = UI;
    const t = (s, v) => (window.I18n ? I18n.t(s, v) : s);
    const NS = 'http://www.w3.org/2000/svg';
    const svgEl = (tag, attrs = {}) => {
      const e = document.createElementNS(NS, tag);
      for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
      return e;
    };

    const VW = 300, VH = 180, PAD = 16;
    const COLORS = ['#bf5af2', '#ff9f0a', '#30d158', '#64d2ff', '#ff375f', '#ffd60a'];
    const SIDE_NAMES = { top: t('top'), bottom: t('bottom'), left: t('left'), right: t('right') };
    // Each computer's own names: Command is the Windows key on a PC and Super on Linux (shared/crossing.js).
    const plat = typeof navigator !== 'undefined' ? navigator.platform || '' : 'Mac';
    const OS = /Mac/.test(plat) ? 'mac' : /Win/.test(plat) ? 'win' : 'linux';
    const MODS = OS === 'mac' ? [
      { name: 'Command', label: '⌘', title: t('Command') },
      { name: 'Control', label: '⌃', title: t('Control') },
      { name: 'Alt', label: '⌥', title: t('Option') },
      { name: 'Shift', label: '⇧', title: t('Shift') },
    ] : [
      { name: 'Command', label: OS === 'win' ? 'Win' : 'Super', title: OS === 'win' ? t('Windows key') : 'Super' },
      { name: 'Control', label: 'Ctrl', title: t('Control') },
      { name: 'Alt', label: 'Alt', title: 'Alt' },
      { name: 'Shift', label: 'Shift', title: t('Shift') },
    ];
    const HERE = OS === 'mac' ? t('This Mac') : OS === 'win' ? t('This PC') : t('This computer');
    const MAX_HISTORY = 25;
    // 20x20 stroke icons matching mac/control.js and shared/ui-*.js (fill: none, stroke: currentColor).
    const ICONS = {
      edit: 'M13.5 3.5l3 3L7 16H4v-3z M11.5 5.5l3 3',
      target: 'M10 4.5a5.5 5.5 0 1 0 0 11 5.5 5.5 0 0 0 0-11z M10 2v3 M10 15v3 M2 10h3 M15 10h3 M10 9.9v.2',
      reverse: 'M4 7h12 M13 4l3 3-3 3 M16 13H4 M7 10l-3 3 3 3',
      expand: 'M12 3.5h4.5V8 M16.5 3.5 11.5 8.5 M8 16.5H3.5V12 M3.5 16.5l5-5',
      trash: 'M4 5.5h12 M8 5.5V3.5h4v2 M5.5 5.5l.8 11h7.4l.8-11 M8.5 8.5v5 M11.5 8.5v5',
      laptop: 'M4.5 5h11v8h-11z M2 15.5h16',
      monitor: 'M3 4h14v9H3z M7 17h6 M10 13v4',
      portrait: 'M5.5 2.5h9v12h-9z M7.5 17.5h5 M10 14.5v3',
      warn: 'M8.8 3.6 2.1 15.2a1.4 1.4 0 0 0 1.2 2.1h13.4a1.4 1.4 0 0 0 1.2-2.1L11.2 3.6a1.4 1.4 0 0 0-2.4 0z M10 8v3.8 M10 14.5v.1',
    };
    const icon = (name, cls = 'cp-ico') => {
      const v = svgEl('svg', { viewBox: '0 0 20 20', class: cls, 'aria-hidden': 'true', 'data-icon': name });
      v.append(svgEl('path', { d: ICONS[name] || '' }));
      return v;
    };
    // SVG elements have no hidden property in the DOM, so the attribute alone does not hide them
    const showIcon = (node, show) => {
      node.hidden = !show;
      if (node.style) node.style.display = show ? '' : 'none';
    };

    let state = null; // the last s.input.portals
    let where = 'home';
    let peerId = '';
    const pick = { src: null, dst: null, mods: new Set(['Command']), key: '' };
    let drawKey = '';
    let openMenuId = '';
    let menuTrigger = null;
    let menuItems = [];
    let menuIndex = -1;
    const rowControls = new Map();
    const historyByPeer = new Map();

    // ---- the switch and the card ----
    const sw = UI.switch((v) => api.setKvm({ portalsOn: v }), { label: t('Cursor portals') });
    const intro = UI.row(t('Use cursor portals'), t('Send the pointer from part of an edge here to a chosen place on another computer’s screen. Each portal has its own key to hold, so Hold key to switch is off while portals are on.'), [sw]);
    const note = el('div', { class: 'cp-note', attrs: { role: 'status' } });

    const peerSeg = el('div', { class: 'seg cp-peers', attrs: { role: 'radiogroup', 'aria-label': t('Computer') } });

    // ---- the drawing: two panels ----
    const panel = (cls, roleLabel, label) => {
      const svg = svgEl('svg', { viewBox: `0 0 ${VW} ${VH}`, class: 'cp-svg', role: 'group', 'aria-label': `${roleLabel}: ${label}` });
      const role = el('span', { class: 'cp-panel-role', text: roleLabel });
      const title = el('span', { class: 'cp-panel-title', text: label });
      const head = el('div', { class: 'cp-panel-head' }, [role, title]);
      return { svg, role, title, head, el: el('div', { class: `cp-panel ${cls}` }, [head, svg]), box: null, displays: [] };
    };
    const mineP = panel('cp-mine', t('Source'), HERE);
    const theirsP = panel('cp-theirs', t('Destination'), t('Other computer'));
    const arrow = el('div', { class: 'cp-arrow', text: '→', attrs: { 'aria-hidden': 'true' } });
    const stage = el('div', { class: 'cp-stage' }, [mineP.el, arrow, theirsP.el]);
    const stageHint = el('div', { class: 'cp-hint', text: t('Click an edge on each side, then drag the handles to set how much of it the portal covers.') });

    // ---- keys and add ----
    const chips = MODS.map((m) => {
      const b = el('button', { class: 'cp-chip', text: m.label, title: m.title, attrs: { type: 'button', 'aria-label': m.name, 'aria-pressed': 'false' } });
      b.onclick = () => { ensureCardFocus(); if (pick.mods.has(m.name)) pick.mods.delete(m.name); else pick.mods.add(m.name); paintChips(); check(); };
      return { m, b };
    });
    const paintChips = () => { for (const { m, b } of chips) { b.classList.toggle('on', pick.mods.has(m.name)); b.setAttribute('aria-pressed', String(pick.mods.has(m.name))); } };
    const keyOptions = [{ value: '', label: t('No other key') }, ...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('').map((c) => ({ value: `Key${c}`, label: c })),
      ...'0123456789'.split('').map((c) => ({ value: `Digit${c}`, label: c })),
      ...Array.from({ length: 20 }, (_, i) => ({ value: `F${i + 1}`, label: `F${i + 1}` })),
      ...['Space', 'Tab', 'Escape', 'Enter', 'Backspace', 'Delete', 'Insert', 'Home', 'End', 'PageUp', 'PageDown',
        'Backquote', 'Minus', 'Equal', 'BracketLeft', 'BracketRight', 'Backslash', 'Semicolon', 'Quote', 'Comma', 'Period', 'Slash',
        'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].map((value) => ({ value, label: value }))];
    const key = UI.select(keyOptions, (v) => { pick.key = v; check(); });
    key.el.setAttribute('aria-label', t('Additional shortcut key'));
    const keysRow = UI.row(t('Hold to go through'), t('Held while the pointer reaches the portal. Needed on an edge that touches another display here.'), [el('div', { class: 'cp-chips' }, chips.map((c) => c.b)), key.el]);
    // Multi-device on the Mac: when the keys are held (kvm.portalKeys); coming back works through any of the portals there
    const way = UI.select([{ value: 'there', label: t('Going there') }, { value: 'back', label: t('Coming back') }, { value: 'both', label: t('Both ways') }],
      (v) => api.setKvm({ portalKeys: v }));
    way.el.setAttribute('aria-label', t('When to hold the keys'));
    const wayRow = UI.row(t('When to hold the keys'), t('Coming back works through any portal on the other computer, each to its own place here.'), [way.el]);
    const statusIcon = icon('warn', 'cp-warn-ico');
    showIcon(statusIcon, false);
    const statusText = el('span', { class: 'cp-status-text' });
    const status = el('span', { class: 'cp-status', attrs: { role: 'status' } }, [statusIcon, statusText]);
    const add = UI.button(t('Add portal'), () => addRule());
    const addRow = el('div', { class: 'cp-add' }, [status, add]);
    const listStatusIcon = icon('warn', 'cp-warn-ico');
    showIcon(listStatusIcon, false);
    const listStatusText = el('span', { class: 'cp-list-status-text' });
    const listStatus = el('span', { class: 'cp-list-status', hidden: true, attrs: { role: 'status' } }, [listStatusIcon, listStatusText]);
    const undoBtn = UI.button(t('Undo'), () => undo(), 'cp-undo');
    undoBtn.hidden = true;
    const listStatusBar = el('div', { class: 'cp-list-bar', hidden: true }, [listStatus, undoBtn]);
    const list = el('div', { class: 'cp-list' });
    const menuId = 'cp-portal-menu';
    const menu = el('div', { class: 'cp-menu', hidden: true, attrs: { id: menuId, role: 'menu', 'aria-label': t('Portal actions') } });
    const editor = el('div', { class: 'cp-editor' }, [peerSeg, stage, stageHint, keysRow, wayRow, addRow, listStatusBar, list, menu]);

    const wrap = UI.card(t('Cursor portals'), [intro, note, editor]);
    wrap.classList.add('cp-card');
    wrap.setAttribute('tabindex', '-1');

    // ---- geometry ----
    const fit = (displays) => {
      if (!displays.length) return null;
      const x0 = Math.min(...displays.map((d) => d.x)), y0 = Math.min(...displays.map((d) => d.y));
      const x1 = Math.max(...displays.map((d) => d.x + d.w)), y1 = Math.max(...displays.map((d) => d.y + d.h));
      const k = Math.min((VW - 2 * PAD) / Math.max(1, x1 - x0), (VH - 2 * PAD) / Math.max(1, y1 - y0));
      const ox = (VW - (x1 - x0) * k) / 2 - x0 * k, oy = (VH - (y1 - y0) * k) / 2 - y0 * k;
      return { k, ox, oy, rect: (d) => ({ x: ox + d.x * k, y: oy + d.y * k, w: d.w * k, h: d.h * k }) };
    };
    // An edge as a line in the drawing: start point, direction along it, length, and the outward normal.
    const edgeLine = (r, side) => {
      if (side === 'top') return { x: r.x, y: r.y, dx: 1, dy: 0, len: r.w, nx: 0, ny: -1 };
      if (side === 'bottom') return { x: r.x, y: r.y + r.h, dx: 1, dy: 0, len: r.w, nx: 0, ny: 1 };
      if (side === 'left') return { x: r.x, y: r.y, dx: 0, dy: 1, len: r.h, nx: -1, ny: 0 };
      return { x: r.x + r.w, y: r.y, dx: 0, dy: 1, len: r.h, nx: 1, ny: 0 };
    };
    const at = (e, f) => ({ x: e.x + e.dx * e.len * f, y: e.y + e.dy * e.len * f });
    const order = (displays) => displays.slice().sort((a, b) => a.x - b.x || a.y - b.y);
    const dispLabel = (displays, id) => { const i = order(displays).findIndex((d) => d.id === id); return i < 0 ? t('Display unavailable') : `${i + 1}`; };
    const snap = (v) => Math.round(Math.max(0, Math.min(1, v)) * 20) / 20;
    const snap1 = (v) => Math.round(Math.max(0, Math.min(1, v)) * 100) / 100;
    const rawDispName = (d) => (d && typeof d.name === 'string' && d.name.trim() && d.name.trim() !== String(d.id) ? d.name.trim() : '');
    const isBuiltInDisp = (d) => {
      if (!d) return false;
      if (d.internal) return true;
      const named = rawDispName(d);
      if (!named) return false;
      return /^built[- ]?in\b/i.test(named) ||
        /^color lcd$/i.test(named) ||
        /^(?:integriert\w*|eingebaut\w*|intern\w*)\s+.*(?:display|bildschirm)/i.test(named) ||
        named === t('Built-in display') || named === t('Built-in screen');
    };
    const dispIconKind = (d) => {
      if (!d) return '';
      if (isBuiltInDisp(d)) return 'laptop';
      if (Number.isFinite(d.w) && Number.isFinite(d.h) && d.h > d.w) return 'portrait';
      return 'monitor';
    };

    const peer = () => (state && state.peers || []).find((p) => p.id === peerId) || null;
    const peerName = (p) => (!p ? t('Other computer') : p.local ? HERE : p.name);
    const rules = () => { const p = peer(); return p && Array.isArray(p.rules) ? p.rules : []; };
    const awayMessage = () => OS === 'mac' ? t('Bring the pointer back to this Mac to change portals.') : OS === 'win' ? t('Bring the pointer back to this PC to change portals.') : t('Bring the pointer back to this computer to change portals.');
    const setListStatus = (msg, { undo = false, warn = false } = {}) => {
      listStatusText.textContent = msg || '';
      showIcon(listStatusIcon, !!msg && !!warn);
      listStatus.hidden = !msg;
      undoBtn.hidden = !undo;
      listStatusBar.hidden = !msg && !undo;
    };

    // ---- focus, history and small DOM helpers ----
    const isNodeIn = (node, root) => !!(node && root && typeof root.contains === 'function' && root.contains(node));
    const isInCard = (node) => isNodeIn(node, wrap);
    const getAttr = (node, name) => {
      if (!node) return '';
      if (typeof node.getAttribute === 'function') return node.getAttribute(name) || '';
      return (node.attributes && node.attributes[name]) || '';
    };
    const hasClass = (node, cls) => {
      if (!node) return false;
      if (node.classList && typeof node.classList.contains === 'function' && node.classList.contains(cls)) return true;
      const raw = (typeof node.className === 'string' && node.className) || getAttr(node, 'class');
      return !!raw && raw.split(/\s+/).includes(cls);
    };
    const ensureCardFocus = () => {
      const active = typeof document !== 'undefined' ? document.activeElement : null;
      if (!isInCard(active) && typeof wrap.focus === 'function') wrap.focus({ preventScroll: true });
    };
    const isInputNode = (node) => {
      if (!node) return false;
      const tag = String(node.tagName || node.tag || '').toLowerCase();
      return tag === 'input' || tag === 'textarea' || tag === 'select' || !!node.isContentEditable;
    };
    const isButtonNode = (node) => {
      if (!node) return false;
      return String(node.tagName || node.tag || '').toLowerCase() === 'button';
    };
    const cloneRules = (list) => (Array.isArray(list) ? list : []).map((r) => ({
      id: r.id,
      source: { ...r.source },
      target: { ...r.target },
      modifiers: [...(r.modifiers || [])],
      key: r.key || '',
    }));
    const historyFor = (pid = peerId) => {
      if (!pid) return null;
      let h = historyByPeer.get(pid);
      if (!h) { h = { undo: [], redo: [] }; historyByPeer.set(pid, h); }
      return h;
    };
    const pushUndo = (pid, snapshot) => {
      const h = historyFor(pid);
      if (!h) return;
      h.undo.push(cloneRules(snapshot));
      if (h.undo.length > MAX_HISTORY) h.undo.shift();
      h.redo.length = 0;
    };

    // ---- drawing one panel ----
    function drawPanel(P, displays, end, otherRules, mine) {
      P.displays = displays;
      P.handles = null;
      const svg = P.svg;
      svg.replaceChildren();
      const g = fit(displays);
      P.box = g;
      if (!g) {
        const txt = svgEl('text', { x: VW / 2, y: VH / 2, 'text-anchor': 'middle', class: 'cp-empty' });
        txt.textContent = t('No displays yet');
        svg.append(txt);
        return;
      }
      for (const d of order(displays)) {
        const r = g.rect(d);
        svg.append(svgEl('rect', { x: r.x, y: r.y, width: r.w, height: r.h, rx: 4, class: 'cp-disp' }));
        const kind = dispIconKind(d);
        const showGlyph = !!kind && r.w >= 24 && r.h >= 32;
        if (showGlyph) {
          const gSize = 12;
          const gx = r.x + r.w / 2 - gSize / 2;
          const gy = r.y + r.h / 2 - gSize;
          const glyph = svgEl('g', {
            class: 'cp-disp-glyph',
            'data-icon': kind,
            'aria-hidden': 'true',
            transform: `translate(${gx} ${gy}) scale(${gSize / 20})`,
          });
          glyph.append(svgEl('path', { d: ICONS[kind] }));
          svg.append(glyph);
        }
        const labelY = showGlyph ? r.y + r.h / 2 + 10 : r.y + r.h / 2 + 5;
        const label = svgEl('text', { x: r.x + r.w / 2, y: labelY, 'text-anchor': 'middle', class: 'cp-disp-n' });
        label.textContent = dispLabel(displays, d.id);
        svg.append(label);
      }
      // saved portals, each in its colour
      otherRules.forEach((rule, i) => {
        const e = mine ? rule.source : rule.target;
        const d = displays.find((x) => x.id === e.display);
        if (!d) return;
        const L = edgeLine(g.rect(d), e.side);
        const a = at(L, e.from), b = at(L, e.to);
        svg.append(svgEl('line', { x1: a.x, y1: a.y, x2: b.x, y2: b.y, class: 'cp-saved', stroke: COLORS[i % COLORS.length] }));
      });
      // the edges to click
      const chooseWhole = (dispId, sideName) => {
        ensureCardFocus();
        pick[end] = { display: dispId, side: sideName, from: 0, to: 1 };
        redraw();
      };
      for (const d of order(displays)) {
        const r = g.rect(d);
        for (const side of ['top', 'bottom', 'left', 'right']) {
          const L = edgeLine(r, side);
          const b = at(L, 1);
          const hit = svgEl('line', { x1: L.x, y1: L.y, x2: b.x, y2: b.y, class: 'cp-edge', tabindex: 0, role: 'button',
            'aria-label': `${mine ? HERE : (peer() && peer().local ? t('Destination') : t('Other computer'))}, ${t('display')} ${dispLabel(displays, d.id)}, ${SIDE_NAMES[side]} ${t('edge')}` });
          const choose = () => {
            ensureCardFocus();
            const cur = pick[end];
            pick[end] = cur && cur.display === d.id && cur.side === side ? cur : { display: d.id, side, from: 0, to: 1 };
            redraw();
          };
          hit.onclick = choose;
          hit.ondblclick = (ev) => {
            if (ev && ev.stopPropagation) ev.stopPropagation();
            chooseWhole(d.id, side);
          };
          hit.onkeydown = (ev) => {
            if (!ev) return;
            if (ev.key === ' ') {
              if (ev.preventDefault) ev.preventDefault();
              if (ev.stopPropagation) ev.stopPropagation();
              choose();
            } else if (ev.key === 'Enter' && !ev.metaKey && !ev.ctrlKey && !ev.altKey && !ev.shiftKey) {
              const cur = pick[end];
              const alreadyPicked = !!(cur && cur.display === d.id && cur.side === side);
              if (ev.preventDefault) ev.preventDefault();
              if (ev.stopPropagation) ev.stopPropagation();
              if (!alreadyPicked) choose();
              else if (!add.disabled) addRule();
            }
          };
          svg.append(hit);
        }
      }
      // the chosen edge: its range and two handles
      const sel = pick[end];
      const d = sel && displays.find((x) => x.id === sel.display);
      if (!d) { if (sel) pick[end] = null; return; }
      const L = edgeLine(g.rect(d), sel.side);
      const a = at(L, sel.from), b = at(L, sel.to);
      svg.append(svgEl('line', { x1: L.x, y1: L.y, x2: at(L, 1).x, y2: at(L, 1).y, class: 'cp-edge-on' }));
      const bar = svgEl('line', { x1: a.x, y1: a.y, x2: b.x, y2: b.y, class: 'cp-range' });
      svg.append(bar);
      bar.ondblclick = (ev) => {
        if (ev && ev.stopPropagation) ev.stopPropagation();
        chooseWhole(sel.display, sel.side);
      };
      // the portal shape that opens in the preview
      const mid = at(L, (sel.from + sel.to) / 2);
      const len = Math.max(6, (sel.to - sel.from) * L.len);
      const portal = svgEl('ellipse', { cx: mid.x, cy: mid.y, rx: L.dx ? len / 2 : 4, ry: L.dy ? len / 2 : 4, class: 'cp-portal' });
      svg.append(portal);
      P.portal = portal;
      P.line = L;
      P.sel = sel;
      P.handles = {};
      for (const which of ['from', 'to']) {
        const p = at(L, sel[which]);
        const h = svgEl('circle', { cx: p.x, cy: p.y, r: 6.5, class: 'cp-handle', tabindex: 0, role: 'slider',
          'data-end': end, 'data-handle': which,
          'aria-label': `${end === 'src' ? t('Source') : t('Destination')} ${which === 'from' ? t('start') : t('end')}`,
          'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-valuenow': Math.round(sel[which] * 100) });
        P.handles[which] = h;
        const setTo = (v, fine = false) => {
          const minSpan = fine ? 0.01 : Math.min(0.05, Math.max(0.01, snap1(sel.to - sel.from)));
          const val = snap1(v);
          if (which === 'from') sel.from = Math.max(0, Math.min(val, snap1(sel.to - minSpan)));
          else sel.to = Math.min(1, Math.max(val, snap1(sel.from + minSpan)));
          redraw();
        };
        h.onkeydown = (ev) => {
          if (!ev || ev.metaKey || ev.ctrlKey) return;
          if (ev.altKey) {
            if (nudgePortal(end, ev.key, !!ev.shiftKey)) {
              if (ev.preventDefault) ev.preventDefault();
              if (ev.stopPropagation) ev.stopPropagation();
            }
            return;
          }
          const dir = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1 }[ev.key];
          if (dir === undefined) return;
          if (ev.preventDefault) ev.preventDefault();
          if (ev.stopPropagation) ev.stopPropagation();
          const fine = !!ev.shiftKey;
          setTo(sel[which] + dir * (fine ? 0.01 : 0.05), fine);
        };
        h.onpointerdown = (ev) => {
          if (ev.preventDefault) ev.preventDefault();
          if (h.setPointerCapture && ev.pointerId !== undefined) h.setPointerCapture(ev.pointerId);
          const move = (e) => {
            const rect = svg.getBoundingClientRect();
            const vx = (e.clientX - rect.left) * VW / rect.width, vy = (e.clientY - rect.top) * VH / rect.height;
            const f = L.dx ? (vx - L.x) / L.len : (vy - L.y) / L.len;
            const v = snap(f);
            if (which === 'from') sel.from = Math.max(0, Math.min(v, sel.to - 0.05));
            else sel.to = Math.min(1, Math.max(v, sel.from + 0.05));
            const q = at(L, sel[which]);
            h.setAttribute('cx', q.x); h.setAttribute('cy', q.y);
            const a2 = at(L, sel.from), b2 = at(L, sel.to);
            bar.setAttribute('x1', a2.x); bar.setAttribute('y1', a2.y); bar.setAttribute('x2', b2.x); bar.setAttribute('y2', b2.y);
          };
          const up = () => { h.onpointermove = null; h.onpointerup = null; redraw(); };
          h.onpointermove = move;
          h.onpointerup = up;
          h.onpointercancel = up;
        };
        svg.append(h);
      }
    }

    // ---- the preview: pointer closes in, the portal opens, through, out the other side ----
    const cursorM = svgEl('path', { d: 'M0 0 L0 13 L3.5 9.5 L6 15 L8 14 L5.5 8.5 L10 8.5 Z', class: 'cp-cursor' });
    const cursorT = svgEl('path', { d: 'M0 0 L0 13 L3.5 9.5 L6 15 L8 14 L5.5 8.5 L10 8.5 Z', class: 'cp-cursor' });
    let anim = 0;
    const ease = (x) => x * x * (3 - 2 * x);
    function frame(now) {
      anim = 0;
      if (!wrap.isConnected || !state || !state.on || !mineP.sel || !theirsP.sel || !pick.src || !pick.dst) return;
      const T = 3200, p = (now % T) / T;
      const L1 = mineP.line, L2 = theirsP.line;
      const m1 = at(L1, (pick.src.from + pick.src.to) / 2), m2 = at(L2, (pick.dst.from + pick.dst.to) / 2);
      const IN = 46; // how far inside the display the pointer starts / ends
      const place = (c, x, y, o) => { c.setAttribute('transform', `translate(${x} ${y})`); c.style.opacity = String(o); };
      let open1 = 0, open2 = 0;
      if (p < 0.45) { // approaching: inward start, moving out to the edge
        const q = ease(p / 0.45);
        place(cursorM, m1.x - L1.nx * IN * (1 - q), m1.y - L1.ny * IN * (1 - q), 1);
        open1 = Math.max(0, (q - 0.55) / 0.45); // opens when close
        place(cursorT, m2.x, m2.y, 0);
      } else if (p < 0.55) { // through
        open1 = 1 - (p - 0.45) / 0.1; open2 = (p - 0.45) / 0.1;
        place(cursorM, m1.x, m1.y, 0);
        place(cursorT, m2.x, m2.y, 0);
      } else if (p < 0.9) { // coming out on the other computer
        const q = ease((p - 0.55) / 0.35);
        open2 = Math.max(0, 1 - q * 1.6);
        place(cursorT, m2.x - L2.nx * IN * q, m2.y - L2.ny * IN * q, 1);
        place(cursorM, m1.x, m1.y, 0);
      } else {
        place(cursorT, m2.x - L2.nx * IN, m2.y - L2.ny * IN, 1 - (p - 0.9) / 0.1);
        place(cursorM, m1.x, m1.y, 0);
      }
      mineP.portal.style.opacity = String(open1);
      theirsP.portal.style.opacity = String(open2);
      const sc = (P, o) => { const c = at(P.line, (P.sel.from + P.sel.to) / 2); P.portal.setAttribute('transform', `translate(${c.x} ${c.y}) scale(${0.3 + 0.7 * o}) translate(${-c.x} ${-c.y})`); };
      sc(mineP, open1); sc(theirsP, open2);
      anim = requestAnimationFrame(frame);
    }
    const play = () => {
      if (typeof requestAnimationFrame !== 'function' || anim) return;
      if (!mineP.sel || !theirsP.sel) return;
      if (window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches) { // shown open, no motion
        mineP.portal.style.opacity = '1'; theirsP.portal.style.opacity = '1';
        return;
      }
      mineP.svg.append(cursorM);
      theirsP.svg.append(cursorT);
      anim = requestAnimationFrame(frame);
    };

    const xIcon = () => { const v = svgEl('svg', { viewBox: '0 0 20 20', 'aria-hidden': 'true' }); v.append(svgEl('path', { d: 'M5 5 15 15 M15 5 5 15' })); return v; };
    const moreIcon = () => {
      const v = svgEl('svg', { viewBox: '0 0 20 20', 'aria-hidden': 'true' });
      v.append(svgEl('circle', { cx: 4.5, cy: 10, r: 1.5 }), svgEl('circle', { cx: 10, cy: 10, r: 1.5 }), svgEl('circle', { cx: 15.5, cy: 10, r: 1.5 }));
      return v;
    };

    // ---- checks, add, reverse, remove, context menu, list ----
    function reservedSourcesFor(p) {
      if (!state || !p) return [];
      const peers = state.peers || [];
      if (p.local) {
        const explicit = Array.isArray(p.reservedSources) ? p.reservedSources : [];
        const remote = peers.filter((other) => !other.local).flatMap((other) => (other.rules || []).map((r) => r.source));
        return [...explicit, ...remote];
      }
      const localPeer = peers.find((other) => other.local);
      return localPeer && Array.isArray(localPeer.rules) ? localPeer.rules.map((r) => r.source) : [];
    }
    function draft() {
      if (!pick.src || !pick.dst) return null;
      return { id: `p${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`,
        source: { ...pick.src }, target: { ...pick.dst }, modifiers: [...pick.mods].sort(), key: pick.key };
    }
    function problem(rule, next = rule && [...rules(), rule], meta = null) {
      const p = peer();
      if (!state || !state.supported) return t('Update TwinDesk on both computers to use portals.');
      if (where !== 'home') return awayMessage();
      if (!p) return t('Connect a computer to set up a portal.');
      if (!rule) return !pick.src ? (OS === 'mac' ? t('Click an edge of a display on this Mac.') : OS === 'win' ? t('Click an edge of a display on this PC.') : t('Click an edge of a display on this computer.')) : t('Click an edge of a display on {name}.', { name: peerName(p) });
      if (p.local && rule.source.display === rule.target.display) return t('Choose a different display for the destination.');
      const reserved = reservedSourcesFor(p);
      const conflicts = reserved.some((source) => CursorPortals.overlaps(source, rule.source));
      if (meta) meta.overlap = conflicts;
      if (conflicts || !CursorPortals.normalize(next, { local: !!p.local })) return t('This part of the edge already has a portal. Move the handles or remove the other one.');
      if (p.local && !CursorPortals.usableTarget(state.mine || [], rule.source)) return t('That display isn’t available on {name}.', { name: HERE });
      if (!CursorPortals.usableSource(state.mine || [], rule)) return t('This edge touches another display here: choose a key to hold.');
      if (!CursorPortals.usableTarget(p.displays || [], rule.target)) return t('That display isn’t available on {name}.', { name: peerName(p) });
      return '';
    }
    function check() {
      const meta = {};
      const why = problem(draft(), undefined, meta);
      statusText.textContent = why;
      showIcon(statusIcon, !!why && !!meta.overlap);
      status.classList.toggle('cp-status-warn', !!why && !!meta.overlap);
      add.disabled = !!why;
    }
    function commitRules(next, { recordHistory = true } = {}) {
      const prev = rules();
      if (recordHistory && JSON.stringify(prev) !== JSON.stringify(next)) pushUndo(peerId, prev);
      if (state && Array.isArray(state.peers)) state = { ...state, peers: state.peers.map((x) => (x.id === peerId ? { ...x, rules: next } : x)) };
      api.setPortals({ rules: next, peer: peerId });
      drawKey = '';
    }
    function addRule() {
      const rule = draft();
      if (problem(rule)) return check();
      const p = peer();
      const next = CursorPortals.normalize([...rules(), rule], { local: !!(p && p.local) });
      setListStatus('');
      closeMenu();
      pick.src = null; pick.dst = null;
      ensureCardFocus();
      commitRules(next);
      drawKey = '';
      redraw();
    }
    function removeRule(id) {
      ensureCardFocus();
      if (where !== 'home') {
        setListStatus(awayMessage(), { warn: true });
        closeMenu({ restoreFocus: true });
        return;
      }
      const prev = rules();
      const next = prev.filter((r) => r.id !== id);
      if (next.length === prev.length) return;
      closeMenu();
      commitRules(next);
      setListStatus(t('Portal removed.'), { undo: true });
      redraw();
    }
    function reverseRule(rule) {
      if (!peer() || !peer().local) return;
      ensureCardFocus();
      const swapped = { ...rule, source: { ...rule.target }, target: { ...rule.source } };
      const next = rules().map((r) => (r.id === rule.id ? swapped : r));
      const why = problem(swapped, next);
      setListStatus(why, { warn: !!why });
      closeMenu({ restoreFocus: true });
      if (!why) { commitRules(next); redraw(); }
    }
    function undo() {
      const h = historyFor(peerId);
      if (!h || !h.undo.length) return;
      if (where !== 'home') { setListStatus(awayMessage(), { warn: true }); return; }
      const prev = h.undo.pop();
      const cur = cloneRules(rules());
      const p = peer();
      const restored = CursorPortals.normalize(prev, { local: !!(p && p.local) });
      if (!restored) return;
      h.redo.push(cur);
      if (h.redo.length > MAX_HISTORY) h.redo.shift();
      setListStatus('');
      closeMenu();
      ensureCardFocus();
      commitRules(restored, { recordHistory: false });
      redraw();
    }
    function redo() {
      const h = historyFor(peerId);
      if (!h || !h.redo.length) return;
      if (where !== 'home') { setListStatus(awayMessage(), { warn: true }); return; }
      const next = h.redo.pop();
      const cur = cloneRules(rules());
      const p = peer();
      const restored = CursorPortals.normalize(next, { local: !!(p && p.local) });
      if (!restored) return;
      h.undo.push(cur);
      if (h.undo.length > MAX_HISTORY) h.undo.shift();
      setListStatus('');
      closeMenu();
      ensureCardFocus();
      commitRules(restored, { recordHistory: false });
      redraw();
    }
    function nudgePortal(end, keyName, fine = false) {
      const sel = end ? pick[end] : (pick.src || pick.dst);
      if (!sel) return false;
      const vertical = sel.side === 'left' || sel.side === 'right';
      const dir = vertical
        ? { ArrowUp: -1, ArrowDown: 1, ArrowLeft: -1, ArrowRight: 1 }[keyName]
        : { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -1, ArrowDown: 1 }[keyName];
      if (dir === undefined) return false;
      const step = fine ? 0.01 : 0.05;
      const span = snap1(sel.to - sel.from);
      const nextFrom = snap1(Math.max(0, Math.min(1 - span, sel.from + dir * step)));
      const nextTo = snap1(Math.min(1, nextFrom + span));
      if (nextFrom === sel.from && nextTo === sel.to) return true;
      sel.from = nextFrom;
      sel.to = nextTo;
      redraw();
      return true;
    }
    function portalRowList() {
      return [...rowControls.entries()]
        .map(([id, entry]) => ({ id, row: entry.row }))
        .filter((x) => x.row);
    }
    function stepPortalFocus(dir, activeNode) {
      const rows = portalRowList();
      if (!rows.length) return false;
      const rid = getAttr(activeNode, 'data-rule-id');
      const idx = rid ? rows.findIndex((x) => x.id === rid) : -1;
      const nextIdx = idx < 0
        ? (dir > 0 ? 0 : rows.length - 1)
        : (idx + dir + rows.length) % rows.length;
      const target = rows[nextIdx];
      if (target.row && typeof target.row.focus === 'function') target.row.focus();
      return true;
    }

    // ---- per-portal context menu ----
    function syncMenuExpanded() {
      for (const [id, entry] of rowControls.entries()) {
        const isOpen = !menu.hidden && id === openMenuId;
        entry.actions.setAttribute('aria-expanded', String(isOpen));
        entry.row.classList.toggle('cp-rule-open', isOpen);
      }
    }
    function focusMenuItem(index) {
      if (!menuItems.length || index < 0 || index >= menuItems.length) return;
      menuIndex = index;
      menuItems.forEach((item, i) => item.setAttribute('tabindex', i === index ? '0' : '-1'));
      const item = menuItems[index];
      if (item && typeof item.focus === 'function') item.focus();
    }
    function enabledMenuIndexes() {
      const out = [];
      for (let i = 0; i < menuItems.length; i++) if (!menuItems[i].disabled) out.push(i);
      return out;
    }
    function moveMenuFocus(dir) {
      const enabled = enabledMenuIndexes();
      if (!enabled.length) return;
      const pos = enabled.indexOf(menuIndex);
      const nextPos = pos < 0 ? (dir > 0 ? 0 : enabled.length - 1) : (pos + dir + enabled.length) % enabled.length;
      focusMenuItem(enabled[nextPos]);
    }
    function closeMenu({ restoreFocus = false } = {}) {
      const trigger = menuTrigger;
      openMenuId = '';
      menuTrigger = null;
      menuItems = [];
      menuIndex = -1;
      menu.hidden = true;
      delete menu.dataset.ruleId;
      menu.replaceChildren();
      syncMenuExpanded();
      if (restoreFocus && trigger && typeof trigger.focus === 'function') trigger.focus();
    }
    function handleMenuKey(ev) {
      if (menu.hidden || !ev) return;
      const k = ev.key;
      if (k === 'Escape') {
        if (ev.preventDefault) ev.preventDefault();
        if (ev.stopPropagation) ev.stopPropagation();
        closeMenu({ restoreFocus: true });
      } else if (k === 'ArrowDown') {
        if (ev.preventDefault) ev.preventDefault();
        if (ev.stopPropagation) ev.stopPropagation();
        moveMenuFocus(1);
      } else if (k === 'ArrowUp') {
        if (ev.preventDefault) ev.preventDefault();
        if (ev.stopPropagation) ev.stopPropagation();
        moveMenuFocus(-1);
      } else if (k === 'Home') {
        if (ev.preventDefault) ev.preventDefault();
        if (ev.stopPropagation) ev.stopPropagation();
        const enabled = enabledMenuIndexes();
        if (enabled.length) focusMenuItem(enabled[0]);
      } else if (k === 'End') {
        if (ev.preventDefault) ev.preventDefault();
        if (ev.stopPropagation) ev.stopPropagation();
        const enabled = enabledMenuIndexes();
        if (enabled.length) focusMenuItem(enabled[enabled.length - 1]);
      } else if (k === 'Tab') {
        closeMenu();
      } else if (k === 'Enter' || k === ' ') {
        const current = menuItems[menuIndex];
        if (current && !current.disabled) {
          if (ev.preventDefault) ev.preventDefault();
          if (ev.stopPropagation) ev.stopPropagation();
          current.click();
        }
      }
    }
    menu.onkeydown = handleMenuKey;

    function positionMenu(x, y, anchor) {
      let left = Number.isFinite(x) ? x : null;
      let top = Number.isFinite(y) ? y : null;
      if ((left === null || top === null) && anchor && typeof anchor.getBoundingClientRect === 'function') {
        const rect = anchor.getBoundingClientRect();
        left = rect.left;
        top = rect.bottom + 4;
      }
      if (left !== null && top !== null) {
        const vw = typeof window !== 'undefined' && Number.isFinite(window.innerWidth) ? window.innerWidth : 0;
        const vh = typeof window !== 'undefined' && Number.isFinite(window.innerHeight) ? window.innerHeight : 0;
        if (vw > 0) left = Math.max(8, Math.min(left, vw - 220));
        if (vh > 0) top = Math.max(8, Math.min(top, vh - 120));
        menu.style.left = `${Math.round(left)}px`;
        menu.style.top = `${Math.round(top)}px`;
      }
    }
    function openMenu(rule, { trigger = null, x = NaN, y = NaN, focus = 'first' } = {}) {
      const p = peer();
      const isLocal = !!(p && p.local);
      const lockedAway = where !== 'home';
      const canReverse = isLocal && !lockedAway;
      const remoteNoteText = !isLocal ? t('Reverse is only available for local portals on this computer.') : '';

      const reverseAttrs = { type: 'button', role: 'menuitem', tabindex: '-1', 'aria-disabled': String(!canReverse) };
      let availNote = null;
      if (remoteNoteText) {
        const noteId = 'cp-reverse-note';
        reverseAttrs['aria-describedby'] = noteId;
        availNote = el('div', { class: 'cp-menu-note', text: remoteNoteText, attrs: { id: noteId } });
      }
      const makeItem = (cls, icoName, label, onClick, { disabled = false, title = '', hint = '', extraAttrs = {} } = {}) => {
        const kids = [
          icon(icoName, 'cp-ico'),
          el('span', { class: 'cp-menu-label', text: label }),
        ];
        if (hint) kids.push(el('span', { class: 'cp-menu-hint', text: hint, attrs: { 'aria-hidden': 'true' } }));
        const btn = el('button', {
          class: `cp-menu-item ${cls}`.trim(),
          ...(title ? { title } : {}),
          disabled,
          attrs: { type: 'button', role: 'menuitem', tabindex: '-1', 'aria-disabled': String(disabled), ...extraAttrs },
        }, kids);
        btn.onclick = () => { if (!disabled) onClick(); };
        btn.onkeydown = handleMenuKey;
        return btn;
      };

      const delHint = OS === 'mac' ? '⌫' : 'Del';
      const reverseBtn = makeItem('cp-menu-reverse', 'reverse', t('Reverse direction'), () => reverseRule(rule), {
        disabled: !canReverse,
        title: remoteNoteText || t('Swap source and destination'),
        extraAttrs: reverseAttrs,
      });
      const deleteBtn = makeItem('cp-menu-delete danger', 'trash', t('Delete portal'), () => removeRule(rule.id), {
        disabled: lockedAway,
        hint: delHint,
        extraAttrs: { 'aria-keyshortcuts': 'Backspace Delete' },
      });

      const nodes = availNote ? [reverseBtn, availNote, deleteBtn] : [reverseBtn, deleteBtn];
      menu.replaceChildren(...nodes);
      menuItems = [reverseBtn, deleteBtn];
      menuIndex = -1;
      openMenuId = rule.id;
      menuTrigger = trigger;
      menu.dataset.ruleId = rule.id;
      menu.hidden = false;
      positionMenu(x, y, trigger);
      syncMenuExpanded();

      const enabled = enabledMenuIndexes();
      if (enabled.length) {
        focusMenuItem(focus === 'last' ? enabled[enabled.length - 1] : enabled[0]);
      }
    }

    if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
      document.addEventListener('pointerdown', (ev) => {
        if (menu.hidden) return;
        const target = ev && ev.target;
        if (target && typeof menu.contains === 'function' && menu.contains(target)) return;
        if (target && menuTrigger && typeof menuTrigger.contains === 'function' && menuTrigger.contains(target)) return;
        closeMenu();
      });
      document.addEventListener('keydown', (ev) => {
        if (!ev) return;
        const target = ev.target;
        const hasRealTarget = !!(target && target !== document && target !== window && String(target.tagName || target.tag || '').toLowerCase() !== 'body');
        const activeNode = hasRealTarget ? target : (typeof document !== 'undefined' ? document.activeElement : null);
        if (ev.key === 'Escape') {
          if (!menu.hidden) {
            if (ev.preventDefault) ev.preventDefault();
            closeMenu({ restoreFocus: true });
          }
          return;
        }
        if (!menu.hidden) return;
        if (!wrap.isConnected || wrap.hidden || editor.hidden || !isInCard(activeNode) || isInputNode(activeNode)) return;

        const mod = OS === 'mac' ? (ev.metaKey && !ev.ctrlKey) : (ev.ctrlKey && !ev.metaKey);
        if (mod && !ev.altKey) {
          if ((ev.key === 'z' || ev.key === 'Z') && !ev.shiftKey) {
            const h = historyFor(peerId);
            if (h && h.undo.length) {
              if (ev.preventDefault) ev.preventDefault();
              undo();
            }
            return;
          }
          if (((ev.key === 'z' || ev.key === 'Z') && ev.shiftKey) || (OS !== 'mac' && (ev.key === 'y' || ev.key === 'Y') && !ev.shiftKey)) {
            const h = historyFor(peerId);
            if (h && h.redo.length) {
              if (ev.preventDefault) ev.preventDefault();
              redo();
            }
            return;
          }
        }

        if (ev.altKey && !ev.metaKey && !ev.ctrlKey && /^Arrow(?:Up|Down|Left|Right)$/.test(ev.key) && (pick.src || pick.dst)) {
          const targetEnd = isNodeIn(activeNode, theirsP.el) ? 'dst'
            : isNodeIn(activeNode, mineP.el) ? 'src'
              : (pick.src ? 'src' : 'dst');
          if (nudgePortal(targetEnd, ev.key, !!ev.shiftKey)) {
            if (ev.preventDefault) ev.preventDefault();
          }
          return;
        }

        if ((ev.key === 'Delete' || ev.key === 'Backspace') && !ev.metaKey && !ev.ctrlKey && !ev.altKey) {
          const rid = getAttr(activeNode, 'data-rule-id');
          if (rid && rules().some((r) => r.id === rid)) {
            if (ev.preventDefault) ev.preventDefault();
            removeRule(rid);
            return;
          }
        }

        if (ev.key === 'Tab' && !ev.metaKey && !ev.ctrlKey && !ev.altKey && !isButtonNode(activeNode)) {
          if (stepPortalFocus(ev.shiftKey ? -1 : 1, activeNode)) {
            if (ev.preventDefault) ev.preventDefault();
          }
        }
      });
    }

    const dot = (c) => { const d = el('span', { class: 'cp-dot' }); d.style.background = c; return d; };
    function drawList() {
      const p = peer();
      const currentRules = rules();
      if (openMenuId) closeMenu(); // rows and their action callbacks belong to this state snapshot
      rowControls.clear();
      list.replaceChildren(...currentRules.map((rule, i) => {
        const shortcutText = [...rule.modifiers.map((m) => (MODS.find((x) => x.name === m) || { label: m }).label), rule.key].filter(Boolean).join(' ');
        const keysEl = shortcutText
          ? el('span', { class: 'cp-keys', text: shortcutText })
          : el('span', { class: 'cp-keys cp-keys-none', text: '—', title: t('No key'), attrs: { 'aria-label': t('No key') } });
        const pct = (e) => `${Math.round(e.from * 100)}–${Math.round(e.to * 100)}%`;
        const srcText = `${HERE} ${t('display')} ${dispLabel(state.mine || [], rule.source.display)} ${SIDE_NAMES[rule.source.side]} ${pct(rule.source)}`;
        const dstText = `${p ? peerName(p) : ''} ${t('display')} ${dispLabel(p ? p.displays : [], rule.target.display)} ${SIDE_NAMES[rule.target.side]} ${pct(rule.target)}`;
        const text = t('Source: {source} → Destination: {destination}', { source: srcText, destination: dstText });
        const srcKind = dispIconKind(((state && state.mine) || []).find((x) => x.id === rule.source.display));
        const dstKind = dispIconKind(((p && p.displays) || []).find((x) => x.id === rule.target.display));
        const textParts = text.split(' → ');
        const textNode = el('span', { class: 'cp-rule-text' }, textParts.length === 2
          ? [
            srcKind ? icon(srcKind, 'cp-disp-ico') : null,
            el('span', { class: 'cp-rule-end', text: textParts[0] }),
            el('span', { class: 'cp-rule-sep', text: ' → ' }),
            dstKind ? icon(dstKind, 'cp-disp-ico') : null,
            el('span', { class: 'cp-rule-end', text: textParts[1] }),
          ]
          : [el('span', { class: 'cp-rule-end', text })]);

        const actions = el('button', {
          class: 'cp-actions',
          title: t('Portal actions'),
          attrs: {
            type: 'button',
            'aria-label': t('Portal actions'),
            'aria-haspopup': 'menu',
            'aria-expanded': String(!menu.hidden && openMenuId === rule.id),
            'aria-controls': menuId,
          },
        }, [moreIcon()]);
        actions.onclick = (ev) => {
          if (ev && ev.stopPropagation) ev.stopPropagation();
          if (!menu.hidden && openMenuId === rule.id) closeMenu({ restoreFocus: false });
          else openMenu(rule, { trigger: actions, focus: 'first' });
        };
        actions.onkeydown = (ev) => {
          if (!ev) return;
          if (ev.key === 'ArrowDown' || ev.key === 'Enter' || ev.key === ' ') {
            if (ev.preventDefault) ev.preventDefault();
            openMenu(rule, { trigger: actions, focus: 'first' });
          } else if (ev.key === 'ArrowUp') {
            if (ev.preventDefault) ev.preventDefault();
            openMenu(rule, { trigger: actions, focus: 'last' });
          } else if (ev.key === 'Escape' && !menu.hidden && openMenuId === rule.id) {
            if (ev.preventDefault) ev.preventDefault();
            closeMenu({ restoreFocus: true });
          }
        };

        const remove = el('button', { class: 'cp-remove', title: t('Remove'), attrs: { type: 'button', 'aria-label': t('Remove') } }, [xIcon()]);
        remove.disabled = where !== 'home';
        remove.onclick = () => removeRule(rule.id);

        const row = el('div', { class: 'cp-rule', attrs: { tabindex: '0', 'data-rule-id': rule.id } }, [
          dot(COLORS[i % COLORS.length]),
          textNode,
          keysEl,
          actions,
          remove,
        ]);
        row.oncontextmenu = (ev) => {
          if (ev && ev.preventDefault) ev.preventDefault();
          openMenu(rule, { trigger: actions, x: ev && ev.clientX, y: ev && ev.clientY, focus: 'first' });
        };
        row.onkeydown = (ev) => {
          if (!ev) return;
          if (ev.key === 'ContextMenu' || (ev.key === 'F10' && ev.shiftKey)) {
            if (ev.preventDefault) ev.preventDefault();
            openMenu(rule, { trigger: row, focus: 'first' });
          } else if (ev.key === 'Tab' && !ev.metaKey && !ev.ctrlKey && !ev.altKey) {
            if (stepPortalFocus(ev.shiftKey ? -1 : 1, row)) {
              if (ev.preventDefault) ev.preventDefault();
              if (ev.stopPropagation) ev.stopPropagation();
            }
          } else if (ev.key === 'Escape' && !menu.hidden && openMenuId === rule.id) {
            if (ev.preventDefault) ev.preventDefault();
            closeMenu({ restoreFocus: true });
          }
        };

        rowControls.set(rule.id, { row, actions });
        return row;
      }));
      syncMenuExpanded();
    }
    function captureFocus() {
      const active = typeof document !== 'undefined' ? document.activeElement : null;
      if (!isInCard(active)) return null;
      if (hasClass(active, 'cp-handle')) return { kind: 'handle', end: getAttr(active, 'data-end'), which: getAttr(active, 'data-handle') };
      if (hasClass(active, 'cp-rule')) return { kind: 'row', id: getAttr(active, 'data-rule-id') };
      return { kind: 'node', node: active };
    }
    function restoreFocus(savedFocus) {
      if (!savedFocus) return;
      if (savedFocus.kind === 'handle') {
        const P = savedFocus.end === 'dst' ? theirsP : mineP;
        const h = P.handles && P.handles[savedFocus.which];
        if (h && typeof h.focus === 'function') { h.focus(); return; }
      } else if (savedFocus.kind === 'row') {
        const entry = rowControls.get(savedFocus.id);
        if (entry && entry.row && typeof entry.row.focus === 'function') { entry.row.focus(); return; }
      } else if (savedFocus.kind === 'node' && isInCard(savedFocus.node)) {
        return;
      }
      if (typeof wrap.focus === 'function') wrap.focus({ preventScroll: true });
    }
    function redraw() {
      const savedFocus = captureFocus();
      const p = peer();
      const targetName = peerName(p);
      theirsP.title.textContent = targetName;
      theirsP.svg.setAttribute('aria-label', `${t('Destination')}: ${targetName}`);
      mineP.sel = null; theirsP.sel = null;
      drawPanel(mineP, (state && state.mine) || [], 'src', rules(), true);
      drawPanel(theirsP, (p && p.displays) || [], 'dst', rules(), false);
      if (anim && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(anim);
      anim = 0;
      play();
      drawList();
      check();
      restoreFocus(savedFocus);
    }

    return {
      el: wrap,
      // state: the whole app state (s.input.portals, s.kvm.portalsOn)
      update(s) {
        // The Mac: s.input (kvm.view); Windows and Linux: s.kvmState (s.input is the mode there).
        const kv = s.input && typeof s.input === 'object' ? s.input : s.kvmState || {};
        const ps = kv.portals || null;
        const on = !!(s.kvm && s.kvm.portalsOn);
        const peers = ((ps && ps.peers) || []).filter((x) => !P_isPhone(x.os));
        // Always there while the helper can tell: with only a phone (or nothing) connected it says to connect a computer.
        wrap.hidden = !ps;
        if (!ps) { closeMenu(); return; }
        state = { ...ps, peers, on };
        where = kv.where || kv.mode || 'home';
        sw.set(on);
        editor.hidden = !on || !peers.length;
        if (!peers.some((x) => x.id === peerId)) { peerId = peers.length ? peers[0].id : ''; pick.dst = null; setListStatus(''); closeMenu(); }
        wayRow.hidden = !ps.keys || !!(peer() && peer().local);
        if (ps.keys) way.set(ps.keys);
        // the computer picker (Multi-device: several)
        peerSeg.hidden = peers.length < 2;
        const segKey = JSON.stringify(peers.map((x) => [x.id, peerName(x)])) + peerId;
        if (peerSeg.dataset.k !== segKey) {
          peerSeg.dataset.k = segKey;
          peerSeg.replaceChildren(...peers.map((x) => {
            const b = el('button', { text: peerName(x), attrs: { role: 'radio', type: 'button', 'aria-checked': String(x.id === peerId) } });
            b.classList.toggle('on', x.id === peerId);
            b.onclick = () => { peerId = x.id; pick.dst = null; drawKey = ''; peerSeg.dataset.k = ''; setListStatus(''); closeMenu(); this.update(s); };
            return b;
          }));
        }
        note.textContent = !peers.length ? t('Connect a computer to set up a portal.') : !on ? '' : !ps.supported ? t('Update TwinDesk on both computers to use portals.') : '';
        note.hidden = !note.textContent;
        paintChips();
        if (key.el.value !== pick.key) key.set(pick.key);
        if (!on) { closeMenu(); if (anim && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(anim); anim = 0; return; }
        const k = JSON.stringify([ps.mine, peers, peerId, where, ps.supported]);
        if (k === drawKey) return;
        drawKey = k;
        redraw();
      },
    };
  }
};

function P_isPhone(os) { return os === 'android' || os === 'ios'; }
