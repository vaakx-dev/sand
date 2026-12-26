package dev.vaakx.sand

import android.content.Context
import android.util.Log
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import okhttp3.Cache
import okhttp3.ConnectionPool
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import java.io.ByteArrayInputStream
import java.io.File
import java.io.FileNotFoundException
import java.io.IOException
import java.util.concurrent.TimeUnit

private const val CACHE_BYTES = 50L * 1024 * 1024
private const val CONNECT_TIMEOUT_MS = 2_500L
private const val READ_TIMEOUT_MS = 10_000L
private const val STREAM_READ_TIMEOUT_MS = 60_000L
private const val SETUP_FILE = "setup.html"
private const val SETUP_PATH = "/~app/$SETUP_FILE"
private const val STATE_SLOT = "{{state}}"
private val STREAM_PATHS = listOf("/media/", "/file-stream/")
private val DROPPED_HEADERS = setOf("content-encoding", "transfer-encoding", "connection")
private val NO_STORE = mapOf("cache-control" to "no-store")
private val CHARSET = Regex("charset=([^;\\s]+)", RegexOption.IGNORE_CASE)

private fun header(request: WebResourceRequest, name: String) =
    request.requestHeaders.entries.firstOrNull { it.key.equals(name, ignoreCase = true) }?.value

private fun opensPage(request: WebResourceRequest) = request.isForMainFrame || header(request, "sec-fetch-dest") == "document"

private fun isStreamPath(path: String) = STREAM_PATHS.any { path.startsWith(it) }

private fun reason(status: Int, message: String?) = message?.takeIf { it.isNotBlank() } ?: if (status < 400) "OK" else "Error"

private fun responseHeaders(response: Response): Map<String, String> {
    val compressed = !response.header("content-encoding").isNullOrBlank()
    return response.headers.toMultimap()
        .filterKeys { name ->
            name.lowercase() !in DROPPED_HEADERS &&
                (!compressed || !name.equals("content-length", ignoreCase = true))
        }
        .mapValues { (_, values) -> values.joinToString(", ") }
}

private fun responseOf(response: Response): WebResourceResponse {
    val status = response.code
    val body = response.body?.byteStream() ?: ByteArrayInputStream(ByteArray(0)).also { response.close() }
    val type = response.header("content-type") ?: "application/octet-stream"
    return WebResourceResponse(type.substringBefore(';').trim(), CHARSET.find(type)?.groupValues?.get(1), status, reason(status, response.message), responseHeaders(response), body)
}

private enum class Setup(val status: Int) {
    PAIR(200),
    UNREACHABLE(503),
    OUTDATED(426),
}

internal class ProxyHttp(cache: Cache) {
    private val pool = ConnectionPool()
    private val client = OkHttpClient.Builder()
        .cache(cache)
        .connectionPool(pool)
        .connectTimeout(CONNECT_TIMEOUT_MS, TimeUnit.MILLISECONDS)
        .readTimeout(READ_TIMEOUT_MS, TimeUnit.MILLISECONDS)
        .followRedirects(false)
        .build()
    private val streamClient = client.newBuilder()
        .readTimeout(STREAM_READ_TIMEOUT_MS, TimeUnit.MILLISECONDS)
        .build()

    fun resetConnections() {
        pool.evictAll()
        Log.i(CONNECTION_LOG, "event=proxy-reset")
    }

    fun fetch(route: String, path: String, headers: Map<String, String>): WebResourceResponse? = try {
        val builder = Request.Builder().url(route + path)
        headers.filterKeys { !it.equals("accept-encoding", ignoreCase = true) }.forEach(builder::header)
        val http = if (isStreamPath(path)) streamClient else client
        responseOf(http.newCall(builder.build()).execute())
    } catch (error: IOException) {
        Log.w(CONNECTION_LOG, "event=proxy-failure type=${error.javaClass.simpleName}")
        null
    }
}

class Proxy(private val pc: Pc, context: Context) {
    private val assets = context.assets
    private val http = sharedHttp(context.cacheDir)
    private val setupPage by lazy { assets.open(SETUP_FILE).bufferedReader().use { it.readText() } }

    private companion object {
        private var shared: ProxyHttp? = null

        @Synchronized
        fun sharedHttp(directory: File) = shared ?: ProxyHttp(Cache(File(directory, "proxy"), CACHE_BYTES)).also { shared = it }
    }

    fun resetConnections() = http.resetConnections()

    fun response(request: WebResourceRequest): WebResourceResponse? {
        val url = request.url
        if (url.scheme != "https" || url.host != PAGE_HOST || request.method != "GET") return null
        val path = url.encodedPath ?: "/"
        if (path == SETUP_PATH) return setup(Setup.PAIR)
        if (path.startsWith(SHARED_PATH)) return sharedFile(path.removePrefix(SHARED_PATH))
        if (outdatedPage(request)) return setup(Setup.OUTDATED)
        val target = path + (url.encodedQuery?.let { "?$it" } ?: "")
        return fromPc(target, request.requestHeaders) ?: unreachable(request)
    }

    private fun outdatedPage(request: WebResourceRequest) = opensPage(request) && pc.serving() != null && pc.outdated

    private fun fromPc(path: String, headers: Map<String, String>): WebResourceResponse? {
        val first = pc.serving() ?: return null
        http.fetch(first, path, headers)?.let { return it }
        pc.forget()
        return pc.serving()?.let { http.fetch(it, path, headers) }
    }

    private fun unreachable(request: WebResourceRequest) =
        if (opensPage(request)) setup(Setup.UNREACHABLE) else WebResourceResponse("text/plain", "utf-8", Setup.UNREACHABLE.status, "Unreachable", emptyMap(), ByteArrayInputStream(ByteArray(0)))

    private fun sharedFile(id: String): WebResourceResponse {
        val staged = Shares.file(id) ?: return missing()
        return try {
            WebResourceResponse(staged.type, null, 200, "OK", NO_STORE, staged.file.inputStream())
        } catch (error: FileNotFoundException) {
            missing()
        }
    }

    private fun missing() = WebResourceResponse("text/plain", "utf-8", 404, "Not Found", NO_STORE, ByteArrayInputStream(ByteArray(0)))

    private fun setup(state: Setup): WebResourceResponse {
        val page = setupPage.replace(STATE_SLOT, state.name.lowercase()).toByteArray()
        return WebResourceResponse("text/html", "utf-8", state.status, reason(state.status, null), NO_STORE, ByteArrayInputStream(page))
    }
}

const val PAGE_HOST = "sand.localhost"
const val PAGE_ORIGIN = "https://$PAGE_HOST"
const val SETUP_URL = "$PAGE_ORIGIN$SETUP_PATH"
