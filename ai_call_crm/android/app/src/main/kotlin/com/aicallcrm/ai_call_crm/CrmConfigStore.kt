package com.aicallcrm.ai_call_crm

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject

object CrmConfigStore {
    private const val PREFS_NAME = "ai_call_crm_native_prefs"

    private const val KEY_TRACKING_ENABLED = "tracking_enabled"
    private const val KEY_BASE_URL = "base_url"
    private const val KEY_JWT_TOKEN = "jwt_token"
    private const val KEY_USER_NAME = "user_name"
    private const val KEY_SIM_FILTER = "sim_filter" // all | sim1 | sim2
    private const val KEY_RECORDING_FOLDER_URI = "recording_folder_uri"
    private const val KEY_WHATSAPP_OVERLAY = "whatsapp_overlay_enabled"
    private const val KEY_MISSED_WA_TEMPLATE = "missed_wa_template"
    private const val KEY_MISSED_WA_ENABLED = "missed_wa_enabled"
    private const val KEY_BUSY_WA_TEMPLATE = "busy_wa_template"
    private const val KEY_BUSY_WA_ENABLED = "busy_wa_enabled"
    private const val KEY_MISSED_WA_AUTO_SEND = "missed_wa_auto_send"
    private const val KEY_WHATSAPP_PACKAGE = "whatsapp_package"
    private const val KEY_PENDING_WA_PHONE = "pending_wa_phone"
    private const val KEY_PENDING_WA_TEXT = "pending_wa_text"
    private const val KEY_PENDING_WA_AUTO_SEND_AT = "pending_wa_auto_send_at"
    private const val KEY_POPUP_ONLY_REGISTERED = "popup_only_registered"
    private const val KEY_WA_COOLDOWN_JSON = "wa_cooldown_json"
    private const val KEY_COMPANY_NAME = "company_name"

    private const val KEY_LAST_STATE = "last_call_state"
    private const val KEY_WAS_RINGING = "was_ringing"
    private const val KEY_WAS_OFFHOOK = "was_offhook"
    private const val KEY_IS_CURRENTLY_OFFHOOK = "is_currently_offhook"
    private const val KEY_BUSY_CALLER_NUMBER = "busy_caller_number"
    private const val KEY_LAST_NUMBER = "last_call_number"
    private const val KEY_LAST_DIRECTION = "last_call_direction"
    private const val KEY_CALL_STARTED_AT = "call_started_at"
    private const val KEY_LAST_UPLOADED_DOC_TIME = "last_uploaded_doc_time"
    private const val KEY_PENDING_UPLOADS = "pending_uploads_json"

    // Sync status diagnostics
    private const val KEY_SYNC_LAST_CALL = "sync_last_call"
    private const val KEY_SYNC_LAST_FOLDER = "sync_last_folder"
    private const val KEY_SYNC_LAST_FILES_FOUND = "sync_last_files_found"
    private const val KEY_SYNC_LAST_STATUS = "sync_last_status"
    private const val KEY_SYNC_LAST_ERROR = "sync_last_error"
    private const val KEY_SYNC_UPDATED_AT = "sync_updated_at"
    private const val KEY_CACHED_LEADS_MAP = "cached_leads_by_phone_json"
    private const val KEY_LAST_CALL_LOG_ID = "last_call_log_id"
    private const val KEY_UPLOADED_HASHES = "uploaded_audio_hashes_json"

