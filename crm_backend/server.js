const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '.env') });
const express = require('express');
const cors = require('cors');
const bcrypt = require('bcryptjs');
const multer = require('multer');

const { query, checkDbHealth } = require('./config/db');
const {
  isStorageConfigured,
  uploadRecording,
  getSignedRecordingUrl,
} = require('./config/supabase');
const { signToken, authRequired } = require('./middleware/auth');
const { normalizePhone, phoneLast10 } = require('./services/phoneUtils');
const { transcribeAudio } = require('./services/sttService');
const { analyzeTranscript } = require('./services/llmService');

const app = express();
const PORT = process.env.PORT || 5000;

app.use(cors());
app.use(express.json({ limit: '5mb' }));

// Clean request logger
app.use((req, res, next) => {
  const started = Date.now();
  res.on('finish', () => {
    const ms = Date.now() - started;
    console.log(`[API] ${req.method} ${req.originalUrl} ${res.statusCode} (${ms}ms)`);
  });
  next();
});

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 50 * 1024 * 1024 }, // 50 MB max audio file
});

// Helper: fetch glossary terms for AI context
async function getGlossaryTerms() {
  const res = await query(
    'SELECT id, term, meaning, created_at FROM glossary_terms ORDER BY term ASC'
  );
  return res.rows;
}

// Helper: find lead by phone (checks exact normalized + last 10 digits)
async function findLeadByPhone(rawPhone) {
  const normalized = normalizePhone(rawPhone);
  const last10 = phoneLast10(rawPhone);
  if (!normalized && !last10) return null;

  const res = await query(
    `SELECT * FROM leads
     WHERE phone = $1
        OR ($2 <> '' AND right(regexp_replace(phone, '\\D', '', 'g'), 10) = $2)
     ORDER BY updated_at DESC
     LIMIT 1`,
    [normalized, last10]
  );
  return res.rows[0] || null;
}

// Helper: find or create lead by phone
async function findOrCreateLead(rawPhone, owner = null, defaultName = 'Unknown Caller') {
  const normalized = normalizePhone(rawPhone);
  if (!normalized) {
    const err = new Error('Valid phone number is required');
    err.status = 400;
    throw err;
  }
  const existing = await findLeadByPhone(normalized);
  if (existing) return { lead: existing, created: false };

  const insert = await query(
    `INSERT INTO leads (phone, name, stage, owner_id, owner_name)
     VALUES ($1, $2, 'New', $3, $4)
     RETURNING *`,
    [normalized, defaultName, owner?.id || null, owner?.name || null]
  );
  return { lead: insert.rows[0], created: true };
}

// Helper: compute collision warning if another staff spoke with this lead within 60 minutes
async function computeCollisionWarning(leadId, currentUserId) {
  const res = await query(
    `SELECT cl.created_at, u.id AS user_id, u.name AS user_name
     FROM call_logs cl
     LEFT JOIN users u ON u.id = cl.user_id
     WHERE cl.lead_id = $1
       AND cl.created_at >= now() - interval '60 minutes'
     ORDER BY cl.created_at DESC
     LIMIT 1`,
    [leadId]
  );
  if (!res.rows.length) return null;
  const recent = res.rows[0];
  if (!recent.user_id || recent.user_id === currentUserId) return null;

  const minsAgo = Math.max(
    1,
    Math.round((Date.now() - new Date(recent.created_at).getTime()) / 60000)
  );
  return `${recent.user_name || 'Another teammate'} spoke with this lead ${minsAgo} min ago`;
}

