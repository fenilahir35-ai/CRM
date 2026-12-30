package com.aicallcrm.ai_call_crm

import android.accessibilityservice.AccessibilityService
import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.Context
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.view.accessibility.AccessibilityEvent
import android.view.accessibility.AccessibilityNodeInfo
import androidx.core.app.NotificationCompat

class MissedCallWhatsAppAccessibilityService : AccessibilityService() {

    private val handler = Handler(Looper.getMainLooper())
    private var retryRunnable: Runnable? = null
    private var retryCount = 0

    private val sendIds = listOf(
        "com.whatsapp:id/send",
        "com.whatsapp.w4b:id/send"
    )

    override fun onAccessibilityEvent(event: AccessibilityEvent?) {
        if (event == null) return
        if (!CrmConfigStore.isMissedWaAutoSendEnabled(this)) return
        val pendingDigits = CrmConfigStore.getPendingWaPhoneIfValid(this) ?: return

        if (tryClickSend(pendingDigits)) return

        // Retry every 350ms for up to ~7 seconds (20 attempts) while WhatsApp renders the chat
        if (retryRunnable == null) {
            retryCount = 0
            retryRunnable = object : Runnable {
                override fun run() {
                    val activeDigits = CrmConfigStore.getPendingWaPhoneIfValid(this@MissedCallWhatsAppAccessibilityService)
                    if (activeDigits == null) {
                        cancelRetry()
                        return
                    }
                    if (tryClickSend(activeDigits) || ++retryCount >= 20) {
                        cancelRetry()
                        return
                    }
                    handler.postDelayed(this, 350L)
                }
            }
            handler.postDelayed(retryRunnable!!, 350L)
        }
    }

    private fun tryClickSend(pendingDigits: String): Boolean {
        val root = rootInActiveWindow ?: return false
        val sendNode = findSendButton(root) ?: return false
        val clickable = if (sendNode.isClickable) sendNode else sendNode.parent?.takeIf { it.isClickable } ?: sendNode

        // Clear one-shot flag FIRST so we never re-send on unrelated chats
        CrmConfigStore.clearPendingWaAutoSend(this)
        val clicked = clickable.performAction(AccessibilityNodeInfo.ACTION_CLICK)
        val onActiveCall = CrmConfigStore.isCurrentlyOffhook(this)

        CrmConfigStore.updateSyncStatus(
            this,
            status = if (clicked) {
                if (onActiveCall) "Busy WA reply sent to +$pendingDigits"
                else "Auto-sent missed-call WA to +$pendingDigits"
            } else {
                "WA opened; tap Send manually for +$pendingDigits"
            },
            error = if (clicked) "" else "Accessibility click returned false"
        )

        if (clicked) {
            if (onActiveCall) {
                postSentNotification("Busy WhatsApp reply sent to +$pendingDigits")
            }
            // Wait ~450ms for WhatsApp to confirm send, then navigate out smoothly
            handler.postDelayed({
                if (CrmConfigStore.isCurrentlyOffhook(this)) {
                    // Return straight back to active call without hanging up
                    performGlobalAction(GLOBAL_ACTION_BACK)
                    handler.postDelayed({
                        performGlobalAction(GLOBAL_ACTION_BACK)
                    }, 220L)
                } else {
                    performGlobalAction(GLOBAL_ACTION_BACK)
                    handler.postDelayed({
                        performGlobalAction(GLOBAL_ACTION_HOME)
                    }, 250L)
                }
            }, 450L)
        }
        return true
    }

    private fun postSentNotification(text: String) {
        val channelId = "ai_call_crm_alerts"
        val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            nm.createNotificationChannel(
                NotificationChannel(channelId, "Call Alerts & Follow-ups", NotificationManager.IMPORTANCE_HIGH)
            )
        }
        nm.notify(
            4412,
            NotificationCompat.Builder(this, channelId)
                .setSmallIcon(android.R.drawable.ic_dialog_email)
                .setContentTitle("FireVy Co. Auto-Reply")
                .setContentText(text)
                .setPriority(NotificationCompat.PRIORITY_HIGH)
                .setAutoCancel(true)
                .build()
        )
    }

    private fun findSendButton(root: AccessibilityNodeInfo): AccessibilityNodeInfo? {
        for (id in sendIds) {
            val matches = root.findAccessibilityNodeInfosByViewId(id)
            val node = matches?.firstOrNull { it.isVisibleToUser }
            if (node != null) return node
        }
        val byDesc = root.findAccessibilityNodeInfosByText("Send")
        return byDesc?.firstOrNull {
            it.isVisibleToUser &&
                it.contentDescription?.toString()?.equals("Send", ignoreCase = true) == true
        }
    }

    private fun cancelRetry() {
        retryRunnable?.let { handler.removeCallbacks(it) }
        retryRunnable = null
        retryCount = 0
    }

    override fun onInterrupt() {
        cancelRetry()
    }

    override fun onDestroy() {
        cancelRetry()
        super.onDestroy()
    }
}
