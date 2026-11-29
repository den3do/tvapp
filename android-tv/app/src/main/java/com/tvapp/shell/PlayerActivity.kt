package com.tvapp.shell

import android.app.Activity
import android.content.Intent
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.view.KeyEvent
import android.view.View
import android.view.WindowManager
import android.widget.Button
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.RelativeLayout
import android.widget.TextView
import android.widget.Toast
import androidx.activity.OnBackPressedCallback
import androidx.annotation.OptIn
import androidx.appcompat.app.AppCompatActivity
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import androidx.media3.common.MediaItem
import androidx.media3.common.MimeTypes
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.common.util.UnstableApi
import androidx.media3.datasource.DefaultHttpDataSource
import androidx.media3.datasource.ResolvingDataSource
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory
import androidx.media3.ui.PlayerView
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

class PlayerActivity : AppCompatActivity() {

    companion object {
        const val EXTRA_URL = "extra_url"
        const val EXTRA_PROXY_URL = "extra_proxy_url"
        const val EXTRA_TITLE = "extra_title"
        const val EXTRA_EPISODE_LABEL = "extra_episode_label"
        const val EXTRA_ROUTE_NAME = "extra_route_name"
        const val EXTRA_RESUME_SEC = "extra_resume_sec"
        const val EXTRA_HAS_PREV = "extra_has_prev"
        const val EXTRA_HAS_NEXT = "extra_has_next"
        const val EXTRA_NEXT_LABEL = "extra_next_label"

        const val EXTRA_RESULT_ACTION = "result_action"
        const val EXTRA_RESULT_POSITION_SEC = "result_position_sec"
        const val EXTRA_RESULT_DURATION_SEC = "result_duration_sec"
        const val EXTRA_RESULT_ERROR = "result_error"

        private const val SEEK_STEP_MS = 15_000L
        private const val OSD_AUTO_HIDE_MS = 3_500L
    }

    private lateinit var playerView: PlayerView
    private lateinit var loadingGroup: LinearLayout
    private lateinit var loadingText: TextView
    private lateinit var seekBadge: TextView
    private lateinit var nextOverlay: LinearLayout
    private lateinit var nextCountdownText: TextView
    private lateinit var btnNextNow: Button
    private lateinit var btnNextCancel: Button
    private lateinit var osdContainer: RelativeLayout
    private lateinit var osdTitle: TextView
    private lateinit var osdSubtitle: TextView
    private lateinit var osdClock: TextView
    private lateinit var osdCurrTime: TextView
    private lateinit var osdDurTime: TextView
    private lateinit var osdProgressBar: ProgressBar
    private lateinit var btnPlayPause: Button
    private lateinit var btnPrevEp: Button
    private lateinit var btnNextEp: Button
    private lateinit var btnSwitchRoute: Button
    private lateinit var btnWebMode: Button
    private lateinit var btnBackDetail: Button

    private var player: ExoPlayer? = null
    private val handler = Handler(Looper.getMainLooper())
    private val clockFormat = SimpleDateFormat("HH:mm", Locale.getDefault())

    private var streamUrl = ""
    private var proxyUrl = ""
    private var currentUrl = ""
    private var proxyRetried = false
    private var resumeApplied = false
    private var resumePositionSec = 0L
    private var hasPrev = false
    private var hasNext = false
    private var nextLabel = ""
    private var finishedReported = false

    private var countdownSec = 5