// Helper: apply AI extraction JSON to lead record
async function updateLeadWithAi({
  lead,
  analysis,
  user,
  updateLastTalked = true,
}) {
  const summaryText = (analysis.summary_bullets || []).length
    ? analysis.summary_bullets.join('\n')
    : analysis.project_overview || lead.last_summary;

  const mergedDealValue =
    analysis.deal_value && Number(analysis.deal_value) > 0
      ? Number(analysis.deal_value)
      : Number(lead.deal_value || 0);

  const stageOrder = [
    'New',
    'Contacted',
    'Quotation Sent',
    'Negotiation',
    'Won',
    'Lost',
  ];
  const currentIdx = stageOrder.indexOf(lead.stage);
  const suggestedIdx = stageOrder.indexOf(analysis.suggested_stage);
  const nextStage =
    suggestedIdx > currentIdx || lead.stage === 'New'
      ? analysis.suggested_stage || lead.stage
      : lead.stage;

  const mergedRequirements = Array.isArray(analysis.requirements) && analysis.requirements.length
    ? analysis.requirements
    : lead.requirements || [];
  const mergedPainPoints = Array.isArray(analysis.pain_points) && analysis.pain_points.length
    ? analysis.pain_points
    : lead.pain_points || [];

  const updated = await query(
    `UPDATE leads
     SET stage = $1,
         deal_value = $2,
         last_summary = $3,
         last_promise = $4,
         sentiment = $5,
         urgency = $6,
         requirements = $7::jsonb,
         pain_points = $8::jsonb,
         next_action = $9,
         last_called_by = $10,
         last_talked_at = CASE WHEN $11 THEN now() ELSE last_talked_at END,
         owner_id = COALESCE(owner_id, $12),
         owner_name = COALESCE(owner_name, $13)
     WHERE id = $14
     RETURNING *`,
    [
      nextStage,
      mergedDealValue,
      summaryText,
      analysis.last_promise || lead.last_promise,
      analysis.sentiment || lead.sentiment,
      analysis.urgency || lead.urgency,
      JSON.stringify(mergedRequirements),
      JSON.stringify(mergedPainPoints),
      analysis.next_action || lead.next_action,
      user?.name || lead.last_called_by,
      updateLastTalked,
      user?.id || null,
      user?.name || null,
      lead.id,
    ]
  );
  return updated.rows[0];
}

// ============================================================
// HEALTH
// ============================================================
app.get('/api/health', async (_req, res) => {
  const dbHealth = await checkDbHealth();
  const mockModeEnabled =
    String(process.env.MOCK_AI_WHEN_MISSING_KEYS || 'false').toLowerCase() ===
    'true';
  return res.status(dbHealth.connected ? 200 : 503).json({
    ok: dbHealth.connected,
    dbTime: dbHealth.dbTime || null,
    dbError: dbHealth.error || null,
    storageConfigured: isStorageConfigured(),
    groqConfigured: Boolean(process.env.GROQ_API_KEY),
    geminiConfigured: Boolean(process.env.GEMINI_API_KEY),
    sttProvider: process.env.STT_PROVIDER || 'groq',
    llmProvider: process.env.LLM_PROVIDER || 'gemini',
    mockModeEnabled,
  });
});

// ============================================================
// AUTH
// ============================================================
app.post('/api/auth/register', async (req, res) => {
  try {
    const { name, email, password, role } = req.body || {};
    if (!name || !email || !password) {
      return res
        .status(400)
        .json({ error: 'Name, email, and password are required' });
    }
    if (String(password).length < 6) {
      return res
        .status(400)
        .json({ error: 'Password must be at least 6 characters' });
    }
    const allowedRoles = ['Sales', 'Marketing', 'Operations', 'Admin'];
    const safeRole = allowedRoles.includes(role) ? role : 'Sales';
    const normalizedEmail = String(email).trim().toLowerCase();

    const existing = await query('SELECT id FROM users WHERE email = $1', [
      normalizedEmail,
    ]);
    if (existing.rows.length) {
      return res.status(409).json({ error: 'Email is already registered' });
    }

    const passwordHash = await bcrypt.hash(String(password), 10);
    const created = await query(
      `INSERT INTO users (name, email, password_hash, role)
       VALUES ($1, $2, $3, $4)
       RETURNING id, name, email, role, created_at`,
      [String(name).trim(), normalizedEmail, passwordHash, safeRole]
    );
    const user = created.rows[0];
    const token = signToken(user);
    return res.status(201).json({ token, user });
  } catch (err) {
    console.error('[auth/register]', err);
    return res
      .status(err.status || 500)
      .json({ error: err.message || 'Registration failed' });
  }
});

app.post('/api/auth/login', async (req, res) => {
  try {
    const { email, password } = req.body || {};
    if (!email || !password) {
      return res.status(400).json({ error: 'Email and password are required' });
    }
    const normalizedEmail = String(email).trim().toLowerCase();
    const result = await query(
      'SELECT id, name, email, password_hash, role, created_at FROM users WHERE email = $1',
      [normalizedEmail]
    );
    if (!result.rows.length) {
      return res.status(401).json({ error: 'Invalid email or password' });
    }
    const userRow = result.rows[0];
    const ok = await bcrypt.compare(String(password), userRow.password_hash);
    if (!ok) {
      return res.status(401).json({ error: 'Invalid email or password' });
    }
    const user = {
      id: userRow.id,
      name: userRow.name,
      email: userRow.email,
      role: userRow.role,
      created_at: userRow.created_at,
    };
    const token = signToken(user);
    return res.json({ token, user });
  } catch (err) {
    console.error('[auth/login]', err);
    return res
      .status(err.status || 500)
      .json({ error: err.message || 'Login failed' });
  }
});

