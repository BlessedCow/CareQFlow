package com.blessedcow.careqflow.config

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class BrowserSessionStateTest {
    @Test
    fun missingMarkerRequiresReset() {
        assertFalse(BrowserSessionState.isReusableOrigin(null, "https://careqflow.local/"))
    }

    @Test
    fun equivalentOriginCanReuseSession() {
        assertTrue(
            BrowserSessionState.isReusableOrigin(
                "https://CAREQFLOW.LOCAL:443/",
                "https://careqflow.local/",
            ),
        )
    }

    @Test
    fun changedHostOrPortRequiresReset() {
        for (previous in listOf("https://other.example/", "https://careqflow.local:8443/")) {
            assertFalse(BrowserSessionState.isReusableOrigin(previous, "https://careqflow.local/"))
        }
    }

    @Test
    fun invalidMarkerRequiresReset() {
        val invalidMarkers =
            listOf(
                "http://careqflow.local/",
                "invalid",
                "https://careqflow.local:0/",
                "https://careqflow.local/admin",
            )
        for (previous in invalidMarkers) {
            assertFalse(BrowserSessionState.isReusableOrigin(previous, "https://careqflow.local/"))
        }
    }
}
