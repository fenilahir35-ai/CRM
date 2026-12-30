package com.aicallcrm.ai_call_crm

import android.content.Context
import android.util.Log
import org.json.JSONObject
import java.io.BufferedOutputStream
import java.io.BufferedReader
import java.io.DataOutputStream
import java.io.InputStream
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder

object CrmApiClient {
    private const val TAG = "CrmApiClient"

    fun lookupLeadByPhone(ctx: Context, rawPhone: String, autoCreate: Boolean = true): JSONObject? {
        val baseUrl = CrmConfigStore.getBaseUrl(ctx)
        val token = CrmConfigStore.getJwtToken(ctx)
        if (baseUrl.isEmpty() || token.isEmpty()) return null

        val normalized = normalizePhoneE164(rawPhone)
        return try {
            val encodedPhone = URLEncoder.encode(normalized, "UTF-8")
            val url = URL("$baseUrl/api/leads/by-phone/$encodedPhone?autoCreate=$autoCreate")
            val conn = (url.openConnection() as HttpURLConnection).apply {
                requestMethod = "GET"
                connectTimeout = 3000
                readTimeout = 4000
                setRequestProperty("Authorization", "Bearer $token")
                setRequestProperty("Accept", "application/json")
            }
            val code = conn.responseCode
            val stream = if (code in 200..299) conn.inputStream else conn.errorStream
            val body = stream?.bufferedReader()?.use(BufferedReader::readText) ?: ""
            conn.disconnect()
            if (code in 200..299 && body.isNotEmpty()) {
                JSONObject(body)
            } else {
                Log.w(TAG, "lookupLeadByPhone HTTP $code: $body")
                null
            }
        } catch (e: Exception) {
            Log.e(TAG, "lookupLeadByPhone error: ${e.message}")
            null
        }
    }

    fun markLeadPersonalOrSpam(ctx: Context, leadId: String, flag: Boolean): Boolean {
        val baseUrl = CrmConfigStore.getBaseUrl(ctx)
        val token = CrmConfigStore.getJwtToken(ctx)
        if (baseUrl.isEmpty() || token.isEmpty() || leadId.isEmpty()) return false

        return try {
            val url = URL("$baseUrl/api/leads/$leadId")
            val conn = (url.openConnection() as HttpURLConnection).apply {
                requestMethod = "PATCH"
                doOutput = true
                connectTimeout = 8000
                readTimeout = 8000
                setRequestProperty("Authorization", "Bearer $token")
                setRequestProperty("Content-Type", "application/json")
            }
            val payload = JSONObject().put("is_personal_or_spam", flag).toString()
            BufferedOutputStream(conn.outputStream).use { it.write(payload.toByteArray(Charsets.UTF_8)) }
            val ok = conn.responseCode in 200..299
            conn.disconnect()
            ok
        } catch (e: Exception) {
            Log.e(TAG, "markLeadPersonalOrSpam error: ${e.message}")
            false
        }
    }

    fun logCallEvent(
        ctx: Context,
        phone: String,
        direction: String,
        durationSeconds: Int,
        source: String = "sim_call"
    ): String? {
        val baseUrl = CrmConfigStore.getBaseUrl(ctx)
        val token = CrmConfigStore.getJwtToken(ctx)
        if (baseUrl.isEmpty() || token.isEmpty()) return null

        val normalized = normalizePhoneE164(phone)
        return try {
            val url = URL("$baseUrl/api/calls/log-event")
            val conn = (url.openConnection() as HttpURLConnection).apply {
                requestMethod = "POST"
                doOutput = true
                connectTimeout = 8000
                readTimeout = 8000
                setRequestProperty("Authorization", "Bearer $token")
                setRequestProperty("Content-Type", "application/json")
            }
            val payload = JSONObject()
                .put("phone", normalized)
                .put("direction", direction)
                .put("duration_seconds", durationSeconds)
                .put("source", source)
                .toString()
            BufferedOutputStream(conn.outputStream).use {
                it.write(payload.toByteArray(Charsets.UTF_8))
            }
            val code = conn.responseCode
            val stream = if (code in 200..299) conn.inputStream else conn.errorStream
            val body = stream?.bufferedReader()?.use(BufferedReader::readText) ?: ""
            conn.disconnect()
            if (code in 200..299 && body.isNotEmpty()) {
                JSONObject(body).optJSONObject("call_log")?.optString("id", null)
            } else {
                Log.w(TAG, "logCallEvent HTTP $code: $body")
                null
            }
        } catch (e: Exception) {
            Log.e(TAG, "logCallEvent error: ${e.message}")
            null
        }
    }

