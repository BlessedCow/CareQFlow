package com.blessedcow.careqflow

import android.Manifest
import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.Intent
import android.content.pm.ApplicationInfo
import android.content.pm.PackageManager
import android.net.Uri
import android.net.http.SslError
import android.os.Build
import android.os.Bundle
import android.view.View
import android.webkit.ClientCertRequest
import android.webkit.CookieManager
import android.webkit.HttpAuthHandler
import android.webkit.PermissionRequest
import android.webkit.RenderProcessGoneDetail
import android.webkit.SafeBrowsingResponse
import android.webkit.SslErrorHandler
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.FrameLayout
import android.widget.TextView
import android.widget.Toast
import androidx.activity.OnBackPressedCallback
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.annotation.ChecksSdkIntAtLeast
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import com.blessedcow.careqflow.config.BrowserSessionState
import com.blessedcow.careqflow.config.PdfDocumentSelection
import com.blessedcow.careqflow.config.PdfSelectionPolicy
import com.blessedcow.careqflow.config.ServerConfig
import com.blessedcow.careqflow.config.WebViewRequestPolicy
import com.google.android.material.appbar.MaterialToolbar
import java.io.ByteArrayInputStream
import java.net.HttpURLConnection

// Keep WebView ownership, activity lifecycle and asynchronous session transitions together.
@Suppress("TooManyFunctions")
class MainActivity : SecureActivity() {
    private lateinit var webView: WebView
    private lateinit var errorView: View
    private lateinit var errorMessage: TextView

    private lateinit var sessionState: BrowserSessionState
    private var configuredServerUrl: String? = null
    private var pendingServerUrl: String? = null
    private var loadGeneration = 0

    private data class PendingPdfSelection(
        val view: WebView,
        val serverUrl: String,
        val generation: Int,
        val callback: ValueCallback<Array<Uri>>,
    )

