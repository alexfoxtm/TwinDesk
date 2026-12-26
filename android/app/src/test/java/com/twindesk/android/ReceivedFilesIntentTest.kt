// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
package com.twindesk.android

import android.app.DownloadManager
import android.content.Intent
import android.net.Uri
import android.provider.DocumentsContract
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.experimental.LazyApplication

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], manifest = Config.NONE)
@LazyApplication(LazyApplication.LazyLoad.ON)
class ReceivedFilesIntentTest {
    private val first = Uri.parse("content://media/external/downloads/1") to "image/jpeg"
    private val second = Uri.parse("content://media/external/downloads/2") to "text/plain"

    @Test fun severalFilesOpenTheirSharedStorageFolder() {
        for ((secondPath, folder) in listOf(
            "Download/TwinDesk/Photos/Edited" to "Download/TwinDesk/Photos",
            "Download/TwinDesk/Photos backup" to "Download/TwinDesk",
        )) {
            val folders = mapOf(first.first to "Download/TwinDesk/Photos", second.first to secondPath)
            val intent = receivedFilesIntent(listOf(first, second), folders::getValue)

            assertEquals(Intent.ACTION_VIEW, intent.action)
            assertEquals(DocumentsContract.Document.MIME_TYPE_DIR, intent.type)
            assertEquals(Intent.FLAG_ACTIVITY_NEW_TASK, intent.flags)
            val uri = requireNotNull(intent.data)
            assertEquals("content", uri.scheme)
            assertEquals("com.android.externalstorage.documents", uri.authority)
            assertEquals("primary:$folder", DocumentsContract.getDocumentId(uri))
        }
    }

    @Test fun invalidFolderPathsKeepTheDownloadsList() {
        for (folder in listOf(
            "", "/Download/TwinDesk", "C:/Download/TwinDesk", "Download/../TwinDesk",
            "Download\\TwinDesk", "Download/TwinDesk\n",
        )) {
            val intent = receivedFilesIntent(listOf(first, second)) { uri ->
                if (uri == first.first) "Download/TwinDesk" else folder
            }

            assertEquals(folder, DownloadManager.ACTION_VIEW_DOWNLOADS, intent.action)
            assertEquals(folder, Intent.FLAG_ACTIVITY_NEW_TASK, intent.flags)
            assertNull(folder, intent.data)
        }
    }

    @Test fun oneFileStillOpensThatFile() {
        val intent = receivedFilesIntent(listOf(first)) { error("A single file needs no folder lookup") }

        assertEquals(Intent.ACTION_VIEW, intent.action)
        assertEquals(first.first, intent.data)
        assertEquals(first.second, intent.type)
        assertEquals(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK, intent.flags)
    }
}
