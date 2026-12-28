package com.aicallcrm.ai_call_crm

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.graphics.Color
import android.graphics.PixelFormat
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.net.Uri
import android.os.Build
import android.os.IBinder
import android.provider.Settings
import android.text.TextUtils
import android.util.TypedValue
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import android.view.WindowManager
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.Toast
import androidx.core.app.NotificationCompat
import org.json.JSONObject
import java.text.NumberFormat
import java.util.Locale

class CallOverlayService : Service() {

    companion object {
        const val ACTION_SHOW = "com.aicallcrm.overlay.SHOW"
        const val ACTION_HIDE = "com.aicallcrm.overlay.HIDE"
        const val EXTRA_PHONE = "extra_phone"
        const val EXTRA_LEAD_JSON = "extra_lead_json"
        const val EXTRA_COLLISION = "extra_collision"
        const val EXTRA_SOURCE = "extra_source"
        private const val CHANNEL_ID = "ai_call_crm_overlay_channel"
        private const val NOTIF_ID = 4101
    }

    private var windowManager: WindowManager? = null
    private var overlayView: View? = null
    private var detailsExpanded = false

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        windowManager = getSystemService(Context.WINDOW_SERVICE) as WindowManager
        createNotificationChannel()
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            ACTION_HIDE -> {
                removeOverlay()
                try { stopForeground(STOP_FOREGROUND_REMOVE) } catch (_: Exception) {}
                stopSelf()
                return START_NOT_STICKY
            }
            ACTION_SHOW -> {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M && !Settings.canDrawOverlays(this)) {
                    stopSelf()
                    return START_NOT_STICKY
                }
                val notif = NotificationCompat.Builder(this, CHANNEL_ID)
                    .setSmallIcon(android.R.drawable.sym_call_incoming)
                    .setContentTitle("AI Call CRM Active")
                    .setContentText("Showing compact caller card")
                    .setPriority(NotificationCompat.PRIORITY_LOW)
                    .setOngoing(true)
                    .build()
                try {
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                        startForeground(NOTIF_ID, notif, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC)
                    } else {
                        startForeground(NOTIF_ID, notif)
                    }
                } catch (_: Exception) {
                    stopSelf()
                    return START_NOT_STICKY
                }

                val phone = intent.getStringExtra(EXTRA_PHONE) ?: ""
                val leadJsonStr = intent.getStringExtra(EXTRA_LEAD_JSON) ?: "{}"
                val collision = intent.getStringExtra(EXTRA_COLLISION) ?: ""
                val source = intent.getStringExtra(EXTRA_SOURCE) ?: "sim_call"
                val lead = try { JSONObject(leadJsonStr) } catch (_: Exception) { JSONObject() }
                showOverlay(phone, lead, collision, source)
            }
        }
        return START_NOT_STICKY
    }

    private fun dp(value: Int): Int =
        TypedValue.applyDimension(
            TypedValue.COMPLEX_UNIT_DIP,
            value.toFloat(),
            resources.displayMetrics
        ).toInt()

    private fun roundedBg(colorHex: String, radiusDp: Int, strokeColorHex: String? = null): GradientDrawable {
        return GradientDrawable().apply {
            shape = GradientDrawable.RECTANGLE
            cornerRadius = dp(radiusDp).toFloat()
            setColor(Color.parseColor(colorHex))
            if (strokeColorHex != null) {
                setStroke(dp(1), Color.parseColor(strokeColorHex))
            }
        }
    }

    private fun formatInr(value: Double): String {
        return try {
            val nf = NumberFormat.getCurrencyInstance(Locale("en", "IN"))
            nf.maximumFractionDigits = 0
            nf.format(value)
        } catch (_: Exception) {
            "₹${value.toLong()}"
        }
    }

    private fun sentimentColor(sentiment: String): String = when (sentiment) {
        "Hot" -> "#16A34A"
        "Warm" -> "#D97706"
        "Frustrated" -> "#DC2626"
        "Cold" -> "#64748B"
        else -> "#2563EB"
    }

    private fun showOverlay(phone: String, lead: JSONObject, collision: String, source: String) {
        removeOverlay()

        val leadId = lead.optString("id", "")
        val leadCode = lead.optString("lead_code", "NEW")
        val name = lead.optString("name", "Unknown Caller").ifBlank { "Unknown Caller" }
        val displayPhone = lead.optString("phone", phone).ifBlank { phone }
        val stage = lead.optString("stage", "New")
        val value = lead.optDouble("deal_value", 0.0)
        val sentiment = lead.optString("sentiment", "Warm").ifBlank { "Warm" }
        val lastPromise = lead.optString("last_promise", "")
        val lastSummary = lead.optString("last_summary", "")
        val nextAction = lead.optString("next_action", "")

        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            background = roundedBg("#FFFFFF", 14, "#CBD5E1")
            elevation = dp(10).toFloat()
            clipToOutline = true
        }

        // Compact draggable header: Client Name • LEAD_CODE + X
        val header = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(dp(10), dp(7), dp(8), dp(7))
            background = GradientDrawable().apply {
                shape = GradientDrawable.RECTANGLE
                cornerRadii = floatArrayOf(
                    dp(14).toFloat(), dp(14).toFloat(),
                    dp(14).toFloat(), dp(14).toFloat(),
                    0f, 0f, 0f, 0f
                )
                setColor(Color.parseColor("#2563EB"))
            }
        }
        val titleCol = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f)
        }
        val srcTag = if (source == "whatsapp_call") " (WA)" else ""
        titleCol.addView(TextView(this).apply {
            text = "$name$srcTag"
            setTextColor(Color.WHITE)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 13f)
            typeface = Typeface.DEFAULT_BOLD
            maxLines = 1
            ellipsize = TextUtils.TruncateAt.END
            layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f)
        })
        titleCol.addView(TextView(this).apply {
            text = leadCode
            setTextColor(Color.parseColor("#DBEAFE"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 10.5f)
            typeface = Typeface.DEFAULT_BOLD
            setPadding(dp(6), 0, dp(6), 0)
        })
        val closeBtn = TextView(this).apply {
            text = "✕"
            setTextColor(Color.WHITE)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 14f)
            typeface = Typeface.DEFAULT_BOLD
            setPadding(dp(6), dp(0), dp(4), dp(0))
            setOnClickListener {
                removeOverlay()
                try { stopForeground(STOP_FOREGROUND_REMOVE) } catch (_: Exception) {}
                stopSelf()
            }
        }
        header.addView(titleCol)
        header.addView(closeBtn)
        root.addView(header)

        val body = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(10), dp(8), dp(10), dp(8))
        }

        // Optional compact collision alert
        if (collision.isNotBlank()) {
            body.addView(TextView(this).apply {
                text = "⚠ $collision"
                setTextColor(Color.parseColor("#991B1B"))
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 10.5f)
                typeface = Typeface.DEFAULT_BOLD
                background = roundedBg("#FEE2E2", 7)
                setPadding(dp(7), dp(4), dp(7), dp(4))
                maxLines = 1
                ellipsize = TextUtils.TruncateAt.END
                layoutParams = LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.MATCH_PARENT,
                    LinearLayout.LayoutParams.WRAP_CONTENT
                ).apply { bottomMargin = dp(6) }
            })
        }

        // Single compact row: Stage chip • Deal Value • Sentiment dot
        val infoRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            ).apply { bottomMargin = dp(6) }
        }
        infoRow.addView(TextView(this).apply {
            text = stage
            setTextColor(Color.parseColor("#1D4ED8"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 10.5f)
            typeface = Typeface.DEFAULT_BOLD
            background = roundedBg("#EFF6FF", 6)
            setPadding(dp(7), dp(3), dp(7), dp(3))
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            ).apply { marginEnd = dp(6) }
        })
        infoRow.addView(TextView(this).apply {
            text = formatInr(value)
            setTextColor(Color.parseColor("#047857"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 11f)
            typeface = Typeface.DEFAULT_BOLD
            background = roundedBg("#ECFDF5", 6)
            setPadding(dp(7), dp(3), dp(7), dp(3))
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            ).apply { marginEnd = dp(6) }
        })
        infoRow.addView(TextView(this).apply {
            text = "● $sentiment"
            setTextColor(Color.parseColor(sentimentColor(sentiment)))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 10.5f)
            typeface = Typeface.DEFAULT_BOLD
            maxLines = 1
        })
        body.addView(infoRow)

        // Short 1–2 line snippet (expandable via Details)
        val snippetText = when {
            lastPromise.isNotBlank() -> "★ $lastPromise"
            lastSummary.isNotBlank() -> lastSummary.replace("\n", " • ")
            else -> displayPhone
        }
        val snippetView = TextView(this).apply {
            text = snippetText
            setTextColor(if (lastPromise.isNotBlank()) Color.parseColor("#854D0E") else Color.parseColor("#334155"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 11f)
            maxLines = 2
            ellipsize = TextUtils.TruncateAt.END
            background = roundedBg(if (lastPromise.isNotBlank()) "#FEF9C3" else "#F8FAFC", 7)
            setPadding(dp(8), dp(5), dp(8), dp(5))
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            ).apply { bottomMargin = dp(7) }
        }
        body.addView(snippetView)

        // Extra expandable details
        val extraBox = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            visibility = View.GONE
            background = roundedBg("#F8FAFC", 7, "#E2E8F0")
            setPadding(dp(8), dp(6), dp(8), dp(6))
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            ).apply { bottomMargin = dp(7) }
        }
        extraBox.addView(TextView(this).apply {
            text = buildString {
                append(displayPhone)
                if (lastSummary.isNotBlank()) append("\n\n").append(lastSummary)
                if (nextAction.isNotBlank()) append("\nNext: ").append(nextAction)
            }
            setTextColor(Color.parseColor("#334155"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 10.5f)
        })
        body.addView(extraBox)

        // Compact bottom actions: Open CRM, WA, Details
        fun compactBtn(label: String, bgHex: String, fgHex: String, onClick: () -> Unit): TextView {
            return TextView(this).apply {
                text = label
                gravity = Gravity.CENTER
                setTextColor(Color.parseColor(fgHex))
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 10.5f)
                typeface = Typeface.DEFAULT_BOLD
                background = roundedBg(bgHex, 7)
                setPadding(dp(4), dp(6), dp(4), dp(6))
                layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f).apply {
                    marginEnd = dp(4)
                }
                setOnClickListener { onClick() }
            }
        }

        val btnRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
        }
        btnRow.addView(compactBtn("Open CRM", "#2563EB", "#FFFFFF") {
            val openIntent = Intent(this, MainActivity::class.java).apply {
                flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP
                putExtra("open_lead_id", leadId)
            }
            startActivity(openIntent)
            removeOverlay()
            stopSelf()
        })
        btnRow.addView(compactBtn("WA", "#16A34A", "#FFFFFF") {
            val digits = CrmApiClient.normalizePhoneDigits(displayPhone)
            val waIntent = Intent(Intent.ACTION_VIEW, Uri.parse("https://wa.me/$digits")).apply {
                flags = Intent.FLAG_ACTIVITY_NEW_TASK
            }
            try { startActivity(waIntent) } catch (_: Exception) {
                Toast.makeText(this, "WhatsApp not available", Toast.LENGTH_SHORT).show()
            }
        })
        btnRow.addView(compactBtn("Details", "#E2E8F0", "#0F172A") {
            detailsExpanded = !detailsExpanded
            extraBox.visibility = if (detailsExpanded) View.VISIBLE else View.GONE
            snippetView.maxLines = if (detailsExpanded) 5 else 2
        })
        body.addView(btnRow)
        root.addView(body)

        val type = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
        } else {
            @Suppress("DEPRECATION")
            WindowManager.LayoutParams.TYPE_PHONE
        }

        val widthPx = minOf((resources.displayMetrics.widthPixels * 0.84).toInt(), dp(330))
        val params = WindowManager.LayoutParams(
            widthPx,
            WindowManager.LayoutParams.WRAP_CONTENT,
            type,
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED,
            PixelFormat.TRANSLUCENT
        ).apply {
            gravity = Gravity.TOP or Gravity.CENTER_HORIZONTAL
            y = dp(64)
        }

        var initialX = 0
        var initialY = 0
        var initialTouchX = 0f
        var initialTouchY = 0f
        header.setOnTouchListener { _, event ->
            when (event.action) {
                MotionEvent.ACTION_DOWN -> {
                    initialX = params.x
                    initialY = params.y
                    initialTouchX = event.rawX
                    initialTouchY = event.rawY
                    true
                }
                MotionEvent.ACTION_MOVE -> {
                    params.x = initialX + (event.rawX - initialTouchX).toInt()
                    params.y = initialY + (event.rawY - initialTouchY).toInt()
                    try { windowManager?.updateViewLayout(root, params) } catch (_: Exception) {}
                    true
                }
                else -> false
            }
        }

        overlayView = root
        try {
            windowManager?.addView(root, params)
        } catch (_: Exception) {
            removeOverlay()
        }
    }

    private fun removeOverlay() {
        overlayView?.let {
            try { windowManager?.removeView(it) } catch (_: Exception) {}
        }
        overlayView = null
        detailsExpanded = false
    }

    override fun onDestroy() {
        removeOverlay()
        super.onDestroy()
    }

    private fun createNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            val ch = NotificationChannel(CHANNEL_ID, "Caller ID Overlay", NotificationManager.IMPORTANCE_LOW)
            nm.createNotificationChannel(ch)
        }
    }
}
