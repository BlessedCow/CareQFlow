package com.blessedcow.careqflow.config

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class WebViewRequestPolicyTest {
    private val server = "https://careqflow.local/"

    @Test
    fun allowsSameOriginNavigationAndResources() {
        val url = "https://careqflow.local:443/api/health"
        assertTrue(WebViewRequestPolicy.allowsNavigation(url, server))
        assertTrue(WebViewRequestPolicy.allowsResource(url, server, true))
        assertTrue(WebViewRequestPolicy.allowsResource(url, server, false))
    }

    @Test
    fun blocksUntrustedNavigationAndResources() {
        val urls =
            listOf(
                "https://external.example/",
                "https://careqflow.local.external.example/",
                "https://careqflow.local:8443/",
                "http://careqflow.local/",
                "https://careqflow.local@external.example/",
                "file:///example.html",
                "content://example/document",
                "intent://example/",
                "javascript:void(0)",
            )

        for (url in urls) {
            assertFalse(url, WebViewRequestPolicy.allowsNavigation(url, server))
            assertFalse(url, WebViewRequestPolicy.allowsResource(url, server, true))
            assertFalse(url, WebViewRequestPolicy.allowsResource(url, server, false))
        }
    }

    @Test
    fun permitsInlineDataOnlyAsSubresources() {
        val url = "data:image/png;base64,AA=="
        assertFalse(WebViewRequestPolicy.allowsNavigation(url, server))
        assertFalse(WebViewRequestPolicy.allowsResource(url, server, true))
        assertTrue(WebViewRequestPolicy.allowsResource(url, server, false))
    }

    @Test
    fun blocksRequestsWhenNoServerIsConfigured() {
        assertFalse(WebViewRequestPolicy.allowsNavigation(server, null))
        assertFalse(WebViewRequestPolicy.allowsResource(server, null, true))
        assertFalse(WebViewRequestPolicy.allowsResource(server, null, false))
        assertFalse(WebViewRequestPolicy.allowsResource("data:image/png;base64,AA==", null, false))
    }
}