    private val hideOsdRunnable = Runnable { hideOsd() }
    private val hideSeekBadgeRunnable = Runnable { seekBadge.visibility = View.GONE }
    private val updateProgressRunnable = object : Runnable {
        override fun run() {
            updateOsdUi()
            if (osdContainer.visibility == View.VISIBLE) {
                handler.postDelayed(this, 1000L)
            }
        }
    }
    private val nextCountdownRunnable = object : Runnable {
        override fun run() {
            countdownSec -= 1
            if (countdownSec <= 0) {
                finishWithAction("next")
            } else {
                val targetName = if (nextLabel.isNotBlank()) nextLabel else "下一集"
                nextCountdownText.text = "$countdownSec 秒後自動播放 $targetName"
                handler.postDelayed(this, 1000L)
            }
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableImmersiveFullscreen()
        setContentView(R.layout.activity_player)

        bindViews()
        readExtras()
        bindButtons()
        setupBackHandler()
        initPlayer()
    }

    override fun onResume() {
        super.onResume()
        enableImmersiveFullscreen()
    }

    override fun onStop() {
        super.onStop()
        player?.pause()
    }

    override fun onDestroy() {
        handler.removeCallbacksAndMessages(null)
        playerView.player = null
        player?.release()
        player = null
        super.onDestroy()
    }

    private fun enableImmersiveFullscreen() {
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        WindowCompat.setDecorFitsSystemWindows(window, false)
        val controller = WindowInsetsControllerCompat(window, window.decorView)
        controller.hide(WindowInsetsCompat.Type.systemBars())
        controller.systemBarsBehavior =
            WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
    }

    private fun bindViews() {
        playerView = findViewById(R.id.playerView)
        loadingGroup = findViewById(R.id.loadingGroup)
        loadingText = findViewById(R.id.loadingText)
        seekBadge = findViewById(R.id.seekBadge)
        nextOverlay = findViewById(R.id.nextOverlay)
        nextCountdownText = findViewById(R.id.nextCountdownText)
        btnNextNow = findViewById(R.id.btnNextNow)
        btnNextCancel = findViewById(R.id.btnNextCancel)
        osdContainer = findViewById(R.id.osdContainer)
        osdTitle = findViewById(R.id.osdTitle)
        osdSubtitle = findViewById(R.id.osdSubtitle)
        osdClock = findViewById(R.id.osdClock)
        osdCurrTime = findViewById(R.id.osdCurrTime)
        osdDurTime = findViewById(R.id.osdDurTime)
        osdProgressBar = findViewById(R.id.osdProgressBar)
        btnPlayPause = findViewById(R.id.btnPlayPause)
        btnPrevEp = findViewById(R.id.btnPrevEp)
        btnNextEp = findViewById(R.id.btnNextEp)
        btnSwitchRoute = findViewById(R.id.btnSwitchRoute)
        btnWebMode = findViewById(R.id.btnWebMode)
        btnBackDetail = findViewById(R.id.btnBackDetail)
    }

    private fun readExtras() {
        streamUrl = intent.getStringExtra(EXTRA_URL) ?: ""
        proxyUrl = intent.getStringExtra(EXTRA_PROXY_URL) ?: ""
        val title = intent.getStringExtra(EXTRA_TITLE) ?: ""
        val epLabel = intent.getStringExtra(EXTRA_EPISODE_LABEL) ?: ""
        val routeName = intent.getStringExtra(EXTRA_ROUTE_NAME) ?: ""
        resumePositionSec = intent.getLongExtra(EXTRA_RESUME_SEC, 0L)
        hasPrev = intent.getBooleanExtra(EXTRA_HAS_PREV, false)
        hasNext = intent.getBooleanExtra(EXTRA_HAS_NEXT, false)
        nextLabel = intent.getStringExtra(EXTRA_NEXT_LABEL) ?: ""

        osdTitle.text = title
        osdSubtitle.text = listOf(epLabel, routeName).filter { it.isNotBlank() }.joinToString(" · ")
        loadingText.text = "正在載入 $epLabel..."

        btnPrevEp.isEnabled = hasPrev
        btnPrevEp.alpha = if (hasPrev) 1f else 0.45f
        btnNextEp.isEnabled = hasNext
        btnNextEp.alpha = if (hasNext) 1f else 0.45f
    }

    private fun bindButtons() {
        btnPlayPause.setOnClickListener {
            val p = player ?: return@setOnClickListener
            if (p.isPlaying) p.pause() else p.play()
            showOsd(focusPlayPause = false)
        }
        btnPrevEp.setOnClickListener {
            if (hasPrev) finishWithAction("prev")
        }
        btnNextEp.setOnClickListener {
            if (hasNext) finishWithAction("next")
        }
        btnSwitchRoute.setOnClickListener {
            finishWithAction("switch_route")
        }
        btnWebMode.setOnClickListener {
            finishWithAction("web_mode")
        }
        btnBackDetail.setOnClickListener {
            finishWithAction("back")
        }
        btnNextNow.setOnClickListener {
            handler.removeCallbacks(nextCountdownRunnable)
            finishWithAction("next")
        }
        btnNextCancel.setOnClickListener {
            cancelNextCountdown()
            showOsd(focusPlayPause = true)
        }
    }

    private fun setupBackHandler() {
        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                when {
                    nextOverlay.visibility == View.VISIBLE -> {
                        cancelNextCountdown()
                        showOsd(focusPlayPause = true)
                    }
                    osdContainer.visibility == View.VISIBLE -> hideOsd()
                    else -> finishWithAction("back")
                }
            }
        })
    }

    @OptIn(UnstableApi::class)
    private fun initPlayer() {
        if (streamUrl.isBlank()) {
            finishWithAction("error", "串流網址為空")
            return
        }

        val httpFactory = DefaultHttpDataSource.Factory()
            .setAllowCrossProtocolRedirects(true)
            .setConnectTimeoutMs(15_000)
            .setReadTimeoutMs(20_000)
            .setUserAgent(
                "Mozilla/5.0 (Linux; Android TV) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36"
            )

        val resolvingFactory = ResolvingDataSource.Factory(httpFactory) { dataSpec ->
            val host = dataSpec.uri.host
            if (host != null && host.equals(AppConfig.TV_HOST, ignoreCase = true)) {
                dataSpec.withAdditionalHeaders(mapOf(AppConfig.APP_KEY_HEADER to AppConfig.APP_CLIENT_KEY))
            } else {
                dataSpec
            }
        }

        val mediaSourceFactory = DefaultMediaSourceFactory(this)
            .setDataSourceFactory(resolvingFactory)

        val exo = ExoPlayer.Builder(this)
            .setMediaSourceFactory(mediaSourceFactory)
            .build()

        player = exo
        playerView.player = exo

        exo.addListener(object : Player.Listener {
            override fun onPlaybackStateChanged(playbackState: Int) {
                when (playbackState) {
                    Player.STATE_BUFFERING -> {
                        loadingGroup.visibility = View.VISIBLE
                    }
                    Player.STATE_READY -> {
                        loadingGroup.visibility = View.GONE
                        if (!resumeApplied && resumePositionSec > 0L) {
                            resumeApplied = true
                            val targetMs = resumePositionSec * 1000L
                            exo.seekTo(targetMs)
                            Toast.makeText(
                                this@PlayerActivity,
                                "已從 ${formatTime(targetMs)} 繼續播放",
                                Toast.LENGTH_SHORT
                            ).show()
                        }
                        updateOsdUi()
                    }
                    Player.STATE_ENDED -> {
                        loadingGroup.visibility = View.GONE
                        onPlaybackEnded()
                    }
                    Player.STATE_IDLE -> Unit
                }
            }

            override fun onIsPlayingChanged(isPlaying: Boolean) {
                updateOsdUi()
                if (osdContainer.visibility == View.VISIBLE) {
                    if (isPlaying) scheduleOsdHide() else handler.removeCallbacks(hideOsdRunnable)
                }
            }

            override fun onPlayerError(error: PlaybackException) {
                if (!proxyRetried && proxyUrl.isNotBlank() && currentUrl != proxyUrl) {
                    proxyRetried = true
                    Toast.makeText(
                        this@PlayerActivity,
                        "直連較慢，自動切換代理串流...",
                        Toast.LENGTH_SHORT
                    ).show()
                    loadStream(proxyUrl)
                } else {
                    finishWithAction(
                        "error",
                        error.localizedMessage ?: "播放器發生錯誤 (${error.errorCodeName})"
                    )
                }
            }
        })

        loadStream(streamUrl)
    }

    private fun loadStream(url: String) {
        currentUrl = url
        loadingGroup.visibility = View.VISIBLE
        val isMp4 = Regex("\\.mp4(\\?.*)?$", RegexOption.IGNORE_CASE).containsMatchIn(streamUrl)
        val itemBuilder = MediaItem.Builder().setUri(url)
        if (!isMp4) {
            itemBuilder.setMimeType(MimeTypes.APPLICATION_M3U8)
        }
        val exo = player ?: return
        exo.setMediaItem(itemBuilder.build())
        exo.prepare()
        exo.playWhenReady = true
    }

    private fun onPlaybackEnded() {
        if (!hasNext) {
            Toast.makeText(this, "已播放至最後一集", Toast.LENGTH_SHORT).show()
            showOsd(focusPlayPause = true)
            return
        }
        hideOsd()
        countdownSec = 5
        val targetName = if (nextLabel.isNotBlank()) nextLabel else "下一集"
        nextCountdownText.text = "$countdownSec 秒後自動播放 $targetName"
        nextOverlay.visibility = View.VISIBLE
        btnNextNow.requestFocus()
        handler.removeCallbacks(nextCountdownRunnable)
        handler.postDelayed(nextCountdownRunnable, 1000L)
    }

    private fun cancelNextCountdown() {
        handler.removeCallbacks(nextCountdownRunnable)
        nextOverlay.visibility = View.GONE
    }

    private fun showOsd(focusPlayPause: Boolean) {
        osdContainer.visibility = View.VISIBLE
        updateOsdUi()
        if (focusPlayPause) {
            btnPlayPause.requestFocus()
        }
        handler.removeCallbacks(updateProgressRunnable)
        handler.post(updateProgressRunnable)
        scheduleOsdHide()
    }

    private fun hideOsd() {
        handler.removeCallbacks(hideOsdRunnable)
        handler.removeCallbacks(updateProgressRunnable)
        osdContainer.visibility = View.GONE
    }

    private fun scheduleOsdHide() {
        handler.removeCallbacks(hideOsdRunnable)
        if (player?.isPlaying == true) {
            handler.postDelayed(hideOsdRunnable, OSD_AUTO_HIDE_MS)
        }
    }

    private fun updateOsdUi() {
        osdClock.text = clockFormat.format(Date())
        val p = player ?: return
        val cur = p.currentPosition.coerceAtLeast(0L)
        val dur = p.duration.takeIf { it > 0L } ?: 0L
        osdCurrTime.text = formatTime(cur)
        osdDurTime.text = formatTime(dur)
        osdProgressBar.progress = if (dur > 0L) ((cur * 1000L) / dur).toInt().coerceIn(0, 1000) else 0
        btnPlayPause.text = if (p.isPlaying) "暫停" else "繼續播放"
    }

    private fun seekBy(deltaMs: Long) {
        val p = player ?: return
        val dur = p.duration.takeIf { it > 0L } ?: Long.MAX_VALUE
        val target = (p.currentPosition + deltaMs).coerceIn(0L, dur)
        p.seekTo(target)
        val sign = if (deltaMs > 0) "+" else "-"
        val secLabel = kotlin.math.abs(deltaMs / 1000L)
        seekBadge.text = "${sign}${secLabel}秒 · ${formatTime(target)}"
        seekBadge.visibility = View.VISIBLE
        handler.removeCallbacks(hideSeekBadgeRunnable)
        handler.postDelayed(hideSeekBadgeRunnable, 1100L)
        updateOsdUi()
    }

    override fun dispatchKeyEvent(event: KeyEvent): Boolean {
        if (event.action != KeyEvent.ACTION_DOWN) {
            return super.dispatchKeyEvent(event)
        }

        val keyCode = event.keyCode

        if (nextOverlay.visibility == View.VISIBLE) {
            if (keyCode == KeyEvent.KEYCODE_BACK || keyCode == KeyEvent.KEYCODE_ESCAPE) {
                cancelNextCountdown()
                showOsd(focusPlayPause = true)
                return true
            }
            return super.dispatchKeyEvent(event)
        }

        if (osdContainer.visibility == View.VISIBLE) {
            if (keyCode == KeyEvent.KEYCODE_DPAD_DOWN ||
                keyCode == KeyEvent.KEYCODE_BACK ||
                keyCode == KeyEvent.KEYCODE_ESCAPE
            ) {
                hideOsd()
                return true
            }
            scheduleOsdHide()
            return super.dispatchKeyEvent(event)
        }

        // OSD is hidden: direct remote controls
        when (keyCode) {
            KeyEvent.KEYCODE_DPAD_CENTER,
            KeyEvent.KEYCODE_ENTER,
            KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE -> {
                val p = player
                if (p != null) {
                    if (p.isPlaying) p.pause() else p.play()
                    showOsd(focusPlayPause = false)
                }
                return true
            }
            KeyEvent.KEYCODE_DPAD_LEFT,
            KeyEvent.KEYCODE_MEDIA_REWIND -> {
                seekBy(-SEEK_STEP_MS)
                return true
            }
            KeyEvent.KEYCODE_DPAD_RIGHT,
            KeyEvent.KEYCODE_MEDIA_FAST_FORWARD -> {
                seekBy(SEEK_STEP_MS)
                return true
            }
            KeyEvent.KEYCODE_DPAD_UP,
            KeyEvent.KEYCODE_DPAD_DOWN,
            KeyEvent.KEYCODE_MENU -> {
                showOsd(focusPlayPause = true)
                return true
            }
        }

        return super.dispatchKeyEvent(event)
    }

    private fun finishWithAction(action: String, errorMsg: String = "") {
        if (finishedReported) return
        finishedReported = true
        handler.removeCallbacksAndMessages(null)
        val p = player
        val posSec = ((p?.currentPosition ?: 0L).coerceAtLeast(0L)) / 1000L
        val durSec = ((p?.duration?.takeIf { it > 0L } ?: 0L)) / 1000L

        val data = Intent().apply {
            putExtra(EXTRA_RESULT_ACTION, action)
            putExtra(EXTRA_RESULT_POSITION_SEC, posSec)
            putExtra(EXTRA_RESULT_DURATION_SEC, durSec)
            if (errorMsg.isNotEmpty()) putExtra(EXTRA_RESULT_ERROR, errorMsg)
        }
        setResult(Activity.RESULT_OK, data)
        finish()
    }

    private fun formatTime(ms: Long): String {
        val totalSec = (ms / 1000L).coerceAtLeast(0L)
        val h = totalSec / 3600L
        val m = (totalSec % 3600L) / 60L
        val s = totalSec % 60L
        return if (h > 0L) {
            String.format(Locale.US, "%d:%02d:%02d", h, m, s)
        } else {
            String.format(Locale.US, "%02d:%02d", m, s)
        }
    }
}
