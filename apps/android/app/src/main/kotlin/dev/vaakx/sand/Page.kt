package dev.vaakx.sand

import android.os.Handler
import android.os.Looper
import android.util.Log
import androidx.webkit.JavaScriptReplyProxy
import org.json.JSONObject

internal const val CONNECTION_LOG = "SandConnect"

object Page {
    private val main = Handler(Looper.getMainLooper())
    private var reply: JavaScriptReplyProxy? = null
    private var pendingNetwork = false
    @Volatile var visible = false

    fun detach() {
        reply = null
    }

    fun heard(proxy: JavaScriptReplyProxy) {
        reply = proxy
        if (pendingNetwork) networkChanged()
    }

    fun send(message: JSONObject) {
        main.post { reply?.postMessage(message.toString()) }
    }

    fun networkChanged() {
        val page = reply
        pendingNetwork = true
        if (page == null) {
            Log.i(CONNECTION_LOG, "event=wake state=queued")
            return
        }
        try {
            page.postMessage(JSONObject().put("kind", "network").toString())
            pendingNetwork = false
            Log.i(CONNECTION_LOG, "event=wake state=sent")
        } catch (_: IllegalStateException) {
            detach()
            Log.w(CONNECTION_LOG, "event=wake state=detached")
        }
    }

    fun noticesAllowed() = send(JSONObject().put("kind", "notices-allowed"))

    fun noticesRefused(reason: String) = send(JSONObject().put("kind", "notices-refused").put("reason", reason))

    fun installProgress(fraction: Float) = send(JSONObject().put("kind", "install-progress").put("fraction", fraction.toDouble()))

    fun installFailed(reason: String) = send(JSONObject().put("kind", "install-failed").put("reason", reason))

    fun installOpened() = send(JSONObject().put("kind", "install-opened"))

    fun shareWaiting() = send(JSONObject().put("kind", "share-waiting"))
}
