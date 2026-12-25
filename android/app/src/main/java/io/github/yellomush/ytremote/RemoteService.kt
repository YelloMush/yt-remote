package io.github.yellomush.ytremote

import android.annotation.SuppressLint
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.media.MediaMetadata
import android.media.VolumeProvider
import android.media.session.MediaSession
import android.media.session.PlaybackState
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.SystemClock
import org.json.JSONObject
import java.net.URL
import kotlin.concurrent.thread

/** Puts the laptop's YouTube on the phone's lock screen, and gives it the volume buttons. */
class RemoteService : Service(), Remote.Listener {

    private lateinit var session: MediaSession
    private lateinit var volume: VolumeProvider
    private val main = Handler(Looper.getMainLooper())
    private var art: Bitmap? = null
    private var artFor = ""
    private var shown = "" // what the notification currently says, to skip needless updates
    private var idleSince = 0L

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        Remote.init(this)
        getSystemService(NotificationManager::class.java).createNotificationChannel(
            NotificationChannel(CHANNEL, getString(R.string.channel_name), NotificationManager.IMPORTANCE_LOW)
                .apply { setShowBadge(false) },
        )
        session = MediaSession(this, "yt-remote")
        session.setCallback(object : MediaSession.Callback() {
            override fun onPlay() { Remote.cmd("play") }
            override fun onPause() { Remote.cmd("pause") }
            override fun onSkipToNext() { Remote.cmd("next") }
            override fun onSkipToPrevious() { Remote.cmd("prev") }
            override fun onSeekTo(pos: Long) { Remote.cmd("seekTo", pos / 1000.0) }
            override fun onCustomAction(action: String, extras: Bundle?) {
                when (action) {
                    BACK -> Remote.cmd("seekBy", -10.0)
                    SKIP_AD -> Remote.cmd("skipAd")
                    SLEEP -> Remote.sleepTimer()
                }
            }
        }, main)
        volume = object : VolumeProvider(VOLUME_CONTROL_ABSOLUTE, 100, Remote.volume ?: 50) {
            override fun onSetVolumeTo(v: Int) { change(v) }
            override fun onAdjustVolume(direction: Int) {
                if (direction != 0) change((Remote.volume ?: currentVolume) + direction * STEP)
            }
            private fun change(v: Int) { main.post { Remote.setVolume(v); currentVolume = v.coerceIn(0, 100) } }
        }
        session.setPlaybackToRemote(volume)
        session.setSessionActivity(openApp())
        update()
        if (Build.VERSION.SDK_INT >= 29) {
            startForeground(ID, notification(), ServiceInfo.FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE)
        } else {
            startForeground(ID, notification())
        }
        session.isActive = true
        Remote.add(this)
        Remote.start()
        main.postDelayed(idleCheck, 60_000)
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == STOP) stopSelf()
        return START_NOT_STICKY
    }

    override fun onDestroy() {
        main.removeCallbacksAndMessages(null)
        Remote.remove(this)
        if (!screenOpen) Remote.stop()
        session.release()
        super.onDestroy()
    }

    /** Let go of the connection once it's clearly not in use, so it doesn't run all night. */
    private val idleCheck = object : Runnable {
        override fun run() {
            val now = SystemClock.elapsedRealtime()
            val busy = screenOpen || Remote.playing
            if (busy) idleSince = 0 else if (idleSince == 0L) idleSince = now
            val gone = Remote.state != Remote.State.OPEN && !screenOpen && now - Remote.closedSince > 10 * MINUTE
            if (gone || (!busy && now - idleSince > 30 * MINUTE)) return stopSelf()
            main.postDelayed(this, MINUTE)
        }
    }

    override fun onMessage(json: JSONObject) {
        when (json.optString("type")) {
            "app:conn" -> if (Remote.state == Remote.State.UNPAIRED) return stopSelf()
            "status", "ext", "timer", "winVolume" -> { }
            else -> return
        }
        update()
        Remote.volume?.let { if (volume.currentVolume != it) volume.currentVolume = it }
    }

    @SuppressLint("NotificationPermission") // media controls don't need it
    private fun update() {
        val s = Remote.status?.takeIf { it.optString("page") == "watch" }
        val ad = s?.optBoolean("ad") == true
        val live = s?.optBoolean("isLive") == true
        val title = s?.optString("title").orEmpty().ifEmpty {
            if (Remote.state == Remote.State.OPEN) "Nothing playing" else "Looking for ${Remote.laptopName}"
        }
        val channel = if (ad) "Ad playing" else s?.optString("channel").orEmpty().ifEmpty { Remote.laptopName }
        val videoId = s?.optString("videoId").orEmpty()
        loadArt(videoId)

        var actions = 0L
        val state = PlaybackState.Builder()
        if (s != null) {
            actions = PlaybackState.ACTION_PLAY or PlaybackState.ACTION_PAUSE or PlaybackState.ACTION_PLAY_PAUSE or
                PlaybackState.ACTION_SKIP_TO_NEXT or PlaybackState.ACTION_SKIP_TO_PREVIOUS
            if (!live && !ad) actions = actions or PlaybackState.ACTION_SEEK_TO
            if (ad) state.addCustomAction(SKIP_AD, "Skip ad", R.drawable.ic_skip_ad)
            else state.addCustomAction(BACK, "Back 10 seconds", R.drawable.ic_back10)
            state.addCustomAction(SLEEP, if (Remote.timerRunning) "Sleep timer: add 15 minutes" else "Sleep in 30 minutes", R.drawable.ic_moon)
        }
        state.setActions(actions)
        state.setState(
            when (s?.optString("state")) {
                "playing" -> PlaybackState.STATE_PLAYING
                "buffering" -> PlaybackState.STATE_BUFFERING
                null -> PlaybackState.STATE_NONE
                else -> PlaybackState.STATE_PAUSED
            },
            ((s?.optDouble("currentTime", 0.0) ?: 0.0) * 1000).toLong(),
            (s?.optDouble("rate", 1.0) ?: 1.0).toFloat(),
        )
        session.setPlaybackState(state.build())

        val seconds = if (live) 0.0 else s?.optDouble("duration", 0.0) ?: 0.0
        val now = "$title|$channel|$seconds|${art != null && artFor == videoId}|${Remote.playing}|${s == null}"
        if (now == shown) return
        shown = now
        session.setMetadata(
            MediaMetadata.Builder()
                .putString(MediaMetadata.METADATA_KEY_TITLE, title)
                .putString(MediaMetadata.METADATA_KEY_ARTIST, channel)
                .putLong(MediaMetadata.METADATA_KEY_DURATION, if (seconds > 0) (seconds * 1000).toLong() else -1)
                .apply { if (artFor == videoId) art?.let { putBitmap(MediaMetadata.METADATA_KEY_ALBUM_ART, it) } }
                .build(),
        )
        getSystemService(NotificationManager::class.java).notify(ID, notification())
    }

    private fun loadArt(videoId: String) {
        if (videoId == artFor) return
        artFor = videoId
        art = null
        if (videoId.isEmpty()) return
        thread(name = "art") {
            val bitmap = try {
                URL("https://i.ytimg.com/vi/$videoId/mqdefault.jpg").openStream().use { BitmapFactory.decodeStream(it) }
            } catch (_: Exception) { null }
            main.post { if (artFor == videoId && bitmap != null) { art = bitmap; update() } }
        }
    }

    private fun notification(): Notification {
        val meta = session.controller.metadata
        val stop = PendingIntent.getService(
            this, 1, Intent(this, RemoteService::class.java).setAction(STOP), PendingIntent.FLAG_IMMUTABLE,
        )
        return Notification.Builder(this, CHANNEL)
            .setSmallIcon(R.drawable.ic_moon)
            .setContentTitle(meta?.getString(MediaMetadata.METADATA_KEY_TITLE) ?: getString(R.string.app_name))
            .setContentText(meta?.getString(MediaMetadata.METADATA_KEY_ARTIST))
            .setLargeIcon(art)
            .setContentIntent(openApp())
            .setDeleteIntent(stop)
            .setVisibility(Notification.VISIBILITY_PUBLIC)
            .setOngoing(Remote.playing)
            .setShowWhen(false)
            .setStyle(Notification.MediaStyle().setMediaSession(session.sessionToken))
            .build()
    }

    private fun openApp() = PendingIntent.getActivity(
        this, 0, Intent(this, MainActivity::class.java), PendingIntent.FLAG_IMMUTABLE,
    )

    companion object {
        private const val CHANNEL = "controls"
        private const val ID = 1
        private const val STEP = 4
        private const val MINUTE = 60_000L
        private const val STOP = "stop"
        private const val BACK = "back10"
        private const val SKIP_AD = "skipAd"
        private const val SLEEP = "sleep"

        /** Whether the app is on screen. */
        var screenOpen = false

        /** Only call this while the app is on screen: Android blocks it otherwise. */
        fun start(context: Context) {
            context.startForegroundService(Intent(context, RemoteService::class.java))
        }
    }
}
