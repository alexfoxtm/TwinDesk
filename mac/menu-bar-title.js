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

// The tray title asks Now Playing for its track. The view is an object, but its `now` is null while
// nothing shows, and a Now Playing that has no view yet must not stop the title update: a call or a
// transfer still has to show. menuBarTitle already treats a missing track as no title.
function nowPlayingTrack(nowPlaying) {
  return nowPlaying?.view?.now;
}

module.exports = { menuBarTitle, nowPlayingTrack };
