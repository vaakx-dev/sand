package dev.vaakx.sand

import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.ClipData
import android.content.Intent
import android.net.Uri
import android.webkit.ValueCallback
import android.webkit.WebChromeClient.FileChooserParams
import androidx.activity.ComponentActivity
import androidx.activity.result.ActivityResultLauncher
import androidx.activity.result.contract.ActivityResultContracts
import java.io.File

private const val CAPTURE_FOLDER = "camera"

private fun urisOf(clip: ClipData) = List(clip.itemCount) { clip.getItemAt(it).uri }

fun chosenFiles(resultCode: Int, result: Intent?): Array<Uri>? {
    if (resultCode != Activity.RESULT_OK || result == null) return null
    val picked = result.clipData?.let(::urisOf).orEmpty().ifEmpty { listOfNotNull(result.data) }
    return picked.takeIf { it.isNotEmpty() }?.toTypedArray()
}

private fun acceptsOnly(params: FileChooserParams, prefix: String) =
    params.isCaptureEnabled && params.acceptTypes.isNotEmpty() && params.acceptTypes.all { it.startsWith(prefix) }

fun wantsPhoto(params: FileChooserParams) = acceptsOnly(params, "image/")

fun wantsVideo(params: FileChooserParams) = acceptsOnly(params, "video/")

fun pickerIntent(params: FileChooserParams): Intent {
    val types = params.acceptTypes.filter { it.isNotBlank() }.toTypedArray()
    return params.createIntent()
        .putExtra(Intent.EXTRA_ALLOW_MULTIPLE, params.mode == FileChooserParams.MODE_OPEN_MULTIPLE)
        .apply { if (types.size > 1) putExtra(Intent.EXTRA_MIME_TYPES, types) }
}

class Chooser(private val activity: ComponentActivity) {
    private val captures by lazy { File(activity.cacheDir, CAPTURE_FOLDER).apply { deleteRecursively() } }
    private var waiting: ValueCallback<Array<Uri>>? = null
    private var captured: Uri? = null

    private val pick = activity.registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
        answer(chosenFiles(result.resultCode, result.data))
    }

    private val shoot = activity.registerForActivityResult(ActivityResultContracts.TakePicture()) { taken ->
        answer(captured.takeIf { taken }?.let { arrayOf(it) })
    }

    private val record = activity.registerForActivityResult(ActivityResultContracts.CaptureVideo()) { taken ->
        answer(captured.takeIf { taken }?.let { arrayOf(it) })
    }

    fun show(callback: ValueCallback<Array<Uri>>, params: FileChooserParams): Boolean {
        waiting?.onReceiveValue(null)
        waiting = callback
        when {
            wantsPhoto(params) -> capture(params, shoot, "photo", ".jpg")
            wantsVideo(params) -> capture(params, record, "video", ".mp4")
            else -> pick.launch(pickerIntent(params))
        }
        return true
    }

    private fun capture(params: FileChooserParams, launcher: ActivityResultLauncher<Uri>, prefix: String, suffix: String) {
        val target = newCapture(prefix, suffix).also { captured = it }
        try {
            launcher.launch(target)
        } catch (error: ActivityNotFoundException) {
            pick.launch(pickerIntent(params))
        }
    }

    private fun newCapture(prefix: String, suffix: String): Uri {
        captures.mkdirs()
        return sharedUri(activity, File.createTempFile(prefix, suffix, captures))
    }

    private fun answer(files: Array<Uri>?) {
        waiting?.onReceiveValue(files)
        waiting = null
    }
}
