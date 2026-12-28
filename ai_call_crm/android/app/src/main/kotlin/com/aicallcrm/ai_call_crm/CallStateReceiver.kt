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
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat
import androidx.work.BackoffPolicy
import androidx.work.Constraints
import androidx.work.Data
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.WorkManager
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
                CrmConfigStore.setLastCallState(context, "RINGING")
                CrmConfigStore.setLastDirection(context, "incoming")
                CrmConfigStore.setCallStartedAt(context, System.currentTimeMillis())

                if (number.isBlank()) {
                    number = queryLatestCallLogNumber(context)
                }
                if (number.isNotBlank()) {
                    CrmConfigStore.setLastNumber(context, number)
                    CrmConfigStore.updateSyncStatus(
                        context,
                        lastCall = "Incoming: $number",
                        status = "Ringing (fetching lead...)",
                        error = ""
                    )
                    triggerOverlayForPhone(context.applicationContext, number, "sim_call")
                } else {
                    CrmConfigStore.updateSyncStatus(
                        context,
                        lastCall = "Incoming (hidden number)",
                        status = "Waiting for CallLog",
                        error = "Broadcast number empty. Ensure READ_CALL_LOG permission is granted."
                    )
                }
            }

            TelephonyManager.EXTRA_STATE_OFFHOOK -> {
                CrmConfigStore.setLastCallState(context, "OFFHOOK")
                if (CrmConfigStore.getCallStartedAt(context) == 0L) {
                    CrmConfigStore.setCallStartedAt(context, System.currentTimeMillis())
                }
                if (prevState != "RINGING") {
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
            }

            TelephonyManager.EXTRA_STATE_IDLE -> {
                val endedAt = System.currentTimeMillis()
                val startedAt = CrmConfigStore.getCallStartedAt(context).let {
                    if (it > 0L) it else endedAt - 30_000L
                }
                var lastNumber = number
                    .ifBlank { CrmConfigStore.getLastNumber(context) }
                    .ifBlank { queryLatestCallLogNumber(context) }
                val direction = CrmConfigStore.getLastDirection(context)
                val durationSec = ((endedAt - startedAt) / 1000L).toInt().coerceAtLeast(0)

                // Always stop overlay safely on IDLE
                try {
                    context.stopService(Intent(context, CallOverlayService::class.java))
                } catch (_: Exception) {}

                if (prevState == "RINGING") {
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

                        // Look up lead first so personal/spam numbers are skipped
                        val lookup = CrmApiClient.lookupLeadByPhone(appCtx, missedNumber, autoCreate = true)
                        val lead = lookup?.optJSONObject("lead")
                        val isSpam = lead?.optBoolean("is_personal_or_spam", false) == true
                        val leadName = lead?.optString("name", "")?.takeIf {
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
                                CrmConfigStore.updateSyncStatus(
                                    appCtx,
                                    status = "Missed-call WA skipped (10m cooldown)",
                                    error = ""
                                )
                            }
                        }
                    }
                } else if (prevState == "OFFHOOK") {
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
                        showPostCallCheckInNotification(context, lastNumber)
                        val appCtx = context.applicationContext
                        val callNumber = lastNumber
                        thread {
                            val callLogId = CrmApiClient.logCallEvent(
                                appCtx, callNumber, direction, durationSec, "sim_call"
                            )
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
            val selection = if (missedOnly) "${CallLog.Calls.TYPE} = ?" else null
            val selArgs = if (missedOnly) arrayOf(CallLog.Calls.MISSED_TYPE.toString()) else null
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

    private fun triggerOverlayForPhone(ctx: Context, rawPhone: String, source: String) {
        thread {
            val result = CrmApiClient.lookupLeadByPhone(ctx, rawPhone, autoCreate = true)
            if (result == null) {
                CrmConfigStore.updateSyncStatus(
                    ctx,
                    status = "Overlay lookup failed",
                    error = "Could not reach backend for $rawPhone"
                )
                return@thread
            }
            val lead = result.optJSONObject("lead") ?: return@thread
            if (lead.optBoolean("is_personal_or_spam", false)) {
                return@thread
            }
            val collision = result.optString("collision_warning", "")

            val showIntent = Intent(ctx, CallOverlayService::class.java).apply {
                action = CallOverlayService.ACTION_SHOW
                putExtra(CallOverlayService.EXTRA_PHONE, rawPhone)
                putExtra(CallOverlayService.EXTRA_LEAD_JSON, lead.toString())
                putExtra(CallOverlayService.EXTRA_COLLISION, collision)
                putExtra(CallOverlayService.EXTRA_SOURCE, source)
            }
            try {
                ContextCompat.startForegroundService(ctx, showIntent)
            } catch (_: Exception) {}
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
        leadName: String?
    ) {
        val displayLabel = leadName ?: phone
        val template = CrmConfigStore.getMissedWaTemplate(ctx)
            .replace("{{name}}", leadName ?: "there")
            .replace("{{company_name}}", CrmConfigStore.getCompanyName(ctx))
        val waUrl = "https://wa.me/$digits?text=${URLEncoder.encode(template, "UTF-8")}"

        // Mode A (Default): Always post instant notification with "Send WhatsApp" button
        ensureAlertsChannel(ctx)
        val waIntent = Intent(Intent.ACTION_VIEW, Uri.parse(waUrl)).apply {
            flags = Intent.FLAG_ACTIVITY_NEW_TASK
        }
        val pi = PendingIntent.getActivity(
            ctx,
            (System.currentTimeMillis() % 10000).toInt(),
            waIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val nm = ctx.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        nm.notify(
            (System.currentTimeMillis() % 100000).toInt(),
            NotificationCompat.Builder(ctx, ALERTS_CHANNEL_ID)
                .setSmallIcon(android.R.drawable.sym_call_missed)
                .setContentTitle("Missed call from $displayLabel")
                .setContentText("Tap Send WhatsApp to reply instantly")
                .setPriority(NotificationCompat.PRIORITY_HIGH)
                .setAutoCancel(true)
                .setContentIntent(pi)
                .addAction(android.R.drawable.ic_dialog_email, "Send WhatsApp", pi)
                .build()
        )

        // Mode B (Optional): Auto-open WhatsApp & trigger Accessibility one-shot Send
        if (CrmConfigStore.isMissedWaAutoSendEnabled(ctx)) {
            val preferredPkg = CrmConfigStore.getWhatsappPackage(ctx)
            val fallbackPkg = if (preferredPkg == "com.whatsapp.w4b") "com.whatsapp" else "com.whatsapp.w4b"
            CrmConfigStore.armPendingWaAutoSend(ctx, digits)
            val targetIntent = Intent(Intent.ACTION_VIEW, Uri.parse(waUrl)).apply {
                flags = Intent.FLAG_ACTIVITY_NEW_TASK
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
                        status = "Missed-call WA auto-open failed",
                        error = e2.message ?: e1.message ?: "WhatsApp not available"
                    )
                }
            }
        }
        CrmConfigStore.updateSyncStatus(
            ctx,
            status = "Missed-call WA ready for $displayLabel",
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
