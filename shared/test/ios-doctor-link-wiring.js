// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The iPhone and iPad Connection Doctor's Link wiring, pinned in the production text: the Check
// goes out only on the authenticated route the button was shown for, a second Check is refused
// while one waits, the pong reaches the model with its arrival instant, and a refused write fails
// that Check alone. A static source check: there is no iOS unit-test target in this tree, and a
// headless run of Link needs the app's sockets, so the socket itself stays unverified.
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '../..');
const src = fs.readFileSync(path.join(ROOT, 'ios/TwinDesk/Core/Link.swift'), 'utf8');

// A Swift declaration from its anchor to the line that closes it at the given indentation.
function declaration(anchor, indent = '    ') {
  const start = src.indexOf(anchor);
  assert.ok(start !== -1, `Link.swift no longer declares: ${anchor}`);
  const lines = src.slice(start).split('\n');
  for (let i = 1; i < lines.length; i++) {
    if (lines[i] === `${indent}}`) return lines.slice(0, i + 1).join('\n');
  }
  assert.fail(`${anchor} never closes at ${indent.length} spaces`);
}

function between(text, start, end) {
  const a = text.indexOf(start);
  assert.ok(a !== -1, `missing: ${start}`);
  const b = text.indexOf(end, a + start.length);
  assert.ok(b !== -1, `missing after ${start}: ${end}`);
  return [a, b];
}

// ---- One explicit Check on the route it was shown for; a second is refused while one waits ----
const check = declaration('    func checkRoundTrip(_ route: DoctorRoute?) {');
assert.match(check, /guard let route, self\.doctorRouteOnQueue\(\) == route else \{ return \}/,
  'the tap rechecks its route on Link\'s queue, so a stale tap starts nothing');
assert.match(check, /let now = DispatchTime\.now\(\)\.uptimeNanoseconds/,
  'the Check keeps the monotonic instant it started at');
assert.match(check, /let token = Proto\.randomHex\(16\)/, 'the ping ts is an opaque token');
assert.match(check, /guard self\.roundTripCheck\.start\(route: route, token: token, now: now, dismissalCount: dismissalCount\) else \{ return \}/,
  'the model refuses a second Check while one waits, and nothing is sent then');
assert.match(check, /encodeJSON\(msg\(Proto\.T\.ping, \["ts": token\]\)\)/,
  'the Check sends a ping carrying the token, not a numeric heartbeat ts');
assert.match(check, /self\.write\(text, check: \(route: route, token: token\)\)/,
  'the write carries its route and token, so a refusal fails only this Check');
assert.match(check, /self\.scheduleRoundTripDeadline\(route: route, token: token, startedAt: now\)/,
  'the bounded wait is scheduled for this route and token from the start instant');
{
  const [start, write, deadline] = [check.indexOf('roundTripCheck.start('),
    check.indexOf('self.write(text, check:'), check.indexOf('scheduleRoundTripDeadline(')];
  assert.ok(start < write && write < deadline, 'start, then send, then the deadline');
}

// ---- The pong reaches the model by arrival on the current route; a heartbeat number does not ----
const pong = declaration('        case Proto.T.pong:', '        ');
assert.match(pong, /if roundTripCheck\.pong\(m\["ts"\], route: doctorRouteOnQueue\(\), arrivedAt: arrivedAt\) \{ return \}/,
  'the echo is matched on the current route with the arrival instant, and returns when it was the Check');
{
  const [wired, heartbeat] = [pong.indexOf('roundTripCheck.pong('), pong.indexOf('rttMs =')];
  assert.ok(wired !== -1 && wired < heartbeat,
    'the Check is offered the echo before the passive heartbeat reading');
}
assert.ok(!/rttMs\s*=.*pong/.test(pong), 'a Check never writes the passive reading');

// ---- A refused write fails its own Check; a late completion matches nothing ----
const write = declaration('    private func write(_ text: String, check: (route: DoctorRoute, token: String)? = nil) {');
assert.match(write, /if !sent, let check \{ self\.roundTripCheck\.sendFailed\(route: check\.route, token: check\.token\) \}/,
  'only a refused send for this route and token is a shown failure');

// ---- The deadline passes the instant it fired, so an earlier arrival still measures ----
const deadline = declaration('    private func scheduleRoundTripDeadline(route: DoctorRoute, token: String, startedAt: UInt64) {');
assert.match(deadline, /let firedAt = DispatchTime\.now\(\)\.uptimeNanoseconds/,
  'the deadline keeps the instant it fired at');
assert.match(deadline, /self\.roundTripCheck\.expire\(route: route, token: token, now: firedAt\)/,
  'expiry is judged at the deadline instant, not by the Check\'s token alone');

// ---- A route with no live authenticated socket is no route (the deny case) ----
const route = declaration('    private func doctorRouteOnQueue() -> DoctorRoute? {');
assert.match(route, /guard connected, lastCode == nil, !socketTerminated\(\), let sessionID,/,
  'a disconnected, closed or terminated route admits no Check');
assert.match(route, /ws != nil \|\| embeddedSocket != nil else \{ return nil \}/,
  'a route with no socket is refused');

console.log('ios-doctor-link-wiring: Check admission, arrival-timed pong and refused write are wired');
