const path = require('path');
const express = require('express');
const axios = require('axios');

const { query } = require('../config/db');
const {
  isStorageConfigured,
  uploadRecording,
  getSignedRecordingUrl,
} = require('../config/supabase');
const { authRequired } = require('../middleware/auth');
const { normalizePhone, phoneLast10 } = require('../services/phoneUtils');
const { transcribeAudio, isHallucinationText } = require('../services/sttService');
const { analyzeTranscript } = require('../services/llmService');

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const EXT_BY_MIME = {
  'audio/mpeg': '.mp3',
  'audio/mp3': '.mp3',
  'audio/mp4': '.m4a',
  'audio/m4a': '.m4a',
  'audio/x-m4a': '.m4a',
  'audio/wav': '.wav',
  'audio/x-wav': '.wav',
  'audio/aac': '.aac',
  'audio/ogg': '.ogg',
  'audio/3gpp': '.3gp',
  'audio/amr': '.amr',
  'audio/webm': '.webm',
  'audio/flac': '.flac',
};

const VALID_DIRECTIONS = new Set(['incoming', 'outgoing', 'missed']);
const VALID_STATUSES = new Set([
  'ringing',
  'answered',
  'completed',
  'missed',
  'rejected',
  'failed',
  'busy',
  'no_answer',
]);
const VALID_LANGUAGES = new Set(['en', 'hi', 'gu']);

const MAX_AUDIO_BYTES = 25 * 1024 * 1024; // 25 MB

// Cache which optional columns exist (from migration 005_crm_calls_api.sql)
// so routes remain safe even if run before the migration is applied.
let schemaCapsPromise = null;

async function getSchemaCaps() {
  if (!schemaCapsPromise) {
    schemaCapsPromise = (async () => {
      try {
        const res = await query(
          `SELECT table_name, column_name
           FROM information_schema.columns
           WHERE table_schema = 'public'
             AND table_name IN ('leads', 'call_logs')
             AND column_name IN (
               'call_count', 'last_call_at', 'billing_status',
               'status', 'started_at', 'ended_at', 'external_call_id'
             )`
        );
        const has = (tbl, col) =>
          res.rows.some((r) => r.table_name === tbl && r.column_name === col);
        return {
          leadsCallCount: has('leads', 'call_count'),
          leadsLastCallAt: has('leads', 'last_call_at'),
          leadsBillingStatus: has('leads', 'billing_status'),
          callLogsStatus: has('call_logs', 'status'),
          callLogsStartedAt: has('call_logs', 'started_at'),
          callLogsEndedAt: has('call_logs', 'ended_at'),
          callLogsExternalId: has('call_logs', 'external_call_id'),
        };
      } catch (_err) {
        schemaCapsPromise = null;
        return {
          leadsCallCount: false,
          leadsLastCallAt: false,
          leadsBillingStatus: false,
          callLogsStatus: false,
          callLogsStartedAt: false,
          callLogsEndedAt: false,
          callLogsExternalId: false,
        };
      }
    })();
  }
  return schemaCapsPromise;
}

function normalizeDirection(rawDir) {
  const v = String(rawDir || '').trim().toLowerCase();
  if (v === 'inbound' || v === 'in') return 'incoming';
  if (v === 'outbound' || v === 'out') return 'outgoing';
  if (VALID_DIRECTIONS.has(v)) return v;
  return 'incoming';
}

function normalizeStatus(rawStatus, direction = 'incoming') {
  const v = String(rawStatus || '').trim().toLowerCase().replace(/[\s-]+/g, '_');
  if (VALID_STATUSES.has(v)) return v;
  return direction === 'missed' ? 'missed' : 'completed';
}

function normalizeLanguage(rawLang) {
  const v = String(rawLang || '').trim().toLowerCase();
  if (VALID_LANGUAGES.has(v)) return v;
  if (v.startsWith('english')) return 'en';
  if (v.startsWith('hindi')) return 'hi';
  if (v.startsWith('gujarati')) return 'gu';
  return '';
}

