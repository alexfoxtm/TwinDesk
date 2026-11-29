// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
package com.twindesk.android;

import android.system.OsConstants;
import com.twindesk.android.embedded.NativeNode;

final class NativeFiles {
    private NativeFiles() {}

    static int rename(String from, String to) {
        try {
            NativeNode.load();
            return renameNoReplace(from, to);
        } catch (UnsatisfiedLinkError | SecurityException error) {
            return OsConstants.ENOSYS; // Never fall back to a rename that can replace a file.
        }
    }

    private static native int renameNoReplace(String from, String to);
}
