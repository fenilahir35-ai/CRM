package com.aicallcrm.ai_call_crm

import android.app.Notification
import android.content.Intent
import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification
import androidx.core.content.ContextCompat
import org.json.JSONObject
import kotlin.concurrent.thread

class WhatsAppCallListenerService : NotificationListenerService() {

    private val whatsappPackages = setOf("com.whatsapp", "com.whatsapp.w4b")
    private var lastTriggerAt = 0L

    override fun onNotificationPosted(sbn: StatusBarNotification?) {
        if (sbn == null) return
        if (!CrmConfigStore.isWhatsappOverlayEnabled(this)) return
        if (sbn.packageName !in whatsappPackages) return

        val notification = sbn.notification ?: return
        val isCall = notification.category == Notification.CATEGORY_CALL
        val extras = notification.extras ?: return
        val title = extras.getCharSequence(Notification.EXTRA_TITLE)?.toString()?.trim() ?: ""
        val text = extras.getCharSequence(Notification.EXTRA_TEXT)?.toString()?.trim() ?: ""

        val looksLikeIncomingCall = isCall || text.contains("incoming", ignoreCase = true) && text.contains("call", ignoreCase = true)
        if (!looksLikeIncomingCall || title.isBlank()) return

        val now = System.currentTimeMillis()
        if (now - lastTriggerAt < 5000L) return
        lastTriggerAt = now

        val phoneDigits = title.replace(Regex("[^+\\d]"), "")
        thread {
            val lookupResult = if (phoneDigits.length >= 10) {
                CrmApiClient.lookupLeadByPhone(this, phoneDigits, autoCreate = false)
            } else null

            val leadJson = lookupResult?.optJSONObject("lead") ?: JSONObject().apply {
                put("id", "")
                put("lead_code", "WA-CALL")
                put("name", title)
                put("phone", if (phoneDigits.length >= 10) phoneDigits else "WhatsApp VoIP")
                put("stage", "Contacted")
                put("deal_value", 0)
                put("owner_name", CrmConfigStore.getUserName(this@WhatsAppCallListenerService).ifBlank { "Team" })
                put("sentiment", "Warm")
                put("urgency", "Medium")
                put("last_summary", "Incoming WhatsApp call detected.\nNote: VoIP audio recording is OS-restricted.")
            }

            if (leadJson.optBoolean("is_personal_or_spam", false)) return@thread
            val collision = lookupResult?.optString("collision_warning", "") ?: ""

            val showIntent = Intent(this, CallOverlayService::class.java).apply {
                action = CallOverlayService.ACTION_SHOW
                putExtra(CallOverlayService.EXTRA_PHONE, leadJson.optString("phone"))
                putExtra(CallOverlayService.EXTRA_LEAD_JSON, leadJson.toString())
                putExtra(CallOverlayService.EXTRA_COLLISION, collision)
                putExtra(CallOverlayService.EXTRA_SOURCE, "whatsapp_call")
            }
            ContextCompat.startForegroundService(this, showIntent)
        }
    }

    override fun onNotificationRemoved(sbn: StatusBarNotification?) {
        if (sbn == null) return
        if (sbn.packageName !in whatsappPackages) return
        if (sbn.notification?.category == Notification.CATEGORY_CALL) {
            try {
                stopService(Intent(this, CallOverlayService::class.java))
            } catch (_: Exception) {}
        }
    }
}
