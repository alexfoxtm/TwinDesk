// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The one file a mirror gesture holds, named by the phone (phone.drag.file), and the native drag
// it starts on this computer. The phone is the only source: a file offer from the same phone is an
// independent transfer and is never used for the drag.
//
//   const drag = new MirrorDrag({ nativeImage, icon });
//   on the phone's message: drag.note(m);            // phone.drag.file, or nothing held
//   when the pointer leaves the window held: drag.drag(webContents);
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');

const MAX_DATA = 16 * 1024 * 1024; // one held file sent as content (base64 on the wire)

// A safe display name, or '' when the phone named no usable file.
function cleanName(value) {
  if (typeof value !== 'string') return '';
  const name = path.basename(value.trim());
  if (!name || name === '.' || name === '..' || name.length > 255) return '';
  return /[\u0000-\u001f/\\]/.test(name) ? '' : name;
}

class MirrorDrag {
  // nativeImage: Electron's; icon: the picture the drag shows. tmp: where content is written.
  constructor({ nativeImage, icon, tmp = path.join(os.tmpdir(), 'twindesk-mirror-drag') } = {}) {
    this.nativeImage = nativeImage;
    this.icon = icon;
    this.tmp = tmp;
    this.held = null; // {name, path? | data?}: the file the current gesture named
  }

  // A phone.drag.file message. It names the file the gesture holds, or (no name, or no content)
  // clears it. A path in the message is ignored: the phone must send the bytes, and this computer
  // writes them under its own temp directory. Any other message, a file offer included, is not
  // ours and changes nothing. True when it was a phone.drag.file.
  note(m) {
    if (!m || typeof m !== 'object' || m.t !== 'phone.drag.file') return false;
    const name = cleanName(m.name);
    const data = typeof m.data === 'string' && m.data.length <= Math.ceil(MAX_DATA * 4 / 3) ? m.data : '';
    this.held = name && data ? { name, data } : null;
    return true;
  }

  clear() {
    this.held = null;
  }

  _picture() {
    if (!this.nativeImage || !this.icon) return null;
    try {
      const icon = this.nativeImage.createFromPath(this.icon).resize({ width: 48, height: 48 });
      return icon.isEmpty() ? null : icon;
    } catch {
      return null;
    }
  }

  // Start the native drag for the file the gesture named, if any. sender: the window's web
  // contents. True when a drag started; the name is used once.
  drag(sender) {
    const held = this.held;
    if (!held || !sender || typeof sender.startDrag !== 'function') return false;
    let file;
    try {
      fs.mkdirSync(this.tmp, { recursive: true });
      const root = path.resolve(this.tmp) + path.sep;
      file = path.resolve(this.tmp, held.name);
      if (!file.startsWith(root)) return false;
      fs.writeFileSync(file, Buffer.from(held.data, 'base64'));
    } catch {
      return false;
    }
    const icon = this._picture();
    if (!icon) return false;
    try {
      sender.startDrag({ file, icon });
    } catch {
      return false;
    }
    this.held = null;
    return true;
  }
}

module.exports = { MirrorDrag, cleanName };
