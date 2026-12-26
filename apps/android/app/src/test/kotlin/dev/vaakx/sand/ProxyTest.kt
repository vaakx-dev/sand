package dev.vaakx.sand

import okhttp3.Cache
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.shadows.ShadowNetwork
import java.io.ByteArrayOutputStream
import java.net.InetAddress
import java.net.ServerSocket
import java.util.concurrent.CompletableFuture
import java.util.zip.GZIPOutputStream

@RunWith(RobolectricTestRunner::class)
class ProxyTest {
    @get:Rule val directory = TemporaryFolder()

    @Test
    fun gzipIsDecodedForWebViewAndCachedAcrossClients() {
        val content = "const greeting = 'hello'"
        val compressed = ByteArrayOutputStream().apply {
            GZIPOutputStream(this).use { it.write(content.toByteArray()) }
        }.toByteArray()
        ServerSocket(0, 1, InetAddress.getByName("127.0.0.1")).use { server ->
            val route = "http://127.0.0.1:${server.localPort}"
            val request = CompletableFuture.supplyAsync {
                server.accept().use { client ->
                    val reader = client.getInputStream().bufferedReader()
                    val headers = generateSequence(reader::readLine).takeWhile { it.isNotEmpty() }.toList()
                    val response = listOf(
                        "HTTP/1.1 200 OK",
                        "Content-Encoding: gzip",
                        "Content-Length: ${compressed.size}",
                        "Cache-Control: max-age=3600, immutable",
                        "Vary: Accept-Encoding",
                        "Connection: close",
                    ).joinToString("\r\n", postfix = "\r\n\r\n")
                    client.getOutputStream().write(response.toByteArray() + compressed)
                    headers
                }
            }
            repeat(2) {
                Cache(directory.root, 1024 * 1024L).use { cache ->
                    val response = requireNotNull(ProxyHttp(cache).fetch(route, "/bundle.js", mapOf("Accept-Encoding" to "br")))
                    assertEquals(content, response.data.bufferedReader().use { it.readText() })
                    assertFalse(response.responseHeaders.keys.any { it.lowercase() in setOf("content-length", "content-encoding") })
                }
                server.close()
            }
            assertEquals("Accept-Encoding: gzip", request.get().single { it.startsWith("Accept-Encoding:", true) })
        }
    }

    @Test
    fun resumeOnlyInvalidatesConnectionsWhenTheDefaultNetworkDiffers() {
        val wifi = ShadowNetwork.newInstance(10)
        val mobile = ShadowNetwork.newInstance(20)
        var active = wifi
        val changes = mutableListOf<String>()
        val network = DefaultNetwork({ active }, changes::add)
        network.pause()
        network.resume()
        network.pause()
        network.onLost(wifi)
        network.onAvailable(wifi)
        network.resume()
        assertEquals(emptyList<String>(), changes)
        network.pause()
        active = mobile
        network.resume()
        network.onAvailable(mobile)
        network.onLost(wifi)
        assertEquals(listOf("resume"), changes)
        network.onLost(mobile)
        network.onAvailable(wifi)
        assertEquals(listOf("resume", "lost", "available"), changes)
    }
}
