// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Keep aiming, for the air mouse (remote.js): whether a motion event recenters the aim or continues
// it. A held air area always aims; with Keep aiming on, the pointer keeps following the phone after
// it is let go, so an event does not recenter. Off, letting go recenters on the next event, and so
// does turning Keep aiming off. Pure, so shared/test/airmouse-aim.js can pin it.
(function (root) {
  'use strict';
  function recenterAim(keepAiming, held) { return !keepAiming && !held; }
  if (typeof module === 'object' && module.exports) module.exports = { recenterAim };
  else root.tdAim = { recenterAim };
})(typeof window === 'object' ? window : this);
