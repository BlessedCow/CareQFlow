package com.blessedcow.careqflow.config

import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Process
import android.provider.DocumentsContract

internal object PdfDocumentSelection {
    fun createIntent(): Intent =
        Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
            addCategory(Intent.CATEGORY_OPENABLE)
            type = PdfSelectionPolicy.PDF_MIME_TYPE
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            putExtra(Intent.EXTRA_ALLOW_MULTIPLE, false)
        }

    fun validatedUri(
        context: Context,
        result: Intent?,
    ): Uri? =
        try {
            result?.let(::candidateUri)?.takeIf { uri ->
                hasReadPermission(context, uri) && isExternalPdfDocument(context, uri)
            }
        } catch (_: RuntimeException) {
            // A provider or grant can disappear or fail while the result is being processed.
            null
        }

    internal fun candidateUri(result: Intent): Uri? {
        val uri = result.data ?: return null
        return uri.takeIf {
            PdfSelectionPolicy.isDocumentContentUri(it.toString()) &&
                result.flags and Intent.FLAG_GRANT_READ_URI_PERMISSION != 0 &&
                matchesClipData(result, it)
        }
    }

    private fun matchesClipData(
        result: Intent,
        uri: Uri,
    ): Boolean {
        val clip = result.clipData ?: return true
        return clip.itemCount == 1 && clip.getItemAt(0).uri == uri
    }

    private fun hasReadPermission(
        context: Context,
        uri: Uri,
    ): Boolean =
        context.checkUriPermission(
            uri,
            Process.myPid(),
            Process.myUid(),
            Intent.FLAG_GRANT_READ_URI_PERMISSION,
        ) == PackageManager.PERMISSION_GRANTED

    private fun isExternalPdfDocument(
        context: Context,
        uri: Uri,
    ): Boolean =
        isExternalProvider(context, uri) &&
            DocumentsContract.isDocumentUri(context, uri) &&
            context.contentResolver.getType(uri) == PdfSelectionPolicy.PDF_MIME_TYPE

    private fun isExternalProvider(
        context: Context,
        uri: Uri,
    ): Boolean {
        val provider =
            uri.authority?.let { context.packageManager.resolveContentProvider(it, 0) }
        return provider != null && provider.applicationInfo.uid != Process.myUid()
    }
}
