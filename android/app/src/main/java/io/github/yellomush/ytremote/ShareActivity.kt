package io.github.yellomush.ytremote

import android.app.Activity
import android.content.Intent
import android.os.Build
import android.os.Bundle
import android.view.Gravity
import android.view.View
import android.view.WindowManager
import android.widget.TextView
import android.widget.Toast
import org.json.JSONObject

/** Share a video from the YouTube app: play it on the laptop, or queue it. */
class ShareActivity : Activity() {

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        Remote.init(this)
        val videoId = videoId(intent.getStringExtra(Intent.EXTRA_TEXT).orEmpty())
        if (videoId == null) return leave("That isn't a YouTube video")
        if (!Remote.paired) {
            startActivity(Intent(this, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
            return leave("Pair with your laptop first")
        }
        setContentView(R.layout.share)
        window.setGravity(Gravity.BOTTOM)
        // the glass: a real blur of whatever is behind, where the phone allows it
        if (Build.VERSION.SDK_INT >= 31 && windowManager.isCrossWindowBlurEnabled) {
            window.setBackgroundDrawableResource(R.drawable.bg_sheet)
            findViewById<View>(R.id.sheet).background = null
            window.addFlags(WindowManager.LayoutParams.FLAG_BLUR_BEHIND)
            window.attributes = window.attributes.apply {
                blurBehindRadius = (24 * resources.displayMetrics.density).toInt()
                dimAmount = 0.3f
            }
        }
        findViewById<TextView>(R.id.title).text = "Play on ${Remote.laptopName}"
        findViewById<View>(R.id.play).setOnClickListener {
            send(JSONObject().put("type", "load").put("videoId", videoId), "Playing on ${Remote.laptopName}")
        }
        findViewById<View>(R.id.queue).setOnClickListener {
            send(JSONObject().put("type", "queueAdd").put("video", JSONObject().put("videoId", videoId)), "Added to queue")
        }
    }

    private fun send(json: JSONObject, message: String) {
        RemoteService.start(this) // also puts the controls on the lock screen
        Remote.start()
        Remote.postSoon(json)
        val ready = Remote.state == Remote.State.OPEN
        Toast.makeText(this, if (ready) message else "Connecting to ${Remote.laptopName}…", Toast.LENGTH_SHORT).show()
        finish()
    }

    private fun leave(message: String) {
        Toast.makeText(this, message, Toast.LENGTH_LONG).show()
        finish()
    }

    companion object {
        private val LINK = Regex("""(?:youtube\.com/(?:watch\?(?:\S*&)?v=|shorts/|live/|embed/)|youtu\.be/)([\w-]{11})""")
        fun videoId(text: String): String? = LINK.find(text)?.groupValues?.get(1)
    }
}
