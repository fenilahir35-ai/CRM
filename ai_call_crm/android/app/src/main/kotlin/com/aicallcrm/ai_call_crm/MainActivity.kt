package com.aicallcrm.ai_call_crm

import android.Manifest
import android.app.Activity
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.PowerManager
import android.provider.Settings
import androidx.core.app.ActivityCompat
import androidx.core.content.ContextCompat
import androidx.work.Constraints
import androidx.work.Data
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.WorkManager
import io.flutter.embedding.android.FlutterActivity
import io.flutter.embedding.engine.FlutterEngine
import io.flutter.plugin.common.MethodChannel
import org.json.JSONArray
import org.json.JSONObject

class MainActivity : FlutterActivity() {

    private val CHANNEL = "com.aicallcrm/telephony"
    private val REQ_PHONE_PERMS = 2001
    private val REQ_PICK_FOLDER = 2002

    private var pendingFolderResult: MethodChannel.Result? = null
    private var pendingPermResult: MethodChannel.Result? = null
    private var channel: MethodChannel? = null

    private var initialSharedText: String? = null
    private var initialLeadId: String? = null
    private var initialOpenMeeting: Boolean = false

    override fun onCreate(savedInstanceState: android.os.Bundle?) {
        super.onCreate(savedInstanceState)
        // Ensure screenshots and screen recording are always allowed
        window.clearFlags(android.view.WindowManager.LayoutParams.FLAG_SECURE)
        handleIncomingIntent(intent)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        handleIncomingIntent(intent)
        if (!initialSharedText.isNullOrBlank()) {
            channel?.invokeMethod("onSharedText", initialSharedText)
        }
        if (!initialLeadId.isNullOrBlank()) {
            channel?.invokeMethod(
                "onOpenLead",
                mapOf("leadId" to initialLeadId, "openMeeting" to initialOpenMeeting)
            )
        }
    }

    private fun handleIncomingIntent(intent: Intent?) {
        if (intent == null) return
        if (intent.action == Intent.ACTION_SEND && intent.type == "text/plain") {
            val shared = intent.getStringExtra(Intent.EXTRA_TEXT)
            if (!shared.isNullOrBlank()) {
                initialSharedText = shared
            }
        }
        val leadId = intent.getStringExtra("open_lead_id")
        if (!leadId.isNullOrBlank()) {
            initialLeadId = leadId
            initialOpenMeeting = intent.getBooleanExtra("open_meeting_dialog", false)
        }
    }

