// Case 5: the sound Mixer's focus across a speaker refresh, a peer drop and a peer switch.
'use strict';
const path = require('path');
const os = require('os');
const fs = require('fs');
const cdp = require('./cdp');
const { mixerHtml, writePage } = require('./pages');
const { check, finish, evalIn, press, clickSel, snap, active, settle, until } = require('./util');

const SPEAKERS = () => [
  { id: 'spk1', name: 'Desk speakers', def: true },
  { id: 'spk2', name: 'Studio display' },
];
const mixState = (clientId = 'peer-a', patch = {}) => ({
  client: clientId ? { id: clientId, os: 'mac', name: clientId === 'peer-a' ? 'Mac A' : 'Mac B' } : undefined,
  macName: 'This Mac',
  audio: {
    send: true, receive: false, sending: 'live', receiving: 'idle', macAccepts: true, peerAccepts: true,
    remote: { outs: SPEAKERS(), route: [{ id: 'spk1', vol: 0.5, delay: 0 }], choose: true, custom: true },
    local: { outs: [{ id: 'own1', name: 'Built-in' }], route: [] },
    own: null, muteLocal: false, ...patch,
  },
});
(async () => {
  const dir = path.join(os.tmpdir(), 'mixer-browser-case5');
  fs.mkdirSync(dir, { recursive: true });
  const inst = await cdp.launch({ profile: path.join(dir, 'profile') });
  const errors = [];
  inst.conn.on((m) => {
    if (m.method === 'Runtime.exceptionThrown') errors.push(JSON.stringify(m.params.exceptionDetails).slice(0, 300));
    if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') errors.push(m.params.args.map((a) => a.value || a.description).join(' ').slice(0, 300));
  });
  const h = { inst, page: null };
  try {
    h.page = await cdp.openPage(inst.conn, writePage(dir, 'mixer.html', mixerHtml()));
    const mount = async (state) => {
      await evalIn(h, `__mountMixer(${JSON.stringify(state)})`);
      await settle(h);
    };
    const update = async (state) => { await evalIn(h, `__renderMixer(${JSON.stringify(state)})`); await settle(h); };
    const mark = (name, cls) => evalIn(h, `__markOut(${JSON.stringify(name)}, ${JSON.stringify(cls)})`);
    const routes = () => evalIn(h, `window.__log.routes`);

    // --- refresh the speaker list under a focused slider ---
    await mount(mixState());
    await mark('Desk speakers', 'harness-spk1');
    await clickSel(h, '.harness-spk1-out .smx-range');
    const sliderBefore = await evalIn(h, `(() => { const n = document.activeElement; window.__kept = n; return n.__smxFocus; })()`);
    const speakersBefore = await evalIn(h, `window.__log.speakers.length`);
    await evalIn(h, `window.__speakers.push({ deviceId: 'spk3', kind: 'audiooutput', label: 'USB headset' }); window.__deviceListeners.forEach((f) => f()); true`);
    await until(h, `window.__log.speakers.length > ${speakersBefore}`);
    const refresh = await evalIn(h, `({ same: document.activeElement === window.__kept, active: __describe(document.activeElement), listed: window.__log.speakers.at(-1)?.map((x) => x.name) })`);
    check('a speaker-list refresh keeps the focused slider on its own node', sliderBefore && refresh.same, { sliderBefore, ...refresh });

    // --- a real link drop (no client and no speaker list: the receiver's routes reset) rebuilds
    // the row. A gear whose speaker list went away is replaced by nothing; the device tick, which
    // still exists, keeps the keyboard by identity.
    await mount(mixState());
    await mark('Desk speakers', 'harness-spk1');
    await clickSel(h, '.harness-spk1-out .smx-gear');
    await update(mixState('', { remote: null }));
    const gearDropped = await active(h);
    check('a real drop hides the gear and hands the keyboard to nothing else', gearDropped.tag === 'BODY', gearDropped);
    await update(mixState('peer-a'));
    const gearBack = await active(h);
    check('restoring the peer does not hand the lost gear’s keyboard to a control', gearBack.tag === 'BODY', gearBack);

    await mount(mixState());
    await mark('Desk speakers', 'harness-spk1');
    const tickBefore = await evalIn(h, `(() => { const n = [...document.querySelectorAll('input[type="checkbox"]')].find((x) => x.getAttribute('aria-label') === 'Mac A'); n.focus(); return n.__smxFocus; })()`);
    await update(mixState('', { remote: null }));
    const tickDuring = await active(h);
    check('a real drop keeps the focused device tick by identity', tickBefore === 'dev|peer-a|tick' && tickDuring.focusId === tickBefore, { tickBefore, tickDuring });
    await update(mixState('peer-a'));
    const tickBack = await active(h);
    check('restoring the peer keeps the device tick focused', tickBack.focusId === tickBefore, tickBack);

    // --- a delayed slider commit is bound to its row: a real drop retires it, so it is never
    // written to the peer that comes back ---
    await mount(mixState());
    await mark('Desk speakers', 'harness-spk1');
    await clickSel(h, '.harness-spk1-out .smx-range');
    const beforeRoutes = (await routes()).length;
    await press(h, 'ArrowRight');
    await update(mixState('', { remote: null }));
    await update(mixState('peer-a'));
    await until(h, `window.__log.routes.length > ${beforeRoutes}`, 500); // the 150 ms commit had time
    const keptRoutes = (await routes()).slice(beforeRoutes);
    check('a slider commit from the row a real drop retired is dropped', keptRoutes.length === 0, keptRoutes);

    // --- switch to a different peer with the same speaker ids, focus on a slider ---
    await mount(mixState());
    await mark('Desk speakers', 'harness-spk1');
    await clickSel(h, '.harness-spk1-out .smx-range');
    const beforeSwitch = (await routes()).length;
    await press(h, 'ArrowRight');
    await update(mixState('peer-b'));
    await until(h, `window.__log.routes.length > ${beforeSwitch}`, 600);
    const afterSwitch = (await routes()).slice(beforeSwitch);
    const sliderAfterSwitch = await active(h);
    check('a switch to another peer with the same speaker ids drops the old slider’s commit', afterSwitch.every((r) => r.owner !== 'peer-b'), afterSwitch);
    check('and the keyboard is not handed to the new peer’s slider', !String(sliderAfterSwitch.cls).includes('smx-range') || sliderAfterSwitch.tag === 'BODY', sliderAfterSwitch);

    // --- the same switch with focus on the gear ---
    await mount(mixState());
    await mark('Desk speakers', 'harness-spk1');
    await clickSel(h, '.harness-spk1-out .smx-gear');
    await update(mixState('peer-b'));
    const gearAfterSwitch = await active(h);
    check('a peer switch is not handed the old gear’s focus', !String(gearAfterSwitch.cls).includes('smx-gear'), gearAfterSwitch);

    // --- the delay disclosure collapses because the speaker is switched off: the gear is hidden
    // with it, so the keyboard goes to the device's tick, never the page body ---
    await mount(mixState());
    await mark('Desk speakers', 'harness-spk1');
    await clickSel(h, '.harness-spk1-out .smx-gear');
    await clickSel(h, '.harness-spk1-sync input');
    const delayBefore = await active(h);
    await update(mixState('peer-a', { remote: { outs: SPEAKERS(), route: [], choose: true, custom: true } }));
    const afterCollapse = await active(h);
    check('a collapsed delay row hands the keyboard to its gear or the device tick', delayBefore.tag === 'INPUT' && (String(afterCollapse.cls).includes('smx-gear') || afterCollapse.focusId === 'dev|peer-a|tick'), { delayBefore, afterCollapse });

    // --- the same collapse in a rebuild, with the speaker still ticked: the rebuilt gear gets it ---
    await mount(mixState());
    await mark('Desk speakers', 'harness-spk1');
    await clickSel(h, '.harness-spk1-out .smx-gear');
    await clickSel(h, '.harness-spk1-sync input');
    const delayRebuilt = await active(h);
    await update(mixState('peer-a', { remote: { outs: [...SPEAKERS(), { id: 'spk3', name: 'USB headset' }], route: [{ id: 'spk1', vol: 0.5, delay: 0 }], choose: true, custom: true } }));
    const afterRebuild = await active(h);
    check('a rebuilt delay row hands the keyboard to its rebuilt gear', delayRebuilt.tag === 'INPUT' && String(afterRebuild.cls).includes('smx-gear'), { delayRebuilt, afterRebuild });

    // --- a removed speaker’s focus is not moved to another speaker ---
    await mount(mixState('peer-a', { remote: { outs: SPEAKERS(), route: [{ id: 'spk1', vol: 0.5 }, { id: 'spk2', vol: 0.4 }], choose: true, custom: true } }));
    await mark('Studio display', 'harness-spk2');
    await clickSel(h, '.harness-spk2-out .smx-range');
    const removedBefore = await active(h);
    await update(mixState('peer-a', { remote: { outs: [{ id: 'spk1', name: 'Desk speakers', def: true }], route: [{ id: 'spk1', vol: 0.5 }], choose: true, custom: true } }));
    const removedAfter = await active(h);
    check('a removed speaker’s slider focus goes nowhere, not to another speaker', removedBefore.tag === 'INPUT' && removedAfter.tag === 'BODY', { removedBefore, removedAfter });
  } finally {
    await cdp.close(inst);
    console.log('page errors:', errors.length ? errors : 'none');
    finish('case 5: ');
  }
})().catch((e) => { console.error(e); process.exit(1); });
