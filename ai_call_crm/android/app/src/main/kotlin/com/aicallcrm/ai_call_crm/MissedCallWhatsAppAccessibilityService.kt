package com.aicallcrm.ai_call_crm

import android.accessibilityservice.AccessibilityService
import android.view.accessibility.AccessibilityEvent
import android.view.accessibility.AccessibilityNodeInfo

class MissedCallWhatsAppAccessibilityService : AccessibilityService() {

    private val sendIds = listOf(
        "com.whatsapp:id/send",
        "com.whatsapp.w4b:id/send"
    )

    override fun onAccessibilityEvent(event: AccessibilityEvent?) {
        if (event == null) return
        if (!CrmConfigStore.isMissedWaAutoSendEnabled(this)) return
        val pendingDigits = CrmConfigStore.getPendingWaPhoneIfValid(this) ?: return

        val root = rootInActiveWindow ?: return
        val sendNode = findSendButton(root) ?: return

        // Clear one-shot flag FIRST so we never re-send on unrelated chats
        CrmConfigStore.clearPendingWaAutoSend(this)
        val clicked = sendNode.performAction(AccessibilityNodeInfo.ACTION_CLICK)
        CrmConfigStore.updateSyncStatus(
            this,
            status = if (clicked) {
                "Auto-sent missed-call WA to +$pendingDigits"
            } else {
                "WA opened; tap Send manually for +$pendingDigits"
            },
            error = if (clicked) "" else "Accessibility click returned false"
        )
    }

    private fun findSendButton(root: AccessibilityNodeInfo): AccessibilityNodeInfo? {
        for (id in sendIds) {
            val matches = root.findAccessibilityNodeInfosByViewId(id)
            val clickable = matches?.firstOrNull { it.isVisibleToUser && it.isClickable }
            if (clickable != null) return clickable
        }
        val byDesc = root.findAccessibilityNodeInfosByText("Send")
        return byDesc?.firstOrNull {
            it.isVisibleToUser && it.isClickable &&
                it.contentDescription?.toString()?.equals("Send", ignoreCase = true) == true
        }
    }

    override fun onInterrupt() {
        // No-op
    }
}