    override fun configureFlutterEngine(flutterEngine: FlutterEngine) {
        super.configureFlutterEngine(flutterEngine)
        channel = MethodChannel(flutterEngine.dartExecutor.binaryMessenger, CHANNEL)

        channel?.setMethodCallHandler { call, result ->
            when (call.method) {
                "startCallTracking" -> {
                    CrmConfigStore.setTrackingEnabled(this, true)
                    result.success(true)
                }
                "stopCallTracking" -> {
                    CrmConfigStore.setTrackingEnabled(this, false)
                    try {
                        stopService(Intent(this, CallOverlayService::class.java))
                    } catch (_: Exception) {}
                    result.success(true)
                }
                "saveConfig" -> {
                    @Suppress("UNCHECKED_CAST")
                    val args = call.arguments as? Map<String, Any?> ?: emptyMap()
                    CrmConfigStore.saveConfig(this, args)
                    result.success(true)
                }
                "saveLeadCache" -> {
                    val jsonStr = call.arguments as? String ?: "{}"
                    CrmConfigStore.saveLeadCacheJson(this, jsonStr)
                    result.success(true)
                }
                "checkAndRequestOverlayPermission" -> {
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M && !Settings.canDrawOverlays(this)) {
                        try {
                            val intent = Intent(
                                Settings.ACTION_MANAGE_OVERLAY_PERMISSION,
                                Uri.parse("package:$packageName")
                            )
                            startActivity(intent)
                        } catch (_: Exception) {}
                        result.success(false)
                    } else {
                        result.success(true)
                    }
                }
                "checkAndRequestPhonePermissions" -> {
                    val perms = mutableListOf(
                        Manifest.permission.READ_PHONE_STATE,
                        Manifest.permission.READ_CALL_LOG,
                        Manifest.permission.RECORD_AUDIO
                    )
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                        perms.add(Manifest.permission.POST_NOTIFICATIONS)
                        perms.add(Manifest.permission.READ_MEDIA_AUDIO)
                    } else {
                        perms.add(Manifest.permission.READ_EXTERNAL_STORAGE)
                    }
                    val missing = perms.filter {
                        ContextCompat.checkSelfPermission(this, it) != PackageManager.PERMISSION_GRANTED
                    }
                    if (missing.isEmpty()) {
                        result.success(true)
                    } else {
                        pendingPermResult = result
                        ActivityCompat.requestPermissions(this, missing.toTypedArray(), REQ_PHONE_PERMS)
                    }
                }
                "openBatteryOptimizationSettings" -> {
                    try {
                        startActivity(Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS))
                        result.success(true)
                    } catch (_: Exception) {
                        result.success(false)
                    }
                }
                "openAccessibilitySettings" -> {
                    try {
                        startActivity(Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS))
                        result.success(true)
                    } catch (_: Exception) {
                        result.success(false)
                    }
                }
                "pickRecordingFolder" -> {
                    pendingFolderResult = result
                    val intent = Intent(Intent.ACTION_OPEN_DOCUMENT_TREE).apply {
                        addFlags(
                            Intent.FLAG_GRANT_READ_URI_PERMISSION or
                                Intent.FLAG_GRANT_WRITE_URI_PERMISSION or
                                Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION or
                                Intent.FLAG_GRANT_PREFIX_URI_PERMISSION
                        )
                    }
                    try {
                        startActivityForResult(intent, REQ_PICK_FOLDER)
                    } catch (_: Exception) {
                        pendingFolderResult = null
                        result.success(null)
                    }
                }
                "getPermissionStatus" -> {
                    val phoneGranted = ContextCompat.checkSelfPermission(
                        this, Manifest.permission.READ_PHONE_STATE
                    ) == PackageManager.PERMISSION_GRANTED &&
                        ContextCompat.checkSelfPermission(
                            this, Manifest.permission.READ_CALL_LOG
                        ) == PackageManager.PERMISSION_GRANTED
                    val overlayGranted = Build.VERSION.SDK_INT < Build.VERSION_CODES.M ||
                        Settings.canDrawOverlays(this)
                    val pm = getSystemService(Context.POWER_SERVICE) as? PowerManager
                    val batteryUnrestricted = Build.VERSION.SDK_INT < Build.VERSION_CODES.M ||
                        (pm?.isIgnoringBatteryOptimizations(packageName) == true)
                    val folderUri = CrmConfigStore.getRecordingFolderUri(this)
                    result.success(
                        mapOf(
                            "phone" to phoneGranted,
                            "overlay" to overlayGranted,
                            "battery" to batteryUnrestricted,
                            "recordingFolder" to folderUri.isNotBlank(),
                            "recordingFolderUri" to folderUri,
                            "accessibilityEnabled" to isAccessibilityServiceEnabled(),
                            "trackingEnabled" to CrmConfigStore.isTrackingEnabled(this)
                        )
                    )
                }
                "getSyncStatus" -> {
                    result.success(CrmConfigStore.getSyncStatusMap(this))
                }
                "retryPendingUploads" -> {
                    val data = Data.Builder().putBoolean("retry_only", true).build()
                    val req = OneTimeWorkRequestBuilder<CallRecordingUploadWorker>()
                        .setConstraints(
                            Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build()
                        )
                        .setInputData(data)
                        .build()
                    WorkManager.getInstance(this).enqueue(req)
                    result.success(true)
                }
                "scanMissedRecordingsNow" -> {
                    val data = Data.Builder().putBoolean("scan_missed_only", true).build()
                    val req = OneTimeWorkRequestBuilder<CallRecordingUploadWorker>()
                        .setConstraints(
                            Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build()
                        )
                        .setInputData(data)
                        .build()
                    WorkManager.getInstance(this).enqueue(req)
                    result.success(true)
                }
                "clearPendingUploads" -> {
                    CrmConfigStore.setPendingUploads(this, JSONArray())
                    result.success(true)
                }
                "showTestPopup" -> {
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M && !Settings.canDrawOverlays(this)) {
                        result.error("NO_OVERLAY", "Enable Display Over Other Apps first", null)
                        return@setMethodCallHandler
                    }
                    val sampleLead = JSONObject()
                        .put("id", "")
                        .put("lead_code", "DEMO")
                        .put("name", "Sample Client")
                        .put("company", "Demo Preview")
                        .put("phone", "+91 98765 43210")
                        .put("stage", "Negotiation")
                        .put("deal_value", 45000)
                        .put("sentiment", "Hot")
                        .put("urgency", "High")
                        .put("last_promise", "Shared quote \u20B945,000 for review")
                        .put("last_summary", "Local preview card only — nothing saved to database.")
                    val showIntent = Intent(this, CallOverlayService::class.java).apply {
                        action = CallOverlayService.ACTION_SHOW
                        putExtra(CallOverlayService.EXTRA_PHONE, "+91 98765 43210")
                        putExtra(CallOverlayService.EXTRA_LEAD_JSON, sampleLead.toString())
                    }
                    ContextCompat.startForegroundService(this, showIntent)
                    result.success(true)
                }
                "consumeInitialSharedText" -> {
                    val t = initialSharedText
                    initialSharedText = null
                    result.success(t)
                }
                "consumeInitialOpenLead" -> {
                    val id = initialLeadId
                    val meet = initialOpenMeeting
                    initialLeadId = null
                    initialOpenMeeting = false
                    if (id.isNullOrBlank()) {
                        result.success(null)
                    } else {
                        result.success(mapOf("leadId" to id, "openMeeting" to meet))
                    }
                }
                else -> result.notImplemented()
            }
        }
    }

    private fun isAccessibilityServiceEnabled(): Boolean {
        val flat = Settings.Secure.getString(contentResolver, Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES) ?: return false
        val cn = ComponentName(this, MissedCallWhatsAppAccessibilityService::class.java)
        return flat.contains(cn.flattenToString()) || flat.contains(cn.flattenToShortString())
    }

    override fun onRequestPermissionsResult(
        requestCode: Int,
        permissions: Array<out String>,
        grantResults: IntArray
    ) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        if (requestCode == REQ_PHONE_PERMS) {
            val allOk = grantResults.isNotEmpty() && grantResults.all { it == PackageManager.PERMISSION_GRANTED }
            pendingPermResult?.success(allOk)
            pendingPermResult = null
        }
    }

    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        if (requestCode == REQ_PICK_FOLDER) {
            if (resultCode == Activity.RESULT_OK && data?.data != null) {
                val uri = data.data!!
                try {
                    contentResolver.takePersistableUriPermission(
                        uri,
                        Intent.FLAG_GRANT_READ_URI_PERMISSION
                    )
                } catch (_: Exception) {}
                CrmConfigStore.setRecordingFolderUri(this, uri.toString())
                CrmConfigStore.updateSyncStatus(this, lastFolder = uri.toString(), status = "Folder linked", error = "")
                pendingFolderResult?.success(uri.toString())
            } else {
                pendingFolderResult?.success(null)
            }
            pendingFolderResult = null
        }
    }
}
