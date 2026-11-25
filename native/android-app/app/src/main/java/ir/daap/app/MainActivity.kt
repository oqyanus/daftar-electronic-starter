package ir.daap.app

import android.annotation.SuppressLint
import android.app.Activity
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.view.Gravity
import android.view.ViewGroup
import android.webkit.CookieManager
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.LinearLayout
import android.widget.TextView
import androidx.webkit.WebMessageCompat
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature

class MainActivity : Activity() {
    private lateinit var webView: WebView
    private var inkBridge: DaapInkJavascriptBridge? = null
    private var startUri: Uri? = null

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        // Android 12+ shows the system splash using DaapSplashTheme; restore the normal app theme before creating views.
        setTheme(R.style.AppTheme)

        val configuredUri = validateStartUrl(BuildConfig.DAAP_START_URL)
        if (configuredUri == null) {
            showNotice(
                "اتصال وب داپ هنوز تنظیم نشده است",
                "برای ساخت نسخه قابل اجرا، نشانی HTTPS سایت منتشرشده داپ را هنگام Build با پارامتر daapStartUrl تعیین کنید.\n\n" +
                    "مقدار فعلی: ${BuildConfig.DAAP_START_URL}"
            )
            return
        }
        startUri = configuredUri

        if (!WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) {
            showNotice(
                "به‌روزرسانی WebView لازم است",
                "نسخه Android System WebView این دستگاه از پل امن پیام‌رسانی موردنیاز تشخیص دست‌خط پشتیبانی نمی‌کند. WebView سیستم را به‌روزرسانی و دوباره برنامه را اجرا کنید."
            )
            return
        }

        WebView.setWebContentsDebuggingEnabled(BuildConfig.DEBUG)
        webView = WebView(this)
        webView.layoutParams = ViewGroup.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.MATCH_PARENT
        )
        webView.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            allowFileAccess = false
            allowContentAccess = false
            javaScriptCanOpenWindowsAutomatically = false
            setSupportMultipleWindows(false)
            mixedContentMode = android.webkit.WebSettings.MIXED_CONTENT_NEVER_ALLOW
        }
        CookieManager.getInstance().setAcceptCookie(true)
        CookieManager.getInstance().setAcceptThirdPartyCookies(webView, false)

        val trustedOriginRule = toOriginRule(configuredUri)
        inkBridge = DaapInkJavascriptBridge(this, webView, configuredUri)

        // WebMessageListener injects the DAAPNativeInk object only into this
        // exact HTTPS origin. Unlike addJavascriptInterface, the callback also
        // identifies the source origin and whether the sender is the main frame.
        WebViewCompat.addWebMessageListener(
            webView,
            "DAAPNativeInk",
            setOf(trustedOriginRule),
            object : WebViewCompat.WebMessageListener {
                override fun onPostMessage(
                    view: WebView,
                    message: WebMessageCompat,
                    sourceOrigin: Uri,
                    isMainFrame: Boolean,
                    replyProxy: androidx.webkit.JavaScriptReplyProxy
                ) {
                    val payload = message.data ?: return
                    inkBridge?.postMessage(payload, sourceOrigin, isMainFrame)
                }
            }
        )

        webView.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(
                view: WebView,
                request: WebResourceRequest
            ): Boolean {
                val requestedUri = request.url
                if (isSameOrigin(requestedUri, configuredUri)) return false

                // External HTTPS links are opened outside the privileged WebView.
                if (requestedUri.scheme.equals("https", ignoreCase = true)) {
                    runCatching {
                        startActivity(Intent(Intent.ACTION_VIEW, requestedUri))
                    }
                }
                return true
            }
        }

        setContentView(webView)
        webView.loadUrl(configuredUri.toString())
    }

    override fun onBackPressed() {
        if (::webView.isInitialized && webView.canGoBack()) {
            webView.goBack()
        } else {
            super.onBackPressed()
        }
    }

    override fun onDestroy() {
        inkBridge?.close()
        if (::webView.isInitialized) {
            webView.stopLoading()
            webView.webViewClient = WebViewClient()
            webView.removeAllViews()
            webView.destroy()
        }
        super.onDestroy()
    }

    private fun validateStartUrl(raw: String): Uri? {
        val uri = runCatching { Uri.parse(raw) }.getOrNull() ?: return null
        val host = uri.host?.lowercase() ?: return null
        if (!uri.scheme.equals("https", ignoreCase = true)) return null
        if (host.endsWith(".invalid") || host == "invalid") return null
        if (uri.userInfo != null) return null
        return uri
    }

    private fun toOriginRule(uri: Uri): String {
        val port = if (uri.port == -1) "" else ":${uri.port}"
        return "${uri.scheme}://${uri.host}$port"
    }

    private fun isSameOrigin(first: Uri, second: Uri): Boolean {
        fun normalizedPort(uri: Uri): Int = when {
            uri.port != -1 -> uri.port
            uri.scheme.equals("https", ignoreCase = true) -> 443
            uri.scheme.equals("http", ignoreCase = true) -> 80
            else -> -1
        }
        return first.scheme.equals(second.scheme, ignoreCase = true)
            && first.host.equals(second.host, ignoreCase = true)
            && normalizedPort(first) == normalizedPort(second)
    }

    private fun showNotice(title: String, body: String) {
        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            setPadding(28, 32, 28, 32)
            setBackgroundColor(android.graphics.Color.rgb(6, 21, 47))
        }
        val heading = TextView(this).apply {
            text = title
            textSize = 22f
            gravity = Gravity.CENTER
            setTextColor(android.graphics.Color.rgb(242, 213, 142))
        }
        val message = TextView(this).apply {
            text = body
            textSize = 15f
            gravity = Gravity.CENTER
            setTextColor(android.graphics.Color.rgb(221, 235, 250))
            setPadding(0, 22, 0, 0)
        }
        root.addView(heading, LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.WRAP_CONTENT
        ))
        root.addView(message, LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.WRAP_CONTENT
        ))
        setContentView(root)
    }
}
