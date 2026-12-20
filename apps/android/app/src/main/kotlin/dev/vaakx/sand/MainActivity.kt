package dev.vaakx.sand

import android.Manifest
import android.annotation.SuppressLint
import android.content.Intent
import android.content.pm.ApplicationInfo
import android.graphics.Bitmap
import android.graphics.Color
import android.net.ConnectivityManager
import android.net.Network
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.SystemClock
import android.util.Log
import android.webkit.GeolocationPermissions
import android.webkit.PermissionRequest
import android.webkit.RenderProcessGoneDetail
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.webkit.WebViewRenderProcess
import android.webkit.WebViewRenderProcessClient
import android.widget.FrameLayout
import androidx.activity.ComponentActivity
import androidx.activity.SystemBarStyle
import androidx.activity.addCallback
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.content.pm.PackageInfoCompat
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import androidx.webkit.JavaScriptReplyProxy
import androidx.webkit.ScriptHandler
import androidx.webkit.ServiceWorkerClientCompat
import androidx.webkit.ServiceWorkerControllerCompat
import androidx.webkit.WebMessageCompat
import androidx.webkit.WebViewCompat
import com.google.mlkit.vision.codescanner.GmsBarcodeScanning
import org.json.JSONArray
import org.json.JSONObject

private const val RENDERER_STALL_MS = 20_000L
private const val BRIDGE = "sandApp"
private const val PAGE_BACK = "window.sandAppBack?.() === true"
private val PAGE_ORIGINS = setOf(PAGE_ORIGIN)

private fun routeOf(link: Uri) = "${link.scheme}://${link.encodedAuthority}"

private fun tokenOf(link: Uri) = link.encodedFragment?.split('&')?.firstNotNullOfOrNull { part -> part.removePrefix("pair=").takeIf { it != part } }

private fun stringsOf(array: JSONArray) = List(array.length(), array::getString)

class MainActivity : ComponentActivity() {
    private lateinit var pc: Pc
    private lateinit var proxy: Proxy
    private lateinit var frame: FrameLayout
    private lateinit var web: WebView
    private var start: ScriptHandler? = null
    private var wantedApk: Apk? = null
    private val networkLock = Any()
    private var defaultNetwork: Network? = null
    private var paused = false
    private var networkChangedWhilePaused = false
    private var stalledAt: Long? = null
    private var lastPath = "/"
    private var appliedBackground: Int? = null
    private var appliedLight: Boolean? = null
    private val chooser = Chooser(this)
    private val geolocation = Geolocation(this)
    private val microphone = Microphone(this)
    private val voice = VoiceBridge(this, VoiceTimers({ web.pauseTimers() }, { web.resumeTimers() }))
    private val saver = Saver(this)

    private val askToNotify = registerForActivityResult(ActivityResultContracts.RequestPermission()) { answerNotices() }

    private val allowInstalls = registerForActivityResult(ActivityResultContracts.StartActivityForResult()) {
        val apk = wantedApk ?: return@registerForActivityResult
        if (installPermission(this) == null) Update.start(this, apk) else Page.installFailed(getString(R.string.installs_off))
    }

    private val network = object : ConnectivityManager.NetworkCallback() {
        override fun onAvailable(network: Network) {
            val changed = synchronized(networkLock) {
                val previous = defaultNetwork
                defaultNetwork = network
                if (previous == network) false
                else {
                    if (paused) networkChangedWhilePaused = true
                    !paused
                }
            }
            if (changed) networkChanged("available")
        }

        override fun onLost(network: Network) {
            val changed = synchronized(networkLock) {
                if (defaultNetwork != network) false
                else {
                    defaultNetwork = null
                    if (paused) networkChangedWhilePaused = true
                    !paused
                }
            }
            if (changed) networkChanged("lost")
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge(
            statusBarStyle = SystemBarStyle.auto(Color.TRANSPARENT, Color.TRANSPARENT),
            navigationBarStyle = SystemBarStyle.auto(Color.TRANSPARENT, Color.TRANSPARENT),
        )
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) window.isNavigationBarContrastEnforced = false
        pc = Pc(this)
        proxy = Proxy(pc, assets)
        web = pageView()
        frame = insetFrame(web)
        setContentView(frame)
        WebViewCompat.addWebMessageListener(web, BRIDGE, PAGE_ORIGINS, ::heard)
        ServiceWorkerControllerCompat.getInstance().setServiceWorkerClient(object : ServiceWorkerClientCompat() {
            override fun shouldInterceptRequest(request: WebResourceRequest) = proxy.response(request)
        })
        val connectivity = getSystemService(ConnectivityManager::class.java)
        defaultNetwork = connectivity.activeNetwork
        connectivity.registerDefaultNetworkCallback(network)
        onBackPressedDispatcher.addCallback(this) { back() }
        open(intent.getStringExtra(EXTRA_PATH) ?: "/")
        if (savedInstanceState == null) receive(intent)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        intent.getStringExtra(EXTRA_PATH)?.let(::open)
        receive(intent)
    }