function parseIsoDate(raw) {
  if (!raw) return null;
  const d = new Date(raw);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

function parseAudioBase64(input, fallbackMime = 'audio/mp4') {
  const raw = String(input || '').trim();
  if (!raw) return null;

  let mimeType = fallbackMime;
  let b64 = raw;

  const dataUrlMatch = raw.match(/^data:([^;,]+)(?:;[^,]*)?;base64,(.+)$/is);
  if (dataUrlMatch) {
    mimeType = dataUrlMatch[1].trim().toLowerCase();
    b64 = dataUrlMatch[2].trim();
  }

  const buffer = Buffer.from(b64, 'base64');
  if (!buffer.length) {
    const err = new Error('audioBase64 could not be decoded into audio bytes');
    err.status = 400;
    throw err;
  }
  if (buffer.length > MAX_AUDIO_BYTES) {
    const err = new Error('Audio exceeds 25 MB limit');
    err.status = 400;
    throw err;
  }
  const ext = EXT_BY_MIME[mimeType] || '.m4a';
  return { buffer, mimetype: mimeType, ext, filename: `call-${Date.now()}${ext}` };
}

async function resolvePlaybackUrl(audioUrl) {
  if (!audioUrl) return null;
  if (/^https?:\/\//i.test(audioUrl)) return audioUrl;
  try {
    return await getSignedRecordingUrl(audioUrl, 3600);
  } catch (_err) {
    return null;
  }
}

async function downloadAudioFromUrl(url) {
  if (!/^https?:\/\//i.test(url)) {
    const err = new Error('recordingUrl must be a valid http(s) URL');
    err.status = 400;
    throw err;
  }
  const res = await axios.get(url, {
    responseType: 'arraybuffer',
    timeout: 30000,
    maxContentLength: MAX_AUDIO_BYTES,
    maxBodyLength: MAX_AUDIO_BYTES,
  });
  const buffer = Buffer.from(res.data);
  if (!buffer.length) {
    const err = new Error('Downloaded recording is empty');
    err.status = 400;
    throw err;
  }
  const contentType = String(res.headers['content-type'] || '')
    .split(';')[0]
    .trim()
    .toLowerCase();
  let ext = '.m4a';
  try {
    const urlExt = path.extname(new URL(url).pathname).toLowerCase();
    if (urlExt && Object.values(EXT_BY_MIME).includes(urlExt)) {
      ext = urlExt;
    } else if (EXT_BY_MIME[contentType]) {
      ext = EXT_BY_MIME[contentType];
    }
  } catch (_e) {
    if (EXT_BY_MIME[contentType]) ext = EXT_BY_MIME[contentType];
  }
  return {
    buffer,
    mimetype: contentType.startsWith('audio/') ? contentType : 'audio/mp4',
    ext,
    filename: `call-${Date.now()}${ext}`,
  };
}

function formatCallLog(row, playbackUrl = null) {
  const ai = row.ai_json && typeof row.ai_json === 'object' ? row.ai_json : null;
  return {
    id: row.id,
    leadId: row.lead_id,
    projectId: row.project_id || null,
    userId: row.user_id || null,
    staffName: row.staff_name || null,
    externalCallId: row.external_call_id || null,
    source: row.source,
    direction: row.direction,
    status: row.status || (row.direction === 'missed' ? 'missed' : 'completed'),
    startedAt: row.started_at || row.created_at,
    endedAt: row.ended_at || null,
    durationSec: Number(row.duration_seconds || 0),
    recordingUrl: row.audio_url || null,
    playbackUrl: playbackUrl || (/^https?:\/\//i.test(row.audio_url || '') ? row.audio_url : null),
    language: row.language_detected || null,
    sttProvider: row.stt_provider || null,
    llmProvider: row.llm_provider || null,
    transcript: row.transcript || null,
    aiSummary: ai
      ? {
          summaryBullets: Array.isArray(ai.summary_bullets) ? ai.summary_bullets : [],
          projectOverview: ai.project_overview || '',
          requirements: Array.isArray(ai.requirements) ? ai.requirements : [],
          painPoints: Array.isArray(ai.pain_points) ? ai.pain_points : [],
          dealValue: Number(ai.deal_value || 0),
          lastPromise: ai.last_promise || '',
          sentiment: ai.sentiment || null,
          urgency: ai.urgency || null,
          suggestedStage: ai.suggested_stage || null,
          nextAction: ai.next_action || '',
        }
      : null,
    createdAt: row.created_at,
  };
}

function formatAnalysisResponse(analysis) {
  if (!analysis) return null;
  return {
    summary: Array.isArray(analysis.summary_bullets) && analysis.summary_bullets.length
      ? analysis.summary_bullets.join('\n')
      : analysis.project_overview || '',
    summaryBullets: Array.isArray(analysis.summary_bullets) ? analysis.summary_bullets : [],
    projectOverview: analysis.project_overview || '',
    requirements: Array.isArray(analysis.requirements) ? analysis.requirements : [],
    painPoints: Array.isArray(analysis.pain_points) ? analysis.pain_points : [],
    dealValue: Number(analysis.deal_value || 0),
    stage: analysis.suggested_stage || null,
    nextAction: analysis.next_action || '',
    lastPromise: analysis.last_promise || '',
    sentiment: analysis.sentiment || null,
    urgency: analysis.urgency || null,
    language: analysis.language || 'mixed',
    speakerTranscript: analysis.speaker_transcript || '',
  };
}

function createCrmCallsRouter({
  findLeadByPhone,
  findOrCreateLead,
  getGlossaryTerms,
  updateLeadWithAi,
  computeCollisionWarning,
  syncLeadActiveTotals,
}) {
  const router = express.Router();

  // All /api/crm-calls routes require the same JWT token from /api/auth/login
  router.use(authRequired);

  async function buildLookupPayload(lead, userId) {
    const [recentRes, countRes, collisionWarning] = await Promise.all([
      query(
        `SELECT cl.*, u.name AS staff_name
         FROM call_logs cl
         LEFT JOIN users u ON u.id = cl.user_id
         WHERE cl.lead_id = $1
         ORDER BY cl.created_at DESC
         LIMIT 5`,
        [lead.id]
      ),
      query(
        'SELECT count(*)::int AS cnt FROM call_logs WHERE lead_id = $1',
        [lead.id]
      ),
      computeCollisionWarning ? computeCollisionWarning(lead.id, userId) : Promise.resolve(null),
    ]);

    const recentCalls = await Promise.all(
      recentRes.rows.map(async (row) => {
        const playbackUrl = await resolvePlaybackUrl(row.audio_url);
        return formatCallLog(row, playbackUrl);
      })
    );

    const callCount =
      typeof lead.call_count === 'number'
        ? Math.max(lead.call_count, countRes.rows[0]?.cnt || 0)
        : countRes.rows[0]?.cnt || 0;

    return {
      found: true,
      registered: true,
      name: lead.name || 'Unknown Caller',
      leadId: lead.id,
      leadCode: lead.lead_code || null,
      phone: lead.phone,
      stage: lead.stage || 'New',
      dealValue: Number(lead.deal_value || 0),
      owner: lead.owner_name || null,
      ownerId: lead.owner_id || null,
      billingStatus: lead.billing_status || null,
      lastAiSummary: lead.last_summary || null,
      requirements: Array.isArray(lead.requirements) ? lead.requirements : [],
      painPoints: Array.isArray(lead.pain_points) ? lead.pain_points : [],
      nextSteps: lead.next_action || null,
      sentiment: lead.sentiment || null,
      urgency: lead.urgency || null,
      lastPromise: lead.last_promise || null,
      callCount,
      lastCallAt: lead.last_call_at || lead.last_talked_at || null,
      collisionWarning: collisionWarning || null,
      recentCalls,
    };
  }

  async function fetchCallLogById(id) {
    if (!UUID_REGEX.test(String(id || ''))) {
      const err = new Error('Invalid call log ID');
      err.status = 400;
      throw err;
    }
    const res = await query(
      `SELECT cl.*, u.name AS staff_name
       FROM call_logs cl
       LEFT JOIN users u ON u.id = cl.user_id
       WHERE cl.id = $1`,
      [id]
    );
    return res.rows[0] || null;
  }

  async function performTranscribe({ callLog, body, lead }) {
    const {
      audioBase64,
      recordingUrl,
      transcript: directTranscript,
      language,
      mimeType,
    } = body || {};

    const langHint = normalizeLanguage(language);
    const caps = await getSchemaCaps();

    // Case 1: Direct transcript provided (skip Groq Whisper)
    if (typeof directTranscript === 'string' && directTranscript.trim().length > 0) {
      const cleaned = directTranscript.trim();
      const updated = await query(
        `UPDATE call_logs
         SET transcript = $1,
             language_detected = COALESCE(NULLIF($2, ''), language_detected, 'mixed'),
             stt_provider = COALESCE(stt_provider, 'provided')
         WHERE id = $3
         RETURNING *`,
        [cleaned, langHint, callLog.id]
      );
      return {
        callLog: updated.rows[0],
        transcript: cleaned,
        language: langHint || updated.rows[0].language_detected || 'mixed',
        provider: updated.rows[0].stt_provider || 'provided',
        silent: false,
      };
    }

    // Case 2: Audio bytes from audioBase64 OR recordingUrl (or existing callLog.audio_url)
    let audioPayload = null;
    let storedPath = callLog.audio_url || null;

    if (audioBase64) {
      audioPayload = parseAudioBase64(audioBase64, mimeType || 'audio/mp4');
      if (isStorageConfigured()) {
        const safeLeadCode = (lead?.lead_code || 'LEAD').replace(/[^A-Z0-9-]/gi, '');
        const storagePath = `${safeLeadCode}/${Date.now()}-${callLog.id.slice(0, 8)}${audioPayload.ext}`;
        await uploadRecording(audioPayload.buffer, storagePath, audioPayload.mimetype);
        storedPath = storagePath;
      }
    } else {
      const sourceUrl = String(recordingUrl || callLog.audio_url || '').trim();
      if (!sourceUrl) {
        const err = new Error(
          'Provide audioBase64, recordingUrl, or transcript to transcribe.'
        );
        err.status = 400;
        throw err;
      }
      if (/^https?:\/\//i.test(sourceUrl)) {
        audioPayload = await downloadAudioFromUrl(sourceUrl);
        if (recordingUrl) storedPath = recordingUrl;
      } else {
        const signed = await getSignedRecordingUrl(sourceUrl, 600);
        if (!signed) {
          const err = new Error(
            'Supabase Storage is not configured to read stored recording.'
          );
          err.status = 503;
          throw err;
        }
        audioPayload = await downloadAudioFromUrl(signed);
      }
    }

    const glossaryTerms = getGlossaryTerms ? await getGlossaryTerms() : [];
    const sttResult = await transcribeAudio({
      buffer: audioPayload.buffer,
      filename: audioPayload.filename,
      mimetype: audioPayload.mimetype,
      providerOverride: 'groq',
      glossaryTerms,
      language: langHint,
    });

    const isSilent = Boolean(sttResult.silent) || isHallucinationText(sttResult.transcript);
    const finalTranscript = isSilent ? '' : String(sttResult.transcript || '').trim();

    const updated = await query(
      `UPDATE call_logs
       SET audio_url = COALESCE($1, audio_url),
           transcript = CASE WHEN $2 <> '' THEN $2 ELSE transcript END,
           language_detected = $3,
           stt_provider = $4
       WHERE id = $5
       RETURNING *`,
      [
        storedPath,
        finalTranscript,
        langHint || sttResult.language || 'mixed',
        sttResult.provider || 'groq:whisper-large-v3-turbo',
        callLog.id,
      ]
    );

    if (caps.callLogsStatus && isSilent) {
      // Leave status unchanged on silence; caller can inspect silent flag
    }

    return {
      callLog: updated.rows[0],
      transcript: finalTranscript,
      language: langHint || sttResult.language || 'mixed',
      provider: sttResult.provider || 'groq:whisper-large-v3-turbo',
      silent: isSilent,
    };
  }

  async function performAnalyze({ callLog, lead, user, transcriptOverride }) {
    const transcript = String(transcriptOverride || callLog.transcript || '').trim();
    if (!transcript) {
      const err = new Error(
        'Call log has no transcript yet. Call /transcribe first or pass transcript in body.'
      );
      err.status = 422;
      throw err;
    }

    const [glossaryTerms, existingProjectsRes] = await Promise.all([
      getGlossaryTerms ? getGlossaryTerms() : Promise.resolve([]),
      query(
        'SELECT id, title, status, summary FROM lead_projects WHERE lead_id = $1 ORDER BY updated_at DESC',
        [lead.id]
      ),
    ]);
    const existingProjects = existingProjectsRes.rows || [];

    const llmResult = await analyzeTranscript({
      transcript,
      source: callLog.source || 'sim_call',
      providerOverride: 'gemini',
      glossaryTerms,
      existingProjects,
    });

    const analysis = llmResult.analysis;
    const speakerTranscript = analysis.speaker_transcript || transcript;

    // Optional smart project routing (matches existing /api/calls/upload behavior)
    let routedProjectId = callLog.project_id || null;
    if (
      !routedProjectId &&
      analysis.project_action === 'match_existing' &&
      analysis.matched_project_id &&
      existingProjects.some((p) => p.id === analysis.matched_project_id)
    ) {
      routedProjectId = analysis.matched_project_id;
      const mpRes = await query('SELECT * FROM lead_projects WHERE id = $1', [
        routedProjectId,
      ]);
      if (mpRes.rows.length) {
        const mp = mpRes.rows[0];
        const mergedReqs = Array.from(
          new Set(
            [
              ...(Array.isArray(mp.requirements) ? mp.requirements : []),
              ...(analysis.requirements || []),
            ]
              .map((s) => String(s).trim())
              .filter(Boolean)
          )
        );
        const nextSummary =
          (analysis.summary_bullets || []).join('\n') || mp.summary;
        const nextVal =
          analysis.deal_value > 0
            ? analysis.deal_value
            : Number(mp.deal_value || 0);
        await query(
          `UPDATE lead_projects
           SET requirements = $1::jsonb,
               summary = $2,
               deal_value = $3,
               last_promise = COALESCE(NULLIF($4, ''), last_promise),
               next_action = COALESCE(NULLIF($5, ''), next_action),
               updated_at = now()
           WHERE id = $6`,
          [
            JSON.stringify(mergedReqs),
            nextSummary || null,
            nextVal,
            analysis.last_promise || '',
            analysis.next_action || '',
            routedProjectId,
          ]
        );
        if (syncLeadActiveTotals) await syncLeadActiveTotals(lead.id);
      }
    }

    const updatedLogRes = await query(
      `UPDATE call_logs
       SET project_id = COALESCE($1, project_id),
           language_detected = $2,
           llm_provider = $3,
           transcript = $4,
           ai_json = $5::jsonb
       WHERE id = $6
       RETURNING *`,
      [
        routedProjectId,
        analysis.language || callLog.language_detected || 'mixed',
        llmResult.provider,
        speakerTranscript,
        JSON.stringify(analysis),
        callLog.id,
      ]
    );

    const updatedLead = await updateLeadWithAi({
      lead,
      analysis,
      user,
    });

    return {
      callLog: updatedLogRes.rows[0],
      lead: updatedLead,
      analysis,
      provider: llmResult.provider,
    };
  }

  // ============================================================
  // 1. GET /api/crm-calls/lookup?phone=...
  //    Read-only incoming call overlay data
  // ============================================================
  router.get('/lookup', async (req, res) => {
    try {
      const rawPhone = String(req.query.phone || '').trim();
      const normalized = normalizePhone(rawPhone);
      if (!normalized) {
        return res.status(400).json({ error: 'Valid phone query param is required' });
      }

      const lead = await findLeadByPhone(rawPhone);
      if (!lead) {
        return res.status(404).json({
          found: false,
          registered: false,
          phone: normalized,
          error: 'Lead not found for this phone number',
        });
      }

      const payload = await buildLookupPayload(lead, req.user.id);
      return res.json(payload);
    } catch (err) {
      console.error('[GET /api/crm-calls/lookup]', err);
      return res.status(err.status || 500).json({ error: err.message });
    }
  });

  // ============================================================
  // 2. POST /api/crm-calls/lookup
  //    Body: { phone, name?, autoCreate? }
  //    Auto-creates a "New" lead if phone is unknown
  // ============================================================
  router.post('/lookup', async (req, res) => {
    try {
      const { phone, name, autoCreate = true } = req.body || {};
      const normalized = normalizePhone(phone);
      if (!normalized) {
        return res.status(400).json({ error: 'Valid phone number is required' });
      }

      let lead = await findLeadByPhone(normalized);
      let created = false;

      if (!lead) {
        if (autoCreate === false) {
          return res.status(404).json({
            found: false,
            registered: false,
            created: false,
            phone: normalized,
            error: 'Lead not found for this phone number',
          });
        }
        const safeName =
          typeof name === 'string' && name.trim()
            ? name.trim()
            : 'Unknown Caller';
        const result = await findOrCreateLead(normalized, req.user, safeName);
        lead = result.lead;
        created = result.created;
      }

      const payload = await buildLookupPayload(lead, req.user.id);
      return res.status(created ? 201 : 200).json({
        ...payload,
        created,
      });
    } catch (err) {
      console.error('[POST /api/crm-calls/lookup]', err);
      return res.status(err.status || 500).json({ error: err.message });
    }
  });

  // ============================================================
  // 3. POST /api/crm-calls/call-logs
  //    Body: { phone, direction, status, startedAt, endedAt, durationSec, name?, externalCallId? }
  // ============================================================
  router.post('/call-logs', async (req, res) => {
    try {
      const {
        phone,
        direction,
        status,
        startedAt,
        endedAt,
        durationSec,
        name,
        externalCallId,
      } = req.body || {};

      const normalized = normalizePhone(phone);
      if (!normalized) {
        return res.status(400).json({ error: 'Valid phone number is required' });
      }

      const caps = await getSchemaCaps();
      const safeExternalId =
        typeof externalCallId === 'string' && externalCallId.trim()
          ? externalCallId.trim()
          : null;

      // Idempotency check by externalCallId
      if (caps.callLogsExternalId && safeExternalId) {
        const dupRes = await query(
          `SELECT cl.*, u.name AS staff_name
           FROM call_logs cl
           LEFT JOIN users u ON u.id = cl.user_id
           WHERE cl.external_call_id = $1
           LIMIT 1`,
          [safeExternalId]
        );
        if (dupRes.rows.length) {
          const existingLog = dupRes.rows[0];
          const playbackUrl = await resolvePlaybackUrl(existingLog.audio_url);
          const leadRes = await query('SELECT * FROM leads WHERE id = $1', [
            existingLog.lead_id,
          ]);
          return res.status(200).json({
            deduplicated: true,
            callLog: formatCallLog(existingLog, playbackUrl),
            lead: leadRes.rows[0] || null,
          });
        }
      }

      const safeName =
        typeof name === 'string' && name.trim() ? name.trim() : 'Unknown Caller';
      const { lead } = await findOrCreateLead(normalized, req.user, safeName);

      const safeDir = normalizeDirection(direction);
      const safeStatus = normalizeStatus(status, safeDir);
      const startedIso = parseIsoDate(startedAt);
      const endedIso = parseIsoDate(endedAt);

      let safeDuration = parseInt(durationSec, 10);
      if (!Number.isFinite(safeDuration) || safeDuration < 0) {
        if (startedIso && endedIso) {
          safeDuration = Math.max(
            0,
            Math.round((new Date(endedIso).getTime() - new Date(startedIso).getTime()) / 1000)
          );
        } else {
          safeDuration = 0;
        }
      }

      // Build dynamic INSERT so optional columns work seamlessly
      const cols = ['lead_id', 'user_id', 'source', 'direction', 'duration_seconds'];
      const vals = [lead.id, req.user.id, 'sim_call', safeDir, safeDuration];

      if (caps.callLogsStatus) {
        cols.push('status');
        vals.push(safeStatus);
      }
      if (caps.callLogsStartedAt && startedIso) {
        cols.push('started_at');
        vals.push(startedIso);
      }
      if (caps.callLogsEndedAt && endedIso) {
        cols.push('ended_at');
        vals.push(endedIso);
      }
      if (caps.callLogsExternalId && safeExternalId) {
        cols.push('external_call_id');
        vals.push(safeExternalId);
      }

      const placeholders = vals.map((_, i) => `$${i + 1}`).join(', ');
      const insertRes = await query(
        `INSERT INTO call_logs (${cols.join(', ')}) VALUES (${placeholders}) RETURNING *`,
        vals
      );
      const savedLog = insertRes.rows[0];

      // Compute updated callCount and stage transition ("New" -> "Contacted" after first call)
      const countRes = await query(
        'SELECT count(*)::int AS cnt FROM call_logs WHERE lead_id = $1',
        [lead.id]
      );
      const callCount = countRes.rows[0]?.cnt || 1;
      const lastCallIso = endedIso || startedIso || new Date().toISOString();
      const stageChanged = lead.stage === 'New' && callCount >= 2;
      const nextStage = stageChanged ? 'Contacted' : lead.stage;

      const leadSet = [
        'stage = $1',
        'last_talked_at = $2',
        'last_called_by = $3',
        'owner_id = COALESCE(owner_id, $4)',
        'owner_name = COALESCE(owner_name, $5)',
      ];
      const leadParams = [
        nextStage,
        lastCallIso,
        req.user.name,
        req.user.id,
        req.user.name,
      ];

      if (caps.leadsCallCount) {
        leadParams.push(callCount);
        leadSet.push(`call_count = $${leadParams.length}`);
      }
      if (caps.leadsLastCallAt) {
        leadParams.push(lastCallIso);
        leadSet.push(`last_call_at = $${leadParams.length}`);
      }

      leadParams.push(lead.id);
      const updatedLeadRes = await query(
        `UPDATE leads SET ${leadSet.join(', ')} WHERE id = $${leadParams.length} RETURNING *`,
        leadParams
      );
      const updatedLead = updatedLeadRes.rows[0];

      return res.status(201).json({
        callLog: formatCallLog({ ...savedLog, staff_name: req.user.name }),
        lead: {
          id: updatedLead.id,
          leadId: updatedLead.id,
          leadCode: updatedLead.lead_code,
          phone: updatedLead.phone,
          name: updatedLead.name,
          stage: updatedLead.stage,
          callCount,
          lastCallAt: lastCallIso,
        },
        callCount,
        lastCallAt: lastCallIso,
        stageChanged,
      });
    } catch (err) {
      console.error('[POST /api/crm-calls/call-logs]', err);
      return res.status(err.status || 500).json({ error: err.message });
    }
  });

  // ============================================================
  // 4. GET /api/crm-calls/call-logs?leadId=... / ?phone=...
  // ============================================================
  router.get('/call-logs', async (req, res) => {
    try {
      const { leadId, phone } = req.query;
      const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 50, 1), 100);
      const offset = Math.max(parseInt(req.query.offset, 10) || 0, 0);

      let targetLeadId = null;
      if (leadId) {
        if (!UUID_REGEX.test(String(leadId))) {
          return res.status(400).json({ error: 'Invalid leadId query parameter' });
        }
        targetLeadId = String(leadId);
      } else if (phone) {
        const last10 = phoneLast10(phone);
        const normalized = normalizePhone(phone);
        if (!normalized && !last10) {
          return res.status(400).json({ error: 'Invalid phone query parameter' });
        }
        const lead = await findLeadByPhone(phone);
        if (!lead) {
          return res.json({ callLogs: [], total: 0, hasMore: false });
        }
        targetLeadId = lead.id;
      }

      const whereParts = [];
      const params = [];
      if (targetLeadId) {
        params.push(targetLeadId);
        whereParts.push(`cl.lead_id = $${params.length}`);
      }
      const whereSql = whereParts.length ? `WHERE ${whereParts.join(' AND ')}` : '';

      const [rowsRes, countRes] = await Promise.all([
        query(
          `SELECT cl.*, u.name AS staff_name
           FROM call_logs cl
           LEFT JOIN users u ON u.id = cl.user_id
           ${whereSql}
           ORDER BY cl.created_at DESC
           LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
          [...params, limit, offset]
        ),
        query(`SELECT count(*)::int AS total FROM call_logs cl ${whereSql}`, params),
      ]);

      const total = countRes.rows[0]?.total || 0;
      const callLogs = await Promise.all(
        rowsRes.rows.map(async (row) => {
          const playbackUrl = await resolvePlaybackUrl(row.audio_url);
          return formatCallLog(row, playbackUrl);
        })
      );

      return res.json({
        callLogs,
        total,
        hasMore: offset + callLogs.length < total,
      });
    } catch (err) {
      console.error('[GET /api/crm-calls/call-logs]', err);
      return res.status(err.status || 500).json({ error: err.message });
    }
  });

  // ============================================================
  // 5. GET /api/crm-calls/call-logs/:id
  // ============================================================
  router.get('/call-logs/:id', async (req, res) => {
    try {
      const row = await fetchCallLogById(req.params.id);
      if (!row) {
        return res.status(404).json({ error: 'Call log not found' });
      }
      const [playbackUrl, leadRes] = await Promise.all([
        resolvePlaybackUrl(row.audio_url),
        query(
          'SELECT id, lead_code, name, phone, stage, deal_value, owner_name, last_summary, next_action FROM leads WHERE id = $1',
          [row.lead_id]
        ),
      ]);
      const lead = leadRes.rows[0] || null;
      return res.json({
        callLog: formatCallLog(row, playbackUrl),
        lead: lead
          ? {
              leadId: lead.id,
              leadCode: lead.lead_code,
              name: lead.name,
              phone: lead.phone,
              stage: lead.stage,
              dealValue: Number(lead.deal_value || 0),
              owner: lead.owner_name,
              lastAiSummary: lead.last_summary,
              nextSteps: lead.next_action,
            }
          : null,
      });
    } catch (err) {
      console.error('[GET /api/crm-calls/call-logs/:id]', err);
      return res.status(err.status || 500).json({ error: err.message });
    }
  });

  // ============================================================
  // 6. PATCH /api/crm-calls/call-logs/:id
  //    Update status, duration, recordingUrl, transcript, etc.
  // ============================================================
  router.patch('/call-logs/:id', async (req, res) => {
    try {
      const existing = await fetchCallLogById(req.params.id);
      if (!existing) {
        return res.status(404).json({ error: 'Call log not found' });
      }
      const body = req.body || {};
      const caps = await getSchemaCaps();
      const updates = [];
      const params = [];

      if (caps.callLogsStatus && body.status !== undefined) {
        params.push(normalizeStatus(body.status, existing.direction));
        updates.push(`status = $${params.length}`);
      }

      const rawDuration =
        body.durationSec ?? body.duration ?? body.duration_seconds;
      if (rawDuration !== undefined && rawDuration !== null && rawDuration !== '') {
        const dur = Math.max(0, parseInt(rawDuration, 10) || 0);
        params.push(dur);
        updates.push(`duration_seconds = $${params.length}`);
      }

      const rawRecording =
        body.recordingUrl ?? body.recording_url ?? body.audio_url;
      if (rawRecording !== undefined) {
        params.push(rawRecording ? String(rawRecording).trim() : null);
        updates.push(`audio_url = $${params.length}`);
      }

      if (body.transcript !== undefined) {
        params.push(body.transcript ? String(body.transcript).trim() : null);
        updates.push(`transcript = $${params.length}`);
      }

      if (body.language !== undefined) {
        const lang = normalizeLanguage(body.language);
        params.push(lang || String(body.language || '').trim() || null);
        updates.push(`language_detected = $${params.length}`);
      }

      if (caps.callLogsStartedAt && body.startedAt !== undefined) {
        const iso = parseIsoDate(body.startedAt);
        if (iso) {
          params.push(iso);
          updates.push(`started_at = $${params.length}`);
        }
      }

      if (caps.callLogsEndedAt && body.endedAt !== undefined) {
        const iso = parseIsoDate(body.endedAt);
        if (iso) {
          params.push(iso);
          updates.push(`ended_at = $${params.length}`);
        }
      }

      if (!updates.length) {
        return res.status(400).json({ error: 'No valid fields to update' });
      }

      params.push(existing.id);
      const updatedRes = await query(
        `UPDATE call_logs SET ${updates.join(', ')} WHERE id = $${params.length} RETURNING *`,
        params
      );
      const updated = updatedRes.rows[0];
      const playbackUrl = await resolvePlaybackUrl(updated.audio_url);

      return res.json({
        callLog: formatCallLog({ ...updated, staff_name: existing.staff_name }, playbackUrl),
      });
    } catch (err) {
      console.error('[PATCH /api/crm-calls/call-logs/:id]', err);
      return res.status(err.status || 500).json({ error: err.message });
    }
  });

  // ============================================================
  // 7. POST /api/crm-calls/call-logs/:id/transcribe
  //    Body: { audioBase64 | recordingUrl | transcript, language }
  //    Transcribes via Groq Whisper (en/hi/gu)
  // ============================================================
  router.post('/call-logs/:id/transcribe', async (req, res) => {
    try {
      const existing = await fetchCallLogById(req.params.id);
      if (!existing) {
        return res.status(404).json({ error: 'Call log not found' });
      }
      const leadRes = await query('SELECT * FROM leads WHERE id = $1', [
        existing.lead_id,
      ]);
      const lead = leadRes.rows[0] || null;

      const result = await performTranscribe({
        callLog: existing,
        body: req.body || {},
        lead,
      });

      const playbackUrl = await resolvePlaybackUrl(result.callLog.audio_url);
      return res.json({
        ok: true,
        silent: result.silent,
        transcript: result.transcript,
        language: result.language,
        provider: result.provider,
        callLog: formatCallLog(
          { ...result.callLog, staff_name: existing.staff_name },
          playbackUrl
        ),
      });
    } catch (err) {
      console.error('[POST /api/crm-calls/call-logs/:id/transcribe]', err);
      return res.status(err.status || 500).json({ error: err.message });
    }
  });

  // ============================================================
  // 8. POST /api/crm-calls/call-logs/:id/analyze
  //    Uses Gemini Flash-Lite to extract insights and auto-update lead
  // ============================================================
  router.post('/call-logs/:id/analyze', async (req, res) => {
    try {
      const existing = await fetchCallLogById(req.params.id);
      if (!existing) {
        return res.status(404).json({ error: 'Call log not found' });
      }
      const leadRes = await query('SELECT * FROM leads WHERE id = $1', [
        existing.lead_id,
      ]);
      if (!leadRes.rows.length) {
        return res.status(404).json({ error: 'Linked lead not found' });
      }

      const result = await performAnalyze({
        callLog: existing,
        lead: leadRes.rows[0],
        user: req.user,
        transcriptOverride: req.body?.transcript,
      });

      const playbackUrl = await resolvePlaybackUrl(result.callLog.audio_url);
      return res.json({
        ok: true,
        provider: result.provider,
        analysis: formatAnalysisResponse(result.analysis),
        callLog: formatCallLog(
          { ...result.callLog, staff_name: existing.staff_name },
          playbackUrl
        ),
        lead: result.lead,
      });
    } catch (err) {
      console.error('[POST /api/crm-calls/call-logs/:id/analyze]', err);
      return res.status(err.status || 500).json({ error: err.message });
    }
  });

  // ============================================================
  // 9. POST /api/crm-calls/call-logs/:id/process
  //    One-shot mobile endpoint: audio/transcript -> transcribe + analyze + lead update
  // ============================================================
  router.post('/call-logs/:id/process', async (req, res) => {
    try {
      const existing = await fetchCallLogById(req.params.id);
      if (!existing) {
        return res.status(404).json({ error: 'Call log not found' });
      }
      const leadRes = await query('SELECT * FROM leads WHERE id = $1', [
        existing.lead_id,
      ]);
      if (!leadRes.rows.length) {
        return res.status(404).json({ error: 'Linked lead not found' });
      }
      const lead = leadRes.rows[0];
      const body = req.body || {};

      const hasAudioOrTextInput = Boolean(
        body.audioBase64 ||
          body.recordingUrl ||
          (typeof body.transcript === 'string' && body.transcript.trim()) ||
          (!existing.transcript && existing.audio_url)
      );

      let workingLog = existing;
      let sttProvider = existing.stt_provider || null;
      let language = existing.language_detected || null;

      if (hasAudioOrTextInput) {
        const stt = await performTranscribe({
          callLog: existing,
          body,
          lead,
        });
        workingLog = stt.callLog;
        sttProvider = stt.provider;
        language = stt.language;

        if (stt.silent && !String(workingLog.transcript || '').trim()) {
          const playbackUrl = await resolvePlaybackUrl(workingLog.audio_url);
          return res.status(200).json({
            ok: true,
            silent: true,
            warning: 'Recording contained silence or background noise only.',
            callLog: formatCallLog(
              { ...workingLog, staff_name: existing.staff_name },
              playbackUrl
            ),
            lead,
            analysis: null,
            sttProvider,
            llmProvider: null,
          });
        }
      }

      const analyzed = await performAnalyze({
        callLog: workingLog,
        lead,
        user: req.user,
      });

      const playbackUrl = await resolvePlaybackUrl(analyzed.callLog.audio_url);
      return res.json({
        ok: true,
        silent: false,
        transcript: analyzed.callLog.transcript,
        language: analyzed.analysis.language || language || 'mixed',
        sttProvider,
        llmProvider: analyzed.provider,
        playbackUrl,
        analysis: formatAnalysisResponse(analyzed.analysis),
        callLog: formatCallLog(
          { ...analyzed.callLog, staff_name: existing.staff_name },
          playbackUrl
        ),
        lead: analyzed.lead,
      });
    } catch (err) {
      console.error('[POST /api/crm-calls/call-logs/:id/process]', err);
      return res.status(err.status || 500).json({ error: err.message });
    }
  });

  return router;
}

module.exports = { createCrmCallsRouter };
