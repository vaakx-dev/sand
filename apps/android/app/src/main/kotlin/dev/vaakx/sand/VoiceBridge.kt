package dev.vaakx.sand

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.media.AudioManager
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.ResultReceiver
import android.util.Log
import androidx.activity.ComponentActivity
import androidx.activity.result.contract.ActivityResultContracts
import androidx.webkit.JavaScriptReplyProxy
import org.json.JSONObject

private const val START_TIMEOUT_MS = 10_000L

internal class VoiceTimers(private val pause: () -> Unit, private val resume: () -> Unit) {
    private var stopped = false
    private var capturing = false
    private var active = false
    private var paused = false

    fun background(value: Boolean) { stopped = value; update() }
    fun capture(value: Boolean) { capturing = value; update() }
    fun session(value: Boolean) { active = value; update() }

    private fun update() {
        val next = stopped && !capturing && !active
        if (next == paused) return
        paused = next
        if (paused) pause() else resume()
    }
}

internal class VoiceBridge(private val activity: ComponentActivity, val timers: VoiceTimers) {
    private val main = Handler(Looper.getMainLooper())
    private var current: Take? = null
    private val service by lazy { Intent(activity, VoiceCaptureService::class.java) }
    private val permissions = activity.registerForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) {
        current?.begin()
    }

    fun start(id: String, reply: JavaScriptReplyProxy) {
        cancel()
        val take = Take(id, reply)
        current = take
        timers.capture(true)
        val missing = mutableListOf<String>()
        if (!granted(Manifest.permission.RECORD_AUDIO)) missing.add(Manifest.permission.RECORD_AUDIO)
        if (Build.VERSION.SDK_INT >= 31 && !granted(Manifest.permission.BLUETOOTH_CONNECT)) {
            val headset = runCatching {
                val audio = activity.getSystemService(AudioManager::class.java)
                headset(audio.availableCommunicationDevices.map { it.type }, true)
            }.onFailure { Log.w("VoiceBridge", "Could not check headset availability", it) }.getOrNull()
            if (headset != null) missing.add(Manifest.permission.BLUETOOTH_CONNECT)
        }
        if (missing.isEmpty()) return take.begin()
        try {
            permissions.launch(missing.toTypedArray())
        } catch (error: RuntimeException) {
            Log.w("VoiceBridge", "Could not request microphone permissions", error)
            take.begin()
        }
    }

    fun stop(id: String) {
        val take = current ?: return
        if (take.id != id) return
        if (!take.started) return cancel(id)
        try {
            activity.startService(Intent(service).setAction(VoiceCaptureService.ACTION_STOP))
        } catch (error: RuntimeException) {
            Log.w("VoiceBridge", "Could not drain voice capture, stopping service", error)
            if (!activity.stopService(service)) {
                take.stopped()
            }
        }
    }

    fun cancel(id: String? = null) {
        val take = current ?: return
        if (id != null && take.id != id) return
        current = null
        main.removeCallbacks(take.timeout)
        if (take.started) activity.stopService(service)
        timers.capture(false)
    }

    fun detach() {
        cancel()
        timers.session(false)
    }

    private fun granted(permission: String) = activity.checkSelfPermission(permission) == PackageManager.PERMISSION_GRANTED

    private inner class Take(val id: String, val reply: JavaScriptReplyProxy) : ResultReceiver(main) {
        var started = false
        val timeout = Runnable {
            Log.w("VoiceBridge", "Microphone service did not report startup")
            fail("Microphone did not start. Try again.")
        }

        fun begin() {
            if (started) return
            if (!granted(Manifest.permission.RECORD_AUDIO)) return fail("Allow microphone access to dictate.")
            try {
                checkNotNull(activity.startForegroundService(VoiceCaptureService.request(service, this)))
                started = true
                main.postDelayed(timeout, START_TIMEOUT_MS)
            } catch (error: RuntimeException) {
                Log.w("VoiceBridge", "Could not start voice capture", error)
                fail("Open sand to start dictation.")
            }
        }

        fun stopped() = onReceiveResult(VoiceCaptureService.STOPPED, null)

        override fun onReceiveResult(code: Int, data: Bundle?) {
            if (current !== this) return
            when (code) {
                VoiceCaptureService.READY -> {
                    main.removeCallbacks(timeout)
                    send("voice-ready")
                }
                VoiceCaptureService.FRAME -> send("voice-frame", JSONObject().put("pcm", data?.getString("pcm")))
                VoiceCaptureService.STOPPED -> {
                    send("voice-stopped")
                    cancel(id)
                }
                VoiceCaptureService.ERROR -> fail("Could not capture audio. Check the microphone and try again.")
            }
        }

        private fun fail(reason: String) {
            send("voice-error", JSONObject().put("reason", reason))
            cancel(id)
        }

        private fun send(kind: String, body: JSONObject = JSONObject()) {
            try {
                reply.postMessage(body.put("kind", kind).put("id", id).toString())
            } catch (error: IllegalStateException) {
                Log.w("VoiceBridge", "Could not deliver voice event", error)
                detach()
            }
        }
    }
}
