package dev.vaakx.sand

import android.Manifest
import android.app.Application
import android.content.Intent
import android.media.AudioDeviceInfo
import android.media.AudioManager
import android.os.Bundle
import android.os.Looper
import android.os.Parcel
import android.os.ResultReceiver
import androidx.core.content.IntentCompat
import java.time.Duration
import java.util.concurrent.CopyOnWriteArrayList
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.util.reflector.Direct
import org.robolectric.util.reflector.ForType
import org.robolectric.util.reflector.Reflector.reflector

@ForType(ResultReceiver::class)
private interface PlatformReceiver {
    @Direct fun send(code: Int, data: Bundle?)
}

@RunWith(RobolectricTestRunner::class)
class VoiceTest {
    @Test
    fun serviceIntentDeliversEventsToAPrivateReceiverAfterParceling() {
        val events = mutableListOf<Int>()
        val take = object : ResultReceiver(null) {
            override fun onReceiveResult(resultCode: Int, resultData: Bundle?) {
                events.add(resultCode)
            }
        }
        val parcel = Parcel.obtain()
        try {
            VoiceCaptureService.request(Intent(), take).writeToParcel(parcel, 0)
            parcel.setDataPosition(0)
            val intent = Intent.CREATOR.createFromParcel(parcel)
            val reply = IntentCompat.getParcelableExtra(intent, VoiceCaptureService.RECEIVER, ResultReceiver::class.java)!!
            val platform = reflector(PlatformReceiver::class.java, reply)
            platform.send(VoiceCaptureService.READY, null)
            platform.send(VoiceCaptureService.ERROR, null)
            assertEquals(listOf(VoiceCaptureService.READY, VoiceCaptureService.ERROR), events)
        } finally {
            parcel.recycle()
        }
    }

    @Test
    fun preferLeThenScoButNeverRouteWithoutPermission() {
        val sco = AudioDeviceInfo.TYPE_BLUETOOTH_SCO
        val le = AudioDeviceInfo.TYPE_BLE_HEADSET
        val speaker = AudioDeviceInfo.TYPE_BUILTIN_SPEAKER
        assertEquals(le, headset(listOf(speaker, sco, le), true))
        assertEquals(sco, headset(listOf(speaker, sco), true))
        assertNull(headset(listOf(speaker), true))
        assertNull(headset(listOf(le, sco), false))
    }

    @Test
    fun fallbackOnDigitalSilenceOrUnroutedAudioButKeepQuietPausesAfterSpeech() {
        val silent = ByteArray(4096)
        val speech = silent.copyOf().also { it[4095] = 1 }
        val waiting = FirstSound(100)
        assertFalse(waiting.accept(silent, silent.size, true))
        assertFalse(waiting.accept(speech, speech.size, false))
        assertFalse(waiting.expired(1599))
        assertTrue(waiting.expired(1600))
        val live = FirstSound(100)
        assertTrue(live.accept(speech, speech.size, true))
        assertTrue(live.accept(silent, silent.size, true))
        assertFalse(live.expired(10_000))
    }

    @Test
    fun focusIsExclusiveAndAbandonedEvenWhenCaptureFails() {
        val context: Application = RuntimeEnvironment.getApplication()
        val audio = context.getSystemService(AudioManager::class.java)
        val shadow = shadowOf(audio)
        assertThrows(IllegalStateException::class.java) {
            withVoiceFocus(audio, {}) {
                assertNull(shadow.lastAbandonedAudioFocusRequest)
                error("Recorder disconnected")
            }
        }
        assertEquals(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_EXCLUSIVE, shadow.lastAbandonedAudioFocusRequest.focusGain)
        shadow.setNextFocusRequestResponse(AudioManager.AUDIOFOCUS_REQUEST_FAILED)
        assertThrows(IllegalStateException::class.java) {
            withVoiceFocus(audio, {}) { throw AssertionError("Captured without focus") }
        }
    }

    @Test
    fun focusLossStopsOnPermanentAndCallTransientButIgnoresDuck() {
        assertFalse(shouldStopOnFocusChange(AudioManager.AUDIOFOCUS_GAIN))
        assertFalse(shouldStopOnFocusChange(AudioManager.AUDIOFOCUS_LOSS_TRANSIENT_CAN_DUCK))
        assertTrue(shouldStopOnFocusChange(AudioManager.AUDIOFOCUS_LOSS_TRANSIENT))
        assertTrue(shouldStopOnFocusChange(AudioManager.AUDIOFOCUS_LOSS))
    }

    @Test
    fun stopActionStopsIdleServiceAndTearsDownActiveCaptureWithLatestStartId() {
        val idle = Robolectric.buildService(VoiceCaptureService::class.java).create().get()
        idle.onStartCommand(Intent().setAction(VoiceCaptureService.ACTION_STOP), 0, 2)
        assertTrue(shadowOf(idle).isStoppedBySelf)

        shadowOf(RuntimeEnvironment.getApplication()).grantPermissions(Manifest.permission.RECORD_AUDIO)
        val events = CopyOnWriteArrayList<Int>()
        val receiver = object : ResultReceiver(null) {
            override fun onReceiveResult(resultCode: Int, resultData: Bundle?) {
                events.add(resultCode)
            }
        }
        val active = Robolectric.buildService(VoiceCaptureService::class.java).create().get()
        active.onStartCommand(Intent().putExtra(VoiceCaptureService.RECEIVER, receiver), 0, 1)
        active.onStartCommand(Intent().setAction(VoiceCaptureService.ACTION_STOP), 0, 2)
        var advanced = 0L
        val deadline = System.currentTimeMillis() + 5000L
        while (!events.contains(VoiceCaptureService.STOPPED) && !events.contains(VoiceCaptureService.ERROR) && System.currentTimeMillis() < deadline) {
            if (advanced < 300L) {
                shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(50))
                advanced += 50L
            } else {
                shadowOf(Looper.getMainLooper()).idle()
            }
            Thread.sleep(10)
        }
        shadowOf(Looper.getMainLooper()).idle()
        assertTrue("Expected STOPPED in $events", events.contains(VoiceCaptureService.STOPPED))
        assertTrue(shadowOf(active).isStoppedBySelf)
    }

    @Test
    fun timersStayLiveThroughUploadThenPauseUntilForeground() {
        val events = mutableListOf<String>()
        val timers = VoiceTimers({ events.add("pause") }, { events.add("resume") })
        timers.capture(true)
        timers.background(true)
        timers.session(true)
        timers.capture(false)
        assertTrue(events.isEmpty())
        timers.session(false)
        assertEquals(listOf("pause"), events)
        timers.background(false)
        timers.background(true)
        assertEquals(listOf("pause", "resume", "pause"), events)
    }
}
