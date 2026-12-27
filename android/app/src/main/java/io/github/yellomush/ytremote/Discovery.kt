package io.github.yellomush.ytremote

import android.os.Build
import android.os.Handler
import android.os.Looper
import org.json.JSONObject
import java.net.DatagramPacket
import java.net.DatagramSocket
import java.net.InetAddress
import java.net.NetworkInterface
import java.net.SocketTimeoutException
import kotlin.concurrent.thread

/** Finds laptops running yt-remote by asking everyone on the Wi-Fi. */
object Discovery {
    data class Laptop(val id: String, val name: String, val host: String, val port: Int)

    private const val PORT = 8787
    private const val QUESTION = "yt-remote?"

    /**
     * Listens for 2 seconds, then reports on the main thread. A laptop answers a phone it knows by its [device]
     * id. It answers other phones only while it shows a PIN.
     */
    fun find(lastHost: String?, device: String?, done: (List<Laptop>) -> Unit) {
        thread(name = "discovery") {
            val found = LinkedHashMap<String, Laptop>()
            try {
                DatagramSocket().use { socket ->
                    socket.broadcast = true
                    val question = (if (device == null) QUESTION else "$QUESTION $device").toByteArray()
                    for (target in targets(lastHost)) {
                        try { socket.send(DatagramPacket(question, question.size, target, PORT)) } catch (_: Exception) { }
                    }
                    val buffer = ByteArray(1024)
                    val end = System.currentTimeMillis() + 2000
                    while (true) {
                        val left = end - System.currentTimeMillis()
                        if (left <= 0) break
                        socket.soTimeout = left.toInt()
                        val packet = DatagramPacket(buffer, buffer.size)
                        try { socket.receive(packet) } catch (_: SocketTimeoutException) { break }
                        val json = try { JSONObject(String(packet.data, 0, packet.length)) } catch (_: Exception) { continue }
                        if (json.optString("app") != "yt-remote") continue
                        val id = json.optString("id")
                        val host = packet.address.hostAddress ?: continue
                        found.putIfAbsent(id, Laptop(id, json.optString("name", host), host, json.optInt("port", PORT)))
                    }
                }
            } catch (_: Exception) { /* no network: nothing found */ }
            Handler(Looper.getMainLooper()).post { done(found.values.toList()) }
        }
    }

    private fun targets(lastHost: String?): Set<InetAddress> {
        val out = LinkedHashSet<InetAddress>()
        fun add(name: String) { try { out.add(InetAddress.getByName(name)) } catch (_: Exception) { } }
        add("255.255.255.255")
        try {
            for (nic in NetworkInterface.getNetworkInterfaces()) {
                if (!nic.isUp || nic.isLoopback) continue
                for (a in nic.interfaceAddresses) a.broadcast?.let { out.add(it) }
            }
        } catch (_: Exception) { }
        if (lastHost != null) add(lastHost)
        // the emulator's name for the computer it runs on
        if (BuildConfig.DEBUG && Build.HARDWARE == "ranchu") add("10.0.2.2")
        return out
    }
}
