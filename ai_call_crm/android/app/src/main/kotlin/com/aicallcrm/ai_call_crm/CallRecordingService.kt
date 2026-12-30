package com.aicallcrm.ai_call_crm

import android.Manifest
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.media.MediaRecorder
import android.os.Build
import android.os.IBinder
import android.util.Log
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat
import androidx.work.BackoffPolicy
import androidx.work.Constraints
import androidx.work.Data
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.WorkManager
import org.json.JSONObject
import java.io.File
import java.io.FileInputStream
import java.util.concurrent.TimeUnit
import kotlin.concurrent.thread

class CallRecordingService : Service() {

    companion object {
        private const val TAG = "CallRecordingService"
        const val ACTION_START = "com.aicallcrm.recording.START"
        const val ACTION_STOP = "com.aicallcrm.recording.STOP"
        const val EXTRA_PHONE = "extra_phone"
        const val EXTRA_DIRECTION = "extra_direction"
        const val EXTRA_STARTED_AT = "extra_started_at"
        const val EXTRA_CALL_LOG_ID = "extra_call_log_id"
        private const val CHANNEL_ID = "ai_call_crm_recording_channel"
        private const val NOTIF_ID = 4301
    }

    private var recorder: MediaRecorder? = null
    private var outputFile: File? = null
    private var activePhone: String = ""
    private var activeDirection: String = "incoming"
    private var activeStartedAt: Long = 0L
    private var activeCallLogId: String = ""
    private var isRecording: Boolean = false

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        createChannel()
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            ACTION_START -> {
                if (ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO)
                    != PackageManager.PERMISSION_GRANTED
                ) {
                    Log.w(TAG, "RECORD_AUDIO permission not granted; skipping in-app recording")
                    stopSelf()
                    return START_NOT_STICKY
                }
                promoteToForeground()
                activePhone = intent.getStringExtra(EXTRA_PHONE) ?: CrmConfigStore.getLastNumber(this)
                activeDirection = intent.getStringExtra(EXTRA_DIRECTION) ?: CrmConfigStore.getLastDirection(this)
                activeStartedAt = intent.getLongExtra(EXTRA_STARTED_AT, System.currentTimeMillis())
                activeCallLogId = intent.getStringExtra(EXTRA_CALL_LOG_ID) ?: ""
                startRecordingSafely()
            }
            ACTION_STOP -> {
                val endPhone = intent.getStringExtra(EXTRA_PHONE).orEmpty().ifBlank { activePhone }
                val endDir = intent.getStringExtra(EXTRA_DIRECTION).orEmpty().ifBlank { activeDirection }
                val endLogId = intent.getStringExtra(EXTRA_CALL_LOG_ID).orEmpty().ifBlank { activeCallLogId }
                val recordedFile = stopRecordingSafely()
                val durationSec = ((System.currentTimeMillis() - activeStartedAt) / 1000L).toInt().coerceAtLeast(0)
                if (recordedFile != null && recordedFile.exists() && recordedFile.length() > 1024L && endPhone.isNotBlank()) {
                    uploadOrQueue(recordedFile, endPhone, endDir, durationSec, endLogId)
                }
                try { stopForeground(STOP_FOREGROUND_REMOVE) } catch (_: Exception) {}
                stopSelf()
            }
        }
        return START_NOT_STICKY
    }

    private fun promoteToForeground() {
        val notif = NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(android.R.drawable.ic_btn_speak_now)
            .setContentTitle("Recording call...")
            .setContentText("AI Call CRM is saving this call for transcription")
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .setOngoing(true)
            .build()
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                ServiceCompat.startForeground(
                    this,
                    NOTIF_ID,
                    notif,
                    ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE
                )
            } else {
                startForeground(NOTIF_ID, notif)
            }
        } catch (e: Exception) {
            Log.e(TAG, "startForeground failed: ${e.message}")
        }
    }

    private fun startRecordingSafely() {
        if (isRecording) return
        val file = File(cacheDir, "inapp_call_${System.currentTimeMillis()}.m4a")
        val sources = listOf(
            MediaRecorder.AudioSource.VOICE_COMMUNICATION,
            MediaRecorder.AudioSource.MIC
        )

        for (source in sources) {
            try {
                val r = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                    MediaRecorder(this)
                } else {
                    @Suppress("DEPRECATION")
                    MediaRecorder()
                }
                r.apply {
                    setAudioSource(source)
                    setOutputFormat(MediaRecorder.OutputFormat.MPEG_4)
                    setAudioEncoder(MediaRecorder.AudioEncoder.AAC)
                    setAudioEncodingBitRate(64000)
                    setAudioSamplingRate(16000)
                    setAudioChannels(1)
                    setOutputFile(file.absolutePath)
                    prepare()
                    start()
                }
                recorder = r
                outputFile = file
                isRecording = true
                Log.i(TAG, "Started in-app recording using audioSource=$source -> ${file.name}")
                return
            } catch (e: Exception) {
                Log.w(TAG, "AudioSource $source failed: ${e.message}")
                try { file.delete() } catch (_: Exception) {}
            }
        }
        Log.e(TAG, "Unable to start MediaRecorder on any allowed audio source")
        try { stopForeground(STOP_FOREGROUND_REMOVE) } catch (_: Exception) {}
        stopSelf()
    }

    private fun stopRecordingSafely(): File? {
        val file = outputFile
        if (isRecording) {
            try {
                recorder?.stop()
            } catch (e: Exception) {
                Log.w(TAG, "MediaRecorder stop error: ${e.message}")
            }
        }
        try {
            recorder?.release()
        } catch (_: Exception) {}
        recorder = null
        outputFile = null
        isRecording = false
        return file
    }

    private fun sha256(file: File): String {
        return try {
            val md = java.security.MessageDigest.getInstance("SHA-256")
            FileInputStream(file).use { fis ->
                val buf = ByteArray(8192)
                var n: Int
                while (fis.read(buf).also { n = it } != -1) {
                    md.update(buf, 0, n)
                }
            }
            md.digest().joinToString("") { "%02x".format(it) }
        } catch (_: Exception) { "" }
    }

    private fun uploadOrQueue(file: File, phone: String, direction: String, durationSec: Int, callLogId: String) {
        val appCtx = applicationContext
        thread {
            val hash = sha256(file)
            if (hash.isNotBlank() && CrmConfigStore.hasUploadedHash(appCtx, hash)) {
                Log.i(TAG, "Skipping duplicate audio upload (hash=$hash)")
                try { file.delete() } catch (_: Exception) {}
                return@thread
            }
            val effectiveLogId = callLogId.ifBlank { CrmConfigStore.getLastCallLogId(appCtx) }
            val (ok, errMsg) = try {
                FileInputStream(file).use { fis ->
                    CrmApiClient.uploadCallRecording(
                        ctx = appCtx,
                        phone = phone,
                        direction = direction,
                        durationSeconds = durationSec,
                        source = "sim_call",
                        fileName = file.name,
                        mimeType = "audio/mp4",
                        audioStream = fis,
                        callLogId = effectiveLogId.takeIf { it.isNotBlank() }
                    )
                }
            } catch (e: Exception) {
                Pair(false, e.message ?: "Upload failed")
            }

            if (ok) {
                if (hash.isNotBlank()) CrmConfigStore.markUploadedHash(appCtx, hash)
                Log.i(TAG, "Uploaded in-app recording ${file.name}")
                try { file.delete() } catch (_: Exception) {}
            } else {
                Log.w(TAG, "In-app recording upload failed ($errMsg); queuing WorkManager retry")
                CrmConfigStore.enqueuePendingUpload(
                    appCtx,
                    JSONObject().apply {
                        put("uri", android.net.Uri.fromFile(file).toString())
                        put("name", file.name)
                        put("mime", "audio/mp4")
                        put("phone", phone)
                        put("direction", direction)
                        put("duration_seconds", durationSec)
                        put("last_modified", file.lastModified())
                        put("call_log_id", callLogId)
                        put("error", errMsg)
                    }
                )
                val req = OneTimeWorkRequestBuilder<CallRecordingUploadWorker>()
                    .setInitialDelay(15, TimeUnit.SECONDS)
                    .setConstraints(
                        Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build()
                    )
                    .setBackoffCriteria(BackoffPolicy.LINEAR, 15, TimeUnit.SECONDS)
                    .setInputData(Data.Builder().putBoolean("retry_only", true).build())
                    .build()
                WorkManager.getInstance(appCtx).enqueue(req)
            }
        }
    }

    override fun onDestroy() {
        stopRecordingSafely()
        super.onDestroy()
    }

    private fun createChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            val ch = NotificationChannel(CHANNEL_ID, "Call Recording", NotificationManager.IMPORTANCE_LOW)
            nm.createNotificationChannel(ch)
        }
    }
}
