package dev.vaakx.sand

import android.app.Activity
import android.content.ClipData
import android.content.Intent
import android.net.Uri
import android.webkit.WebChromeClient.FileChooserParams
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

private val FIRST = Uri.parse("content://media/picker/0/images/101")
private val SECOND = Uri.parse("content://media/picker/0/images/102")

private fun picked(vararg uris: Uri) = Intent().apply {
    clipData = ClipData.newRawUri(null, uris.first()).also { clip -> uris.drop(1).forEach { clip.addItem(ClipData.Item(it)) } }
}

private class Picking(private val accept: String, private val capture: Boolean, private val multiple: Boolean) : FileChooserParams() {
    override fun getMode() = if (multiple) FileChooserParams.MODE_OPEN_MULTIPLE else FileChooserParams.MODE_OPEN
    override fun getAcceptTypes() = accept.split(',').toTypedArray()
    override fun isCaptureEnabled() = capture
    override fun getTitle(): CharSequence? = null
    override fun getFilenameHint(): String? = null
    override fun createIntent() = Intent(Intent.ACTION_GET_CONTENT).setType("*/*")
}

@RunWith(RobolectricTestRunner::class)
class ChooserTest {
    @Test
    fun opensTheCameraOnlyWhenThePageAsksToCaptureAnImage() {
        assertEquals(true, wantsPhoto(Picking("image/*", capture = true, multiple = false)))
        assertEquals(false, wantsPhoto(Picking("image/*", capture = false, multiple = false)))
        assertEquals(false, wantsPhoto(Picking("image/*,video/*", capture = true, multiple = false)))
        assertEquals(false, wantsPhoto(Picking("", capture = true, multiple = false)))
    }

    @Test
    fun opensVideoCaptureOnlyWhenThePageAsksToCaptureVideo() {
        assertEquals(true, wantsVideo(Picking("video/*", capture = true, multiple = false)))
        assertEquals(false, wantsVideo(Picking("video/*", capture = false, multiple = false)))
        assertEquals(false, wantsVideo(Picking("image/*,video/*", capture = true, multiple = false)))
        assertEquals(false, wantsVideo(Picking("image/*", capture = true, multiple = false)))
        assertEquals(false, wantsVideo(Picking("", capture = true, multiple = false)))
    }

    @Test
    fun passesExtraMimeTypesWhenThePageAcceptsMultipleTypes() {
        assertArrayEquals(arrayOf("image/*", "video/*"), pickerIntent(Picking("image/*,video/*", capture = false, multiple = true)).getStringArrayExtra(Intent.EXTRA_MIME_TYPES))
        assertNull(pickerIntent(Picking("image/*", capture = false, multiple = false)).getStringArrayExtra(Intent.EXTRA_MIME_TYPES))
        assertNull(pickerIntent(Picking("", capture = false, multiple = false)).getStringArrayExtra(Intent.EXTRA_MIME_TYPES))
    }

    @Test
    fun letsThePickerTakeSeveralFilesOnlyWhenThePageAllowsIt() {
        assertEquals(true, pickerIntent(Picking("", capture = false, multiple = true)).getBooleanExtra(Intent.EXTRA_ALLOW_MULTIPLE, false))
        assertEquals(false, pickerIntent(Picking("", capture = false, multiple = false)).getBooleanExtra(Intent.EXTRA_ALLOW_MULTIPLE, true))
    }

    @Test
    fun takesEveryFileThePickerReturnsInClipData() {
        assertArrayEquals(arrayOf(FIRST, SECOND), chosenFiles(Activity.RESULT_OK, picked(FIRST, SECOND)))
    }

    @Test
    fun takesOneFileReturnedOnlyInClipData() {
        assertArrayEquals(arrayOf(FIRST), chosenFiles(Activity.RESULT_OK, picked(FIRST)))
    }

    @Test
    fun takesAFileReturnedAsTheIntentData() {
        assertArrayEquals(arrayOf(FIRST), chosenFiles(Activity.RESULT_OK, Intent().setData(FIRST)))
    }

    @Test
    fun choosesNothingWhenCancelled() {
        assertNull(chosenFiles(Activity.RESULT_CANCELED, picked(FIRST)))
    }
}
