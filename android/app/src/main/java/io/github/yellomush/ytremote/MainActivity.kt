package io.github.yellomush.ytremote

import android.annotation.SuppressLint
import android.app.Activity
import android.content.Intent
import android.graphics.Color
import android.os.Build
import android.os.Bundle
import android.view.KeyEvent
import android.view.View
import android.view.WindowInsets
import android.view.WindowManager
import android.webkit.JavascriptInterface
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import org.json.JSONArray
import org.json.JSONObject

/** Shows the remote page that ships inside the app, and connects it to [Remote]. */
class MainActivity : Activity(), Remote.Listener {

    private lateinit var web: WebView
    private var pageReady = false
    private var pairLink: JSONObject? = null
    private var barTop = 0
    private var barBottom = 0

    @SuppressLint("SetJavaScriptEnabled") // only ever shows the app's own page
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        Remote.init(this)
        if (BuildConfig.DEBUG) WebView.setWebContentsDebuggingEnabled(true)
        web = WebView(this).apply {
            setBackgroundColor(Color.BLACK)
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            settings.textZoom = 100
            overScrollMode = View.OVER_SCROLL_NEVER
            isVerticalScrollBarEnabled = false
            webViewClient = object : WebViewClient() {
                override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest) = true
            }
            addJavascriptInterface(Bridge(), "YTApp")
        }
        val frame = FrameLayout(this)
        frame.setBackgroundColor(Color.BLACK)
        frame.addView(web)
        // The page draws behind the status and navigation bars, and keeps its own controls clear of them.
        // Only the keyboard and a cutout at the side make it smaller.
        frame.setOnApplyWindowInsetsListener { v, insets ->
            if (Build.VERSION.SDK_INT >= 30) {
                val bars = insets.getInsets(WindowInsets.Type.systemBars() or WindowInsets.Type.displayCutout())
                val keyboard = insets.getInsets(WindowInsets.Type.ime()).bottom
                v.setPadding(bars.left, 0, bars.right, keyboard)
                setBars(bars.top, if (keyboard > 0) 0 else bars.bottom)
                WindowInsets.CONSUMED
            } else {
                @Suppress("DEPRECATION")
                with(insets) {
                    // before Android 11 the keyboard and navigation bar come as one number
                    val keyboard = systemWindowInsetBottom - stableInsetBottom
                    v.setPadding(systemWindowInsetLeft, 0, systemWindowInsetRight, if (keyboard > 0) systemWindowInsetBottom else 0)
                    setBars(systemWindowInsetTop, if (keyboard > 0) 0 else systemWindowInsetBottom)
                    consumeSystemWindowInsets()
                }
            }
        }
        if (Build.VERSION.SDK_INT >= 30) {
            window.setDecorFitsSystemWindows(false)
        } else {
            @Suppress("DEPRECATION")
            frame.systemUiVisibility = View.SYSTEM_UI_FLAG_LAYOUT_STABLE or
                View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN or View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
        }
        setContentView(frame)
        if (Build.VERSION.SDK_INT >= 33) {
            onBackInvokedDispatcher.registerOnBackInvokedCallback(0) { back() }
        }
        readPairLink(intent)
        Remote.add(this)
        web.loadUrl("file:///android_asset/index.html")
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        readPairLink(intent)
        offerPairLink()
    }

    override fun onStart() {
        super.onStart()
        RemoteService.screenOpen = true
        Remote.quiet = false
        Remote.start()
        if (Remote.paired) RemoteService.start(this)
        if (pageReady) hello()
    }

    override fun onStop() {
        RemoteService.screenOpen = false
        Remote.quiet = true
        super.onStop()
    }

    override fun onDestroy() {
        Remote.remove(this)
        web.destroy()
        super.onDestroy()
    }

    private fun back() {
        if (!pageReady) { moveTaskToBack(true); return }
        web.evaluateJavascript("onBack()") { handled -> if (handled != "true") moveTaskToBack(true) }
    }

    @SuppressLint("GestureBackNavigation") // newer Android uses the callback registered above
    @Deprecated("Used before Android 13")
    override fun onBackPressed() = back()

    // The phone's volume buttons
    override fun dispatchKeyEvent(event: KeyEvent): Boolean {
        val by = when (event.keyCode) {
            KeyEvent.KEYCODE_VOLUME_UP -> 4
            KeyEvent.KEYCODE_VOLUME_DOWN -> -4
            else -> return super.dispatchKeyEvent(event)
        }
        if (Remote.state != Remote.State.OPEN) return super.dispatchKeyEvent(event)
        if (event.action == KeyEvent.ACTION_DOWN) toPage(JSONObject().put("type", "app:volume").put("by", by))
        return true
    }

    // ---------- the page ----------
    override fun onMessage(json: JSONObject) {
        toPage(json)
        // paired just now, from this screen
        if (json.optString("type") == "auth" && json.optBoolean("ok") && RemoteService.screenOpen) RemoteService.start(this)
    }

    private fun toPage(json: JSONObject) {
        // JSON is valid JavaScript, so it can be passed as is
        if (pageReady) web.evaluateJavascript("onApp($json)", null)
    }

    private fun setBars(top: Int, bottom: Int) {
        barTop = top
        barBottom = bottom
        if (pageReady) sendBars()
    }

    private fun sendBars() {
        val density = resources.displayMetrics.density
        web.evaluateJavascript("onInsets(${barTop / density}, ${barBottom / density})", null)
    }

    private fun hello() {
        sendBars()
        toPage(Remote.connInfo())
        Remote.post(JSONObject().put("type", "hello"))
    }

    private fun readPairLink(intent: Intent?) {
        val uri = intent?.data?.takeIf { it.scheme == "ytremote" } ?: return
        val pin = uri.getQueryParameter("pin")?.takeIf { it.matches(Regex("\\d{6}")) } ?: return
        val host = uri.getQueryParameter("host")?.takeIf { it.matches(Regex("[\\w.-]+")) } ?: return
        pairLink = JSONObject().put("type", "app:pair").put("host", host).put("pin", pin)
            .put("port", uri.getQueryParameter("port")?.toIntOrNull() ?: 8787)
    }

    private fun offerPairLink() {
        val link = pairLink ?: return
        if (!pageReady) return
        pairLink = null
        if (Remote.state != Remote.State.OPEN) toPage(link) // already connected: nothing to do
    }

    @Suppress("unused")
    private inner class Bridge {
        @JavascriptInterface fun ready() = runOnUiThread { pageReady = true; hello(); offerPairLink() }
        @JavascriptInterface fun send(json: String) = Remote.run { web.post { postRaw(json) }; Unit }
        @JavascriptInterface fun pair(host: String, port: Int, pin: String) = runOnUiThread { Remote.pair(host, port, pin) }
        @JavascriptInterface fun unpair() = runOnUiThread { Remote.unpair() }
        @JavascriptInterface fun setVolumeTarget(target: String) = runOnUiThread { Remote.volumeIsLaptop = target == "win" }

        @JavascriptInterface fun discover() = Discovery.find(this@MainActivity, null) { found ->
            if (isDestroyed) return@find
            val list = JSONArray()
            for (l in found) list.put(JSONObject().put("address", l.host).put("port", l.port).put("name", l.name))
            toPage(JSONObject().put("type", "app:found").put("hosts", list))
        }

        /** Touchpad open: keep the screen on, as dim as it goes, with nothing else on it. */
        @JavascriptInterface fun pad(open: Boolean) = runOnUiThread {
            window.attributes = window.attributes.apply {
                screenBrightness = if (open) 0.01f else WindowManager.LayoutParams.BRIGHTNESS_OVERRIDE_NONE
            }
            if (open) window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
            else window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
            if (Build.VERSION.SDK_INT >= 30) window.insetsController?.let {
                if (open) it.hide(WindowInsets.Type.systemBars()) else it.show(WindowInsets.Type.systemBars())
            }
        }
    }
}
