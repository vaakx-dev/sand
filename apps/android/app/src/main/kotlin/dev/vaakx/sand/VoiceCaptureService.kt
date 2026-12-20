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
import android.os.PowerManager
import android.os.Process
import android.os.ResultReceiver
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import androidx.core.content.IntentCompat
import kotlin.concurrent.thread

private const val CHANNEL = "voice"
private const val NOTICE = 2
private const val HOLD_MS = 660_000L
private val audioSession = Any()

class VoiceCaptureService : Service() {
    companion object {
        const val RECEIVER = "receiver"
        const val READY = 1
        const val FRAME = 2
        const val STOPPED = 3
        const val ERROR = 4
    }

    private var current: VoiceAudio? = null

    override fun onBind(intent: Intent?) = null

    override fun onStartCommand(intent: Intent, flags: Int, startId: Int): Int {
        val reply = IntentCompat.getParcelableExtra(intent, RECEIVER, ResultReceiver::class.java)
        current?.stopped = true
        try {
            checkNotNull(reply)
            foreground()
            val audio = VoiceAudio(this, { reply.send(READY, null) }) { pcm ->
                reply.send(FRAME, Bundle().apply { putString("pcm", pcm) })
            }
            current = audio
            thread(name = "sand:voice") {
                val result = try {
                    synchronized(audioSession) { if (!audio.stopped) record(audio) }
                    STOPPED
                } catch (_: Exception) {
                    ERROR
                }
                Handler(Looper.getMainLooper()).post {
                    if (current === audio) {
                        stopForeground(STOP_FOREGROUND_REMOVE)
                        stopSelf(startId)
                    }
                    reply.send(result, null)
                }
            }
        } catch (_: RuntimeException) {
            stopSelf(startId)
            reply?.send(ERROR, null)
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
