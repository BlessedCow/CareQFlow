package com.blessedcow.careqflow.config

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class PdfSelectionPolicyTest {
    @Test
    fun acceptsOnlyExplicitPdfTypes() {
        assertTrue(PdfSelectionPolicy.acceptsPdfOnly(arrayOf("application/pdf")))
        assertTrue(PdfSelectionPolicy.acceptsPdfOnly(arrayOf(".pdf,application/pdf")))
        assertTrue(PdfSelectionPolicy.acceptsPdfOnly(arrayOf(".PDF", " Application/PDF ")))
    }

    @Test
    fun rejectsBroadOrMixedFileTypes() {
        for (types in listOf(
            emptyArray(),
            arrayOf(""),
            arrayOf("*/*"),
            arrayOf("application/*"),
            arrayOf(".pdf", "image/png"),
            arrayOf(".pdf,"),
        )) {
            assertFalse(PdfSelectionPolicy.acceptsPdfOnly(types))
        }
    }

    @Test
    fun acceptsDocumentContentUriShape() {
        assertTrue(
            PdfSelectionPolicy.isDocumentContentUri(
                "content://com.example.documents/document/primary%3Asample.pdf",
            ),
        )
    }

    @Test
    fun rejectsNonContentAndAmbiguousAuthorities() {
        for (uri in listOf(
            "file:///data/local/sample.pdf",
            "https://example.test/sample.pdf",
            "content:///sample.pdf",
            "content://example",
            "content://10@example/document/1",
            "content://example%2eother/document/1",
            "content://example/document/1#fragment",
            "content://example:123/document/1",
            "content://example/bad path",
        )) {
            assertFalse(uri, PdfSelectionPolicy.isDocumentContentUri(uri))
        }
    }
}
