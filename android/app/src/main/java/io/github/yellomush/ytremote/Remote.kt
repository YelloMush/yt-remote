package io.github.yellomush.ytremote

import android.annotation.SuppressLint
import android.content.Context
import android.content.SharedPreferences
import android.net.ConnectivityManager
import android.net.Network
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import org.json.JSONObject
import java.util.concurrent.TimeUnit

/**
 * The one connection to the laptop, shared by the screen, the lock-screen controls and the share sheet.
 * Everything here runs on the main thread.
 */
@SuppressLint("StaticFieldLeak") // holds the application context only
object Remote {
    enum class State { UNPAIRED, CONNECTING, SEARCHING, OPEN }

    interface Listener {
        /** A message from the laptop, or one of the app's own ("app:..."). */
        fun onMessage(json: JSONObject)
    }

    private lateinit var context: Context
    private lateinit var prefs: SharedPreferences
    private val main = Handler(Looper.getMainLooper())
    private val listeners = LinkedHashSet<Listener>()
    private val http = OkHttpClient.Builder()
        .connectTimeout(4, TimeUnit.SECONDS)
        .pingInterval(25, TimeUnit.SECONDS)
        .build()

    private var socket: WebSocket? = null
    private var wanted = false // someone needs the connection
    private var attempt = 0
    private val waiting = ArrayList<Pair<JSONObject, Long>>() // sent as soon as we're connected

    var state = State.UNPAIRED; private set
    var closedSince = SystemClock.elapsedRealtime(); private set
    var status: JSONObject? = null; private set
    var laptopVolume: Int? = null; private set
    var timerRunning = false; private set

    /** While no screen is showing, the laptop only reports real changes. This spares the battery. */
    var quiet = false
        set(value) {
            field = value
            if (state == State.OPEN) post(JSONObject().put("type", "quiet").put("on", value))
        }

    /** What the phone's volume buttons change: YouTube's volume or the laptop's. */
    var volumeIsLaptop: Boolean
        get() = prefs.getBoolean("volumeIsLaptop", false)
        set(value) = prefs.edit().putBoolean("volumeIsLaptop", value).apply()

    private var pin: String? = null // only while pairing
    private var note: String? = null // why the phone isn't paired
    private val creds: Creds?
        get() = prefs.getString("key", null)?.let { Creds(prefs.getString("device", "").orEmpty(), it) }
    val paired get() = pin != null || prefs.contains("key")
    val laptopName: String get() = prefs.getString("name", null) ?: "Laptop"
    val playing get() = status?.optString("state").let { it == "playing" || it == "buffering" }
    val volume get() = if (volumeIsLaptop) laptopVolume else status?.optInt("volume")

    fun init(ctx: Context) {
        if (::context.isInitialized) return
        context = ctx.applicationContext
        prefs = context.getSharedPreferences("remote", Context.MODE_PRIVATE)
        if (prefs.contains("pin")) { // paired before 1.4
            clear()
            note = "Pairing is safer now. Please pair once more."
        }
        context.getSystemService(ConnectivityManager::class.java)
            .registerDefaultNetworkCallback(object : ConnectivityManager.NetworkCallback() {
                override fun onAvailable(network: Network) {
                    main.post { if (wanted && state != State.OPEN) { attempt = 0; connect() } }
                }
            })
    }

    fun add(l: Listener) { listeners.add(l) }
    fun remove(l: Listener) { listeners.remove(l) }
    private fun tell(json: JSONObject) { for (l in listeners.toList()) l.onMessage(json) }

    // ---------- connecting ----------
    fun start() {
        wanted = true
        if (!paired) return setState(State.UNPAIRED)
        if (socket == null) { attempt = 0; connect() }
    }

    fun stop() {
        wanted = false
        main.removeCallbacks(retry)
        drop()
        if (paired) setState(State.SEARCHING)
    }

    fun pair(host: String, port: Int, pin: String) {
        clear()
        prefs.edit().putString("host", host).putInt("port", port).putString("name", host).apply()
        this.pin = pin
        drop()
        wanted = true
        attempt = 0
        connect()
    }

    fun unpair(reason: String? = null) {
        clear()
        note = reason
        drop()
        main.removeCallbacks(retry)
        setState(State.UNPAIRED)
    }

    private fun clear() {
        pin = null
        prefs.edit().remove("pin").remove("host").remove("id").remove("name").remove("device").remove("key").apply()
    }

    private fun drop() {
        val old = socket
        socket = null // so its callbacks are ignored
        old?.close(1000, null)
        status = null
        laptopVolume = null
        timerRunning = false
    }

    private val retry = Runnable { if (wanted && socket == null) connect() }

