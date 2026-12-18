package dev.vaakx.sand

import android.app.Service
import android.content.Intent
import android.content.pm.ServiceInfo
import android.net.ConnectivityManager
import android.net.Network
import android.os.PowerManager
import androidx.core.app.ServiceCompat
import kotlin.concurrent.thread

private const val FIRST_WAIT_MS = 2_000L
private const val LONGEST_WAIT_MS = 120_000L
private const val ATTEMPT_HOLD_MS = 30_000L
private const val WAKE_TAG = "sand:listener"

class Listener : Service() {
    private lateinit var pc: Pc
    private lateinit var wakeLock: PowerManager.WakeLock
    private val pause = Object()
    @Volatile private var running = true
    @Volatile private var inbox: Inbox? = null
    @Volatile private var waitMs = FIRST_WAIT_MS
    @Volatile private var isConnected = false
    @Volatile private var activeToken: String? = null
    @Volatile private var defaultNetwork: Network? = null
    private var loop: Thread? = null

    private val network = object : ConnectivityManager.NetworkCallback() {
        override fun onAvailable(network: Network) {
            synchronized(pause) {
                val previous = defaultNetwork
                if (previous == network) return
                if (previous != null) dropConnection()
                waitMs = FIRST_WAIT_MS
                defaultNetwork = network
                pause.notifyAll()
            }
        }

        override fun onLost(network: Network) {
            val lost = synchronized(pause) {
                if (defaultNetwork != network) false
                else {
                    defaultNetwork = null
                    pause.notifyAll()
                    true
                }
            }
            if (lost) dropConnection()
        }
    }

    override fun onBind(intent: Intent?) = null

    override fun onCreate() {
        super.onCreate()
        pc = Pc(this)
        wakeLock = getSystemService(PowerManager::class.java).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, WAKE_TAG).apply { setReferenceCounted(false) }
        val connectivity = getSystemService(ConnectivityManager::class.java)
        defaultNetwork = connectivity.activeNetwork
        connectivity.registerDefaultNetworkCallback(network)
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val token = Notices.token(this) ?: return stopped()
        if (!foreground()) return stopped()
        if (loop == null) {
            loop = thread(name = WAKE_TAG) { listen() }
        } else if (token != activeToken || (!isConnected && defaultNetwork != null)) {
            redial()
        }
        return START_STICKY
    }

    override fun onDestroy() {
        running = false
        getSystemService(ConnectivityManager::class.java).unregisterNetworkCallback(network)
        redial()
        releaseWakeLock()
        super.onDestroy()
    }

    private fun foreground() = try {
        val state = if (isConnected) R.string.listening else R.string.reaching
        ServiceCompat.startForeground(this, CONNECTION_NOTICE, connectionNotice(this, state), ServiceInfo.FOREGROUND_SERVICE_TYPE_REMOTE_MESSAGING)
        true
    } catch (error: IllegalStateException) {
        false
    }

    private fun stopped(): Int {
        stopSelf()
        return START_NOT_STICKY
    }

    private fun releaseWakeLock() {
        if (wakeLock.isHeld) wakeLock.release()
    }

    private fun dropConnection() {
        pc.forget()
        inbox?.drop()
    }

    private fun redial() {
        waitMs = FIRST_WAIT_MS
        dropConnection()
        synchronized(pause) { pause.notifyAll() }
    }

    private fun waitForNetwork(): Boolean = synchronized(pause) {
        while (running && defaultNetwork == null) pause.wait()
        running
    }

    private fun heard(heard: Heard) {
        if (!Page.visible) show(this, heard.notice)
        Notices.saw(this, heard.id)
    }

    private fun connected() {
        releaseWakeLock()
        if (running) showConnection(this, R.string.listening)
    }

    private fun listen() {
        waitMs = FIRST_WAIT_MS
        while (running) {
            if (!waitForNetwork()) break
            val token = Notices.token(this) ?: break
            activeToken = token
            val attempt = Inbox(pc, token).also { inbox = it }
            wakeLock.acquire(ATTEMPT_HOLD_MS)
            val ending = attempt.listen(Notices.seen(this), ::heard) {
                isConnected = true
                waitMs = FIRST_WAIT_MS
                connected()
            }
            isConnected = false
            releaseWakeLock()
            if (running) showConnection(this, R.string.reaching)
            if (ending == Ending.REFUSED) {
                Notices.refused(this, token)
            } else if (defaultNetwork != null) {
                val delay = waitMs
                waitMs = minOf(delay * 2, LONGEST_WAIT_MS)
                synchronized(pause) { if (running && defaultNetwork != null) pause.wait(delay) }
            }
        }
        if (running) stopSelf()
    }
}
