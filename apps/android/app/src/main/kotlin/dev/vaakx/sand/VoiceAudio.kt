package dev.vaakx.sand

import android.Manifest
import android.annotation.SuppressLint
import android.bluetooth.BluetoothAdapter
import android.bluetooth.BluetoothManager
import android.bluetooth.BluetoothProfile
import android.content.Context
import android.content.pm.PackageManager
import android.media.AudioAttributes
import android.media.AudioDeviceInfo
import android.media.AudioFocusRequest
import android.media.AudioFormat
import android.media.AudioManager
import android.media.AudioRecord
import android.media.MediaRecorder
import android.media.audiofx.AutomaticGainControl
import android.os.Build
import android.os.SystemClock
import android.util.Base64
import android.util.Log

private const val RATE = 16_000
private const val FRAME = 2048 * 2
private const val BLUETOOTH_WARMUP_MS = 1500L
private const val STALL_TIMEOUT_MS = 5000L
private const val TAIL_HANGOVER_MS = 220L
private const val LIMIT = 1_800_000L
private const val SCO = AudioDeviceInfo.TYPE_BLUETOOTH_SCO
private val LE = if (Build.VERSION.SDK_INT >= 31) AudioDeviceInfo.TYPE_BLE_HEADSET else null

internal fun headset(types: List<Int>, allowed: Boolean): Int? = when {
    !allowed -> null
    LE != null && LE in types -> LE
    SCO in types -> SCO
    else -> null
}

internal fun shouldStopOnFocusChange(change: Int) =
    change == AudioManager.AUDIOFOCUS_LOSS || change == AudioManager.AUDIOFOCUS_LOSS_TRANSIENT

internal class FirstSound(private val start: Long) {
    var heard = false
        private set

    fun accept(bytes: ByteArray, size: Int, routed: Boolean): Boolean {
        if (!routed) return false
        if (!heard) heard = (0 until size).any { bytes[it] != 0.toByte() }
        return heard
    }

    fun expired(now: Long) = !heard && now - start >= BLUETOOTH_WARMUP_MS
}

internal inline fun withVoiceFocus(audio: AudioManager, noinline lost: () -> Unit, read: () -> Unit) {
    val focus = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_EXCLUSIVE)
        .setAudioAttributes(AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_VOICE_COMMUNICATION)
            .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build())
        .setOnAudioFocusChangeListener { if (shouldStopOnFocusChange(it)) lost() }
        .build()
    check(audio.requestAudioFocus(focus) == AudioManager.AUDIOFOCUS_REQUEST_GRANTED)
    try {
        read()
    } finally {
        audio.abandonAudioFocusRequest(focus)
    }
}

@Suppress("DEPRECATION")
private class HeadsetRoute(private val audio: AudioManager) : AutoCloseable {
    private var previousMode: Int? = null

    @SuppressLint("MissingPermission")
    fun connect(context: Context): Boolean {
        if (Build.VERSION.SDK_INT >= 31) {
            val allowed = context.checkSelfPermission(Manifest.permission.BLUETOOTH_CONNECT) == PackageManager.PERMISSION_GRANTED
            if (!allowed) return false
            val devices = audio.availableCommunicationDevices
            val type = headset(devices.map { it.type }, allowed) ?: return false
            previousMode = audio.mode
            audio.mode = AudioManager.MODE_IN_COMMUNICATION
            return audio.setCommunicationDevice(devices.first { it.type == type })
        }
        if (!audio.isBluetoothScoAvailableOffCall) return false
        val adapter = context.getSystemService(BluetoothManager::class.java)?.adapter ?: return false
        if (adapter.getProfileConnectionState(BluetoothProfile.HEADSET) != BluetoothAdapter.STATE_CONNECTED) return false
        previousMode = audio.mode
        audio.mode = AudioManager.MODE_IN_COMMUNICATION
        audio.startBluetoothSco()
        audio.isBluetoothScoOn = true
        return true
    }

    override fun close() {
        val mode = previousMode ?: return
        try {
            if (Build.VERSION.SDK_INT >= 31) audio.clearCommunicationDevice()
            else {
                try {
                    audio.isBluetoothScoOn = false
                } finally {
                    audio.stopBluetoothSco()
                }
            }
        } finally {
            audio.mode = mode
        }
    }
}

