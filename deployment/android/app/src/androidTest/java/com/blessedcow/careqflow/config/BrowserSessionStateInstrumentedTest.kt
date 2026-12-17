package com.blessedcow.careqflow.config

import android.content.Context
import android.webkit.CookieManager
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.After
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean

@RunWith(AndroidJUnit4::class)
class BrowserSessionStateInstrumentedTest {
    private val context = InstrumentationRegistry.getInstrumentation().targetContext
    private val preferences = context.getSharedPreferences("browser_state_test", Context.MODE_PRIVATE)
    private val serverA = "https://careqflow.local/"
    private val serverB = "https://other.example/"

    @Before
    fun resetPreferences() {
        assertTrue(preferences.edit().clear().commit())
    }

    @After
    fun clearPreferences() {
        assertTrue(preferences.edit().clear().commit())
    }

    @Test
    fun interruptedResetRequiresCleanupEvenAfterRecreation() {
        val state = BrowserSessionState(preferences)
        assertTrue(state.requiresReset(serverA))
        assertTrue(state.finishReset(serverA))
        assertFalse(BrowserSessionState(preferences).requiresReset(serverA))
        assertTrue(state.requiresReset(serverB))
        assertTrue(state.beginReset())
        assertTrue(BrowserSessionState(preferences).requiresReset(serverA))
        assertTrue(BrowserSessionState(preferences).requiresReset(serverB))
        assertTrue(state.finishReset(serverB))
        assertFalse(BrowserSessionState(preferences).requiresReset(serverB))
        assertTrue(BrowserSessionState(preferences).requiresReset(serverA))
    }

    @Test
    fun changedTrustPolicyRequiresNewBrowserSession() {
        assertTrue(preferences.edit().putString("last_server_url", serverA).commit())
        val original = BrowserSessionState(preferences, "system-v1")
        assertTrue(original.requiresReset(serverA))
        assertTrue(original.finishReset(serverA))
        assertFalse(original.requiresReset(serverA))
        val updated = BrowserSessionState(preferences, "private-ca-v1")
        assertTrue(updated.requiresReset(serverA))
        assertTrue(updated.beginReset())
        assertTrue(original.requiresReset(serverA))
        assertTrue(updated.finishReset(serverA))
        assertFalse(updated.requiresReset(serverA))
        assertTrue(original.requiresReset(serverA))
    }

    @Test
    fun browserResetRemovesCookiesForBothServerOrigins() {
        val instrumentation = InstrumentationRegistry.getInstrumentation()
        val cookiesSet = CountDownLatch(2)
        val resetCompleted = CountDownLatch(1)
        val cleared = AtomicBoolean(false)
        val hostA = "https://server-a.example/"
        val hostB = "https://server-b.example/"

        instrumentation.runOnMainSync {
            val cookies = CookieManager.getInstance()
            cookies.setAcceptCookie(true)
            cookies.setCookie(hostA, "test_session=a; Secure; Path=/") {
                cookiesSet.countDown()
            }
            cookies.setCookie(hostB, "test_session=b; Secure; Path=/") {
                cookiesSet.countDown()
            }
        }
        assertTrue(cookiesSet.await(10, TimeUnit.SECONDS))
        instrumentation.runOnMainSync {
            val cookies = CookieManager.getInstance()
            assertTrue(cookies.getCookie(hostA)?.contains("test_session=a") == true)
            assertTrue(cookies.getCookie(hostB)?.contains("test_session=b") == true)
            BrowserSessionState.clearBrowserData { success ->
                cleared.set(success)
                cookies.setAcceptCookie(true)
                resetCompleted.countDown()
            }
        }
        assertTrue(resetCompleted.await(10, TimeUnit.SECONDS))
        assertTrue(cleared.get())
        instrumentation.runOnMainSync {
            val cookies = CookieManager.getInstance()
            assertTrue(cookies.getCookie(hostA).isNullOrEmpty())
            assertTrue(cookies.getCookie(hostB).isNullOrEmpty())
        }
    }
}
