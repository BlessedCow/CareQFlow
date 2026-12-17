package com.blessedcow.careqflow

import android.os.Build
import android.os.Bundle
import android.view.MotionEvent
import android.view.WindowManager
import androidx.appcompat.app.AppCompatActivity

abstract class SecureActivity : AppCompatActivity() {
    private var blockedGesture = false

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            window.setHideOverlayWindows(true)
        }
    }

    override fun dispatchTouchEvent(event: MotionEvent): Boolean {
        if (event.actionMasked == MotionEvent.ACTION_DOWN) {
            blockedGesture = false
        }
        val obscured =
            event.flags and MotionEvent.FLAG_WINDOW_IS_OBSCURED != 0 ||
                event.flags and MotionEvent.FLAG_WINDOW_IS_PARTIALLY_OBSCURED != 0
        if (obscured && !blockedGesture) {
            blockedGesture = true
            if (event.actionMasked != MotionEvent.ACTION_DOWN) {
                val cancel = MotionEvent.obtain(event)
                try {
                    cancel.action = MotionEvent.ACTION_CANCEL
                    super.dispatchTouchEvent(cancel)
                } finally {
                    cancel.recycle()
                }
            }
        }
        if (blockedGesture) return true
        return super.dispatchTouchEvent(event)
    }
}
