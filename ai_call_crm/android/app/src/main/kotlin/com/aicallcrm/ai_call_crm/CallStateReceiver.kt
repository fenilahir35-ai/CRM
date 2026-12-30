package com.aicallcrm.ai_call_crm

import android.Manifest
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.provider.CallLog
import android.telephony.TelephonyManager
import android.util.Log
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat
import androidx.work.BackoffPolicy
import androidx.work.Constraints
import androidx.work.Data
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.WorkManager
import org.json.JSONObject
import java.net.URLEncoder
import java.util.concurrent.TimeUnit
import kotlin.concurrent.thread

class CallStateReceiver : BroadcastReceiver() {

    companion object {
        private const val ALERTS_CHANNEL_ID = "ai_call_crm_alerts"
    }

    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != TelephonyManager.ACTION_PHONE_STATE_CHANGED) return
        if (!CrmConfigStore.isTrackingEnabled(context)) return

        // Multi-SIM filter check: only skip when slot extra IS explicitly present and doesn't match
        val simFilter = CrmConfigStore.getSimFilter(context)
        if (simFilter != "all") {
            val slot = when {
                intent.hasExtra("simSlot") -> intent.getIntExtra("simSlot", -1)
                intent.hasExtra("slot") -> intent.getIntExtra("slot", -1)
                intent.hasExtra("android.telephony.extra.SLOT_INDEX") ->
                    intent.getIntExtra("android.telephony.extra.SLOT_INDEX", -1)
                else -> -1
            }
            if (slot != -1) {
                if (simFilter == "sim1" && slot != 0) return
                if (simFilter == "sim2" && slot != 1) return
            }
        }

        val stateStr = intent.getStringExtra(TelephonyManager.EXTRA_STATE) ?: return
        @Suppress("DEPRECATION")
        var number = intent.getStringExtra(TelephonyManager.EXTRA_INCOMING_NUMBER) ?: ""
        val prevState = CrmConfigStore.getLastCallState(context)

        when (stateStr) {
            TelephonyManager.EXTRA_STATE_RINGING -> {
                val activeCallOffhook = CrmConfigStore.isCurrentlyOffhook(context) || prevState == "OFFHOOK"
                if (activeCallOffhook) {
                    // SECOND / BUSY INCOMING CALL (call waiting) — do NOT overwrite Call A state!
                    val activeDigits = CrmApiClient.normalizePhoneDigits(CrmConfigStore.getLastNumber(context))
                    val secondRaw = number.ifBlank { queryLatestCallLogNumber(context) }
                    val secondDigits = CrmApiClient.normalizePhoneDigits(secondRaw)
                    if (secondRaw.isNotBlank() && secondDigits != activeDigits) {
                        CrmConfigStore.setBusyCallerNumber(context, secondRaw)
                        Log.i("CallStateReceiver", "Busy/waiting second call detected from $secondRaw during active call")
                        val appCtx = context.applicationContext
                        thread {
                            try { Thread.sleep(2000) } catch (_: Exception) {}
                            if (!CrmConfigStore.isBusyWaEnabled(appCtx)) return@thread
                            val finalRaw = CrmConfigStore.getBusyCallerNumber(appCtx).ifBlank { secondRaw }
                            val digits = CrmApiClient.normalizePhoneDigits(finalRaw)
                            if (digits.isBlank() || digits == activeDigits) return@thread
                            val lookup = CrmApiClient.lookupLeadByPhone(appCtx, finalRaw, autoCreate = false)
                            val isRegistered = lookup?.optBoolean("registered", false) == true
                            val lead = lookup?.optJSONObject("lead")
                            if (CrmConfigStore.isPopupOnlyRegistered(appCtx) && (!isRegistered || lead == null)) {
                                return@thread
                            }
                            if (lead?.optBoolean("is_personal_or_spam", false) == true) return@thread
                            val leadName = lead?.optString("name", "")?.takeIf {
                                it.isNotBlank() && it != "Unknown Caller"
                            }
                            if (CrmConfigStore.canSendMissedWa(appCtx, digits)) {
                                CrmConfigStore.markMissedWaSent(appCtx, digits)
                                handleMissedCallWhatsApp(appCtx, finalRaw, digits, leadName, isBusy = true)
                            } else {
                                Log.i("CallStateReceiver", "Busy-call WA duplicate broadcast debounced (2s) for $digits")
                            }
                        }
                    }
                    return
                }

                CrmConfigStore.setLastCallState(context, "RINGING")
                CrmConfigStore.setWasRinging(context, true)
                CrmConfigStore.setWasOffhook(context, false)
                CrmConfigStore.setCurrentlyOffhook(context, false)
                CrmConfigStore.setBusyCallerNumber(context, "")
                CrmConfigStore.setLastDirection(context, "incoming")
                CrmConfigStore.setCallStartedAt(context, System.currentTimeMillis())

                if (number.isBlank()) {
                    number = queryLatestCallLogNumber(context)
                }
                if (number.isNotBlank()) {
                    CrmConfigStore.setLastNumber(context, number)
                    triggerOverlayForPhone(context.applicationContext, number)
                }
                // STRICT REGISTERED-ONLY: never show a blank/placeholder popup for unknown numbers
            }

            TelephonyManager.EXTRA_STATE_OFFHOOK -> {
                val cameFromRing = CrmConfigStore.wasRinging(context) || prevState == "RINGING"
                CrmConfigStore.setLastCallState(context, "OFFHOOK")
                CrmConfigStore.setWasOffhook(context, true)
                CrmConfigStore.setCurrentlyOffhook(context, true)
                if (CrmConfigStore.getCallStartedAt(context) == 0L) {
                    CrmConfigStore.setCallStartedAt(context, System.currentTimeMillis())
                }
                if (!cameFromRing) {
                    CrmConfigStore.setLastDirection(context, "outgoing")
                }
                if (number.isBlank()) {
                    number = CrmConfigStore.getLastNumber(context).ifBlank {
                        queryLatestCallLogNumber(context)
                    }
                }
                if (number.isNotBlank()) {
                    CrmConfigStore.setLastNumber(context, number)
                }

                // Start automatic in-app call recording when call connects (OFFHOOK)
                val recNumber = number.ifBlank { CrmConfigStore.getLastNumber(context) }
                val recIntent = Intent(context, CallRecordingService::class.java).apply {
                    action = CallRecordingService.ACTION_START
                    putExtra(CallRecordingService.EXTRA_PHONE, recNumber)
                    putExtra(CallRecordingService.EXTRA_DIRECTION, CrmConfigStore.getLastDirection(context))
                    putExtra(CallRecordingService.EXTRA_STARTED_AT, CrmConfigStore.getCallStartedAt(context))
                }
                try {
                    ContextCompat.startForegroundService(context, recIntent)
                } catch (_: Exception) {}
            }

            TelephonyManager.EXTRA_STATE_IDLE -> {
                val endedAt = System.currentTimeMillis()
                val startedAt = CrmConfigStore.getCallStartedAt(context).let {
                    if (it > 0L) it else endedAt - 30_000L
                }
                val wasRinging = CrmConfigStore.wasRinging(context) || prevState == "RINGING"
                val wasOffhook = CrmConfigStore.wasOffhook(context) || prevState == "OFFHOOK"
                var lastNumber = number
                    .ifBlank { CrmConfigStore.getLastNumber(context) }
                    .ifBlank { queryLatestCallLogNumber(context) }
                val direction = CrmConfigStore.getLastDirection(context)
                val durationSec = ((endedAt - startedAt) / 1000L).toInt().coerceAtLeast(0)

                // Reset persisted state cleanly
                CrmConfigStore.setLastCallState(context, "IDLE")
                CrmConfigStore.setWasRinging(context, false)
                CrmConfigStore.setWasOffhook(context, false)
                CrmConfigStore.setCurrentlyOffhook(context, false)
                CrmConfigStore.setBusyCallerNumber(context, "")
                CrmConfigStore.setCallStartedAt(context, 0L)

                // Always stop overlay safely on IDLE
                try {
                    context.stopService(Intent(context, CallOverlayService::class.java))
                } catch (_: Exception) {}

                // Stop automatic in-app recording safely (triggers upload attached to same call log)
                if (wasOffhook) {
                    val stopRecIntent = Intent(context, CallRecordingService::class.java).apply {
                        action = CallRecordingService.ACTION_STOP
                        putExtra(CallRecordingService.EXTRA_PHONE, lastNumber)
                        putExtra(CallRecordingService.EXTRA_DIRECTION, direction)
                        putExtra(CallRecordingService.EXTRA_CALL_LOG_ID, CrmConfigStore.getLastCallLogId(context))
                    }
                    try {
                        context.startService(stopRecIntent)
                    } catch (_: Exception) {}
                }

                if (wasRinging && !wasOffhook) {
                    val initialNumber = lastNumber
                    val appCtx = context.applicationContext
                    CrmConfigStore.updateSyncStatus(
                        context,
                        lastCall = "Missed: ${initialNumber.ifBlank { "looking up..." }}",
                        status = "Processing missed call...",
                        error = ""
                    )
                    thread {
                        // On Android 9–15+, wait 1.5s if broadcast extra was empty so CallLog writes MISSED_TYPE
                        val missedNumber = if (initialNumber.isNotBlank()) {
                            initialNumber
                        } else {
                            try { Thread.sleep(1500) } catch (_: Exception) {}
                            queryLatestCallLogNumber(appCtx, missedOnly = true)
                        }
                        if (missedNumber.isBlank()) {
                            CrmConfigStore.updateSyncStatus(
                                appCtx,
                                status = "Missed call number unavailable",
                                error = "Grant READ_CALL_LOG permission to detect caller numbers."
                            )
                            return@thread
                        }

                        // STRICT RULE: Only handle registered CRM contacts (never auto-create)
                        val lookup = CrmApiClient.lookupLeadByPhone(appCtx, missedNumber, autoCreate = false)
                        val isRegistered = lookup?.optBoolean("registered", false) == true
                        val lead = lookup?.optJSONObject("lead")
                        if (!isRegistered || lead == null) {
                            CrmConfigStore.updateSyncStatus(
                                appCtx,
                                status = "Ignored unregistered missed call",
                                error = ""
                            )
                            return@thread
                        }
                        val isSpam = lead.optBoolean("is_personal_or_spam", false)
                        val leadName = lead.optString("name", "").takeIf {
                            it.isNotBlank() && it != "Unknown Caller"
                        }

                        if (!isSpam) {
                            CrmApiClient.logCallEvent(appCtx, missedNumber, "missed", 0, "sim_call")
                        }

                        if (!isSpam && CrmConfigStore.isMissedWaEnabled(appCtx)) {
                            val digits = CrmApiClient.normalizePhoneDigits(missedNumber)
                            if (CrmConfigStore.canSendMissedWa(appCtx, digits)) {
                                CrmConfigStore.markMissedWaSent(appCtx, digits)
                                handleMissedCallWhatsApp(appCtx, missedNumber, digits, leadName)
                            } else {
                                Log.i("CallStateReceiver", "Missed-call WA duplicate broadcast debounced (2s) for $digits")
                                CrmConfigStore.updateSyncStatus(
                                    appCtx,
                                    status = "Duplicate call broadcast debounced",
                                    error = ""
                                )
                            }
                        }
                    }
                } else if (wasOffhook) {
                    if (lastNumber.isBlank()) {
                        lastNumber = queryLatestCallLogNumber(context)
                    }
                    CrmConfigStore.updateSyncStatus(
                        context,
                        lastCall = "$direction: ${lastNumber.ifBlank { "unknown" }} (${durationSec}s)",
                        status = "Saving call & scanning recording in 6s...",
                        error = ""
                    )
                    if (lastNumber.isNotBlank() && durationSec > 0) {
                        val appCtx = context.applicationContext
                        val callNumber = lastNumber
                        thread {
                            // STRICT RULE: Only log & scan recordings for registered CRM contacts
                            val lookup = CrmApiClient.lookupLeadByPhone(appCtx, callNumber, autoCreate = false)
                            val isRegistered = lookup?.optBoolean("registered", false) == true
                            val lead = lookup?.optJSONObject("lead")
                            if (!isRegistered || lead == null || lead.optBoolean("is_personal_or_spam", false)) {
                                CrmConfigStore.updateSyncStatus(
                                    appCtx,
                                    status = "Ignored unregistered call",
                                    error = ""
                                )
                                return@thread
                            }
                            showPostCallCheckInNotification(appCtx, callNumber)
                            val callLogId = CrmApiClient.logCallEvent(
                                appCtx, callNumber, direction, durationSec, "sim_call"
                            )
                            CrmConfigStore.setLastCallLogId(appCtx, callLogId ?: "")
                            enqueueRecordingUpload(
                                appCtx, callNumber, direction, durationSec, startedAt, endedAt, callLogId
                            )
                        }
                    }
                }

                CrmConfigStore.setLastCallState(context, "IDLE")
                CrmConfigStore.setCallStartedAt(context, 0L)
            }
        }
    }

    private fun queryLatestCallLogNumber(ctx: Context, missedOnly: Boolean = false): String {
        val granted = ContextCompat.checkSelfPermission(
            ctx, Manifest.permission.READ_CALL_LOG
        ) == PackageManager.PERMISSION_GRANTED
        if (!granted) return ""
        return try {
            val selection = if (missedOnly) {
                "${CallLog.Calls.TYPE} IN (?, ?)"
            } else null
            val selArgs = if (missedOnly) {
                arrayOf(
                    CallLog.Calls.MISSED_TYPE.toString(),
                    CallLog.Calls.REJECTED_TYPE.toString()
                )
            } else null
            val cursor = ctx.contentResolver.query(
                CallLog.Calls.CONTENT_URI,
                arrayOf(CallLog.Calls.NUMBER, CallLog.Calls.DATE),
                selection,
                selArgs,
                "${CallLog.Calls.DATE} DESC"
            )
            cursor?.use {
                if (it.moveToFirst()) {
                    it.getString(0)?.trim() ?: ""
                } else ""
            } ?: ""
        } catch (_: Exception) {
            ""
        }
    }

    private fun showOverlayCard(ctx: Context, phone: String, lead: JSONObject, collision: String = "", token: Long = CallOverlayService.activeCallToken) {
        val showIntent = Intent(ctx, CallOverlayService::class.java).apply {
            action = CallOverlayService.ACTION_SHOW
            putExtra(CallOverlayService.EXTRA_PHONE, phone)
            putExtra(CallOverlayService.EXTRA_LEAD_JSON, lead.toString())
            putExtra(CallOverlayService.EXTRA_COLLISION, collision)
            putExtra(CallOverlayService.EXTRA_CALL_TOKEN, token)
        }
        try {
            ContextCompat.startForegroundService(ctx, showIntent)
        } catch (_: Exception) {}
    }

    private fun triggerOverlayForPhone(ctx: Context, rawPhone: String) {
        val callToken = ++CallOverlayService.activeCallToken

        // STEP 1: Cache-first instant render (~0ms) ONLY for registered, non-spam leads
        val cachedLead = CrmConfigStore.getCachedLeadByPhone(ctx, rawPhone)
        if (cachedLead != null &&
            cachedLead.optString("id", "").isNotBlank() &&
            !cachedLead.optBoolean("is_personal_or_spam", false)
        ) {
            showOverlayCard(ctx, rawPhone, cachedLead, token = callToken)
        }
        // STRICT REGISTERED-ONLY: if NOT found in cache, show ZERO popup until backend confirms!

        // STEP 2: Background live refresh (3s connect / 4s read)
        thread {
            val result = CrmApiClient.lookupLeadByPhone(ctx, rawPhone, autoCreate = false)
            // Ignore stale response if another call arrived meanwhile
            if (callToken != CallOverlayService.activeCallToken) return@thread

            val isRegistered = result?.optBoolean("registered", false) == true
            val lead = result?.optJSONObject("lead")
            if (!isRegistered || lead == null || lead.optBoolean("is_personal_or_spam", false)) {
                // Ensure no popup is shown for unregistered, spam, or failed lookups
                try {
                    ctx.stopService(Intent(ctx, CallOverlayService::class.java))
                } catch (_: Exception) {}
                return@thread
            }

            CrmConfigStore.upsertCachedLead(ctx, lead)
            val collision = result.optString("collision_warning", "")
            showOverlayCard(ctx, rawPhone, lead, collision, token = callToken)
        }
    }

    private fun enqueueRecordingUpload(
        ctx: Context,
        phone: String,
        direction: String,
        durationSeconds: Int,
        startedAt: Long,
        endedAt: Long,
        callLogId: String? = null
    ) {
        val data = Data.Builder()
            .putString("phone", phone)
            .putString("direction", direction)
            .putInt("duration_seconds", durationSeconds)
            .putLong("call_started_at", startedAt)
            .putLong("call_ended_at", endedAt)
            .putString("call_log_id", callLogId ?: "")
            .build()

        val req = OneTimeWorkRequestBuilder<CallRecordingUploadWorker>()
            .setInitialDelay(6, TimeUnit.SECONDS) // Wait for dialer to flush recording file
            .setConstraints(
                Constraints.Builder()
                    .setRequiredNetworkType(NetworkType.CONNECTED)
                    .build()
            )
            .setBackoffCriteria(BackoffPolicy.LINEAR, 15, TimeUnit.SECONDS)
            .setInputData(data)
            .build()

        WorkManager.getInstance(ctx).enqueue(req)
    }

    private fun ensureAlertsChannel(ctx: Context) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val nm = ctx.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            val ch = NotificationChannel(
                ALERTS_CHANNEL_ID,
                "Call Alerts & Follow-ups",
                NotificationManager.IMPORTANCE_HIGH
            )
            nm.createNotificationChannel(ch)
        }
    }

    private fun handleMissedCallWhatsApp(
        ctx: Context,
        phone: String,
        digits: String,
        leadName: String?,
        isBusy: Boolean = false
    ) {
        val displayLabel = leadName ?: phone
        val company = CrmConfigStore.getCompanyName(ctx).trim().ifBlank { "FireVy Co." }
        val rawTemplate = if (isBusy) {
            CrmConfigStore.getBusyWaTemplate(ctx)
        } else {
            CrmConfigStore.getMissedWaTemplate(ctx)
        }
        val template = rawTemplate
            .replace("{{name}}", leadName ?: "there")
            .replace("{{company_name}}", company)
            .replace(Regex("\\s+-\\s*$"), "")
            .trim()

        // TIER 1: 100% silent background send via backend WhatsApp Cloud API (zero screen flash!)
        val sentSilently = CrmApiClient.sendAutoWhatsapp(
            ctx = ctx,
            phone = digits,
            type = if (isBusy) "busy" else "missed",
            message = template
        )
        ensureAlertsChannel(ctx)
        val nm = ctx.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        if (sentSilently) {
            nm.notify(
                (System.currentTimeMillis() % 100000).toInt(),
                NotificationCompat.Builder(ctx, ALERTS_CHANNEL_ID)
                    .setSmallIcon(android.R.drawable.ic_dialog_email)
                    .setContentTitle(if (isBusy) "Busy WhatsApp sent to $displayLabel" else "WhatsApp sent to $displayLabel")
                    .setContentText(template)
                    .setPriority(NotificationCompat.PRIORITY_LOW)
                    .setAutoCancel(true)
                    .build()
            )
            CrmConfigStore.updateSyncStatus(
                ctx,
                status = if (isBusy) "Silently sent busy WA to $displayLabel" else "Silently sent missed WA to $displayLabel",
                error = ""
            )
            return
        }

        // TIER 2 FALLBACK: Notification + Accessibility auto-send (when Cloud API env vars are not set yet)
        val waUrl = "https://wa.me/$digits?text=${URLEncoder.encode(template, "UTF-8")}"

        // Instant high-priority notification with one-tap "Send WhatsApp" button
        val waIntent = Intent(Intent.ACTION_VIEW, Uri.parse(waUrl)).apply {
            flags = Intent.FLAG_ACTIVITY_NEW_TASK
        }
        val pi = PendingIntent.getActivity(
            ctx,
            (System.currentTimeMillis() % 10000).toInt(),
            waIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val notifTitle = if (isBusy) {
            "Busy WhatsApp reply for $displayLabel"
        } else {
            "Missed call from $displayLabel"
        }
        nm.notify(
            (System.currentTimeMillis() % 100000).toInt(),
            NotificationCompat.Builder(ctx, ALERTS_CHANNEL_ID)
                .setSmallIcon(android.R.drawable.sym_call_missed)
                .setContentTitle(notifTitle)
                .setContentText("Tap Send WhatsApp to reply instantly")
                .setPriority(NotificationCompat.PRIORITY_HIGH)
                .setAutoCancel(true)
                .setContentIntent(pi)
                .addAction(android.R.drawable.ic_dialog_email, "Send WhatsApp", pi)
                .build()
        )
        // Mode B (Auto-Send via Accessibility Service when enabled)
        if (CrmConfigStore.isMissedWaAutoSendEnabled(ctx)) {
            val preferredPkg = CrmConfigStore.getWhatsappPackage(ctx)
            val fallbackPkg = if (preferredPkg == "com.whatsapp.w4b") "com.whatsapp" else "com.whatsapp.w4b"
            CrmConfigStore.armPendingWaAutoSend(ctx, digits, template)
            val targetIntent = Intent(Intent.ACTION_VIEW, Uri.parse(waUrl)).apply {
                flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP
                setPackage(preferredPkg)
            }
            try {
                ctx.startActivity(targetIntent)
            } catch (e1: Exception) {
                try {
                    targetIntent.setPackage(fallbackPkg)
                    ctx.startActivity(targetIntent)
                } catch (e2: Exception) {
                    CrmConfigStore.clearPendingWaAutoSend(ctx)
                    CrmConfigStore.updateSyncStatus(
                        ctx,
                        status = if (isBusy) "Busy WA auto-open failed" else "Missed-call WA auto-open failed",
                        error = e2.message ?: e1.message ?: "WhatsApp not available"
                    )
                }
            }
        }
        CrmConfigStore.updateSyncStatus(
            ctx,
            status = if (isBusy) "Busy WA ready for $displayLabel" else "Missed-call WA ready for $displayLabel",
            error = ""
        )
    }

    private fun showPostCallCheckInNotification(ctx: Context, phone: String) {
        ensureAlertsChannel(ctx)
        val openIntent = Intent(ctx, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP
        }
        val pi = PendingIntent.getActivity(
            ctx,
            (System.currentTimeMillis() % 10000).toInt(),
            openIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val nm = ctx.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        nm.notify(
            4202,
            NotificationCompat.Builder(ctx, ALERTS_CHANNEL_ID)
                .setSmallIcon(android.R.drawable.stat_sys_phone_call)
                .setContentTitle("Call ended: $phone")
                .setContentText("Scanning dialer recording folder & syncing...")
                .setAutoCancel(true)
                .setContentIntent(pi)
                .build()
        )
    }
}