internal class VoiceAudio(private val context: Context, private val ready: () -> Unit, private val frame: (String) -> Unit) {
    @Volatile var stopped = false
    @Volatile private var drainUntil = 0L
    private var started = false
    private val audio = context.getSystemService(AudioManager::class.java)

    fun requestStop() {
        if (drainUntil == 0L) drainUntil = SystemClock.elapsedRealtime() + TAIL_HANGOVER_MS
    }

    fun capture() {
        val start = SystemClock.elapsedRealtime()
        withVoiceFocus(audio, { stopped = true }) {
            HeadsetRoute(audio).use { route ->
                val connected = try {
                    route.connect(context)
                } catch (error: RuntimeException) {
                    Log.w("VoiceAudio", "Could not route audio to the headset", error)
                    false
                }
                if (connected && !stopped) readHeadset(start)
            }
            if (!stopped) read(start, null)
        }
    }

    private fun markReady() {
        if (started) return
        started = true
        ready()
    }

    private fun readHeadset(start: Long) {
        try {
            read(start, FirstSound(SystemClock.elapsedRealtime()))
        } catch (error: RuntimeException) {
            Log.w("VoiceAudio", "Headset capture failed, trying the device microphone", error)
        }
    }

    @SuppressLint("MissingPermission")
    private fun read(start: Long, bluetooth: FirstSound?) {
        val mono = AudioFormat.CHANNEL_IN_MONO
        val pcm = AudioFormat.ENCODING_PCM_16BIT
        val source = if (bluetooth == null) MediaRecorder.AudioSource.VOICE_RECOGNITION else MediaRecorder.AudioSource.VOICE_COMMUNICATION
        val capacity = maxOf(AudioRecord.getMinBufferSize(RATE, mono, pcm), FRAME * 2)
        val recorder = AudioRecord(source, RATE, mono, pcm, capacity)
        var agc: AutomaticGainControl? = null
        try {
            check(recorder.state == AudioRecord.STATE_INITIALIZED)
            if (bluetooth == null) {
                audio.getDevices(AudioManager.GET_DEVICES_INPUTS).firstOrNull { it.type == AudioDeviceInfo.TYPE_BUILTIN_MIC }?.let { recorder.preferredDevice = it }
            }
            agc = runCatching {
                if (AutomaticGainControl.isAvailable()) AutomaticGainControl.create(recorder.audioSessionId)?.apply { enabled = true } else null
            }.getOrNull()
            recorder.startRecording()
            check(recorder.recordingState == AudioRecord.RECORDSTATE_RECORDING)
            if (bluetooth == null) markReady()
            val bytes = ByteArray(FRAME)
            var used = 0
            var lastData = SystemClock.elapsedRealtime()
            while (!stopped) {
                val now = SystemClock.elapsedRealtime()
                if (now - start >= LIMIT) break
                val deadline = drainUntil
                if (deadline != 0L && (now >= deadline || (bluetooth != null && !bluetooth.heard))) break
                if (bluetooth?.expired(now) == true) return
                val count = recorder.read(bytes, used, FRAME - used, AudioRecord.READ_NON_BLOCKING)
                check(count >= 0)
                if (count == 0) {
                    check(now - lastData < STALL_TIMEOUT_MS)
                    Thread.sleep(10)
                    continue
                }
                lastData = now
                used += count
                if (used == FRAME) {
                    if (bluetooth == null || bluetooth.accept(bytes, used, routed(recorder))) {
                        markReady()
                        send(bytes, used)
                    } else if (bluetooth.heard) return
                    used = 0
                }
            }
            if (used > 0 && (bluetooth == null || bluetooth.accept(bytes, used, routed(recorder)))) {
                markReady()
                send(bytes, used)
            }
            stopped = true
        } finally {
            runCatching { agc?.release() }
            try {
                if (recorder.recordingState == AudioRecord.RECORDSTATE_RECORDING) recorder.stop()
            } finally {
                recorder.release()
            }
        }
    }

    private fun routed(recorder: AudioRecord): Boolean {
        val type = recorder.routedDevice?.type ?: return false
        return type == SCO || type == LE
    }

    private fun send(bytes: ByteArray, size: Int) = frame(Base64.encodeToString(bytes, 0, size, Base64.NO_WRAP))
}
