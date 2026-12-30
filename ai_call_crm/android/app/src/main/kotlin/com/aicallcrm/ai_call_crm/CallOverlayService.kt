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
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.provider.Settings
import android.text.TextUtils
import android.util.TypedValue
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import android.view.WindowManager
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import android.widget.Toast
import androidx.core.app.NotificationCompat
import org.json.JSONArray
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
        const val EXTRA_CALL_TOKEN = "extra_call_token"
        private const val CHANNEL_ID = "ai_call_crm_overlay_channel"
        private const val NOTIF_ID = 4101

        @Volatile
        var activeCallToken: Long = 0L
    }

    private var windowManager: WindowManager? = null
    private var overlayView: View? = null
    private val mainHandler = Handler(Looper.getMainLooper())
    private var expanded = false

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        windowManager = getSystemService(Context.WINDOW_SERVICE) as WindowManager
        createNotificationChannel()
        promoteToForeground()
    }

    private fun promoteToForeground() {
        val notif = NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(android.R.drawable.sym_call_incoming)
            .setContentTitle("AI Call CRM Active")
            .setContentText("Showing incoming caller details")
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .setOngoing(true)
            .build()
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                startForeground(NOTIF_ID, notif, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC)
            } else {
                startForeground(NOTIF_ID, notif)
            }
        } catch (_: Exception) {}
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            ACTION_HIDE -> {
                activeCallToken += 1L
                mainHandler.post {
                    removeOverlay()
                    try { stopForeground(STOP_FOREGROUND_REMOVE) } catch (_: Exception) {}
                    stopSelf()
                }
                return START_NOT_STICKY
            }
            ACTION_SHOW -> {
                promoteToForeground()
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M && !Settings.canDrawOverlays(this)) {
                    stopSelf()
                    return START_NOT_STICKY
                }
                val token = intent.getLongExtra(EXTRA_CALL_TOKEN, activeCallToken)
                // Discard stale API responses from a previous call
                if (token < activeCallToken) {
                    return START_NOT_STICKY
                }
                activeCallToken = token

                val phone = safeText(intent.getStringExtra(EXTRA_PHONE))
                val leadJsonStr = intent.getStringExtra(EXTRA_LEAD_JSON) ?: "{}"
                val collision = safeText(intent.getStringExtra(EXTRA_COLLISION))
                val lead = try { JSONObject(leadJsonStr) } catch (_: Exception) { JSONObject() }
                mainHandler.post { showOverlay(phone, lead, collision) }
            }
        }
        return START_NOT_STICKY
    }

    private fun safeText(value: String?): String {
        val v = (value ?: "").trim()
        return if (v.equals("null", ignoreCase = true)) "" else v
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
            val nf = NumberFormat.getNumberInstance(Locale("en", "IN"))
            nf.maximumFractionDigits = 0
            "\u20B9${nf.format(value)}"
        } catch (_: Exception) {
            "\u20B9${value.toLong()}"
        }
    }

    private fun sentimentColor(sentiment: String): String = when (sentiment) {
        "Hot" -> "#10B981"
        "Warm" -> "#F59E0B"
        "Frustrated" -> "#EF4444"
        "Cold" -> "#64748B"
        else -> "#2563EB"
    }

    private fun jsonArrayToBullets(arr: JSONArray?): String {
        if (arr == null || arr.length() == 0) return ""
        return (0 until arr.length())
            .mapNotNull { i -> safeText(arr.optString(i)).takeIf { it.isNotEmpty() } }
            .joinToString("\n") { "\u2022 $it" }
    }

    private fun showOverlay(phone: String, lead: JSONObject, collision: String) {
        removeOverlay()
        expanded = false

        val leadId = safeText(lead.optString("id"))
        val leadCode = safeText(lead.optString("lead_code")).ifEmpty { "CALL" }
        val name = safeText(lead.optString("name")).ifEmpty { "Incoming Call" }
        val company = safeText(lead.optString("company"))
        val rawPhone = safeText(lead.optString("phone")).ifEmpty { phone }
        val displayPhone = if (rawPhone == "+91" || rawPhone.length < 4) "Incoming Call" else rawPhone
        val stage = safeText(lead.optString("stage")).ifEmpty { "New" }
        val value = lead.optDouble("deal_value", 0.0).let { if (it.isNaN()) 0.0 else it }
        val sentiment = safeText(lead.optString("sentiment")).ifEmpty { "Warm" }
        val urgency = safeText(lead.optString("urgency")).ifEmpty { "Medium" }
        val lastPromise = safeText(lead.optString("last_promise"))
        val lastSummary = safeText(lead.optString("last_summary"))
        val nextAction = safeText(lead.optString("next_action"))
        val lastTalked = safeText(lead.optString("last_talked_at")).take(10)
        val reqBullets = jsonArrayToBullets(lead.optJSONArray("requirements"))
        val painBullets = jsonArrayToBullets(lead.optJSONArray("pain_points"))
        val lastProjObj = lead.optJSONObject("last_called_project")
        val otherProjectsCount = lead.optInt("other_projects_count", 0)
        val projectsArr = lead.optJSONArray("active_projects_summary")
        val effectiveOtherCount = if (otherProjectsCount > 0) otherProjectsCount else maxOf((projectsArr?.length() ?: 0) - 1, 0)

        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            background = roundedBg("#FFFFFF", 18, "#CBD5E1")
            elevation = dp(14).toFloat()
            clipToOutline = true
            alpha = 0f
        }

        // Draggable header (NO Close X button — auto-dismisses on IDLE)
        val header = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(15), dp(12), dp(15), dp(12))
            background = GradientDrawable().apply {
                shape = GradientDrawable.RECTANGLE
                cornerRadii = floatArrayOf(
                    dp(18).toFloat(), dp(18).toFloat(),
                    dp(18).toFloat(), dp(18).toFloat(),
                    0f, 0f, 0f, 0f
                )
                setColor(Color.parseColor("#2563EB"))
            }
        }
        header.addView(TextView(this).apply {
            text = name
            setTextColor(Color.WHITE)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 17.5f)
            typeface = Typeface.DEFAULT_BOLD
            maxLines = 1
            ellipsize = TextUtils.TruncateAt.END
        })
        header.addView(TextView(this).apply {
            val baseSub = if (company.isNotEmpty()) "$leadCode \u2022 $company \u2022 $displayPhone" else "$leadCode \u2022 $displayPhone"
            text = baseSub
            setTextColor(Color.parseColor("#DBEAFE"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 12.5f)
            maxLines = 1
            ellipsize = TextUtils.TruncateAt.END
        })
        root.addView(header)

        val body = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(14), dp(12), dp(14), dp(14))
        }

        if (collision.isNotEmpty()) {
            body.addView(TextView(this).apply {
                text = "\u26A0 $collision"
                setTextColor(Color.parseColor("#991B1B"))
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 13f)
                typeface = Typeface.DEFAULT_BOLD
                background = roundedBg("#FEE2E2", 8)
                setPadding(dp(10), dp(6), dp(10), dp(6))
                maxLines = 2
                ellipsize = TextUtils.TruncateAt.END
                layoutParams = LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.MATCH_PARENT,
                    LinearLayout.LayoutParams.WRAP_CONTENT
                ).apply { bottomMargin = dp(8) }
            })
        }

        // Single focused LAST DISCUSSED PROJECT card (never dumps all projects together)
        if (lastProjObj != null) {
            val pTitle = safeText(lastProjObj.optString("title")).ifEmpty { "Active Project" }
            val pStatus = safeText(lastProjObj.optString("status")).replaceFirstChar { it.uppercase() }
            val pStage = safeText(lastProjObj.optString("stage")).ifEmpty { stage }
            val pVal = lastProjObj.optDouble("deal_value", value).let { if (it.isNaN()) value else it }
            val pNote = safeText(lastProjObj.optString("last_promise")).ifEmpty {
                safeText(lastProjObj.optString("summary")).lineSequence().firstOrNull()?.trim() ?: ""
            }
            val projCard = LinearLayout(this).apply {
                orientation = LinearLayout.VERTICAL
                background = roundedBg("#F8FAFC", 10, "#E2E8F0")
                setPadding(dp(11), dp(8), dp(11), dp(8))
                layoutParams = LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.MATCH_PARENT,
                    LinearLayout.LayoutParams.WRAP_CONTENT
                ).apply { bottomMargin = dp(8) }
            }
            projCard.addView(TextView(this).apply {
                text = "LAST DISCUSSED PROJECT"
                setTextColor(Color.parseColor("#64748B"))
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 10.5f)
                typeface = Typeface.DEFAULT_BOLD
            })
            val titleRow = LinearLayout(this).apply {
                orientation = LinearLayout.HORIZONTAL
                gravity = Gravity.CENTER_VERTICAL
                setPadding(0, dp(3), 0, dp(2))
            }
            titleRow.addView(TextView(this).apply {
                text = pTitle
                setTextColor(Color.parseColor("#0F172A"))
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 14f)
                typeface = Typeface.DEFAULT_BOLD
                maxLines = 1
                ellipsize = TextUtils.TruncateAt.END
                layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f)
            })
            titleRow.addView(TextView(this).apply {
                text = formatInr(pVal)
                setTextColor(Color.parseColor("#059669"))
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 13.5f)
                typeface = Typeface.DEFAULT_BOLD
            })
            projCard.addView(titleRow)
            projCard.addView(TextView(this).apply {
                text = if (pStatus.isNotEmpty()) "$pStatus \u2022 $pStage" else pStage
                setTextColor(Color.parseColor("#2563EB"))
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
                typeface = Typeface.DEFAULT_BOLD
            })
            if (pNote.isNotEmpty() && !pNote.equals("none", ignoreCase = true)) {
                projCard.addView(TextView(this).apply {
                    text = pNote
                    setTextColor(Color.parseColor("#475569"))
                    setTextSize(TypedValue.COMPLEX_UNIT_SP, 12.5f)
                    maxLines = 1
                    ellipsize = TextUtils.TruncateAt.END
                    setPadding(0, dp(4), 0, 0)
                })
            }
            if (effectiveOtherCount > 0) {
                projCard.addView(TextView(this).apply {
                    text = "+$effectiveOtherCount other project${if (effectiveOtherCount == 1) "" else "s"}"
                    setTextColor(Color.parseColor("#94A3B8"))
                    setTextSize(TypedValue.COMPLEX_UNIT_SP, 11.5f)
                    setPadding(0, dp(4), 0, 0)
                })
            }
            body.addView(projCard)
        }

        // Compact row: Stage • Deal Value (₹) • Sentiment dot
        val chipRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            ).apply { bottomMargin = dp(9) }
        }
        chipRow.addView(TextView(this).apply {
            text = stage
            setTextColor(Color.parseColor("#1D4ED8"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 13f)
            typeface = Typeface.DEFAULT_BOLD
            background = roundedBg("#EFF6FF", 8)
            setPadding(dp(9), dp(4), dp(9), dp(4))
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            ).apply { marginEnd = dp(8) }
        })
        chipRow.addView(TextView(this).apply {
            text = formatInr(value)
            setTextColor(Color.parseColor("#047857"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 13.5f)
            typeface = Typeface.DEFAULT_BOLD
            background = roundedBg("#ECFDF5", 8)
            setPadding(dp(9), dp(4), dp(9), dp(4))
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            ).apply { marginEnd = dp(8) }
        })
        chipRow.addView(TextView(this).apply {
            text = "\u25CF $sentiment \u2022 $urgency"
            setTextColor(Color.parseColor(sentimentColor(sentiment)))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 12.5f)
            typeface = Typeface.DEFAULT_BOLD
            maxLines = 1
            ellipsize = TextUtils.TruncateAt.END
        })
        body.addView(chipRow)

        // Compact 1–2 line snippet
        val snippetText = when {
            lastPromise.isNotEmpty() -> "\u2605 $lastPromise"
            lastSummary.isNotEmpty() -> lastSummary.replace("\n", " \u2022 ")
            else -> "No previous call summary yet."
        }
        val snippetView = TextView(this).apply {
            text = snippetText
            setTextColor(if (lastPromise.isNotEmpty()) Color.parseColor("#854D0E") else Color.parseColor("#1E293B"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 13.5f)
            typeface = if (lastPromise.isNotEmpty()) Typeface.DEFAULT_BOLD else Typeface.DEFAULT
            background = roundedBg(if (lastPromise.isNotEmpty()) "#FEF9C3" else "#F8FAFC", 9, if (lastPromise.isNotEmpty()) "#FDE047" else null)
            setPadding(dp(10), dp(7), dp(10), dp(7))
            maxLines = 2
            ellipsize = TextUtils.TruncateAt.END
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            ).apply { bottomMargin = dp(10) }
        }
        body.addView(snippetView)

        // Expandable "More Details" section inside ScrollView
        val detailsScroll = ScrollView(this).apply {
            visibility = View.GONE
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                dp(210)
            ).apply { bottomMargin = dp(10) }
        }
        val detailsCol = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            background = roundedBg("#F8FAFC", 10, "#E2E8F0")
            setPadding(dp(10), dp(9), dp(10), dp(9))
        }
        fun addDetailBlock(title: String, content: String, colorHex: String = "#1E293B") {
            if (content.isBlank()) return
            detailsCol.addView(TextView(this).apply {
                text = title
                setTextColor(Color.parseColor("#64748B"))
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
                typeface = Typeface.DEFAULT_BOLD
            })
            detailsCol.addView(TextView(this).apply {
                text = content
                setTextColor(Color.parseColor(colorHex))
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 13f)
                setLineSpacing(dp(2).toFloat(), 1.12f)
                layoutParams = LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.MATCH_PARENT,
                    LinearLayout.LayoutParams.WRAP_CONTENT
                ).apply {
                    topMargin = dp(2)
                    bottomMargin = dp(8)
                }
            })
        }
        if (lastTalked.isNotEmpty() || company.isNotEmpty()) {
            addDetailBlock(
                "CLIENT INFO",
                listOfNotNull(
                    company.takeIf { it.isNotEmpty() }?.let { "Company: $it" },
                    lastTalked.takeIf { it.isNotEmpty() }?.let { "Last Call: $it" }
                ).joinToString("\n")
            )
        }
        if (lastSummary.isNotEmpty()) {
            addDetailBlock(
                "FULL AI SUMMARY",
                lastSummary.split("\n").filter { it.isNotBlank() }.joinToString("\n") { "\u2022 ${it.trim()}" }
            )
        }
        addDetailBlock("REQUIREMENTS", reqBullets)
        addDetailBlock("PAIN POINTS", painBullets, "#B91C1C")
        if (lastPromise.isNotEmpty() || nextAction.isNotEmpty()) {
            addDetailBlock(
                "PROMISE & NEXT ACTION",
                listOfNotNull(
                    lastPromise.takeIf { it.isNotEmpty() }?.let { "Promise: $it" },
                    nextAction.takeIf { it.isNotEmpty() }?.let { "Next: $it" }
                ).joinToString("\n")
            )
        }
        if (detailsCol.childCount == 0) {
            addDetailBlock("DETAILS", "No additional call insights recorded yet.")
        }
        detailsScroll.addView(detailsCol)
        body.addView(detailsScroll)

        // Bottom Actions: Open CRM, WhatsApp, More Details (NO Close button!)
        fun actionBtn(label: String, bgHex: String, fgHex: String, onClick: (TextView) -> Unit): TextView {
            return TextView(this).apply {
                text = label
                gravity = Gravity.CENTER
                setTextColor(Color.parseColor(fgHex))
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 13f)
                typeface = Typeface.DEFAULT_BOLD
                background = roundedBg(bgHex, 10)
                setPadding(dp(6), dp(9), dp(6), dp(9))
                layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f).apply {
                    marginEnd = dp(6)
                }
                setOnClickListener { onClick(this) }
            }
        }

        val btnRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
        }
        btnRow.addView(actionBtn("Open CRM", "#2563EB", "#FFFFFF") {
            val openIntent = Intent(this, MainActivity::class.java).apply {
                flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP
                if (leadId.isNotEmpty()) putExtra("open_lead_id", leadId)
            }
            startActivity(openIntent)
            removeOverlay()
            stopSelf()
        })
        btnRow.addView(actionBtn("WhatsApp", "#16A34A", "#FFFFFF") {
            val digits = CrmApiClient.normalizePhoneDigits(displayPhone)
            if (digits.length >= 10) {
                val waIntent = Intent(Intent.ACTION_VIEW, Uri.parse("https://wa.me/$digits")).apply {
                    flags = Intent.FLAG_ACTIVITY_NEW_TASK
                }
                try { startActivity(waIntent) } catch (_: Exception) {
                    Toast.makeText(this, "WhatsApp not available", Toast.LENGTH_SHORT).show()
                }
            }
        })
        btnRow.addView(actionBtn("More Details", "#E2E8F0", "#0F172A") { tv ->
            expanded = !expanded
            detailsScroll.visibility = if (expanded) View.VISIBLE else View.GONE
            snippetView.visibility = if (expanded) View.GONE else View.VISIBLE
            tv.text = if (expanded) "Less Details" else "More Details"
        })
        body.addView(btnRow)
        root.addView(body)

        val type = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
        } else {
            @Suppress("DEPRECATION")
            WindowManager.LayoutParams.TYPE_PHONE
        }

        @Suppress("DEPRECATION")
        val flags = WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or
            WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED or
            WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON

        val widthPx = minOf((resources.displayMetrics.widthPixels * 0.90).toInt(), dp(360))
        val params = WindowManager.LayoutParams(
            widthPx,
            WindowManager.LayoutParams.WRAP_CONTENT,
            type,
            flags,
            PixelFormat.TRANSLUCENT
        ).apply {
            gravity = Gravity.TOP or Gravity.CENTER_HORIZONTAL
            y = dp(72)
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
            root.animate().alpha(1f).setDuration(180).start()
        } catch (_: Exception) {
            removeOverlay()
        }
    }

    private fun removeOverlay() {
        overlayView?.let {
            try { windowManager?.removeView(it) } catch (_: Exception) {}
        }
        overlayView = null
        expanded = false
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
