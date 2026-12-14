// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The ping time is the one field that changes every second while connected. Pushing the
// whole state for it cloned every view to the window and re-rendered the page on the same
// main loop that times pointer work. This sends only the numbers, and only when one
// changed; the control window patches the few texts that show them (UI.rttView).
'use strict';

class RttSend {
  // send({id, client, phone, lane}) -> the window. id names the device the ping is for;
  // client and phone are ms or null, lane the input lane's ms or null.
  constructor(send) {
    this.send = send;
    this.key = '';
  }

  push(client, phone, id = '', lane = null) {
    const m = { id: id || '', client: client == null ? null : client, phone: phone == null ? null : phone, lane: lane == null ? null : lane };
    const key = `${m.id},${m.client},${m.phone},${m.lane}`;
    if (key === this.key) return false;
    this.key = key;
    this.send(m);
    return true;
  }

  // The window was not looking: what it shows comes from the next full state, so the
  // next ping is worth sending even if its numbers did not change.
  reset() {
    this.key = '';
  }
}

module.exports = { RttSend };