    override fun onStart() {
        super.onStart()
        voice.timers.background(false)
    }

    override fun onResume() {
        super.onResume()
        Log.i(CONNECTION_LOG, "event=resume")
        web.onResume()
        Page.visible = true
        Notices.resume(this)
        val changed = synchronized(networkLock) {
            val pending = networkChangedWhilePaused
            paused = false
            networkChangedWhilePaused = false
            pending
        }
        if (changed) networkChanged("resume")
    }

    override fun onPause() {
        Log.i(CONNECTION_LOG, "event=pause")
        stalledAt = null
        web.onPause()
        Page.visible = false
        synchronized(networkLock) { paused = true }
        super.onPause()
    }

    override fun onStop() {
        voice.timers.background(true)
        super.onStop()
    }

    override fun onDestroy() {
        getSystemService(ConnectivityManager::class.java).unregisterNetworkCallback(network)
        voice.detach()
        voice.timers.background(false)
        Page.detach()
        frame.removeView(web)
        web.destroy()
        super.onDestroy()
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun pageView() = WebView(this).apply {
        WebView.setWebContentsDebuggingEnabled(applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE != 0)
        settings.javaScriptEnabled = true
        settings.domStorageEnabled = true
        settings.mixedContentMode = WebSettings.MIXED_CONTENT_ALWAYS_ALLOW
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            setWebViewRenderProcessClient(object : WebViewRenderProcessClient() {
                override fun onRenderProcessUnresponsive(view: WebView, renderer: WebViewRenderProcess?) {
                    if (view !== web || !Page.visible || isDestroyed) return
                    val now = SystemClock.elapsedRealtime()
                    val since = stalledAt ?: now
                    stalledAt = since
                    Log.w(CONNECTION_LOG, "event=renderer-stall ms=${now - since}")
                    if (now - since >= RENDERER_STALL_MS) renderer?.terminate()
                }

                override fun onRenderProcessResponsive(view: WebView, renderer: WebViewRenderProcess?) {
                    if (view !== web) return
                    stalledAt = null
                    Log.i(CONNECTION_LOG, "event=renderer-responsive")
                    Page.networkChanged()
                }
            })
        }
        webViewClient = object : WebViewClient() {
            override fun doUpdateVisitedHistory(view: WebView, url: String, isReload: Boolean) {
                val uri = Uri.parse(url)
                if (view === web && uri.host == PAGE_HOST && url != SETUP_URL) {
                    lastPath = (uri.encodedPath ?: "/") + (uri.encodedQuery?.let { "?$it" } ?: "")
                }
            }

            override fun onPageStarted(view: WebView, url: String, favicon: Bitmap?) {
                if (view === web) {
                    voice.detach()
                    Page.detach()
                }
            }
            override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest) = proxy.response(request)
            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest) = leave(request.url)
            override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
                Log.w(CONNECTION_LOG, "event=renderer-gone crash=${detail.didCrash()}")
                if (view === web) recoverWebView()
                return true
            }
        }
        webChromeClient = object : WebChromeClient() {
            override fun onShowFileChooser(view: WebView, callback: ValueCallback<Array<Uri>>, params: FileChooserParams) = chooser.show(callback, params)
            override fun onPermissionRequest(request: PermissionRequest) = microphone.request(request)
            override fun onPermissionRequestCanceled(request: PermissionRequest) = microphone.cancelled(request)
            override fun onGeolocationPermissionsShowPrompt(origin: String, callback: GeolocationPermissions.Callback) = geolocation.request(origin, callback)
            override fun onGeolocationPermissionsHidePrompt() = geolocation.cancelled()
        }
    }

    private fun insetFrame(view: WebView) = FrameLayout(this).apply {
        val pageColor = getColor(R.color.page)
        setBackgroundColor(pageColor)
        view.setBackgroundColor(pageColor)
        addView(view)
        ViewCompat.setOnApplyWindowInsetsListener(this) { container, insets ->
            val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout() or WindowInsetsCompat.Type.ime())
            container.setPadding(bars.left, bars.top, bars.right, bars.bottom)
            WindowInsetsCompat.CONSUMED
        }
    }

    private fun applyTheme(background: String, mode: String) {
        val color = runCatching { Color.parseColor(background) }.getOrNull() ?: return
        val light = mode == "light"
        runOnUiThread {
            if (color == appliedBackground && light == appliedLight) return@runOnUiThread
            if (color != appliedBackground) {
                appliedBackground = color
                frame.setBackgroundColor(color)
                window.decorView.setBackgroundColor(color)
                web.setBackgroundColor(color)
            }
            if (light != appliedLight) {
                appliedLight = light
                WindowInsetsControllerCompat(window, window.decorView).apply {
                    isAppearanceLightStatusBars = light
                    isAppearanceLightNavigationBars = light
                }
            }
        }
    }

    private fun back() = web.evaluateJavascript(PAGE_BACK) { closed -> if (closed != "true") leavePage() }

    private fun leavePage() = if (web.canGoBack()) web.goBack() else finish()

    private fun recoverWebView() {
        voice.detach()
        Page.detach()
        stalledAt = null
        start = null
        appliedBackground = null
        appliedLight = null
        frame.removeView(web)
        web.destroy()
        web = pageView()
        web.setBackgroundColor(getColor(R.color.page))
        frame.addView(web)
        ViewCompat.requestApplyInsets(frame)
        WebViewCompat.addWebMessageListener(web, BRIDGE, PAGE_ORIGINS, ::heard)
        open(lastPath)
    }

    private fun open(path: String) {
        lastPath = path
        if (!pc.paired()) return web.loadUrl(SETUP_URL)
        describeApp()
        web.loadUrl(PAGE_ORIGIN + path)
    }

    private fun describeApp() {
        start?.remove()
        val versionCode = PackageInfoCompat.getLongVersionCode(packageManager.getPackageInfo(packageName, 0))
        val described = JSONObject().put("routes", JSONArray(pc.routes())).put("versionCode", versionCode).put("voice", true)
        start = WebViewCompat.addDocumentStartJavaScript(web, "window.sandAppStart = $described", PAGE_ORIGINS)
    }

    private fun leave(url: Uri): Boolean {
        if (url.host == PAGE_HOST) return false
        if (tokenOf(url) != null) return pair(url)
        startActivity(Intent(Intent.ACTION_VIEW, url))
        return true
    }

    private fun pair(link: Uri): Boolean {
        val token = tokenOf(link) ?: return false
        pc.pair(routeOf(link))
        describeApp()
        web.loadUrl("$PAGE_ORIGIN/#pair=$token")
        return true
    }

    private fun scan() {
        GmsBarcodeScanning.getClient(this).startScan().addOnSuccessListener { code -> code.rawValue?.let { pair(Uri.parse(it)) } }
    }

    private fun allowNotices() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) askToNotify.launch(Manifest.permission.POST_NOTIFICATIONS)
        else answerNotices()
    }

    private fun answerNotices() {
        if (noticesShown(this)) Page.noticesAllowed() else Page.noticesRefused(getString(R.string.notifications_off))
    }

    private fun install(apk: Apk) {
        wantedApk = apk
        val permission = installPermission(this)
        if (permission == null) Update.start(this, apk) else allowInstalls.launch(permission)
    }

    private fun receive(intent: Intent) {
        incomingOf(intent)?.let { Shares.receive(this, it) }
    }

    private fun networkChanged(trigger: String) {
        Log.i(CONNECTION_LOG, "event=network trigger=$trigger")
        proxy.resetConnections()
        pc.forget()
        runOnUiThread { if (!isDestroyed) Page.networkChanged() }
    }

    private fun heard(view: WebView, message: WebMessageCompat, origin: Uri, mainFrame: Boolean, reply: JavaScriptReplyProxy) {
        if (!mainFrame || view !== web || isDestroyed) return
        Page.heard(reply)
        val body = try { JSONObject(message.data ?: return) } catch (_: org.json.JSONException) { return }
        when (body.optString("kind")) {
            "ready" -> Unit
            "voice-start" -> body.optString("id").takeIf { it.isNotEmpty() }?.let { voice.start(it, reply) }
            "voice-stop" -> voice.stop(body.optString("id"))
            "voice-cancel" -> voice.cancel(body.optString("id"))
            "voice-active" -> voice.timers.session(body.optBoolean("active"))
            "routes" -> {
                pc.follow(stringsOf(body.getJSONArray("routes")))
                describeApp()
            }
            "allow-notices" -> allowNotices()
            "listen" -> Notices.start(this, body.getString("token"))
            "unlisten" -> Notices.stop(this)
            "pair" -> pair(Uri.parse(body.getString("link")))
            "scan" -> scan()
            "install" -> install(Apk(body.getString("url"), body.optString("sha256").ifEmpty { null }))
            "save" -> saver.save(body.getString("name"), body.getString("data"))
            "take-share" -> Shares.take()?.let(Page::send)
            "theme" -> applyTheme(body.optString("background"), body.optString("mode"))
        }
    }
}
