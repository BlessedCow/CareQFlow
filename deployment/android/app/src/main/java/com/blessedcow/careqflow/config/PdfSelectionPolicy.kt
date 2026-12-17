package com.blessedcow.careqflow.config

import java.net.URI

internal object PdfSelectionPolicy {
    const val PDF_MIME_TYPE = "application/pdf"

    fun acceptsPdfOnly(acceptTypes: Array<String>): Boolean {
        val types = acceptTypes.flatMap { it.split(',') }.map { it.trim().lowercase() }
        return types.isNotEmpty() && types.all { it == PDF_MIME_TYPE || it == ".pdf" }
    }

    fun isDocumentContentUri(value: String): Boolean {
        val uri =
            try {
                URI(value)
            } catch (_: java.net.URISyntaxException) {
                return false
            }
        val authority = uri.rawAuthority
        val validAuthority = authority?.matches(Regex("[A-Za-z0-9_.-]+")) == true
        return uri.scheme == "content" && validAuthority &&
            !uri.rawPath.isNullOrEmpty() && uri.rawFragment == null
    }
}