// ============================================================
// LEADS
// ============================================================
app.get('/api/leads', authRequired, async (req, res) => {
  try {
    const { stage, owner_id, search, includeHidden } = req.query;
    const conditions = [];
    const params = [];

    if (String(includeHidden).toLowerCase() !== 'true') {
      conditions.push('is_personal_or_spam = false');
    }
    if (stage && stage !== 'All') {
      params.push(stage);
      conditions.push(`stage = $${params.length}`);
    }
    if (owner_id) {
      params.push(owner_id);
      conditions.push(`owner_id = $${params.length}`);
    }
    if (search && String(search).trim()) {
      const q = `%${String(search).trim()}%`;
      params.push(q);
      conditions.push(
        `(name ILIKE $${params.length} OR phone ILIKE $${params.length} OR lead_code ILIKE $${params.length})`
      );
    }

    const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
    const result = await query(
      `SELECT l.*,
              (SELECT count(*)::int FROM call_logs cl WHERE cl.lead_id = l.id) AS call_count,
              (SELECT cl.direction FROM call_logs cl WHERE cl.lead_id = l.id ORDER BY cl.created_at DESC LIMIT 1) AS last_direction,
              (SELECT count(*)::int FROM meetings m WHERE m.lead_id = l.id AND m.scheduled_at < now()) AS overdue_meetings
       FROM leads l
       ${where}
       ORDER BY COALESCE(l.last_talked_at, l.updated_at, l.created_at) DESC
       LIMIT 200`,
      params
    );
    return res.json({ leads: result.rows });
  } catch (err) {
    console.error('[GET /api/leads]', err);
    return res.status(err.status || 500).json({ error: err.message });
  }
});

app.get('/api/leads/by-phone/:phone', authRequired, async (req, res) => {
  try {
    const rawPhone = decodeURIComponent(req.params.phone || '');
    const autoCreate = String(req.query.autoCreate).toLowerCase() === 'true';

    let lead = await findLeadByPhone(rawPhone);
    let created = false;
    if (!lead && autoCreate) {
      const result = await findOrCreateLead(rawPhone, req.user);
      lead = result.lead;
      created = result.created;
    }
    if (!lead) {
      return res.status(404).json({ error: 'Lead not found' });
    }

    const collision_warning = await computeCollisionWarning(
      lead.id,
      req.user.id
    );

    return res.json({
      lead,
      created,
      collision_warning,
    });
  } catch (err) {
    console.error('[GET /api/leads/by-phone]', err);
    return res.status(err.status || 500).json({ error: err.message });
  }
});

app.get('/api/leads/:id', authRequired, async (req, res) => {
  try {
    const leadRes = await query('SELECT * FROM leads WHERE id = $1', [
      req.params.id,
    ]);
    if (!leadRes.rows.length) {
      return res.status(404).json({ error: 'Lead not found' });
    }
    const lead = leadRes.rows[0];

    const callsRes = await query(
      `SELECT cl.*, u.name AS staff_name
       FROM call_logs cl
       LEFT JOIN users u ON u.id = cl.user_id
       WHERE cl.lead_id = $1
       ORDER BY cl.created_at DESC`,
      [lead.id]
    );

    const meetingsRes = await query(
      `SELECT m.*, u.name AS creator_name
       FROM meetings m
       LEFT JOIN users u ON u.id = m.created_by
       WHERE m.lead_id = $1
       ORDER BY m.scheduled_at ASC`,
      [lead.id]
    );

    // Attach fresh signed URLs where available
    const callLogs = await Promise.all(
      callsRes.rows.map(async (log) => {
        let playback_url = null;
        if (log.audio_url && !log.audio_url.startsWith('http')) {
          try {
            playback_url = await getSignedRecordingUrl(log.audio_url, 3600);
          } catch (_e) {
            playback_url = null;
          }
        } else {
          playback_url = log.audio_url;
        }
        return { ...log, playback_url };
      })
    );

    const collision_warning = await computeCollisionWarning(
      lead.id,
      req.user.id
    );

    return res.json({
      lead,
      call_logs: callLogs,
      meetings: meetingsRes.rows,
      collision_warning,
    });
  } catch (err) {
    console.error('[GET /api/leads/:id]', err);
    return res.status(err.status || 500).json({ error: err.message });
  }
});

