package com.webapp.myapp

import android.annotation.SuppressLint
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.view.View
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.activity.OnBackPressedCallback
import androidx.appcompat.app.AppCompatActivity
import androidx.swiperefreshlayout.widget.SwipeRefreshLayout

class MainActivity : AppCompatActivity() {

    private lateinit var webView: WebView
    private lateinit var refresh: SwipeRefreshLayout

    private val startUrl = "https://example.com"
    private val keepLinksInApp = true
    // Set to true for normal websites that should refresh when pulled down.
    // Keep false for games and anything that uses touch/drag.
    private val pullToRefresh = false
    private var showingError = false

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        webView = WebView(this)
        webView.overScrollMode = View.OVER_SCROLL_NEVER
        refresh = SwipeRefreshLayout(this).apply { addView(webView) }
        refresh.isEnabled = pullToRefresh
        setContentView(refresh)

        webView.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            loadWithOverviewMode = true
            useWideViewPort = true
        }
        webView.webChromeClient = WebChromeClient()
        webView.setDownloadListener { url, _, _, _, _ ->
            startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)))
        }

        val siteHost = Uri.parse(startUrl).host ?: ""

        webView.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                val uri = request.url
                val scheme = uri.scheme ?: ""
                if (scheme != "http" && scheme != "https") {
                    // tel:, mailto:, intent: and similar go to other apps
                    try { startActivity(Intent(Intent.ACTION_VIEW, uri)) } catch (e: Exception) { }
                    return true
                }
                val host = uri.host ?: ""
                val sameSite = host == siteHost || host.endsWith("." + siteHost)
                if (sameSite || keepLinksInApp) return false
                startActivity(Intent(Intent.ACTION_VIEW, uri))
                return true
            }

            override fun onPageFinished(view: WebView, url: String) {
                refresh.isRefreshing = false
                // Keep pull-down available on the error page so people can retry
                refresh.isEnabled = pullToRefresh || showingError
            }

            override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
                if (request.isForMainFrame) {
                    showingError = true
                    refresh.isEnabled = true
                    refresh.isRefreshing = false
                    val html = "<html><body style='font-family:sans-serif;text-align:center;padding:48px 24px'>" +
                        "<h2>No connection</h2><p>Check your internet, then pull down to try again.</p></body></html>"
                    view.loadDataWithBaseURL(null, html, "text/html", "UTF-8", startUrl)
                }
            }
        }

        refresh.setOnRefreshListener {
            if (showingError) {
                showingError = false
                webView.loadUrl(startUrl)
            } else {
                webView.reload()
            }
        }
        refresh.setOnChildScrollUpCallback { _, _ -> webView.scrollY > 0 }

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                if (webView.canGoBack()) {
                    webView.goBack()
                } else {
                    isEnabled = false
                    onBackPressedDispatcher.onBackPressed()
                }
            }
        })

        if (savedInstanceState == null) webView.loadUrl(startUrl) else webView.restoreState(savedInstanceState)
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        webView.saveState(outState)
    }
}
