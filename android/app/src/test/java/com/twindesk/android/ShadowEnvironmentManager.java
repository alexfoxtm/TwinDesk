package com.twindesk.android;

import android.os.Environment;
import org.robolectric.annotation.Implementation;
import org.robolectric.annotation.Implements;
import org.robolectric.shadows.ShadowEnvironment;

/**
 * The framework's Environment.isExternalStorageManager() reads a service the Robolectric
 * environment does not provide and throws. The page semantics test only needs the Setup gate to
 * settle, so all-files access reads as granted.
 */
@Implements(Environment.class)
public class ShadowEnvironmentManager extends ShadowEnvironment {
    @Implementation
    protected static boolean isExternalStorageManager() {
        return true;
    }

    @Implementation
    protected static boolean isExternalStorageManager(java.io.File file) {
        return true;
    }
}
