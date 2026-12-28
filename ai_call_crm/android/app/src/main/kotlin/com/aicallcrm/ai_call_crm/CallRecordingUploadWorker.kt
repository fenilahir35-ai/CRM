package com.aicallcrm.ai_call_crm

import android.content.Context
import android.net.Uri
import android.util.Log
import androidx.documentfile.provider.DocumentFile
import androidx.work.CoroutineWorker
import androidx.work.WorkerParameters
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream

class CallRecordingUploadWorker(
    appContext: Context,
    params: WorkerParameters
) : CoroutineWorker(appContext, params) {

    companion object {
        private const val TAG = "CallUploadWorker"
        private val AUDIO_EXTS = setOf("mp3", "m4a", "wav", "amr", "aac", "ogg", "3gp")
    }

    override suspend fun doWork(): Result {
        val ctx = applicationContext
        val retryOnly = inputData.getBoolean("retry_only", false)
        val scanMissedOnly = inputData.getBoolean("scan_missed_only", false)
        val phone = inputData.getString("phone") ?: CrmConfigStore.getLastNumber(ctx)
        val direction = inputData.getString("direction") ?: CrmConfigStore.getLastDirection(ctx)
        val durationSeconds = inputData.getInt("duration_seconds", 0)
        val callStartedAt = inputData.getLong(
            "call_started_at",
            System.currentTimeMillis() - maxOf(durationSeconds, 30) * 1000L
        )
        val callEndedAt = inputData.getLong("call_ended_at", System.currentTimeMillis())
        val callLogId = inputData.getString("call_log_id")?.takeIf { it.isNotBlank() }

        // 1. Always retry any previously queued offline/failed uploads first
        retryPendingQueue(ctx)
        if (retryOnly) {
            return Result.success()
        }

        // 2. Locate dialer recording folder via persisted SAF URI
        val folderUriStr = CrmConfigStore.getRecordingFolderUri(ctx)
        if (folderUriStr.isBlank()) {
            CrmConfigStore.updateSyncStatus(
                ctx,
                lastFolder = "Not selected",
                filesFound = 0,
                status = "Skipped",
                error = "No dialer recording folder selected. Pick it in Setup tab."
            )
            return Result.success()
        }

        val folderDoc = try {
            DocumentFile.fromTreeUri(ctx, Uri.parse(folderUriStr))
        } catch (e: Exception) {
            Log.e(TAG, "Invalid SAF URI: ${e.message}")
            null
        }
        if (folderDoc == null || !folderDoc.canRead()) {
            CrmConfigStore.updateSyncStatus(
                ctx,
                lastFolder = folderUriStr,
                filesFound = 0,
                status = "Error",
                error = "Cannot read recording folder. Re-select it in Setup tab."
            )
            return Result.success()
        }

        val allAudioFiles = mutableListOf<DocumentFile>()
        collectAudioFilesRecursively(folderDoc, allAudioFiles, maxDepth = 4, depth = 0)

        val lastUploadedTs = CrmConfigStore.getLastUploadedDocTime(ctx)
        val callerLast10 = phone.replace(Regex("\\D"), "").let {
            if (it.length > 10) it.takeLast(10) else it
        }

        val candidates = if (scanMissedOnly) {
            // On app resume: pick any audio file newer than the last uploaded timestamp
            allAudioFiles.filter { f -> f.length() > 0 && f.lastModified() > lastUploadedTs }
        } else {
            val windowStart = callStartedAt - 10_000L // 10s before start
            val windowEnd = callEndedAt + 120_000L    // 120s after end
            allAudioFiles.filter { f ->
                val mod = f.lastModified()
                f.length() > 0 && mod >= windowStart && mod <= windowEnd && mod > lastUploadedTs
            }
        }

        // Prefer filename containing caller's last 10 digits; otherwise newest file
        val newest = candidates
            .sortedWith(
                compareByDescending<DocumentFile> {
                    callerLast10.length >= 7 && (it.name ?: "").replace(Regex("\\D"), "").contains(callerLast10)
                }.thenByDescending { it.lastModified() }
            )
            .firstOrNull()

        if (newest == null) {
            // For fresh call ends, retry twice (~15s and ~30s backoff) while dialer finishes saving
            if (!scanMissedOnly && runAttemptCount < 2) {
                CrmConfigStore.updateSyncStatus(
                    ctx,
                    lastFolder = folderDoc.name ?: folderUriStr,
                    filesFound = allAudioFiles.size,
                    status = "Waiting for dialer recording (retry ${runAttemptCount + 1}/2)...",
                    error = ""
                )
                return Result.retry()
            }
            CrmConfigStore.updateSyncStatus(
                ctx,
                lastFolder = folderDoc.name ?: folderUriStr,
                filesFound = allAudioFiles.size,
                status = "No recording found in folder",
                error = if (allAudioFiles.isEmpty()) {
                    "Folder is empty. Enable Auto Call Recording in your Phone Dialer app."
                } else {
                    "Found ${allAudioFiles.size} file(s), none matched this call window."
                }
            )
            return Result.success()
        }

        val targetPhone = phone.ifBlank { extractPhoneFromFilename(newest.name ?: "") }
        if (targetPhone.isBlank()) {
            CrmConfigStore.updateSyncStatus(
                ctx,
                lastFolder = folderDoc.name ?: folderUriStr,
                filesFound = allAudioFiles.size,
                status = "Skipped (no phone number)",
                error = "Matched ${newest.name}, but no caller phone number was available."
            )
            return Result.success()
        }

        val (ok, errMsg) = copyToCacheAndUpload(ctx, newest, targetPhone, direction, durationSeconds, callLogId)
        return if (ok) {
            CrmConfigStore.setLastUploadedDocTime(ctx, newest.lastModified())
            CrmConfigStore.updateSyncStatus(
                ctx,
                lastFolder = folderDoc.name ?: folderUriStr,
                filesFound = allAudioFiles.size,
                status = "Uploaded ${newest.name ?: "audio"}",
                error = ""
            )
            Result.success()
        } else {
            CrmConfigStore.enqueuePendingUpload(
                ctx,
                JSONObject().apply {
                    put("uri", newest.uri.toString())
                    put("name", newest.name ?: "call.m4a")
                    put("mime", resolveMime(newest.name, newest.type))
                    put("phone", targetPhone)
                    put("direction", direction)
                    put("duration_seconds", durationSeconds)
                    put("last_modified", newest.lastModified())
                    put("call_log_id", callLogId ?: "")
                    put("error", errMsg)
                }
            )
            CrmConfigStore.updateSyncStatus(
                ctx,
                lastFolder = folderDoc.name ?: folderUriStr,
                filesFound = allAudioFiles.size,
                status = "Failed (queued for retry)",
                error = errMsg
            )
            Result.retry()
        }
    }

    private fun extractPhoneFromFilename(name: String): String {
        val m = Regex("(\\+?\\d{10,13})").find(name.replace(" ", "").replace("-", ""))
        return m?.groupValues?.getOrNull(1) ?: ""
    }

    private fun collectAudioFilesRecursively(
        dir: DocumentFile,
        out: MutableList<DocumentFile>,
        maxDepth: Int,
        depth: Int
    ) {
        if (depth > maxDepth) return
        val children = try { dir.listFiles() } catch (_: Exception) { return }
        for (f in children) {
            if (f.isDirectory) {
                collectAudioFilesRecursively(f, out, maxDepth, depth + 1)
            } else if (f.isFile) {
                val ext = (f.name ?: "").lowercase().substringAfterLast('.', "")
                if (ext in AUDIO_EXTS && f.length() > 0) {
                    out.add(f)
                }
            }
        }
    }

    private fun resolveMime(name: String?, fallback: String?): String {
        val ext = (name ?: "").lowercase().substringAfterLast('.', "")
        return when (ext) {
            "mp3" -> "audio/mpeg"
            "m4a", "mp4" -> "audio/mp4"
            "wav" -> "audio/wav"
            "amr" -> "audio/amr"
            "3gp" -> "audio/3gpp"
            "ogg" -> "audio/ogg"
            "aac" -> "audio/aac"
            else -> if (!fallback.isNullOrBlank() && fallback != "application/octet-stream") fallback else "audio/mp4"
        }
    }

    private fun copyToCacheAndUpload(
        ctx: Context,
        doc: DocumentFile,
        phone: String,
        direction: String,
        durationSeconds: Int,
        callLogId: String? = null
    ): Pair<Boolean, String> {
        val safeName = (doc.name ?: "call_${System.currentTimeMillis()}.m4a")
            .replace(Regex("[^A-Za-z0-9._-]"), "_")
        val tempFile = File(ctx.cacheDir, safeName)
        return try {
            val input = ctx.contentResolver.openInputStream(doc.uri)
                ?: return Pair(false, "Could not open file stream for ${doc.name}")
            input.use { inp ->
                FileOutputStream(tempFile).use { out ->
                    inp.copyTo(out)
                }
            }
            if (tempFile.length() <= 0L) {
                return Pair(false, "Matched recording file is empty (0 bytes)")
            }
            FileInputStream(tempFile).use { fis ->
                CrmApiClient.uploadCallRecording(
                    ctx = ctx,
                    phone = phone,
                    direction = direction,
                    durationSeconds = durationSeconds,
                    source = "sim_call",
                    fileName = doc.name ?: safeName,
                    mimeType = resolveMime(doc.name, doc.type),
                    audioStream = fis,
                    callLogId = callLogId
                )
            }
        } catch (e: Exception) {
            Pair(false, "Upload error: ${e.message}")
        } finally {
            try { tempFile.delete() } catch (_: Exception) {}
        }
    }

    private fun retryPendingQueue(ctx: Context) {
        val pending = CrmConfigStore.getPendingUploads(ctx)
        if (pending.length() == 0) return

        val remaining = JSONArray()
        for (i in 0 until pending.length()) {
            val item = pending.optJSONObject(i) ?: continue
            val uri = try { Uri.parse(item.getString("uri")) } catch (_: Exception) { continue }
            val stream = try { ctx.contentResolver.openInputStream(uri) } catch (_: Exception) { null }
            if (stream == null) {
                item.put("error", "Audio file no longer accessible")
                remaining.put(item)
                continue
            }

            val (ok, errMsg) = stream.use {
                CrmApiClient.uploadCallRecording(
                    ctx = ctx,
                    phone = item.optString("phone"),
                    direction = item.optString("direction", "incoming"),
                    durationSeconds = item.optInt("duration_seconds", 0),
                    source = "sim_call",
                    fileName = item.optString("name", "recording.m4a"),
                    mimeType = item.optString("mime", "audio/mp4"),
                    audioStream = it,
                    callLogId = item.optString("call_log_id").takeIf { id -> id.isNotBlank() }
                )
            }
            if (!ok) {
                item.put("error", errMsg)
                remaining.put(item)
            } else {
                val mod = item.optLong("last_modified", 0L)
                if (mod > CrmConfigStore.getLastUploadedDocTime(ctx)) {
                    CrmConfigStore.setLastUploadedDocTime(ctx, mod)
                }
                CrmConfigStore.updateSyncStatus(
                    ctx,
                    status = "Retried & uploaded ${item.optString("name")}",
                    error = ""
                )
            }
        }
        CrmConfigStore.setPendingUploads(ctx, remaining)
    }
}
