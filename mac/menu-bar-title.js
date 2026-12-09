// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
'use strict';

function menuBarTitle({ call, track, transfer }) {
  let label;
  if (call?.state === 'ringing' || call?.state === 'offhook') {
    label = call.name || call.number;
  } else if (typeof transfer === 'string' && transfer) {
    return transfer;
  } else {
    label = track?.title;
  }
  if (typeof label !== 'string') return '';
  return Array.from(label.replace(/[\r\n\u2028\u2029]+/g, ' ')).slice(0, 40).join('');
}

module.exports = { menuBarTitle };