    private fun prefs(ctx: Context) =
        ctx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)

    fun isTrackingEnabled(ctx: Context): Boolean =
        prefs(ctx).getBoolean(KEY_TRACKING_ENABLED, false)

    fun setTrackingEnabled(ctx: Context, enabled: Boolean) {
        prefs(ctx).edit().putBoolean(KEY_TRACKING_ENABLED, enabled).apply()
    }

    fun getBaseUrl(ctx: Context): String =
        (prefs(ctx).getString(KEY_BASE_URL, "") ?: "").trimEnd('/')

    fun getJwtToken(ctx: Context): String =
        prefs(ctx).getString(KEY_JWT_TOKEN, "") ?: ""

    fun getUserName(ctx: Context): String =
        prefs(ctx).getString(KEY_USER_NAME, "") ?: ""

    fun getSimFilter(ctx: Context): String =
        prefs(ctx).getString(KEY_SIM_FILTER, "all") ?: "all"

    fun getRecordingFolderUri(ctx: Context): String =
        prefs(ctx).getString(KEY_RECORDING_FOLDER_URI, "") ?: ""

    fun setRecordingFolderUri(ctx: Context, uri: String) {
        prefs(ctx).edit().putString(KEY_RECORDING_FOLDER_URI, uri).apply()
    }

    fun isWhatsappOverlayEnabled(ctx: Context): Boolean =
        prefs(ctx).getBoolean(KEY_WHATSAPP_OVERLAY, false)

    fun getMissedWaTemplate(ctx: Context): String =
        prefs(ctx).getString(
            KEY_MISSED_WA_TEMPLATE,
            "Hello, sorry we missed your call. We will get back to you soon. - FireVy Co."
        ) ?: "Hello, sorry we missed your call. We will get back to you soon. - FireVy Co."

    fun getBusyWaTemplate(ctx: Context): String =
        prefs(ctx).getString(
            KEY_BUSY_WA_TEMPLATE,
            "Hello, we are currently busy on another call. We will contact you soon. - FireVy Co."
        ) ?: "Hello, we are currently busy on another call. We will contact you soon. - FireVy Co."

    fun isBusyWaEnabled(ctx: Context): Boolean =
        prefs(ctx).getBoolean(KEY_BUSY_WA_ENABLED, true)

    fun isPopupOnlyRegistered(ctx: Context): Boolean =
        prefs(ctx).getBoolean(KEY_POPUP_ONLY_REGISTERED, false)

    fun isMissedWaEnabled(ctx: Context): Boolean =
        prefs(ctx).getBoolean(KEY_MISSED_WA_ENABLED, true)

    fun isMissedWaAutoSendEnabled(ctx: Context): Boolean =
        prefs(ctx).getBoolean(KEY_MISSED_WA_AUTO_SEND, false)

    fun getWhatsappPackage(ctx: Context): String =
        prefs(ctx).getString(KEY_WHATSAPP_PACKAGE, "com.whatsapp") ?: "com.whatsapp"

    fun armPendingWaAutoSend(ctx: Context, digits: String, text: String = "") {
        prefs(ctx).edit()
            .putString(KEY_PENDING_WA_PHONE, digits)
            .putString(KEY_PENDING_WA_TEXT, text)
            .putLong(KEY_PENDING_WA_AUTO_SEND_AT, System.currentTimeMillis() + 30_000L)
            .apply()
    }

    fun getPendingWaPhoneIfValid(ctx: Context): String? {
        val phone = prefs(ctx).getString(KEY_PENDING_WA_PHONE, "") ?: ""
        val expiresAt = prefs(ctx).getLong(KEY_PENDING_WA_AUTO_SEND_AT, 0L)
        if (phone.isBlank() || expiresAt == 0L) return null
        if (System.currentTimeMillis() > expiresAt) {
            clearPendingWaAutoSend(ctx)
            return null
        }
        return phone
    }

    fun clearPendingWaAutoSend(ctx: Context) {
        prefs(ctx).edit()
            .putString(KEY_PENDING_WA_PHONE, "")
            .putString(KEY_PENDING_WA_TEXT, "")
            .putLong(KEY_PENDING_WA_AUTO_SEND_AT, 0L)
            .apply()
    }

    /** 2-second duplicate-broadcast debounce only (NO 10-minute cooldown) */
    fun canSendMissedWa(ctx: Context, digits: String): Boolean {
        if (digits.isBlank()) return false
        val raw = prefs(ctx).getString(KEY_WA_COOLDOWN_JSON, "{}") ?: "{}"
        val obj = try { JSONObject(raw) } catch (_: Exception) { JSONObject() }
        val last = obj.optLong(digits, 0L)
        return (System.currentTimeMillis() - last) >= 2_000L
    }

    fun markMissedWaSent(ctx: Context, digits: String) {
        if (digits.isBlank()) return
        val raw = prefs(ctx).getString(KEY_WA_COOLDOWN_JSON, "{}") ?: "{}"
        val obj = try { JSONObject(raw) } catch (_: Exception) { JSONObject() }
        obj.put(digits, System.currentTimeMillis())
        prefs(ctx).edit().putString(KEY_WA_COOLDOWN_JSON, obj.toString()).apply()
    }

    fun getCompanyName(ctx: Context): String =
        prefs(ctx).getString(KEY_COMPANY_NAME, "FireVy Co.") ?: "FireVy Co."

    fun saveConfig(ctx: Context, map: Map<String, Any?>) {
        val editor = prefs(ctx).edit()
        (map["baseUrl"] as? String)?.let { editor.putString(KEY_BASE_URL, it.trimEnd('/')) }
        (map["token"] as? String)?.let { editor.putString(KEY_JWT_TOKEN, it) }
        (map["userName"] as? String)?.let { editor.putString(KEY_USER_NAME, it) }
        (map["simFilter"] as? String)?.let { editor.putString(KEY_SIM_FILTER, it) }
        (map["recordingFolderUri"] as? String)?.let { editor.putString(KEY_RECORDING_FOLDER_URI, it) }
        (map["whatsappOverlayEnabled"] as? Boolean)?.let { editor.putBoolean(KEY_WHATSAPP_OVERLAY, it) }
        (map["missedWaTemplate"] as? String)?.let { editor.putString(KEY_MISSED_WA_TEMPLATE, it) }
        (map["missedWaEnabled"] as? Boolean)?.let { editor.putBoolean(KEY_MISSED_WA_ENABLED, it) }
        (map["busyWaTemplate"] as? String)?.let { editor.putString(KEY_BUSY_WA_TEMPLATE, it) }
        (map["busyWaEnabled"] as? Boolean)?.let { editor.putBoolean(KEY_BUSY_WA_ENABLED, it) }
        (map["missedWaAutoSend"] as? Boolean)?.let { editor.putBoolean(KEY_MISSED_WA_AUTO_SEND, it) }
        (map["popupOnlyRegistered"] as? Boolean)?.let { editor.putBoolean(KEY_POPUP_ONLY_REGISTERED, it) }
        (map["whatsappPackage"] as? String)?.let { editor.putString(KEY_WHATSAPP_PACKAGE, it) }
        (map["companyName"] as? String)?.let { editor.putString(KEY_COMPANY_NAME, it) }
        (map["trackingEnabled"] as? Boolean)?.let { editor.putBoolean(KEY_TRACKING_ENABLED, it) }
        editor.apply()
    }

    fun getLastCallState(ctx: Context): String =
        prefs(ctx).getString(KEY_LAST_STATE, "IDLE") ?: "IDLE"

    fun setLastCallState(ctx: Context, state: String) {
        prefs(ctx).edit().putString(KEY_LAST_STATE, state).apply()
    }

    fun wasRinging(ctx: Context): Boolean = prefs(ctx).getBoolean(KEY_WAS_RINGING, false)
    fun setWasRinging(ctx: Context, v: Boolean) = prefs(ctx).edit().putBoolean(KEY_WAS_RINGING, v).apply()

    fun wasOffhook(ctx: Context): Boolean = prefs(ctx).getBoolean(KEY_WAS_OFFHOOK, false)
    fun setWasOffhook(ctx: Context, v: Boolean) = prefs(ctx).edit().putBoolean(KEY_WAS_OFFHOOK, v).apply()

    fun isCurrentlyOffhook(ctx: Context): Boolean = prefs(ctx).getBoolean(KEY_IS_CURRENTLY_OFFHOOK, false)
    fun setCurrentlyOffhook(ctx: Context, v: Boolean) = prefs(ctx).edit().putBoolean(KEY_IS_CURRENTLY_OFFHOOK, v).apply()

    fun getBusyCallerNumber(ctx: Context): String = prefs(ctx).getString(KEY_BUSY_CALLER_NUMBER, "") ?: ""
    fun setBusyCallerNumber(ctx: Context, number: String) = prefs(ctx).edit().putString(KEY_BUSY_CALLER_NUMBER, number).apply()

    fun getLastNumber(ctx: Context): String =
        prefs(ctx).getString(KEY_LAST_NUMBER, "") ?: ""

    fun setLastNumber(ctx: Context, number: String) {
        prefs(ctx).edit().putString(KEY_LAST_NUMBER, number).apply()
    }

    fun getLastDirection(ctx: Context): String =
        prefs(ctx).getString(KEY_LAST_DIRECTION, "incoming") ?: "incoming"

    fun setLastDirection(ctx: Context, dir: String) {
        prefs(ctx).edit().putString(KEY_LAST_DIRECTION, dir).apply()
    }

    fun getCallStartedAt(ctx: Context): Long =
        prefs(ctx).getLong(KEY_CALL_STARTED_AT, 0L)

    fun setCallStartedAt(ctx: Context, ts: Long) {
        prefs(ctx).edit().putLong(KEY_CALL_STARTED_AT, ts).apply()
    }

    fun getLastUploadedDocTime(ctx: Context): Long =
        prefs(ctx).getLong(KEY_LAST_UPLOADED_DOC_TIME, 0L)

    fun setLastUploadedDocTime(ctx: Context, ts: Long) {
        prefs(ctx).edit().putLong(KEY_LAST_UPLOADED_DOC_TIME, ts).apply()
    }

    fun updateSyncStatus(
        ctx: Context,
        lastCall: String? = null,
        lastFolder: String? = null,
        filesFound: Int? = null,
        status: String? = null,
        error: String? = null
    ) {
        val e = prefs(ctx).edit()
        if (lastCall != null) e.putString(KEY_SYNC_LAST_CALL, lastCall)
        if (lastFolder != null) e.putString(KEY_SYNC_LAST_FOLDER, lastFolder)
        if (filesFound != null) e.putInt(KEY_SYNC_LAST_FILES_FOUND, filesFound)
        if (status != null) e.putString(KEY_SYNC_LAST_STATUS, status)
        if (error != null) e.putString(KEY_SYNC_LAST_ERROR, error)
        e.putLong(KEY_SYNC_UPDATED_AT, System.currentTimeMillis())
        e.apply()
    }

    fun getSyncStatusMap(ctx: Context): Map<String, Any?> {
        val p = prefs(ctx)
        val pendingArr = getPendingUploads(ctx)
        val pendingList = mutableListOf<Map<String, Any?>>()
        for (i in 0 until pendingArr.length()) {
            val obj = pendingArr.optJSONObject(i) ?: continue
            pendingList.add(
                mapOf(
                    "name" to obj.optString("name", "recording"),
                    "phone" to obj.optString("phone", ""),
                    "direction" to obj.optString("direction", "incoming"),
                    "error" to obj.optString("error", ""),
                    "duration_seconds" to obj.optInt("duration_seconds", 0)
                )
            )
        }
        return mapOf(
            "lastCall" to (p.getString(KEY_SYNC_LAST_CALL, "") ?: ""),
            "lastFolder" to (p.getString(KEY_SYNC_LAST_FOLDER, "") ?: p.getString(KEY_RECORDING_FOLDER_URI, "") ?: ""),
            "filesFound" to p.getInt(KEY_SYNC_LAST_FILES_FOUND, 0),
            "lastStatus" to (p.getString(KEY_SYNC_LAST_STATUS, "Idle") ?: "Idle"),
            "lastError" to (p.getString(KEY_SYNC_LAST_ERROR, "") ?: ""),
            "updatedAt" to p.getLong(KEY_SYNC_UPDATED_AT, 0L),
            "pendingCount" to pendingArr.length(),
            "pendingUploads" to pendingList
        )
    }

    fun enqueuePendingUpload(ctx: Context, item: JSONObject) {
        val arr = getPendingUploads(ctx)
        val itemUri = item.optString("uri", "")
        // Avoid duplicating same URI in queue
        val next = JSONArray()
        for (i in 0 until arr.length()) {
            val existing = arr.optJSONObject(i) ?: continue
            if (itemUri.isBlank() || existing.optString("uri", "") != itemUri) {
                next.put(existing)
            }
        }
        next.put(item)
        prefs(ctx).edit().putString(KEY_PENDING_UPLOADS, next.toString()).apply()
    }

    fun getPendingUploads(ctx: Context): JSONArray {
        val raw = prefs(ctx).getString(KEY_PENDING_UPLOADS, "[]") ?: "[]"
        return try { JSONArray(raw) } catch (_: Exception) { JSONArray() }
    }

    fun setPendingUploads(ctx: Context, arr: JSONArray) {
        prefs(ctx).edit().putString(KEY_PENDING_UPLOADS, arr.toString()).apply()
    }

    /** Instant local cache of registered leads keyed by normalized digits (and last 10 digits) */
    fun saveLeadCacheJson(ctx: Context, jsonMapStr: String) {
        prefs(ctx).edit().putString(KEY_CACHED_LEADS_MAP, jsonMapStr).apply()
    }

    fun getCachedLeadByPhone(ctx: Context, rawPhone: String): JSONObject? {
        val raw = prefs(ctx).getString(KEY_CACHED_LEADS_MAP, "") ?: ""
        if (raw.isBlank()) return null
        val digits = CrmApiClient.normalizePhoneDigits(rawPhone)
        val last10 = if (digits.length > 10) digits.takeLast(10) else digits
        return try {
            val map = JSONObject(raw)
            map.optJSONObject(digits) ?: if (last10.isNotBlank()) map.optJSONObject(last10) else null
        } catch (_: Exception) {
            null
        }
    }

    fun upsertCachedLead(ctx: Context, lead: JSONObject) {
        val phone = lead.optString("phone", "")
        if (phone.isBlank()) return
        val digits = CrmApiClient.normalizePhoneDigits(phone)
        val last10 = if (digits.length > 10) digits.takeLast(10) else digits
        val raw = prefs(ctx).getString(KEY_CACHED_LEADS_MAP, "{}") ?: "{}"
        val map = try { JSONObject(raw) } catch (_: Exception) { JSONObject() }
        if (digits.isNotBlank()) map.put(digits, lead)
        if (last10.isNotBlank()) map.put(last10, lead)
        prefs(ctx).edit().putString(KEY_CACHED_LEADS_MAP, map.toString()).apply()
    }

    fun getLastCallLogId(ctx: Context): String = prefs(ctx).getString(KEY_LAST_CALL_LOG_ID, "") ?: ""
    fun setLastCallLogId(ctx: Context, id: String) = prefs(ctx).edit().putString(KEY_LAST_CALL_LOG_ID, id).apply()

    fun hasUploadedHash(ctx: Context, hash: String): Boolean {
        if (hash.isBlank()) return false
        val raw = prefs(ctx).getString(KEY_UPLOADED_HASHES, "[]") ?: "[]"
        return raw.contains("\"$hash\"")
    }

    fun markUploadedHash(ctx: Context, hash: String) {
        if (hash.isBlank()) return
        val raw = prefs(ctx).getString(KEY_UPLOADED_HASHES, "[]") ?: "[]"
        val arr = try { JSONArray(raw) } catch (_: Exception) { JSONArray() }
        arr.put(hash)
        // Keep last 50 hashes so SharedPreferences stays tiny
        val trimmed = JSONArray()
        val start = (arr.length() - 50).coerceAtLeast(0)
        for (i in start until arr.length()) trimmed.put(arr.optString(i))
        prefs(ctx).edit().putString(KEY_UPLOADED_HASHES, trimmed.toString()).apply()
    }
}
