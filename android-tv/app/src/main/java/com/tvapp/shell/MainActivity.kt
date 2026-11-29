package com.tvapp.shell

import android.annotation.SuppressLint
import android.content.Intent
import android.graphics.Color
import android.net.Uri
import android.os.Bundle
import android.view.View
import android.view.WindowManager
import android.webkit.CookieManager
import android.webkit.JavascriptInterface
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.Toast
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import org.json.JSONObject

class MainActivity : AppCompatActivity() {

    private lateinit var webView: WebView
    private lateinit var loadingOverlay: LinearLayout
    private lateinit var errorOverlay: LinearLayout
    private lateinit var errorDetailText: TextView
    private lateinit var btnRetry: Button

    private var hasMainFrameError = false
    private var appAuthRetried = false
    private var lastBackPressMs = 0L

    private val playerLauncher = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult()
    ) { result ->
        val data = result.data
        val action = data?.getStringExtra(PlayerActivity.EXTRA_RESULT_ACTION) ?: "back"
        val positionSec = data?.getLongExtra(PlayerActivity.EXTRA_RESULT_POSITION_SEC, 0L) ?: 0L
        val durationSec = data?.getLongExtra(PlayerActivity.EXTRA_RESULT_DURATION_SEC, 0L) ?: 0L
        val errorMsg = data?.getStringExtra(PlayerActivity.EXTRA_RESULT_ERROR) ?: ""

        val payload = JSONObject().apply {
            put("type", action)
            put("positionSec", positionSec)
            put("durationSec", durationSec)
            if (errorMsg.isNotEmpty()) put("errorMessage", errorMsg)
        }
        sendEventToWeb(payload)
        webView.requestFocus()
    }

    private val webFallbackLauncher = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult()
    ) {
        val payload = JSONObject().apply { put("type", "web_closed") }
        sendEventToWeb(payload)
        webView.requestFocus()
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableImmersiveFullscreen()
        setContentView(R.layout.activity_main)

        webView = findViewById(R.id.webView)
        loadingOverlay = findViewById(R.id.loadingOverlay)
        errorOverlay = findViewById(R.id.errorOverlay)
        errorDetailText = findViewById(R.id.errorDetailText)
        btnRetry = findViewById(R.id.btnRetry)

        btnRetry.setOnClickListener {
            loadTvPage()
        }

        setupWebView()
        setupBackHandler()
        loadTvPage()
    }

    override fun onResume() {
        super.onResume()
        enableImmersiveFullscreen()
        webView.onResume()
        if (errorOverlay.visibility != View.VISIBLE) {
            webView.requestFocus()
        }
    }

    override fun onPause() {
        webView.onPause()
        super.onPause()
    }

    override fun onDestroy() {
        webView.removeJavascriptInterface("AndroidTVBridge")
        webView.destroy()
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

    @SuppressLint("SetJavaScriptEnabled")
    private fun setupWebView() {
        webView.setBackgroundColor(Color.parseColor("#070B14"))
        webView.isFocusable = true
        webView.isFocusableInTouchMode = true

        val cookieManager = CookieManager.getInstance()
        cookieManager.setAcceptCookie(true)
        cookieManager.setAcceptThirdPartyCookies(webView, true)

        webView.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            mediaPlaybackRequiresUserGesture = false
            mixedContentMode = WebSettings.MIXED_CONTENT_ALWAYS_ALLOW
            useWideViewPort = true
            loadWithOverviewMode = true
            cacheMode = WebSettings.LOAD_DEFAULT
        }

        webView.addJavascriptInterface(AndroidTVBridge(), "AndroidTVBridge")

        webView.webChromeClient = WebChromeClient()
        webView.webViewClient = object : WebViewClient() {
            override fun onPageFinished(view: WebView?, url: String?) {
                super.onPageFinished(view, url)
                CookieManager.getInstance().flush()
                val path = runCatching { Uri.parse(url ?: "").path ?: "" }.getOrDefault("")
                if (!hasMainFrameError && path.startsWith("/login") && !appAuthRetried) {
                    appAuthRetried = true
                    loadTvPage()
                    return
                }
                if (path.startsWith("/tv")) {
                    appAuthRetried = false
                }
                if (!hasMainFrameError) {
                    loadingOverlay.visibility = View.GONE
                    errorOverlay.visibility = View.GONE
                    webView.requestFocus()
                }
            }

            override fun onReceivedError(
                view: WebView?,
                request: WebResourceRequest?,
                error: WebResourceError?
            ) {
                super.onReceivedError(view, request, error)
                if (request?.isForMainFrame == true) {
                    hasMainFrameError = true
                    loadingOverlay.visibility = View.GONE
                    errorOverlay.visibility = View.VISIBLE
                    errorDetailText.text =
                        "請確認電視已連上 Wi-Fi 或網路，然後再試一次。（${error?.description ?: "連線失敗"}）"
                    btnRetry.requestFocus()
                }
            }
        }
    }

    private fun loadTvPage() {
        hasMainFrameError = false
        errorOverlay.visibility = View.GONE
        loadingOverlay.visibility = View.VISIBLE
        webView.loadUrl(
            AppConfig.APP_ENTRY_URL,
            mapOf(AppConfig.APP_KEY_HEADER to AppConfig.APP_CLIENT_KEY)
        )
    }

    private fun setupBackHandler() {
        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                if (errorOverlay.visibility == View.VISIBLE || loadingOverlay.visibility == View.VISIBLE) {
                    handleExitConfirm()
                    return
                }
                webView.evaluateJavascript(
                    "(function(){ return window.onAndroidTVBack ? window.onAndroidTVBack() : 'at_home'; })();"
                ) { result ->
                    val cleaned = result?.trim('"') ?: "at_home"
                    if (cleaned == "at_home") {
                        handleExitConfirm()
                    }
                }
            }
        })
    }

    private fun handleExitConfirm() {
        val now = System.currentTimeMillis()
        if (now - lastBackPressMs < 2500L) {
            finish()
        } else {
            lastBackPressMs = now
            Toast.makeText(this, "再按一次返回鍵退出 TVAPP", Toast.LENGTH_SHORT).show()
        }
    }

    private fun sendEventToWeb(payload: JSONObject) {
        val json = payload.toString()
        webView.post {
            webView.evaluateJavascript(
                "window.onAndroidTVEvent && window.onAndroidTVEvent($json);",
                null
            )
        }
    }

    inner class AndroidTVBridge {
        @JavascriptInterface
        fun playStream(payloadJson: String) {
            runOnUiThread {
                try {
                    val obj = JSONObject(payloadJson)
                    val intent = Intent(this@MainActivity, PlayerActivity::class.java).apply {
                        putExtra(PlayerActivity.EXTRA_URL, obj.optString("url", ""))
                        putExtra(PlayerActivity.EXTRA_PROXY_URL, obj.optString("proxyUrl", ""))
                        putExtra(PlayerActivity.EXTRA_TITLE, obj.optString("title", ""))
                        putExtra(PlayerActivity.EXTRA_EPISODE_LABEL, obj.optString("episodeLabel", ""))
                        putExtra(PlayerActivity.EXTRA_ROUTE_NAME, obj.optString("routeName", ""))
                        putExtra(PlayerActivity.EXTRA_RESUME_SEC, obj.optLong("resumePositionSec", 0L))
                        putExtra(PlayerActivity.EXTRA_HAS_PREV, obj.optBoolean("hasPrev", false))
                        putExtra(PlayerActivity.EXTRA_HAS_NEXT, obj.optBoolean("hasNext", false))
                        putExtra(PlayerActivity.EXTRA_NEXT_LABEL, obj.optString("nextEpisodeLabel", ""))
                    }
                    playerLauncher.launch(intent)
                } catch (e: Exception) {
                    Toast.makeText(
                        this@MainActivity,
                        "無法啟動原生播放器：${e.message}",
                        Toast.LENGTH_SHORT
                    ).show()
                }
            }
        }

        @JavascriptInterface
        fun openWebFallback(playUrl: String, title: String) {
            runOnUiThread {
                val intent = Intent(this@MainActivity, WebFallbackActivity::class.java).apply {
                    putExtra(WebFallbackActivity.EXTRA_URL, playUrl)
                    putExtra(WebFallbackActivity.EXTRA_TITLE, title)
                }
                webFallbackLauncher.launch(intent)
            }
        }

        @JavascriptInterface
        fun exitApp() {
            runOnUiThread { finish() }
        }
    }
}
