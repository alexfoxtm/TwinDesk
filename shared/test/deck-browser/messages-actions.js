// Case 4: the Messages Actions menu, with real keyboard and mouse input.
'use strict';
const path = require('path');
const os = require('os');
const fs = require('fs');
const cdp = require('./cdp');
const { messagesHtml, writePage } = require('./pages');
const { check, finish, evalIn, press, clickSel, snap, active, settle } = require('./util');

const msgState = () => ({
  ui: { chats: true },
  hub: { deviceId: 'phone-1', session: 1, connected: true, messages: true, unread: 0, perm: { messages: { mms: true, readState: true, perm: 'ok' } } },
  client: { id: 'phone-1', os: 'android', name: 'Synthetic Phone' },
  paired: [], notifs: {}, net: {},
});

(async () => {
  const dir = path.join(os.tmpdir(), 'msg-browser-case4');
  fs.mkdirSync(dir, { recursive: true });
  const inst = await cdp.launch({ profile: path.join(dir, 'profile') });
  const errors = [];
  inst.conn.on((m) => {
    if (m.method === 'Runtime.exceptionThrown') errors.push(JSON.stringify(m.params.exceptionDetails).slice(0, 300));
    if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') errors.push(m.params.args.map((a) => a.value || a.description).join(' ').slice(0, 300));
  });
  const h = { inst, page: null };
  try {
    h.page = await cdp.openPage(inst.conn, writePage(dir, 'messages.html', messagesHtml()));
    const mount = async (state = msgState()) => {
      await evalIn(h, `__mountMessages(${JSON.stringify(state)})`);
      await settle(h);
    };
    const openConversation = async () => {
      await evalIn(h, `(() => { const b = [...document.querySelectorAll('.msg-pill')].find((n) => n.textContent.trim() === 'Texts'); b.classList.add('harness-texts'); })()`);
      await clickSel(h, '.msg-pill.harness-texts');
      await evalIn(h, `__hubDispatch({ t: 'sms.threads', items: [{ id: 't1', addrs: ['+12025550100'], at: 100 }, { id: 't2', addrs: ['+12025550101'], at: 90 }] })`);
      await settle(h);
      await clickSel(h, '.hub-thread');
      await evalIn(h, `__hubDispatch({ t: 'sms.thread', id: 't1', items: [{ id: 'm1', at: 100, body: 'One' }] })`);
      await settle(h);
    };
    const markActions = () => evalIn(h, `(() => { const b = [...document.querySelectorAll('button')].find((n) => n.textContent.trim() === 'Actions'); if (!b) return null; b.classList.add('harness-actions'); return b.getAttribute('aria-expanded'); })()`);
    const openActions = async () => {
      await markActions();
      await clickSel(h, '.harness-actions');
      await settle(h);
    };

    await mount();
    await openConversation();
    const actions = await markActions();
    check('the Actions button appears in a Texts conversation with read state', actions !== null, { actions });

    // --- Enter opens it (a real key, on the focused button, not a click) ---
    await evalIn(h, `document.querySelector('.harness-actions').focus(); true`);
    await press(h, 'Enter');
    let s = await snap(h);
    check('Enter on Actions opens the menu with its first enabled item focused', s.actionsMenu && s.active.role === 'menuitem', s.active);
    await press(h, 'Escape');
    s = await snap(h);
    check('Escape closes it and returns to Actions', !s.actionsMenu && s.active.cls.includes('harness-actions'), s.active);

    // --- Space opens it ---
    await press(h, 'Space');
    s = await snap(h);
    check('Space on Actions opens the menu', s.actionsMenu && s.active.role === 'menuitem', s.active);

    // --- arrows, Home, End ---
    await press(h, 'ArrowDown');
    const down = await active(h);
    await press(h, 'End');
    const end = await active(h);
    await press(h, 'Home');
    const home = await active(h);
    await press(h, 'ArrowUp');
    const up = await active(h);
    check('the arrows, Home and End walk the menu and wrap', down.text === 'Mark read' && end.text === 'Mark all read' && home.text === 'Archive' && up.text === 'Mark all read', { down: down.text, end: end.text, home: home.text, up: up.text });

    // --- Tab dismisses ---
    await press(h, 'Tab');
    s = await snap(h);
    check('Tab dismisses the menu and moves on from Actions', !s.actionsMenu && !String(s.active.cls).includes('hub-menu-item'), s.active);

    // --- switch thread while it is open ---
    await openActions();
    const beforeSwitch = (await snap(h)).actionsMenu;
    await clickSel(h, '.hub-thread:nth-child(2)');
    await settle(h);
    s = await snap(h);
    check('switching thread retires the open menu', beforeSwitch && !s.actionsMenu, { beforeSwitch, after: s.actionsMenu, active: s.active });

    // --- switch phone while it is open ---
    await mount();
    await openConversation();
    await openActions();
    const beforePhone = (await snap(h)).actionsMenu;
    const other = msgState();
    other.hub.deviceId = 'phone-2';
    other.hub.session = 2;
    other.client = { id: 'phone-2', os: 'android', name: 'Other Phone' };
    await evalIn(h, `__renderMessages(${JSON.stringify(other)})`);
    await settle(h);
    s = await snap(h);
    check('switching phone retires the open menu', beforePhone && !s.actionsMenu, { beforePhone, after: s.actionsMenu, active: s.active });

    // --- the updater opens over it ---
    await mount();
    await openConversation();
    await openActions();
    await evalIn(h, `UpdaterModal.show({ latest: '3.3.4-172', current: '3.3.4-168', releaseNotes: '' }); true`);
    await settle(h);
    s = await snap(h);
    check('the updater opens over the menu and the menu steps aside', s.updaterShown && !s.actionsMenu, s.active);
    await press(h, 'Escape');
    await settle(h);
    s = await snap(h);
    check('closing the updater returns focus to Actions', !s.updaterShown && s.active.cls.includes('harness-actions'), s.active);
  } finally {
    await cdp.close(inst);
    console.log('page errors:', errors.length ? errors : 'none');
    finish('case 4: ');
  }
})().catch((e) => { console.error(e); process.exit(1); });
