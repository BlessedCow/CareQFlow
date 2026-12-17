package com.blessedcow.careqflow.config

import android.content.ClipData
import android.content.Intent
import android.net.Uri
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class PdfDocumentSelectionInstrumentedTest {
    private val context = InstrumentationRegistry.getInstrumentation().targetContext

    @Test
    fun pickerRequestsOneReadOnlyPdf() {
        val intent = PdfDocumentSelection.createIntent()
        assertEquals(Intent.ACTION_OPEN_DOCUMENT, intent.action)
        assertEquals("application/pdf", intent.type)
        assertTrue(intent.hasCategory(Intent.CATEGORY_OPENABLE))
        assertFalse(intent.getBooleanExtra(Intent.EXTRA_ALLOW_MULTIPLE, true))
        assertEquals(Intent.FLAG_GRANT_READ_URI_PERMISSION, intent.flags)
    }

    @Test
    fun rejectsFileUriAndContentUriWithoutReadGrant() {
        val file =
            Intent()
                .setData(Uri.parse("file:///data/local/sample.pdf"))
                .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        val content = Intent().setData(Uri.parse("content://example.documents/document/1"))
        assertNull(PdfDocumentSelection.validatedUri(context, file))
        assertNull(PdfDocumentSelection.validatedUri(context, content))
        assertNull(PdfDocumentSelection.validatedUri(context, null))
    }

    @Test
    fun candidateRequiresMatchingSingleReadGrant() {
        val uri = Uri.parse("content://example.documents/document/1")
        val other = Uri.parse("content://example.documents/document/2")
        val result = Intent().setData(uri).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        assertEquals(uri, PdfDocumentSelection.candidateUri(result))

        result.clipData = ClipData.newRawUri("document", uri)
        assertEquals(uri, PdfDocumentSelection.candidateUri(result))

        result.clipData = ClipData.newRawUri("document", other)
        assertNull(PdfDocumentSelection.candidateUri(result))

        result.clipData = ClipData.newRawUri("document", uri).apply { addItem(ClipData.Item(other)) }
        assertNull(PdfDocumentSelection.candidateUri(result))

        result.clipData = null
        result.flags = 0
        assertNull(PdfDocumentSelection.candidateUri(result))
    }
}
