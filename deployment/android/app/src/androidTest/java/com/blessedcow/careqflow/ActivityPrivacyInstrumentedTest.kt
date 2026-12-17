package com.blessedcow.careqflow

import android.content.Intent
import android.view.WindowManager
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class ActivityPrivacyInstrumentedTest {
    @Test
    fun settingsActivityIsPrivateAndUsesSecureWindow() {
        val instrumentation = InstrumentationRegistry.getInstrumentation()
        val context = instrumentation.targetContext
        val intent =
            Intent(context, SettingsActivity::class.java)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)

        @Suppress("DEPRECATION")
        val info = context.packageManager.getActivityInfo(intent.component!!, 0)
        assertFalse(info.exported)
        val activity = instrumentation.startActivitySync(intent)
        try {
            instrumentation.runOnMainSync {
                assertTrue(activity.window.attributes.flags and WindowManager.LayoutParams.FLAG_SECURE != 0)
                assertEquals(
                    WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE,
                    activity.window.attributes.softInputMode and
                        WindowManager.LayoutParams.SOFT_INPUT_MASK_ADJUST,
                )
            }
        } finally {
            instrumentation.runOnMainSync { activity.finish() }
        }
    }
}