    private var pendingPdfSelection: PendingPdfSelection? = null
    private var pdfPickerInFlight = false
    private val localNetworkPermissionRequest =
        registerForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
            if (granted) {
                loadConfiguredServer()
            } else {
                showConnectionError(
                    getString(R.string.local_network_permission_denied),
                    offerLocalNetworkAccess = true,
                )
            }
        }
    private val pdfPicker =
        registerForActivityResult(
            ActivityResultContracts.StartActivityForResult(),
        ) { result ->
            val selection = pendingPdfSelection
            if (selection == null || result.resultCode != Activity.RESULT_OK) {
                pdfPickerInFlight = false
                cancelPdfSelection()
            } else {
                // A document provider may perform I/O when resolving metadata.
                Thread {
                    val uri = PdfDocumentSelection.validatedUri(applicationContext, result.data)
                    runOnUiThread {
                        pdfPickerInFlight = false
                        if (pendingPdfSelection === selection) {
                            pendingPdfSelection = null
                            val accepted = uri != null && isCurrentPdfSelection(selection)
                            selection.callback.onReceiveValue(
                                if (accepted) arrayOf(requireNotNull(uri)) else null,
                            )
                            if (!accepted && !isFinishing && !isDestroyed) {
                                Toast.makeText(this, R.string.pdf_selection_error, Toast.LENGTH_SHORT).show()
                            }
                        }
                    }
                }.start()
            }
        }

    private fun cancelPdfSelection() {
        val selection = pendingPdfSelection ?: return
        pendingPdfSelection = null
        selection.callback.onReceiveValue(null)
    }

    private fun isCurrentPdfSelection(selection: PendingPdfSelection): Boolean {
        val activeView = !isDestroyed && !isFinishing && selection.view === webView
        if (!activeView) return false

        val currentGeneration = webView.visibility == View.VISIBLE && selection.generation == loadGeneration
        return currentGeneration && isCurrentPdfServer(selection)
    }

    private fun isCurrentPdfServer(selection: PendingPdfSelection): Boolean =
        configuredServerUrl == selection.serverUrl &&
            readConfiguredServer() == selection.serverUrl &&
            WebViewRequestPolicy.allowsNavigation(selection.view.url.orEmpty(), selection.serverUrl)

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        supportActionBar?.hide()
        setContentView(R.layout.activity_main)

        webView = findViewById(R.id.webView)
        errorView = findViewById(R.id.errorView)
        errorMessage = findViewById(R.id.errorMessage)

        sessionState = BrowserSessionState(this)
        webView.isSaveEnabled = false
        webView.visibility = View.GONE

        configureToolbar()
        configureErrorActions()
        configureBackNavigation()
        configureWindowInsets()

        loadConfiguredServer()
    }

    override fun onResume() {
        super.onResume()

        webView.onResume()
        val storedUrl = readConfiguredServer()
        if (storedUrl != configuredServerUrl && storedUrl != pendingServerUrl) {
            loadConfiguredServer()
        }
    }

    override fun onPause() {
        webView.onPause()
        super.onPause()
    }

    override fun onDestroy() {
        loadGeneration++
        cancelPdfSelection()
        disposeWebView(webView)
        super.onDestroy()
    }

    private fun disposeWebView(
        view: WebView,
        rendererGone: Boolean = false,
    ) {
        if (!rendererGone) {
            view.stopLoading()
            view.webChromeClient = null
        }
        (view.parent as? FrameLayout)?.removeView(view)
        view.destroy()
    }

    private fun replaceWebView(rendererGone: Boolean = false) {
        disposeWebView(webView, rendererGone)
        webView =
            WebView(this).apply {
                id = R.id.webView
                isSaveEnabled = false
                visibility = View.GONE
            }
        findViewById<FrameLayout>(R.id.contentFrame).addView(
            webView,
            0,
            FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT,
            ),
        )
    }

    private fun configureToolbar() {
        val toolbar = findViewById<MaterialToolbar>(R.id.toolbar)

        toolbar.title = getString(R.string.app_name)
        toolbar.inflateMenu(R.menu.main_menu)
        toolbar.setOnMenuItemClickListener { item ->
            when (item.itemId) {
                R.id.action_reload -> {
                    loadConfiguredServer()
                    true
                }

                R.id.action_server_settings -> {
                    openServerSettings()
                    true
                }

                else -> {
                    false
                }
            }
        }
    }

    private fun acceptsPdfChooser(params: WebChromeClient.FileChooserParams): Boolean =
        params.mode == WebChromeClient.FileChooserParams.MODE_OPEN &&
            !params.isCaptureEnabled && PdfSelectionPolicy.acceptsPdfOnly(params.acceptTypes)

    private fun configureWebView(serverUrl: String) {
        val isDebuggable = applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE != 0
        WebView.setWebContentsDebuggingEnabled(isDebuggable)

        webView.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            allowFileAccess = false
            allowContentAccess = false
            mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
            javaScriptCanOpenWindowsAutomatically = false
            setSupportMultipleWindows(false)
            mediaPlaybackRequiresUserGesture = true

            safeBrowsingEnabled = true
            cacheMode = WebSettings.LOAD_NO_CACHE
            setGeolocationEnabled(false)
        }

        CookieManager.getInstance().apply {
            setAcceptThirdPartyCookies(webView, false)
        }

        webView.webChromeClient =
            object : WebChromeClient() {
                override fun onShowFileChooser(
                    view: WebView,
                    filePathCallback: ValueCallback<Array<Uri>>,
                    fileChooserParams: FileChooserParams,
                ): Boolean {
                    val selection = PendingPdfSelection(view, serverUrl, loadGeneration, filePathCallback)
                    if (
                        pdfPickerInFlight ||
                        !isCurrentPdfSelection(selection) ||
                        !acceptsPdfChooser(fileChooserParams)
                    ) {
                        filePathCallback.onReceiveValue(null)
                        return true
                    }

                    pendingPdfSelection = selection
                    pdfPickerInFlight = true
                    try {
                        pdfPicker.launch(PdfDocumentSelection.createIntent())
                    } catch (_: ActivityNotFoundException) {
                        pdfPickerInFlight = false
                        cancelPdfSelection()
                        Toast.makeText(this@MainActivity, R.string.pdf_picker_unavailable, Toast.LENGTH_SHORT).show()
                    } catch (_: SecurityException) {
                        pdfPickerInFlight = false
                        cancelPdfSelection()
                        Toast.makeText(this@MainActivity, R.string.pdf_picker_unavailable, Toast.LENGTH_SHORT).show()
                    }
                    return true
                }

                override fun onPermissionRequest(request: PermissionRequest) {
                    request.deny()
                }
            }

        webView.webViewClient =
            object : WebViewClient() {
                override fun shouldOverrideUrlLoading(
                    view: WebView,
                    request: WebResourceRequest,
                ): Boolean = handleNavigation(request.url.toString(), request.isForMainFrame, serverUrl)

                @Suppress("DEPRECATION")
                override fun shouldOverrideUrlLoading(
                    view: WebView,
                    url: String,
                ): Boolean = handleNavigation(url, true, serverUrl)

                override fun shouldInterceptRequest(
                    view: WebView,
                    request: WebResourceRequest,
                ): WebResourceResponse? {
                    if (WebViewRequestPolicy.allowsResource(
                            request.url.toString(),
                            serverUrl,
                            request.isForMainFrame,
                        )
                    ) {
                        return null
                    }

                    return WebResourceResponse(
                        "text/plain",
                        "UTF-8",
                        HttpURLConnection.HTTP_FORBIDDEN,
                        "Forbidden",
                        mapOf("Cache-Control" to "no-store"),
                        ByteArrayInputStream(ByteArray(0)),
                    )
                }

                override fun onPageStarted(
                    view: WebView,
                    url: String,
                    favicon: android.graphics.Bitmap?,
                ) {
                    if (view !== webView || isDestroyed) return
                    cancelPdfSelection()
                    if (!WebViewRequestPolicy.allowsNavigation(url, serverUrl)) {
                        view.stopLoading()
                        showConnectionError(getString(R.string.blocked_navigation))
                        return
                    }

                    showWebView()
                }

                override fun onReceivedError(
                    view: WebView,
                    request: WebResourceRequest,
                    error: WebResourceError,
                ) {
                    if (view === webView && !isDestroyed && request.isForMainFrame) {
                        showConnectionError(
                            getString(
                                R.string.connection_error_detail,
                                serverUrl,
                            ),
                            offerLocalNetworkAccess = true,
                        )
                    }
                }

                override fun onReceivedHttpAuthRequest(
                    view: WebView,
                    handler: HttpAuthHandler,
                    host: String,
                    realm: String,
                ) {
                    handler.cancel()
                }

                override fun onReceivedClientCertRequest(
                    view: WebView,
                    request: ClientCertRequest,
                ) {
                    request.cancel()
                }

                override fun onSafeBrowsingHit(
                    view: WebView,
                    request: WebResourceRequest,
                    threatType: Int,
                    callback: SafeBrowsingResponse,
                ) {
                    callback.backToSafety(false)
                    if (view === webView && !isDestroyed && request.isForMainFrame) {
                        showConnectionError(getString(R.string.unsafe_page_error))
                    }
                }

                override fun onReceivedSslError(
                    view: WebView,
                    handler: SslErrorHandler,
                    error: SslError,
                ) {
                    handler.cancel()
                    if (view === webView && !isDestroyed) {
                        showConnectionError(getString(R.string.tls_error_detail))
                    }
                }

                override fun onRenderProcessGone(
                    view: WebView,
                    detail: RenderProcessGoneDetail,
                ): Boolean {
                    if (view === webView && !isDestroyed) {
                        loadGeneration++
                        cancelPdfSelection()
                        configuredServerUrl = null
                        pendingServerUrl = null
                        replaceWebView(rendererGone = true)
                        showConnectionError(getString(R.string.renderer_error_detail))
                    }
                    return true
                }
            }
    }

    private fun configureErrorActions() {
        findViewById<Button>(R.id.retryButton).setOnClickListener {
            loadConfiguredServer()
        }

        findViewById<Button>(R.id.settingsButton).setOnClickListener {
            openServerSettings()
        }

        findViewById<Button>(R.id.localNetworkPermissionButton).setOnClickListener {
            if (needsLocalNetworkPermission()) {
                localNetworkPermissionRequest.launch(Manifest.permission.ACCESS_LOCAL_NETWORK)
            } else {
                loadConfiguredServer()
            }
        }
    }

    @ChecksSdkIntAtLeast(api = Build.VERSION_CODES.CINNAMON_BUN)
    private fun needsLocalNetworkPermission(): Boolean =
        Build.VERSION.SDK_INT >= Build.VERSION_CODES.CINNAMON_BUN &&
            checkSelfPermission(Manifest.permission.ACCESS_LOCAL_NETWORK) != PackageManager.PERMISSION_GRANTED

    private fun configureBackNavigation() {
        onBackPressedDispatcher.addCallback(
            this,
            object : OnBackPressedCallback(true) {
                override fun handleOnBackPressed() {
                    if (webView.visibility == View.VISIBLE && webView.canGoBack()) {
                        webView.goBack()
                    } else {
                        finish()
                    }
                }
            },
        )
    }

    private fun configureWindowInsets() {
        ViewCompat.setOnApplyWindowInsetsListener(findViewById(R.id.main)) { view, insets ->
            val systemBars = insets.getInsets(WindowInsetsCompat.Type.systemBars())
            val keyboard = insets.getInsets(WindowInsetsCompat.Type.ime())
            view.setPadding(
                systemBars.left,
                systemBars.top,
                systemBars.right,
                maxOf(systemBars.bottom, keyboard.bottom),
            )
            insets
        }
    }

    private fun readConfiguredServer(): String? =
        try {
            ServerConfig.normalizeServerUrl(ServerConfig.getServerUrl(this))
        } catch (_: IllegalArgumentException) {
            null
        } catch (_: ClassCastException) {
            null
        }

    private fun loadConfiguredServer() {
        val normalized = readConfiguredServer()
        if (normalized != null && normalized == pendingServerUrl) return

        val generation = ++loadGeneration
        cancelPdfSelection()
        pendingServerUrl = null
        val previousUrl = configuredServerUrl
        configuredServerUrl = null
        webView.stopLoading()
        webView.visibility = View.GONE

        when {
            normalized == null -> {
                replaceWebView()
                showConnectionError(getString(R.string.invalid_server_url))
            }

            !sessionState.requiresReset(normalized) -> {
                if (previousUrl == null || !ServerConfig.isSameOrigin(previousUrl, normalized)) {
                    replaceWebView()
                    configureWebView(normalized)
                }
                startServerLoad(normalized)
            }

            else -> {
                resetBrowserAndLoad(normalized, generation)
            }
        }
    }

    private fun resetBrowserAndLoad(
        normalized: String,
        generation: Int,
    ) {
        // Persist the incomplete reset before touching browser state, so an interrupted
        // server change cannot reuse the previous server's cookies on the next launch.
        if (!sessionState.beginReset()) {
            replaceWebView()
            showConnectionError(getString(R.string.browser_reset_error))
            return
        }

        webView.clearCache(true)
        replaceWebView()
        pendingServerUrl = normalized
        showConnectionError(getString(R.string.browser_reset_pending))

        BrowserSessionState.clearBrowserData { cleared ->
            if (isDestroyed || isFinishing || generation != loadGeneration) return@clearBrowserData
            pendingServerUrl = null
            if (readConfiguredServer() != normalized) {
                loadConfiguredServer()
                return@clearBrowserData
            }
            if (!cleared || !sessionState.finishReset(normalized)) {
                showConnectionError(getString(R.string.browser_reset_error))
                return@clearBrowserData
            }
            configureWebView(normalized)
            startServerLoad(normalized)
        }
    }

    private fun startServerLoad(serverUrl: String) {
        configuredServerUrl = serverUrl
        CookieManager.getInstance().setAcceptCookie(true)
        errorView.visibility = View.GONE
        webView.loadUrl(serverUrl)
    }

    private fun handleNavigation(
        url: String,
        isMainFrame: Boolean,
        serverUrl: String,
    ): Boolean {
        if (WebViewRequestPolicy.allowsNavigation(url, serverUrl)) {
            return false
        }

        if (isMainFrame) {
            Toast
                .makeText(
                    this,
                    R.string.blocked_navigation,
                    Toast.LENGTH_SHORT,
                ).show()
        }

        return true
    }

    private fun showWebView() {
        errorView.visibility = View.GONE
        webView.visibility = View.VISIBLE
    }

    private fun showConnectionError(
        message: String,
        offerLocalNetworkAccess: Boolean = false,
    ) {
        cancelPdfSelection()
        webView.visibility = View.GONE
        errorView.visibility = View.VISIBLE
        errorMessage.text = message
        findViewById<Button>(R.id.localNetworkPermissionButton).visibility =
            if (offerLocalNetworkAccess && needsLocalNetworkPermission()) View.VISIBLE else View.GONE
    }

    private fun openServerSettings() {
        cancelPdfSelection()
        startActivity(Intent(this, SettingsActivity::class.java))
    }
}
