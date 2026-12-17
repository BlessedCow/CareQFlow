package com.blessedcow.careqflow.config

import android.content.Context
import java.net.URI

object ServerConfig {
    const val DEFAULT_SERVER_URL = "https://careqflow.local/"

    private const val PREFERENCES_NAME = "careqflow_android"
    private const val SERVER_URL_KEY = "server_url"
    private const val DEFAULT_HTTPS_PORT = 443
    private const val MAX_PORT = 65535
    private const val IPV4_OCTET_COUNT = 4
    private const val MAX_IPV4_OCTET = 255

    fun getServerUrl(context: Context): String {
        val preferences =
            context.getSharedPreferences(
                PREFERENCES_NAME,
                Context.MODE_PRIVATE,
            )

        return preferences.getString(SERVER_URL_KEY, DEFAULT_SERVER_URL)
            ?: DEFAULT_SERVER_URL
    }

    fun saveServerUrl(
        context: Context,
        value: String,
    ): String {
        val normalized = normalizeServerUrl(value)

        context
            .getSharedPreferences(
                PREFERENCES_NAME,
                Context.MODE_PRIVATE,
            ).edit()
            .putString(SERVER_URL_KEY, normalized)
            .apply()

        return normalized
    }

    fun normalizeServerUrl(value: String): String {
        val trimmed = value.trim()

        require(trimmed.isNotEmpty()) {
            "Enter the CareQFlow server URL."
        }

        val uri = parseHttpsUri(trimmed)

        require(uri.rawQuery == null && uri.rawFragment == null) {
            "The server URL cannot contain a query or fragment."
        }

        require(uri.rawPath.isNullOrEmpty() || uri.rawPath == "/") {
            "Use the CareQFlow server root URL."
        }

        val host = uri.host.lowercase()
        val port = if (uri.port == -1) "" else ":${uri.port}"

        return "https://$host$port/"
    }

    fun isSameOrigin(
        candidateUrl: String,
        serverUrl: String,
    ): Boolean =
        try {
            val candidate = parseHttpsUri(candidateUrl)
            val server = parseHttpsUri(normalizeServerUrl(serverUrl))

            candidate.host.equals(server.host, ignoreCase = true) &&
                effectivePort(candidate) == effectivePort(server)
        } catch (_: IllegalArgumentException) {
            false
        }

    private fun parseHttpsUri(value: String): URI {
        val uri =
            try {
                URI(value)
            } catch (_: java.net.URISyntaxException) {
                throw IllegalArgumentException("Enter a valid HTTPS URL.")
            }

        require(uri.scheme.equals("https", ignoreCase = true)) {
            "CareQFlow requires HTTPS."
        }

        require(uri.rawUserInfo == null) {
            "Credentials cannot be included in the server URL."
        }

        val host =
            requireNotNull(uri.host) {
                "Enter a valid CareQFlow host name or IP address."
            }

        require(host.isNotBlank() && !host.contains('%')) {
            "Enter a valid CareQFlow host name or IP address."
        }

        require(uri.port == -1 || uri.port in 1..MAX_PORT) {
            "Enter a valid server port between 1 and 65535."
        }

        val expectedAuthority =
            if (uri.port == -1) {
                host
            } else {
                "$host:${uri.port}"
            }

        require(uri.rawAuthority == expectedAuthority) {
            "Enter a valid CareQFlow server address."
        }

        validateNumericHost(host)

        return uri
    }

    private fun validateNumericHost(host: String) {
        if (host.startsWith("[")) {
            return
        }

        val finalLabel = host.removeSuffix(".").substringAfterLast('.')

        if (!finalLabel.matches(Regex("(?i)([0-9]+|0x[0-9a-f]*)"))) {
            return
        }

        val octets = host.split('.')

        require(
            octets.size == IPV4_OCTET_COUNT &&
                octets.all { part ->
                    val octet = part.toIntOrNull()
                    octet != null &&
                        octet in 0..MAX_IPV4_OCTET &&
                        part == octet.toString()
                },
        ) {
            "Use a standard dotted-decimal IPv4 address."
        }
    }

    private fun effectivePort(uri: URI): Int = if (uri.port == -1) DEFAULT_HTTPS_PORT else uri.port
}
