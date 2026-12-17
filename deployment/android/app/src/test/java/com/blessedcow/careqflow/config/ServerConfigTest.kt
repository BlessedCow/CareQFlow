package com.blessedcow.careqflow.config

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

class ServerConfigTest {
    @Test
    fun normalizeServerUrl_acceptsHttpsHost() {
        assertEquals(
            "https://careqflow.local/",
            ServerConfig.normalizeServerUrl(" https://careqflow.local "),
        )
    }

    @Test
    fun normalizeServerUrl_preservesExplicitPort() {
        assertEquals(
            "https://192.168.1.20:8443/",
            ServerConfig.normalizeServerUrl("https://192.168.1.20:8443/"),
        )
    }

    @Test(expected = IllegalArgumentException::class)
    fun normalizeServerUrl_rejectsHttp() {
        ServerConfig.normalizeServerUrl("http://careqflow.local/")
    }

    @Test(expected = IllegalArgumentException::class)
    fun normalizeServerUrl_rejectsCredentials() {
        ServerConfig.normalizeServerUrl("https://user:password@careqflow.local/")
    }

    @Test(expected = IllegalArgumentException::class)
    fun normalizeServerUrl_rejectsPath() {
        ServerConfig.normalizeServerUrl("https://careqflow.local/admin")
    }

    @Test
    fun isSameOrigin_matchesDefaultHttpsPort() {
        assertTrue(
            ServerConfig.isSameOrigin(
                "https://careqflow.local/api/health",
                "https://careqflow.local/",
            ),
        )
    }

    @Test
    fun isSameOrigin_rejectsDifferentHost() {
        assertFalse(
            ServerConfig.isSameOrigin(
                "https://example.com/",
                "https://careqflow.local/",
            ),
        )
    }

    @Test
    fun isSameOrigin_rejectsDifferentPort() {
        assertFalse(
            ServerConfig.isSameOrigin(
                "https://careqflow.local:8443/",
                "https://careqflow.local/",
            ),
        )
    }

    @Test
    fun normalizeServerUrl_normalizesHostnameCase() {
        assertEquals(
            "https://careqflow.local/",
            ServerConfig.normalizeServerUrl("HTTPS://CAREQFLOW.LOCAL/"),
        )
    }

    @Test
    fun normalizeServerUrl_acceptsSupportedServerAddresses() {
        val addresses =
            listOf(
                "https://careqflow.local/",
                "https://192.168.1.20/",
                "https://100.64.10.20/",
                "https://careqflow.example.ts.net/",
                "https://careqflow.local:8443/",
                "https://[2001:db8::1]/",
            )

        for (address in addresses) {
            assertEquals(
                address,
                ServerConfig.normalizeServerUrl(address),
            )
        }
    }

    @Test
    fun normalizeServerUrl_rejectsInvalidPorts() {
        val addresses =
            listOf(
                "https://careqflow.local:0/",
                "https://careqflow.local:65536/",
                "https://careqflow.local:99999/",
                "https://careqflow.local:-1/",
                "https://careqflow.local:/",
                "https://careqflow.local:0443/",
            )

        for (address in addresses) {
            assertThrows(
                address,
                IllegalArgumentException::class.java,
            ) {
                ServerConfig.normalizeServerUrl(address)
            }
        }
    }

    @Test
    fun normalizeServerUrl_rejectsAmbiguousNumericHosts() {
        val addresses =
            listOf(
                "https://127.1/",
                "https://2130706433/",
                "https://0x7f000001/",
                "https://127.000.0.1/",
                "https://0177.0.0.1/",
                "https://256.0.0.1/",
            )

        for (address in addresses) {
            assertThrows(
                address,
                IllegalArgumentException::class.java,
            ) {
                ServerConfig.normalizeServerUrl(address)
            }
        }
    }

    @Test
    fun normalizeServerUrl_rejectsUnsupportedUrlComponents() {
        val addresses =
            listOf(
                "",
                "careqflow.local",
                "https:///careqflow.local",
                "https://careqflow.local/?token=example",
                "https://careqflow.local/#example",
                "https://careqflow.local/%2e",
                "https://[fe80::1%25eth0]/",
            )

        for (address in addresses) {
            assertThrows(
                address,
                IllegalArgumentException::class.java,
            ) {
                ServerConfig.normalizeServerUrl(address)
            }
        }
    }

    @Test
    fun isSameOrigin_acceptsEquivalentHttpsOrigins() {
        val server = "https://careqflow.local/"

        val addresses =
            listOf(
                "https://careqflow.local/",
                "HTTPS://CAREQFLOW.LOCAL/",
                "https://careqflow.local:443/",
                "https://careqflow.local/api/health",
                "https://careqflow.local/?view=dashboard",
                "https://careqflow.local/#dashboard",
            )

        for (address in addresses) {
            assertTrue(
                address,
                ServerConfig.isSameOrigin(address, server),
            )
        }
    }

    @Test
    fun isSameOrigin_rejectsUntrustedOrMalformedOrigins() {
        val server = "https://careqflow.local/"

        val addresses =
            listOf(
                "http://careqflow.local/",
                "https://careqflow.local.example.com/",
                "https://example-careqflow.local/",
                "https://careqflow.local@external.example/",
                "https://user@careqflow.local/",
                "https://careqflow.local:8443/",
                "https://careqflow.local:/",
                "https://careqflow.local:65536/",
                "https:///careqflow.local",
                "file:///example.html",
                "content://example/document",
                "javascript:void(0)",
                "data:text/plain,example",
                "about:blank",
            )

        for (address in addresses) {
            assertFalse(
                address,
                ServerConfig.isSameOrigin(address, server),
            )
        }
    }

    @Test
    fun isSameOrigin_rejectsInvalidConfiguredServers() {
        val servers =
            listOf(
                "http://careqflow.local/",
                "https://careqflow.local:0/",
                "https://user@careqflow.local/",
                "https:///careqflow.local",
                "https://careqflow.local/admin",
            )

        for (server in servers) {
            assertFalse(
                server,
                ServerConfig.isSameOrigin(
                    "https://careqflow.local/",
                    server,
                ),
            )
        }
    }
}
