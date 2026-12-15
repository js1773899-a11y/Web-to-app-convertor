'use strict';
const fs = require('fs');
const path = require('path');

const xmlEsc = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/'/g, () => "\\'").replace(/"/g, () => '\\"');
const ktEsc = s => s.replace(/\\/g, () => '\\\\').replace(/"/g, () => '\\"').replace(/\$/g, () => '\\$');

function lum(hex) {
  const n = parseInt(hex.slice(1), 16);
  const r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
  return (0.299 * r + 0.587 * g + 0.114 * b) / 255;
}

/**
 * Writes a complete Android Studio / Gradle project into `dir`.
 * cfg:   { url, http, name, pkg, color, orient, keep, slug }
 * icons: { mdpi, hdpi, xhdpi, xxhdpi, xxxhdpi } -> Buffer (PNG)
 */
function generateProject(dir, cfg, icons) {
  const w = (rel, content) => {
    const p = path.join(dir, rel);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, content);
  };
  const light = lum(cfg.color) > 0.6;
  const orient = { auto: 'unspecified', portrait: 'portrait', landscape: 'landscape' }[cfg.orient];

  w('settings.gradle.kts',
`pluginManagement {
    repositories {
        google()
        mavenCentral()
        gradlePluginPortal()
    }
}
dependencyResolutionManagement {
    repositoriesMode.set(RepositoriesMode.FAIL_ON_PROJECT_REPOS)
    repositories {
        google()
        mavenCentral()
    }
}
rootProject.name = "${cfg.slug}"
include(":app")
`);

  w('build.gradle.kts',
`plugins {
    id("com.android.application") version "8.5.2" apply false
    id("org.jetbrains.kotlin.android") version "1.9.24" apply false
}
`);

  w('gradle.properties',
`org.gradle.jvmargs=-Xmx1536m -Dfile.encoding=UTF-8
android.useAndroidX=true
android.nonTransitiveRClass=true
kotlin.code.style=official
`);

  w('app/build.gradle.kts',
`plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

android {
    namespace = "${cfg.pkg}"
    compileSdk = 34

    defaultConfig {
        applicationId = "${cfg.pkg}"
        minSdk = 24
        targetSdk = 34
        versionCode = 1
        versionName = "1.0"
    }
    buildTypes {
        release {
            isMinifyEnabled = false
        }
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions {
        jvmTarget = "17"
    }
}

dependencies {
    implementation("androidx.core:core-ktx:1.13.1")
    implementation("androidx.appcompat:appcompat:1.7.0")
    implementation("androidx.swiperefreshlayout:swiperefreshlayout:1.1.0")
}
`);

  w('app/src/main/AndroidManifest.xml',
`<?xml version="1.0" encoding="utf-8"?>
<manifest xmlns:android="http://schemas.android.com/apk/res/android">

    <uses-permission android:name="android.permission.INTERNET" />
    <uses-permission android:name="android.permission.ACCESS_NETWORK_STATE" />

    <application
        android:allowBackup="true"
        android:icon="@mipmap/ic_launcher"
        android:roundIcon="@mipmap/ic_launcher"
        android:label="@string/app_name"
        android:supportsRtl="true"
        android:usesCleartextTraffic="${cfg.http}"
        android:theme="@style/Theme.App">

        <activity
            android:name=".MainActivity"
            android:exported="true"
            android:screenOrientation="${orient}"
            android:configChanges="orientation|screenSize|keyboardHidden|smallestScreenSize|screenLayout">
            <intent-filter>
                <action android:name="android.intent.action.MAIN" />
                <category android:name="android.intent.category.LAUNCHER" />
            </intent-filter>
        </activity>
    </application>
</manifest>
`);

  w('app/src/main/java/' + cfg.pkg.replace(/\./g, '/') + '/MainActivity.kt',
`package ${cfg.pkg}

import android.annotation.SuppressLint
import android.content.Intent
import android.net.Uri
import android.os.Bundle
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

    private val startUrl = "${ktEsc(cfg.url)}"
    private val keepLinksInApp = ${cfg.keep}
    private var showingError = false

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        webView = WebView(this)
        refresh = SwipeRefreshLayout(this).apply { addView(webView) }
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
            }

            override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
                if (request.isForMainFrame) {
                    showingError = true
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
`);

  w('app/src/main/res/values/strings.xml',
`<resources>
    <string name="app_name">${xmlEsc(cfg.name)}</string>
</resources>
`);

  w('app/src/main/res/values/colors.xml',
`<resources>
    <color name="theme">${cfg.color.toUpperCase()}</color>
</resources>
`);

  w('app/src/main/res/values/themes.xml',
`<resources>
    <style name="Theme.App" parent="Theme.AppCompat.Light.NoActionBar">
        <item name="colorPrimary">@color/theme</item>
        <item name="colorPrimaryDark">@color/theme</item>
        <item name="android:statusBarColor">@color/theme</item>
        <item name="android:windowLightStatusBar">${light}</item>
        <item name="android:windowBackground">@android:color/white</item>
    </style>
</resources>
`);

  for (const density of ['mdpi', 'hdpi', 'xhdpi', 'xxhdpi', 'xxxhdpi']) {
    w('app/src/main/res/mipmap-' + density + '/ic_launcher.png', icons[density]);
  }
}

module.exports = { generateProject };
