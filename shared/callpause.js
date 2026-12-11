// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Calls › Pause what plays here (settings.hub.callPause): a phone call ringing or under way pauses
// what plays on this computer (shared/web/pcmedia.js: macOS Now Playing, Windows' media session,
// Linux MPRIS, else the Play/Pause key), and the call ending plays it again, only if it was this
// that paused it (music you paused yourself stays paused).
// Notifications that sounded hold the same pause for a moment: one set of holds means a
// notification ending never plays what a call is still holding, and a call ending never plays what
// a notification still holds.
// Where another owner (Mac Direct mode's CallMedia) handles a call's pause, it is passed as
// blocked: the sound never takes that pause, and its end never plays while the call still holds it.
// soundOn is the Calls › Pause switch: while it is off, a notification's sound takes no pause.
// A sounding phone notification shown here holds a longer pause by id: onNotifShown(id) when its
// toast or window shows, onNotifGone(id) when that one clears. Silent notifications never call
// either, so they never pause. Two shown at once keep the pause until both are gone.
//   const cp = new CallPause({ media: () => PcMedia | null, on: () => boolean, soundOn: () => boolean, blocked: () => boolean })
//   hub.on('call', (call, was) => cp.onCall(call))
//   notifs.on('sound', () => cp.onNotifSound())
//   notifs.on('sound-shown', (id) => cp.onNotifShown(id))
//   notifs.on('sound-gone', (id) => cp.onNotifGone(id))
'use strict';

const RESUME_MS = 1000; // after the call's sound has left the speakers
const SOUND_MS = 1500; // after the last notification sound

class CallPause {
  constructor({ media, on, soundOn, blocked, soundMs = SOUND_MS, resumeMs = RESUME_MS, setTimer = setTimeout, clearTimer = clearTimeout }) {
    this.media = media;
    this.on = on;
    this.soundOn = soundOn;
    this.blocked = blocked; // another owner holds the pause right now (a call CallMedia answers)
    this.soundMs = soundMs;
    this.resumeMs = resumeMs;
    this.setTimer = setTimer;
    this.clearTimer = clearTimer;
    this.holds = new Set(); // why it is paused: 'call', 'sound', 'notif'
    this.notifs = new Map(); // sounding notifications shown here, id -> times shown
    this.paused = false; // this paused it, and owes a play
    this.busy = false;
    this.again = false;
    this.soundTimer = null;
    this.resumeTimer = null;
  }

  async onCall(call) {
    const active = !!call && (call.state === 'ringing' || call.state === 'offhook');
    if (active) {
      if (!this.on || !this.on()) return;
      this.holds.add('call');
      return this._sync();
    }
    if (!this.holds.delete('call')) return;
    return this._sync();
  }

  // A phone notification made a sound the person could hear (the phone's sounded flag, which is
  // false in Do Not Disturb, on vibrate or silent, or with the notification stream muted). The
  // sound is brief: media stays paused for soundMs after the last one.
  onNotifSound() {
    if (this.soundOn && !this.soundOn()) return;
    this.holds.add('sound');
    if (this.soundTimer) this.clearTimer(this.soundTimer);
    this.soundTimer = this.setTimer(() => {
      this.soundTimer = null;
      this.holds.delete('sound');
      void this._sync();
    }, this.soundMs);
    if (this.soundTimer && this.soundTimer.unref) this.soundTimer.unref();
    void this._sync();
  }

  // A sounding phone notification shown here (its toast or window): media stays paused while
  // at least one is shown, and clearing the last one plays it again after resumeMs. A silent
  // notification never calls this, so it never pauses. A re-post of the same id counts again,
  // so one close of two never resumes early. Ignored while Calls › Pause is off, and never past
  // a call: the call's end is what plays then.
  onNotifShown(id) {
    id = typeof id === 'string' ? id : '';
    if (!id) return;
    if (this.soundOn && !this.soundOn()) return;
    this.notifs.set(id, (this.notifs.get(id) || 0) + 1);
    this.holds.add('notif');
    void this._sync();
  }

  // That shown notification cleared here (swiped, opened, answered, or its toast closed):
  // media stays quiet while another shown one remains.
  onNotifGone(id) {
    id = typeof id === 'string' ? id : '';
    if (!id) return;
    const left = (this.notifs.get(id) || 0) - 1;
    if (left > 0) { this.notifs.set(id, left); return; }
    if (!this.notifs.delete(id)) return;
    if (!this.notifs.size) this.holds.delete('notif');
    void this._sync();
  }

  async _sync() {
    if (this.busy) { this.again = true; return; }
    this.busy = true;
    try {
      do {
        this.again = false;
        const want = this.holds.size > 0;
        // A hold came back while the play waited: keep the pause instead of playing now.
        if (want && this.resumeTimer) {
          this.clearTimer(this.resumeTimer);
          this.resumeTimer = null;
        }
        const m = this.media && this.media();
        if (!m) continue;
        if (want && !this.paused) {
          if (this.blocked && this.blocked()) continue; // another owner wants it paused: it keeps that pause
          await m.poll(); // what plays now (it's read only while asked otherwise)
          if (this.holds.size && m.state().playing === true) {
            m.do('pause');
            this.paused = true;
          }
        } else if (!want && this.paused) {
          this._resume();
        }
      } while (this.again);
    } catch (_) { /* nothing known: nothing paused */ }
    this.busy = false;
  }

  _resume() {
    if (this.resumeTimer) this.clearTimer(this.resumeTimer);
    this.resumeTimer = this.setTimer(() => {
      this.resumeTimer = null;
      if (this.holds.size) return; // a new hold keeps the pause
      // Another owner holds it (a call). Drop the sound's debt: the call stays paused, and
      // this timer must not play later if the person changed playback during the call.
      if (this.blocked && this.blocked()) { this.paused = false; return; }
      this.paused = false;
      const m = this.media && this.media();
      if (m) { try { m.do('play'); } catch (_) { /* gone */ } }
    }, this.resumeMs);
    if (this.resumeTimer && this.resumeTimer.unref) this.resumeTimer.unref();
  }
}

module.exports = { CallPause };
