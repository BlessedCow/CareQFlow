package com.blessedcow.careqflow.config

import android.content.Context
import android.content.SharedPreferences
import android.webkit.CookieManager
import android.webkit.WebStorage
import com.blessedcow.careqflow.R

internal class BrowserSessionState(
    private val preferences: SharedPreferences,
    private val trustPolicyId: String = "system-v1",
) {
    constructor(context: Context) : this(
        context.getSharedPreferences("careqflow_browser_state", Context.MODE_PRIVATE),
        context.getString(R.string.trust_policy_id),
    )

    fun requiresReset(serverUrl: String): Boolean {
        val previous =
            try {
                preferences
                    .getString(LAST_SERVER_KEY, null)
                    .takeIf { preferences.getString(TRUST_POLICY_KEY, null) == trustPolicyId }
            } catch (_: ClassCastException) {
                null
            }
        return !isReusableOrigin(previous, serverUrl)
    }

    fun beginReset(): Boolean =
        preferences
            .edit()
            .remove(LAST_SERVER_KEY)
            .remove(TRUST_POLICY_KEY)
            .commit()

    fun finishReset(serverUrl: String): Boolean =
        preferences
            .edit()
            .putString(LAST_SERVER_KEY, ServerConfig.normalizeServerUrl(serverUrl))
            .putString(TRUST_POLICY_KEY, trustPolicyId)
            .commit()

    companion object {
        // A new trust policy requires existing browser sessions to be cleared once.
        private const val LAST_SERVER_KEY = "last_server_url"
        private const val TRUST_POLICY_KEY = "trust_policy_id"

        // Called on the UI thread. Coalesce requests across activity recreation so an
        // older asynchronous cookie deletion cannot complete after a newer load begins.
        private val resetCallbacks = mutableListOf<(Boolean) -> Unit>()

        internal fun isReusableOrigin(
            previous: String?,
            current: String,
        ): Boolean {
            if (previous == null) return false
            return try {
                ServerConfig.isSameOrigin(
                    ServerConfig.normalizeServerUrl(previous),
                    ServerConfig.normalizeServerUrl(current),
                )
            } catch (_: IllegalArgumentException) {
                false
            }
        }

        fun clearBrowserData(onComplete: (Boolean) -> Unit) {
            resetCallbacks.add(onComplete)
            if (resetCallbacks.size > 1) return

            val cookies = CookieManager.getInstance()
            cookies.setAcceptCookie(false)
            WebStorage.getInstance().deleteAllData()
            cookies.removeAllCookies {
                cookies.flush()
                val cleared = !cookies.hasCookies()
                val callbacks = resetCallbacks.toList()
                resetCallbacks.clear()
                callbacks.forEach { it(cleared) }
            }
        }
    }
}
