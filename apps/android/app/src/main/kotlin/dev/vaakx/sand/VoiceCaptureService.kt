package dev.vaakx.sand

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.Service
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.Parcel
import android.os.PowerManager
import android.os.Process
import android.os.ResultReceiver
import android.util.Log
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import androidx.core.content.IntentCompat
import kotlin.concurrent.thread

private const val CHANNEL = "voice"
private const val NOTICE = 2
private const val HOLD_MS = 1_860_000L
private val audioSession = Any()

class VoiceCaptureService : Service() {
    companion object {
        const val ACTION_STOP = "dev.vaakx.sand.VOICE_STOP"
        const val RECEIVER = "receiver"
        const val READY = 1
        const val FRAME = 2
        const val STOPPED = 3
        const val ERROR = 4

        internal fun request(service: Intent, receiver: ResultReceiver): Intent {
            val parcel = Parcel.obtain()
            try {
                receiver.writeToParcel(parcel, 0)
                parcel.setDataPosition(0)
                return Intent(service).putExtra(RECEIVER, ResultReceiver.CREATOR.createFromParcel(parcel))
            } finally {
                parcel.recycle()
            }
        }
    }

    private var current: VoiceAudio? = null
    private var latestStartId = 0

    override fun onBind(intent: Intent?) = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        latestStartId = startId
        if (intent == null) {
            stopSelf(latestStartId)
            return START_NOT_STICKY
        }
        if (intent.action == ACTION_STOP) {
            val active = current
            if (active != null) active.requestStop() else stopSelf(latestStartId)
            return START_NOT_STICKY
        }
        val reply = try {
            checkNotNull(IntentCompat.getParcelableExtra(intent, RECEIVER, ResultReceiver::class.java))
        } catch (error: RuntimeException) {
            Log.w("VoiceCaptureService", "Could not read microphone callback", error)
            stopSelf(latestStartId)
            return START_NOT_STICKY
        }
        current?.stopped = true
        try {
            foreground()
            val audio = VoiceAudio(this, { reply.send(READY, null) }) { pcm ->
                reply.send(FRAME, Bundle().apply { putString("pcm", pcm) })
            }
            current = audio
            thread(name = "sand:voice") {
                val result = try {
                    synchronized(audioSession) { if (!audio.stopped) record(audio) }
                    STOPPED
                } catch (error: Exception) {
                    Log.w("VoiceCaptureService", "Audio capture failed", error)
                    ERROR
                }
                Handler(Looper.getMainLooper()).post {
                    if (current === audio) {
                        current = null
                        stopForeground(STOP_FOREGROUND_REMOVE)
                        stopSelf(latestStartId)
                    }
                    reply.send(result, null)
                }
            }
        } catch (error: RuntimeException) {
            Log.w("VoiceCaptureService", "Could not start microphone service", error)
            reply.send(ERROR, null)
            stopSelf(latestStartId)
        }
        return START_NOT_STICKY
    }

    private fun foreground() {
        val title = getString(R.string.recording)
        val channel = NotificationChannel(CHANNEL, title, NotificationManager.IMPORTANCE_LOW).apply { setShowBadge(false) }
        getSystemService(NotificationManager::class.java).createNotificationChannel(channel)
        val notification = NotificationCompat.Builder(this, CHANNEL)
            .setSmallIcon(R.drawable.notice)
            .setContentTitle(title)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .setOngoing(true)
            .setSilent(true)
            .build()
        val type = if (Build.VERSION.SDK_INT >= 30) ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE else 0
        ServiceCompat.startForeground(this, NOTICE, notification, type)
    }

    private fun record(audio: VoiceAudio) {
        Process.setThreadPriority(Process.THREAD_PRIORITY_AUDIO)
        val lock = getSystemService(PowerManager::class.java).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "sand:voice")
        lock.setReferenceCounted(false)
        lock.acquire(HOLD_MS)
        try {
            audio.capture()
        } finally {
            if (lock.isHeld) lock.release()
        }
    }

    override fun onDestroy() {
        current?.stopped = true
        current = null
        super.onDestroy()
    }
}