app.post('/api/leads', authRequired, async (req, res) => {
  try {
    const {
      phone,
      name,
      stage,
      deal_value,
      sentiment,
      urgency,
      last_summary,
      last_promise,
      next_action,
      is_personal_or_spam,
    } = req.body || {};

    const normalized = normalizePhone(phone);
    if (!normalized) {
      return res.status(400).json({ error: 'Valid phone number is required' });
    }
    const existing = await findLeadByPhone(normalized);
    if (existing) {
      return res.status(409).json({
        error: `Lead already exists for ${normalized} (${existing.lead_code})`,
        lead: existing,
      });
    }

    const result = await query(
      `INSERT INTO leads (
        phone, name, stage, deal_value, owner_id, owner_name,
        sentiment, urgency, last_summary, last_promise, next_action,
        is_personal_or_spam
      )
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
      RETURNING *`,
      [
        normalized,
        name || 'Unknown Caller',
        stage || 'New',
        Number(deal_value) || 0,
        req.user.id,
        req.user.name,
        sentiment || null,
        urgency || null,
        last_summary || null,
        last_promise || null,
        next_action || null,
        Boolean(is_personal_or_spam),
      ]
    );
    return res.status(201).json({ lead: result.rows[0] });
  } catch (err) {
    console.error('[POST /api/leads]', err);
    return res.status(err.status || 500).json({ error: err.message });
  }
});

app.patch('/api/leads/:id', authRequired, async (req, res) => {
  try {
    const allowedFields = [
      'name',
      'stage',
      'deal_value',
      'owner_id',
      'owner_name',
      'last_summary',
      'last_promise',
      'sentiment',
      'urgency',
      'requirements',
      'pain_points',
      'next_action',
      'is_personal_or_spam',
    ];
    const updates = [];
    const params = [];

    for (const field of allowedFields) {
      if (Object.prototype.hasOwnProperty.call(req.body || {}, field)) {
        let val = req.body[field];
        if (field === 'requirements' || field === 'pain_points') {
          params.push(JSON.stringify(Array.isArray(val) ? val : []));
          updates.push(`${field} = $${params.length}::jsonb`);
        } else {
          params.push(val);
          updates.push(`${field} = $${params.length}`);
        }
      }
    }

    if (!updates.length) {
      return res.status(400).json({ error: 'No valid fields to update' });
    }
    params.push(req.params.id);
    const result = await query(
      `UPDATE leads SET ${updates.join(', ')} WHERE id = $${params.length} RETURNING *`,
      params
    );
    if (!result.rows.length) {
      return res.status(404).json({ error: 'Lead not found' });
    }
    return res.json({ lead: result.rows[0] });
  } catch (err) {
    console.error('[PATCH /api/leads/:id]', err);
    return res.status(err.status || 500).json({ error: err.message });
  }
});

// ============================================================
// MEETINGS
// ============================================================
app.post('/api/leads/:id/meetings', authRequired, async (req, res) => {
  try {
    const { title, scheduled_at, notes } = req.body || {};
    if (!title || !scheduled_at) {
      return res
        .status(400)
        .json({ error: 'title and scheduled_at are required' });
    }
    const leadCheck = await query('SELECT id FROM leads WHERE id = $1', [
      req.params.id,
    ]);
    if (!leadCheck.rows.length) {
      return res.status(404).json({ error: 'Lead not found' });
    }
    const result = await query(
      `INSERT INTO meetings (lead_id, title, scheduled_at, notes, created_by)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING *`,
      [
        req.params.id,
        String(title).trim(),
        new Date(scheduled_at).toISOString(),
        notes || null,
        req.user.id,
      ]
    );
    return res.status(201).json({ meeting: result.rows[0] });
  } catch (err) {
    console.error('[POST /api/leads/:id/meetings]', err);
    return res.status(err.status || 500).json({ error: err.message });
  }
});

// ============================================================
// GLOSSARY
// ============================================================
app.get('/api/glossary', authRequired, async (_req, res) => {
  try {
    const terms = await getGlossaryTerms();
    return res.json({ terms });
  } catch (err) {
    console.error('[GET /api/glossary]', err);
    return res.status(err.status || 500).json({ error: err.message });
  }
});

app.post('/api/glossary', authRequired, async (req, res) => {
  try {
    const { term, meaning } = req.body || {};
    if (!term || !meaning) {
      return res.status(400).json({ error: 'term and meaning are required' });
    }
    const result = await query(
      `INSERT INTO glossary_terms (term, meaning)
       VALUES ($1, $2)
       ON CONFLICT (term) DO UPDATE SET meaning = EXCLUDED.meaning
       RETURNING *`,
      [String(term).trim(), String(meaning).trim()]
    );
    return res.status(201).json({ term: result.rows[0] });
  } catch (err) {
    console.error('[POST /api/glossary]', err);
    return res.status(err.status || 500).json({ error: err.message });
  }
});

