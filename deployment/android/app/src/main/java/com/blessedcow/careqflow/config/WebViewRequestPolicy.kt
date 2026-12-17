package com.blessedcow.careqflow.config

internal object WebViewRequestPolicy {
    fun allowsNavigation(
        url: String,
        serverUrl: String?,
    ): Boolean = serverUrl != null && ServerConfig.isSameOrigin(url, serverUrl)

    fun allowsResource(
        url: String,
        serverUrl: String?,
        isMainFrame: Boolean,
    ): Boolean {
        // Inline images and fonts are permitted by the server's content security policy.
        val inlineSubresource = !isMainFrame && url.startsWith("data:", ignoreCase = true)
        return serverUrl != null && (inlineSubresource || allowsNavigation(url, serverUrl))
    }
}
