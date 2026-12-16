// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// App icons with notifications (notif {icon}: a small PNG data: URL). The sender adds an app's icon
// to its first notification in a session only (Bluetooth stays light); the receiver keeps it by app
// for the ones after, and shows TwinDesk's own icon for an app it has none for.
'use strict';
const Img = require('./imgsize.js');

const MAX = 48000; // characters of the data: URL (a 64 px PNG is far less)

const valid = (s) => typeof s === 'string' && s.length <= MAX && /^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(s);

class IconsOut {
  constructor() {
    this.sessions = new Map(); // session -> Set of apps already sent, one entry per device session
  }

  // The icon to put in this notification for this session, or undefined (sent already, or none).
  take(session, app, icon) {
    let sent = this.sessions.get(session);
    if (!sent) {
      sent = new Set();
      this.sessions.set(session, sent);
      if (this.sessions.size > 32) this.sessions.delete(this.sessions.keys().next().value);
    }
    if (!valid(icon) || sent.has(app)) return undefined;
    sent.add(app);
    if (sent.size > 200) sent.delete(sent.values().next().value); // one bounded set per device session
    return icon;
  }
}

class IconsIn {
  // fallback: a path or NativeImage for apps without an icon (null: the system shows the app's own).
  constructor(nativeImage, fallback = null) {
    this.nativeImage = nativeImage;
    this.fallback = fallback;
    this.byApp = new Map();
  }

  // The icon for a notification that came in (keeps one that came with it).
  for(m) {
    const app = typeof m.app === 'string' ? m.app.slice(0, 300) : '';
    if (valid(m.icon) && app) {
      const img = Img.fromDataURL(this.nativeImage, m.icon, Img.PIXELS.ICON);
      if (!img.isEmpty()) {
        this.byApp.delete(app);
        this.byApp.set(app, img);
        if (this.byApp.size > 200) this.byApp.delete(this.byApp.keys().next().value);
      }
    }
    return this.byApp.get(app) || this.fallback || undefined;
  }
}

module.exports = { IconsOut, IconsIn };
