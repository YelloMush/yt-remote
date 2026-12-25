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
        // keep clear of the status bar, navigation bar, camera cutout and keyboard
        frame.setOnApplyWindowInsetsListener { v, insets ->
            if (Build.VERSION.SDK_INT >= 30) {
                val i = insets.getInsets(WindowInsets.Type.systemBars() or WindowInsets.Type.displayCutout() or WindowInsets.Type.ime())
                v.setPadding(i.left, i.top, i.right, i.bottom)
                WindowInsets.CONSUMED
            } else {
                @Suppress("DEPRECATION")
                v.setPadding(insets.systemWindowInsetLeft, insets.systemWindowInsetTop, insets.systemWindowInsetRight, insets.systemWindowInsetBottom)
                @Suppress("DEPRECATION")
                insets.consumeSystemWindowInsets()
            }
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

    private fun hello() {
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
