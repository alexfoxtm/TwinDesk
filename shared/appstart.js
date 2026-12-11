// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// An app window's app, started on its virtual display. scrcpy's start_app only names the display,
// and HyperOS/MIUI then opens the app as a small floating (freeform) window in the middle of it,
// which the phone window can't make bigger (#265). There it's started through adb with full-screen
// windowing (`am start --display N --windowingMode 1`); everywhere else, and whenever that fails,
// through scrcpy as before.
//
// user: the Android user the app must start as (a notification's posting user), or null for
// whatever user is in front (today's behaviour). With a user, every command names it and there is
// no fallback to scrcpy: a launch that cannot name the user opens nothing.
'use strict';

const FREEFORM_MAKERS = /xiaomi|redmi|poco/i;
const PKG = /^[A-Za-z][\w]*(\.[A-Za-z_][\w]*)+$/;

// scrcpy's "New display: 1080x2400/440 (id=12)" among the server's lines.
function displayIdOf(log) {
  for (let i = (log || []).length - 1; i >= 0; i--) {
    const m = /New display: .*\(id=(\d+)\)/.exec(log[i]);
    if (m) return Number(m[1]);
  }
  return null;
}

// The launcher activity of pkg ("pkg/.Main"), or ''.
function component(out, pkg) {
  const line = String(out || '').split('\n').map((l) => l.trim()).reverse().find((l) => l.startsWith(pkg + '/'));
  return line && /^[\w.]+\/[\w.$]+$/.test(line) ? line : '';
}

// session: scrcpy Session (log, startApp); adb + serial: the phone's; maker: phone.info.maker.
// Resolves true when a launch was sent, false when a bound launch was refused.
async function startApp(session, { adb, serial, maker, app, user = null, live = () => !session.closed }) {
  if (!live()) return false;
  const bound = Number.isSafeInteger(user) && user >= 0;
  const id = displayIdOf(session.log);
  const freeform = FREEFORM_MAKERS.test(maker || '');
  if (!PKG.test(app || '') || id === null || !adb || !serial || (!bound && !freeform)) {
    if (bound) return false; // nothing may start as an unnamed user
    return session.startApp(app);
  }
  try {
    const r = await adb.shell(serial, `cmd package resolve-activity --brief${bound ? ` --user ${user}` : ''} -a android.intent.action.MAIN -c android.intent.category.LAUNCHER ${app}`, { timeout: 5000 });
    if (!live()) return false;
    if (!r || r.code !== 0) {
      if (bound) return false;
      return session.startApp(app);
    }
    const comp = component(r.out, app);
    if (!comp) {
      if (bound) return false;
      return session.startApp(app);
    }
    const s = await adb.shell(serial, `am start${bound ? ` --user ${user}` : ''} --display ${id}${freeform ? ' --windowingMode 1' : ''} -n ${comp}`, { timeout: 8000 });
    if (!live()) return false;
    const text = `${(s && s.out) || ''}\n${(s && s.err) || ''}`;
    // Android's diagnostics, not the echoed intent ("Starting: Intent { cmp=com.example.permissionviewer/.Main }").
    const diag = text.split('\n').filter((l) => !/^\s*Starting: Intent \{/.test(l)).join('\n');
    const failed = /Error|Exception|not found/i.test(diag) || (bound && /denied|not allowed|permission/i.test(diag));
    if (!s || s.code !== 0 || failed) {
      if (bound) return false;
      return session.startApp(app);
    }
    return true;
  } catch (_) {
    if (bound) return false;
    if (live()) session.startApp(app);
    return false;
  }
}

module.exports = { startApp, displayIdOf, component };