    private fun connect() {
        main.removeCallbacks(retry)
        if (!paired) return
        val host = prefs.getString("host", null) ?: return
        if (attempt == 0) setState(State.CONNECTING)
        socket?.cancel()
        val request = try {
            Request.Builder().url("http://$host:${prefs.getInt("port", 8787)}/remote").build()
        } catch (_: IllegalArgumentException) {
            return unpair("That address doesn't look right")
        }
        // Until both sides have proven themselves, nothing else is listened to
        val entrance = Entrance(creds, pin, Build.MODEL ?: "Phone")
        val mine = http.newWebSocket(request, object : WebSocketListener() {
            override fun onMessage(webSocket: WebSocket, text: String) {
                val json = try { JSONObject(text) } catch (_: Exception) { return }
                main.post {
                    if (socket !== webSocket) return@post
                    if (entrance.result is Entrance.In) return@post receive(json)
                    entrance.next(json)?.let { webSocket.send(it.toString()) }
                    when (val r = entrance.result) {
                        is Entrance.In -> entered(r)
                        // something else at the laptop's old address: keep the key, keep looking
                        is Entrance.Refused -> if (r.stranger && creds != null) { webSocket.cancel(); lost(webSocket) } else unpair(r.reason)
                        null -> { }
                    }
                }
            }
            override fun onClosing(webSocket: WebSocket, code: Int, reason: String) { webSocket.close(1000, null) }
            override fun onClosed(webSocket: WebSocket, code: Int, reason: String) { main.post { lost(webSocket) } }
            override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) { main.post { lost(webSocket) } }
        })
        socket = mine
    }

    private fun lost(which: WebSocket) {
        if (socket !== which) return
        drop()
        if (!paired) return
        // Never got through since pairing: more likely a wrong address than a sleeping laptop
        if (!prefs.contains("key")) return unpair("Couldn't reach that laptop. Is the server running, on the same Wi-Fi?")
        attempt++
        setState(State.SEARCHING)
        if (!wanted) return
        // The router may have moved the laptop to a new address: ask the Wi-Fi where it is now
        Discovery.find(prefs.getString("host", null), creds?.device) { found ->
            val id = prefs.getString("id", null)
            val here = found.firstOrNull { it.id == id }
            if (here == null || socket != null || !wanted) return@find
            prefs.edit().putString("host", here.host).putInt("port", here.port).apply()
            connect()
        }
        main.removeCallbacks(retry)
        main.postDelayed(retry, minOf(3000L * attempt, if (quiet) 60_000L else 10_000L))
    }

    private fun entered(r: Entrance.In) {
        attempt = 0
        pin = null
        note = null
        prefs.edit().putString("device", r.creds.device).putString("key", r.creds.key)
            .putString("id", r.auth.optString("id", "?")).putString("name", r.auth.optString("name", laptopName)).apply()
        setState(State.OPEN)
        if (quiet) quiet = true
        val now = SystemClock.elapsedRealtime()
        for ((msg, since) in waiting) if (now - since < 20_000) post(msg)
        waiting.clear()
        tell(r.auth)
    }

    private fun receive(json: JSONObject) {
        when (json.optString("type")) {
            "auth" -> if (!json.optBoolean("ok")) return unpair(json.optString("reason")) // disconnected from the laptop's side
            "status" -> status = json.optJSONObject("status")
            "ext" -> if (!json.optBoolean("connected")) status = null
            "winVolume" -> laptopVolume = json.optInt("volume")
            "timer" -> timerRunning = !json.isNull("timer")
        }
        tell(json)
    }

    private fun setState(s: State) {
        if (state == State.OPEN && s != State.OPEN) closedSince = SystemClock.elapsedRealtime()
        state = s
        tell(connInfo())
    }

    fun connInfo(): JSONObject = JSONObject()
        .put("type", "app:conn").put("state", state.name.lowercase()).put("name", laptopName).putOpt("reason", note)

    // ---------- sending ----------
    fun post(json: JSONObject): Boolean = state == State.OPEN && socket?.send(json.toString()) == true
    fun postRaw(json: String) { if (state == State.OPEN) socket?.send(json) }

    /** Sends now, or once the connection is up. */
    fun postSoon(json: JSONObject) {
        if (!post(json)) waiting.add(json to SystemClock.elapsedRealtime())
    }

    fun cmd(name: String, value: Double? = null) =
        post(JSONObject().put("type", "cmd").put("cmd", name).putOpt("value", value))

    fun setVolume(v: Int) {
        val n = v.coerceIn(0, 100)
        if (volumeIsLaptop) {
            laptopVolume = n
            post(JSONObject().put("type", "winVolume").put("set", n))
        } else {
            status?.put("volume", n)
            cmd("setVolume", n.toDouble())
        }
    }

    /** One tap: starts a 30 minute sleep timer, or adds 15 minutes to a running one. */
    fun sleepTimer() {
        if (timerRunning) post(JSONObject().put("type", "timerAdd").put("minutes", 15))
        else post(JSONObject().put("type", "timer").put("minutes", 30).put("action", "pause"))
    }
}