app.delete('/api/glossary/:id', authRequired, async (req, res) => {
  try {
    const result = await query(
      'DELETE FROM glossary_terms WHERE id = $1 RETURNING id',
      [req.params.id]
    );
    if (!result.rows.length) {
      return res.status(404).json({ error: 'Glossary term not found' });
    }
    return res.json({ deleted: true, id: req.params.id });
  } catch (err) {
    console.error('[DELETE /api/glossary/:id]', err);
    return res.status(err.status || 500).json({ error: err.message });
  }
});

// ============================================================
// SETTINGS
// ============================================================
app.get('/api/settings', authRequired, async (_req, res) => {
  try {
    const result = await query('SELECT key, value, updated_at FROM settings');
    const settings = {};
    for (const row of result.rows) {
      settings[row.key] = row.value;
    }
    return res.json({ settings });
  } catch (err) {
    console.error('[GET /api/settings]', err);
    return res.status(err.status || 500).json({ error: err.message });
  }
});

app.put('/api/settings', authRequired, async (req, res) => {
  try {
    const body = req.body || {};
    const entries =
      body.key && body.value !== undefined
        ? [[body.key, body.value]]
        : Object.entries(body);

    if (!entries.length) {
      return res.status(400).json({ error: 'No settings provided' });
    }

    for (const [key, value] of entries) {
      await query(
        `INSERT INTO settings (key, value)
         VALUES ($1, $2::jsonb)
         ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
        [String(key), JSON.stringify(value)]
      );
    }

    const all = await query('SELECT key, value, updated_at FROM settings');
    const settings = {};
    for (const row of all.rows) settings[row.key] = row.value;
    return res.json({ settings });
  } catch (err) {
    console.error('[PUT /api/settings]', err);
    return res.status(err.status || 500).json({ error: err.message });
  }
});

// ============================================================
// TEST SEED LEADS (DISABLED IN PRODUCTION)
// ============================================================
app.post('/api/test/seed-leads', authRequired, (_req, res) => {
  return res.status(410).json({
    error: 'Dummy lead seeding is disabled in production mode.',
  });
});

// ============================================================
// INSTANT CALL METADATA LOGGING (ON CALL END / IDLE)
// ============================================================
app.post('/api/calls/log-event', authRequired, async (req, res) => {
  try {
    const {
      phone,
      direction = 'incoming',
      duration_seconds = 0,
      source = 'sim_call',
    } = req.body || {};

    if (!phone) {
      return res.status(400).json({ error: 'phone is required' });
    }

    const { lead } = await findOrCreateLead(phone, req.user);
    const validSources = ['sim_call', 'whatsapp_call', 'voice_note', 'whatsapp_text'];
    const safeSource = validSources.includes(source) ? source : 'sim_call';
    const validDirs = ['incoming', 'outgoing', 'missed'];
    const safeDir = validDirs.includes(direction) ? direction : 'incoming';
    const safeDuration = Math.max(0, parseInt(duration_seconds, 10) || 0);

    const logInsert = await query(
      `INSERT INTO call_logs (
        lead_id, user_id, source, direction, duration_seconds
      )
      VALUES ($1, $2, $3, $4, $5)
      RETURNING *`,
      [lead.id, req.user.id, safeSource, safeDir, safeDuration]
    );

    const nextStage =
      lead.stage === 'New' && safeDir !== 'missed' ? 'Contacted' : lead.stage;

    const updatedLead = await query(
      `UPDATE leads
       SET last_talked_at = now(),
           last_called_by = $1,
           stage = $2,
           owner_id = COALESCE(owner_id, $3),
           owner_name = COALESCE(owner_name, $4)
       WHERE id = $5
       RETURNING *`,
      [req.user.name, nextStage, req.user.id, req.user.name, lead.id]
    );

    return res.status(201).json({
      lead: updatedLead.rows[0],
      call_log: logInsert.rows[0],
    });
  } catch (err) {
    console.error('[POST /api/calls/log-event]', err);
    return res.status(err.status || 500).json({ error: err.message });
  }
});

// ============================================================
// CALLS UPLOAD & AI PROCESSING
// ============================================================
app.post(
  '/api/calls/upload',
  authRequired,
  upload.single('audio'),
  async (req, res) => {
    try {
      const {
        phone,
        direction = 'incoming',
        duration_seconds = 0,
        source = 'sim_call',
        call_log_id,
        stt_provider,
        llm_provider,
      } = req.body || {};

      if (!phone) {
        return res.status(400).json({ error: 'phone is required' });
      }

      const { lead } = await findOrCreateLead(phone, req.user);

      if (!req.file || !req.file.buffer || req.file.buffer.length === 0) {
        // Save call metadata even when audio recording is omitted/missing
        const validSources = [
          'sim_call',
          'whatsapp_call',
          'voice_note',
          'whatsapp_text',
        ];
        const safeSource = validSources.includes(source) ? source : 'sim_call';
        const validDirs = ['incoming', 'outgoing', 'missed'];
        const safeDir = validDirs.includes(direction) ? direction : 'incoming';
        const logInsert = await query(
          `INSERT INTO call_logs (lead_id, user_id, source, direction, duration_seconds)
           VALUES ($1,$2,$3,$4,$5)
           RETURNING *`,
          [lead.id, req.user.id, safeSource, safeDir, parseInt(duration_seconds, 10) || 0]
        );
        const updatedLead = await query(
          `UPDATE leads SET last_talked_at = now(), last_called_by = $1 WHERE id = $2 RETURNING *`,
          [req.user.name, lead.id]
        );
        return res.status(201).json({
          lead: updatedLead.rows[0],
          call_log: logInsert.rows[0],
          storage_uploaded: false,
          ai: null,
          warning: 'No audio attached; call metadata saved only.',
        });
      }
      const glossaryTerms = await getGlossaryTerms();

      // Upload audio buffer to private Supabase Storage bucket
      let storagePath = null;
      let signedUrl = null;
      if (isStorageConfigured()) {
        const ext = path.extname(req.file.originalname || '') || '.m4a';
        const safeLeadCode = (lead.lead_code || 'LEAD').replace(/[^A-Z0-9-]/gi, '');
        storagePath = `${safeLeadCode}/${Date.now()}${ext}`;
        await uploadRecording(
          req.file.buffer,
          storagePath,
          req.file.mimetype || 'audio/mp4'
        );
        signedUrl = await getSignedRecordingUrl(storagePath, 3600);
      }

      // 1. Speech-to-Text
      const sttResult = await transcribeAudio({
        buffer: req.file.buffer,
        filename: req.file.originalname,
        mimetype: req.file.mimetype,
        providerOverride: stt_provider,
        glossaryTerms,
      });

      // 2. LLM Extraction
      const llmResult = await analyzeTranscript({
        transcript: sttResult.transcript,
        source,
        providerOverride: llm_provider,
        glossaryTerms,
      });

      const finalTranscript =
        llmResult.analysis.speaker_transcript || sttResult.transcript;

      // 3. Attach to existing call_log_id if provided, otherwise insert new call_log
      const validSources = [
        'sim_call',
        'whatsapp_call',
        'voice_note',
        'whatsapp_text',
      ];
      const safeSource = validSources.includes(source) ? source : 'sim_call';
      const validDirs = ['incoming', 'outgoing', 'missed'];
      const safeDir = validDirs.includes(direction) ? direction : 'incoming';

      let savedLog = null;
      if (call_log_id) {
        const upd = await query(
          `UPDATE call_logs
           SET audio_url = $1,
               duration_seconds = GREATEST(duration_seconds, $2),
               language_detected = $3,
               stt_provider = $4,
               llm_provider = $5,
               transcript = $6,
               ai_json = $7::jsonb
           WHERE id = $8 AND lead_id = $9
           RETURNING *`,
          [
            storagePath,
            parseInt(duration_seconds, 10) || 0,
            llmResult.analysis.language || sttResult.language || 'mixed',
            sttResult.provider,
            llmResult.provider,
            finalTranscript,
            JSON.stringify(llmResult.analysis),
            call_log_id,
            lead.id,
          ]
        );
        savedLog = upd.rows[0] || null;
      }

      if (!savedLog) {
        const logInsert = await query(
          `INSERT INTO call_logs (
            lead_id, user_id, source, direction, duration_seconds,
            audio_url, language_detected, stt_provider, llm_provider,
            transcript, ai_json
          )
          VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb)
          RETURNING *`,
          [
            lead.id,
            req.user.id,
            safeSource,
            safeDir,
            parseInt(duration_seconds, 10) || 0,
            storagePath,
            llmResult.analysis.language || sttResult.language || 'mixed',
            sttResult.provider,
            llmResult.provider,
            finalTranscript,
            JSON.stringify(llmResult.analysis),
          ]
        );
        savedLog = logInsert.rows[0];
      }

      // 4. Update lead with AI insights
      const updatedLead = await updateLeadWithAi({
        lead,
        analysis: llmResult.analysis,
        user: req.user,
      });

      return res.status(201).json({
        ok: true,
        lead: updatedLead,
        call_log: {
          ...savedLog,
          playback_url: signedUrl,
        },
        ai: llmResult.analysis,
        storage_uploaded: Boolean(storagePath),
        warning: storagePath
          ? null
          : 'Audio transcribed & AI summary saved, but SUPABASE_SERVICE_ROLE_KEY is missing so recording file was not archived for playback.',
      });
    } catch (err) {
      console.error('[POST /api/calls/upload]', err);
      return res.status(err.status || 500).json({ error: err.message });
    }
  }
);

app.post('/api/calls/test-transcript', authRequired, async (req, res) => {
  try {
    const {
      phone,
      transcript,
      source = 'whatsapp_text',
      direction = 'incoming',
      llm_provider,
    } = req.body || {};

    if (!phone || !transcript) {
      return res
        .status(400)
        .json({ error: 'phone and transcript are required' });
    }

    const { lead } = await findOrCreateLead(phone, req.user);
    const glossaryTerms = await getGlossaryTerms();

    const llmResult = await analyzeTranscript({
      transcript: String(transcript),
      source,
      providerOverride: llm_provider,
      glossaryTerms,
    });

    const validSources = [
      'sim_call',
      'whatsapp_call',
      'voice_note',
      'whatsapp_text',
    ];
    const safeSource = validSources.includes(source) ? source : 'whatsapp_text';
    const validDirs = ['incoming', 'outgoing', 'missed'];
    const safeDir = validDirs.includes(direction) ? direction : 'incoming';

    const logInsert = await query(
      `INSERT INTO call_logs (
        lead_id, user_id, source, direction, duration_seconds,
        language_detected, stt_provider, llm_provider,
        transcript, ai_json
      )
      VALUES ($1,$2,$3,$4,0,$5,'text',$6,$7,$8::jsonb)
      RETURNING *`,
      [
        lead.id,
        req.user.id,
        safeSource,
        safeDir,
        llmResult.analysis.language || 'mixed',
        llmResult.provider,
        llmResult.analysis.speaker_transcript || String(transcript),
        JSON.stringify(llmResult.analysis),
      ]
    );

    const updatedLead = await updateLeadWithAi({
      lead,
      analysis: llmResult.analysis,
      user: req.user,
    });

    return res.status(201).json({
      lead: updatedLead,
      call_log: logInsert.rows[0],
      ai: llmResult.analysis,
    });
  } catch (err) {
    console.error('[POST /api/calls/test-transcript]', err);
    return res.status(err.status || 500).json({ error: err.message });
  }
});

app.get('/api/calls/:id/audio-url', authRequired, async (req, res) => {
  try {
    const result = await query(
      'SELECT id, audio_url FROM call_logs WHERE id = $1',
      [req.params.id]
    );
    if (!result.rows.length) {
      return res.status(404).json({ error: 'Call log not found' });
    }
    const audioPath = result.rows[0].audio_url;
    if (!audioPath) {
      return res.status(404).json({ error: 'No audio recording attached' });
    }
    if (audioPath.startsWith('http')) {
      return res.json({ url: audioPath });
    }
    const signedUrl = await getSignedRecordingUrl(audioPath, 3600);
    if (!signedUrl) {
      return res.status(503).json({
        error: 'Supabase Storage is not configured (set SUPABASE_SERVICE_ROLE_KEY)',
      });
    }
    return res.json({ url: signedUrl });
  } catch (err) {
    console.error('[GET /api/calls/:id/audio-url]', err);
    return res.status(err.status || 500).json({ error: err.message });
  }
});

// ============================================================
// DASHBOARD STATS
// ============================================================
app.get('/api/dashboard/stats', authRequired, async (req, res) => {
  try {
    const totalsRes = await query(`
      SELECT
        count(*) FILTER (WHERE is_personal_or_spam = false)::int AS total_leads,
        COALESCE(sum(deal_value) FILTER (WHERE is_personal_or_spam = false AND stage <> 'Lost'), 0)::numeric AS pipeline_value
      FROM leads
    `);

    const callsTodayRes = await query(`
      SELECT
        count(*)::int AS calls_today,
        count(*) FILTER (WHERE direction = 'missed')::int AS missed_calls_today
      FROM call_logs
      WHERE created_at >= date_trunc('day', now())
    `);

    const overdueRes = await query(`
      SELECT count(*)::int AS followups_overdue
      FROM meetings
      WHERE scheduled_at < now()
    `);

    const stagesRes = await query(`
      SELECT stage, count(*)::int AS count, COALESCE(sum(deal_value), 0)::numeric AS value
      FROM leads
      WHERE is_personal_or_spam = false
      GROUP BY stage
    `);

    const isManager = ['Admin', 'Operations'].includes(req.user.role);
    let staffStats = [];
    if (isManager) {
      const staffRes = await query(`
        SELECT
          u.id,
          u.name,
          u.role,
          count(DISTINCT l.id) FILTER (WHERE l.is_personal_or_spam = false)::int AS leads_owned,
          COALESCE(sum(l.deal_value) FILTER (WHERE l.is_personal_or_spam = false AND l.stage <> 'Lost'), 0)::numeric AS pipeline_value,
          (SELECT count(*)::int FROM call_logs cl WHERE cl.user_id = u.id AND cl.created_at >= date_trunc('day', now())) AS calls_today
        FROM users u
        LEFT JOIN leads l ON l.owner_id = u.id
        GROUP BY u.id, u.name, u.role
        ORDER BY calls_today DESC, leads_owned DESC
      `);
      staffStats = staffRes.rows;
    }

    return res.json({
      total_leads: totalsRes.rows[0].total_leads,
      pipeline_value: Number(totalsRes.rows[0].pipeline_value || 0),
      calls_today: callsTodayRes.rows[0].calls_today,
      missed_calls: callsTodayRes.rows[0].missed_calls_today,
      followups_overdue: overdueRes.rows[0].followups_overdue,
      stage_breakdown: stagesRes.rows.map((r) => ({
        stage: r.stage,
        count: r.count,
        value: Number(r.value || 0),
      })),
      staff_stats: staffStats,
    });
  } catch (err) {
    console.error('[GET /api/dashboard/stats]', err);
    return res.status(err.status || 500).json({ error: err.message });
  }
});

// 404 handler
app.use((_req, res) => {
  res.status(404).json({ error: 'Endpoint not found' });
});

// Global error handler (including multer errors)
app.use((err, _req, res, _next) => {
  console.error('[SERVER ERROR]', err);
  res.status(err.status || 500).json({ error: err.message || 'Internal error' });
});

async function seedAdminUser() {
  const email = (process.env.ADMIN_EMAIL || '').trim().toLowerCase();
  const password = process.env.ADMIN_PASSWORD || '';
  if (!email || !password || password === 'SetYourPasswordHere') {
    if (email && password === 'SetYourPasswordHere') {
      console.log(
        '[ADMIN SEED] Skipped: replace ADMIN_PASSWORD=SetYourPasswordHere in .env first.'
      );
    }
    return;
  }

  const dbHealth = await checkDbHealth();
  if (!dbHealth.connected) {
    console.warn(`[ADMIN SEED] Skipped: DB not connected (${dbHealth.error})`);
    return;
  }

  const name = (process.env.ADMIN_NAME || 'Admin').trim();
  const allowedRoles = ['Sales', 'Marketing', 'Operations', 'Admin'];
  const role = allowedRoles.includes(process.env.ADMIN_ROLE)
    ? process.env.ADMIN_ROLE
    : 'Admin';

  try {
    const existing = await query('SELECT id FROM users WHERE email = $1', [
      email,
    ]);
    if (existing.rows.length) {
      console.log(`[ADMIN SEED] Admin already exists: ${email}`);
      return;
    }
    const passwordHash = await bcrypt.hash(String(password), 10);
    await query(
      `INSERT INTO users (name, email, password_hash, role)
       VALUES ($1, $2, $3, $4)`,
      [name, email, passwordHash, role]
    );
    console.log(`[ADMIN SEED] Created ${role} account for ${email}`);
  } catch (err) {
    console.error('[ADMIN SEED] Failed:', err.message);
  }
}

app.listen(PORT, '0.0.0.0', () => {
  console.log(`AI Call CRM backend listening on http://0.0.0.0:${PORT}`);
  console.log(
    `STT=${process.env.STT_PROVIDER || 'groq'} | LLM=${process.env.LLM_PROVIDER || 'gemini'} | MOCK_FALLBACK=${process.env.MOCK_AI_WHEN_MISSING_KEYS || 'true'}`
  );
  seedAdminUser();
});