    /**
     * Returns Pair(success, errorMessage)
     */
    fun uploadCallRecording(
        ctx: Context,
        phone: String,
        direction: String,
        durationSeconds: Int,
        source: String,
        fileName: String,
        mimeType: String,
        audioStream: InputStream,
        callLogId: String? = null
    ): Pair<Boolean, String> {
        val baseUrl = CrmConfigStore.getBaseUrl(ctx)
        val token = CrmConfigStore.getJwtToken(ctx)
        if (baseUrl.isEmpty() || token.isEmpty()) {
            return Pair(false, "Not logged in or server URL not configured")
        }

        val normalized = normalizePhoneE164(phone)
        val boundary = "----AiCallCrmBoundary${System.currentTimeMillis()}"
        return try {
            val url = URL("$baseUrl/api/calls/upload")
            val conn = (url.openConnection() as HttpURLConnection).apply {
                requestMethod = "POST"
                doOutput = true
                connectTimeout = 15000
                readTimeout = 120000
                setRequestProperty("Authorization", "Bearer $token")
                setRequestProperty("Content-Type", "multipart/form-data; boundary=$boundary")
            }

            DataOutputStream(BufferedOutputStream(conn.outputStream)).use { out ->
                fun writeField(name: String, value: String) {
                    out.writeBytes("--$boundary\r\n")
                    out.writeBytes("Content-Disposition: form-data; name=\"$name\"\r\n\r\n")
                    out.write(value.toByteArray(Charsets.UTF_8))
                    out.writeBytes("\r\n")
                }

                writeField("phone", normalized)
                writeField("direction", direction)
                writeField("duration_seconds", durationSeconds.toString())
                writeField("source", source)
                if (!callLogId.isNullOrBlank()) {
                    writeField("call_log_id", callLogId)
                }

                out.writeBytes("--$boundary\r\n")
                out.writeBytes("Content-Disposition: form-data; name=\"audio\"; filename=\"$fileName\"\r\n")
                out.writeBytes("Content-Type: $mimeType\r\n\r\n")
                val buffer = ByteArray(8192)
                var read: Int
                while (audioStream.read(buffer).also { read = it } != -1) {
                    out.write(buffer, 0, read)
                }
                out.writeBytes("\r\n--$boundary--\r\n")
                out.flush()
            }

            val code = conn.responseCode
            val stream = if (code in 200..299) conn.inputStream else conn.errorStream
            val body = stream?.bufferedReader()?.use(BufferedReader::readText) ?: ""
            conn.disconnect()
            if (code in 200..299) {
                Pair(true, "")
            } else {
                val parsedError = try {
                    JSONObject(body).optString("error", "HTTP $code")
                } catch (_: Exception) {
                    "HTTP $code: $body"
                }
                Log.w(TAG, "uploadCallRecording failed ($code): $parsedError")
                Pair(false, parsedError)
            }
        } catch (e: Exception) {
            Log.e(TAG, "uploadCallRecording error: ${e.message}")
            Pair(false, e.message ?: "Network error during upload")
        }
    }

    fun sendAutoWhatsapp(
        ctx: Context,
        phone: String,
        type: String,
        message: String
    ): Boolean {
        val baseUrl = CrmConfigStore.getBaseUrl(ctx)
        val token = CrmConfigStore.getJwtToken(ctx)
        if (baseUrl.isEmpty() || token.isEmpty()) return false

        val normalized = normalizePhoneDigits(phone)
        return try {
            val url = URL("$baseUrl/api/whatsapp/send-auto")
            val conn = (url.openConnection() as HttpURLConnection).apply {
                requestMethod = "POST"
                doOutput = true
                connectTimeout = 8000
                readTimeout = 8000
                setRequestProperty("Authorization", "Bearer $token")
                setRequestProperty("Content-Type", "application/json")
            }
            val payload = JSONObject()
                .put("phone", normalized)
                .put("type", type)
                .put("message", message)
                .toString()
            BufferedOutputStream(conn.outputStream).use {
                it.write(payload.toByteArray(Charsets.UTF_8))
            }
            val code = conn.responseCode
            val stream = if (code in 200..299) conn.inputStream else conn.errorStream
            val body = stream?.bufferedReader()?.use(BufferedReader::readText) ?: ""
            conn.disconnect()
            if (code in 200..299 && body.isNotEmpty()) {
                JSONObject(body).optBoolean("sent", false)
            } else {
                false
            }
        } catch (e: Exception) {
            Log.w(TAG, "sendAutoWhatsapp error: ${e.message}")
            false
        }
    }

    fun normalizePhoneE164(raw: String): String {
        val trimmed = raw.trim()
        val d = trimmed.replace(Regex("\\D"), "")
        return when {
            d.isEmpty() -> ""
            d.length == 10 -> "+91$d"
            d.length == 11 && d.startsWith("0") -> "+91${d.substring(1)}"
            d.length == 12 && d.startsWith("91") -> "+$d"
            else -> "+$d"
        }
    }

    fun normalizePhoneDigits(raw: String): String {
        val d = raw.replace(Regex("\\D"), "")
        return when {
            d.length == 10 -> "91$d"
            d.length == 11 && d.startsWith("0") -> "91${d.substring(1)}"
            else -> d
        }
    }
}
