const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '.env') });
const express = require('express');
const cors = require('cors');
const bcrypt = require('bcryptjs');
const multer = require('multer');
const zlib = require('zlib');

const { query, checkDbHealth } = require('./config/db');
const {
  isStorageConfigured,
  uploadRecording,
  getSignedRecordingUrl,
} = require('./config/supabase');
const { signToken, authRequired, requireRole } = require('./middleware/auth');
const { normalizePhone, phoneLast10 } = require('./services/phoneUtils');
const { transcribeAudio, isHallucinationText } = require('./services/sttService');
const { analyzeTranscript } = require('./services/llmService');
const { createCrmCallsRouter } = require('./routes/crmCalls');

const app = express();
const PORT = process.env.PORT || 5000;

app.disable('x-powered-by');

// Practical HTTP security headers (helmet-equivalent, zero extra dependency risk)
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-XSS-Protection', '1; mode=block');
  res.setHeader('Permissions-Policy', 'geolocation=(), microphone=(), camera=()');
  next();
});

const allowedOrigins = (process.env.CORS_ALLOWED_ORIGINS || '')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);
app.use(
  cors({
    origin: allowedOrigins.length
      ? (origin, cb) => {
          if (!origin || allowedOrigins.includes(origin)) return cb(null, true);
          return cb(null, false);
        }
      : true,
  })
);
// Allow larger JSON payloads on /api/crm-calls for audioBase64 uploads
app.use('/api/crm-calls', express.json({ limit: '35mb' }));
app.use(express.json({ limit: '5mb' }));

// Built-in lightweight gzip compression for JSON responses > 1 KB (no extra dependency)
app.use((req, res, next) => {
  const accept = String(req.headers['accept-encoding'] || '');
  if (!accept.includes('gzip')) return next();
  const origJson = res.json.bind(res);
  res.json = (body) => {
    const raw = JSON.stringify(body);
    if (raw.length < 1024) {
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      return res.send(raw);
    }
    zlib.gzip(raw, (err, compressed) => {
      if (err) {
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        return res.send(raw);
      }
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Content-Encoding', 'gzip');
      res.setHeader('Vary', 'Accept-Encoding');
      return res.send(compressed);
    });
    return res;
  };
  return next();
});

// Clean request logger
app.use((req, res, next) => {
  const started = Date.now();
  res.on('finish', () => {
    const ms = Date.now() - started;
    console.log(`[API] ${req.method} ${req.originalUrl} ${res.statusCode} (${ms}ms)`);
  });
  next();
});

const ALLOWED_AUDIO_EXTS = new Set(['.mp3', '.m4a', '.wav', '.aac', '.ogg', '.3gp', '.amr']);

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 25 * 1024 * 1024 }, // 25 MB max audio file
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase();
    const mime = String(file.mimetype || '').toLowerCase();
    if (ALLOWED_AUDIO_EXTS.has(ext) || mime.startsWith('audio/')) {
      return cb(null, true);
    }
    const err = new Error('Invalid file type. Allowed audio formats: .mp3, .m4a, .wav, .aac, .ogg, .3gp, .amr');
    err.status = 400;
    return cb(err, false);
  },
});

// Lightweight in-memory rate limiter (no external dependency)
function createRateLimiter({ windowMs, maxRequests, message }) {
  const hits = new Map();
  return (req, res, next) => {
    const key = req.ip || req.socket?.remoteAddress || 'global';
    const now = Date.now();
    const entry = hits.get(key) || { count: 0, resetAt: now + windowMs };
    if (now > entry.resetAt) {
      entry.count = 0;
      entry.resetAt = now + windowMs;
    }
    entry.count += 1;
    hits.set(key, entry);
    if (entry.count > maxRequests) {
      return res.status(429).json({ error: message || 'Too many requests. Please try again later.' });
    }
    return next();
  };
}

const loginLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  maxRequests: 10,
  message: 'Too many login attempts. Please wait 15 minutes.',
});

const apiLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  maxRequests: 120,
  message: 'Rate limit exceeded. Please try again shortly.',
});

app.use('/api/', apiLimiter);

const uploadLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  maxRequests: 30,
  message: 'Too many upload requests. Please slow down.',
});

function isPopupOnlyRegistered() {
  return String(process.env.POPUP_ONLY_REGISTERED_LEADS || 'false').toLowerCase() === 'true';
}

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

  const dedupeMerge = (existing, incoming) => {
    const out = [];
    const seen = new Set();
    for (const item of [...(Array.isArray(incoming) ? incoming : []), ...(Array.isArray(existing) ? existing : [])]) {
      const str = String(item || '').trim();
      if (!str) continue;
      const key = str.toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        out.push(str);
      }
    }
    return out;
  };

  // Preserve older project requirements & pain points — append/merge instead of overwriting
  const mergedRequirements = dedupeMerge(lead.requirements, analysis.requirements);
  const mergedPainPoints = dedupeMerge(lead.pain_points, analysis.pain_points);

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
    popupOnlyRegisteredLeads: isPopupOnlyRegistered(),
  });
});

app.get('/api/schema-version', (_req, res) => {
  return res.json({
    version: '001_shared_crm_schema',
    mode: 'compatible_live_schema',
    popupOnlyRegisteredLeads: isPopupOnlyRegistered(),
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
    // Public self-registration creates Sales accounts strictly (never Admin)
    const safeRole = 'Sales';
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

app.post('/api/auth/login', loginLimiter, async (req, res) => {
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
    const { stage, owner_id, search, includeHidden, spamOnly } = req.query;
    const conditions = [];
    const params = [];

    if (String(spamOnly).toLowerCase() === 'true') {
      conditions.push('is_personal_or_spam = true');
    } else if (String(includeHidden).toLowerCase() !== 'true') {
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
      `SELECT l.id, l.lead_code, l.phone, l.name, l.stage, l.deal_value, l.previous_deal_value,
              l.owner_id, l.owner_name, l.current_project_title, l.project_history,
              l.last_summary, l.last_promise, l.sentiment, l.urgency,
              l.requirements, l.pain_points, l.next_action,
              l.is_personal_or_spam, l.last_called_by, l.last_talked_at,
              l.created_at, l.updated_at,
              (SELECT count(*)::int FROM call_logs cl WHERE cl.lead_id = l.id) AS call_count,
              (SELECT cl.direction FROM call_logs cl WHERE cl.lead_id = l.id ORDER BY cl.created_at DESC LIMIT 1) AS last_direction,
              (SELECT count(*)::int FROM meetings m WHERE m.lead_id = l.id AND m.scheduled_at < now()) AS overdue_meetings,
              COALESCE((
                SELECT json_agg(json_build_object('id', p.id, 'title', p.title, 'status', p.status, 'deal_value', p.deal_value) ORDER BY p.updated_at DESC)
                FROM lead_projects p
                WHERE p.lead_id = l.id AND p.status IN ('active', 'upcoming', 'on_hold')
              ), '[]'::json) AS active_projects_summary,
              COALESCE(
                (SELECT json_build_object('id', p.id, 'title', p.title, 'status', p.status, 'stage', p.stage, 'deal_value', p.deal_value, 'last_promise', p.last_promise, 'summary', p.summary)
                 FROM call_logs cl
                 JOIN lead_projects p ON p.id = cl.project_id
                 WHERE cl.lead_id = l.id AND cl.project_id IS NOT NULL
                 ORDER BY cl.created_at DESC LIMIT 1),
                (SELECT json_build_object('id', p.id, 'title', p.title, 'status', p.status, 'stage', p.stage, 'deal_value', p.deal_value, 'last_promise', p.last_promise, 'summary', p.summary)
                 FROM lead_projects p
                 WHERE p.lead_id = l.id AND p.status IN ('active', 'upcoming', 'on_hold')
                 ORDER BY p.updated_at DESC LIMIT 1)
              ) AS last_called_project,
              GREATEST(
                (SELECT count(*)::int FROM lead_projects p WHERE p.lead_id = l.id AND p.status IN ('active', 'upcoming', 'on_hold')) - 1,
                0
              ) AS other_projects_count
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
    const normalized = normalizePhone(rawPhone);
    const onlyRegistered = isPopupOnlyRegistered();

    const lead = await findLeadByPhone(rawPhone);
    if (!lead) {
      // STRICT REGISTERED-ONLY: never return a fake/unregistered preview object
      return res.status(404).json({ registered: false, lead: null });
    }

    const [collision_warning, lastProjRes, projCountRes] = await Promise.all([
      computeCollisionWarning(lead.id, req.user.id),
      query(
        `SELECT p.id, p.title, p.status, p.stage, p.deal_value, p.last_promise, p.summary
         FROM lead_projects p
         LEFT JOIN (
           SELECT project_id, max(created_at) AS last_call_at
           FROM call_logs WHERE lead_id = $1 AND project_id IS NOT NULL
           GROUP BY project_id
         ) lc ON lc.project_id = p.id
         WHERE p.lead_id = $1
         ORDER BY lc.last_call_at DESC NULLS LAST,
                  CASE WHEN p.status IN ('active','upcoming','on_hold') THEN 0 ELSE 1 END ASC,
                  p.updated_at DESC
         LIMIT 1`,
        [lead.id]
      ),
      query(
        `SELECT count(*)::int AS cnt FROM lead_projects WHERE lead_id = $1 AND status IN ('active', 'upcoming', 'on_hold')`,
        [lead.id]
      ),
    ]);

    const lastCalledProject = lastProjRes.rows[0] || null;
    const otherProjectsCount = Math.max((projCountRes.rows[0]?.cnt || 0) - 1, 0);

    return res.json({
      registered: true,
      lead: {
        ...lead,
        last_called_project: lastCalledProject,
        other_projects_count: otherProjectsCount,
      },
      last_called_project: lastCalledProject,
      other_projects_count: otherProjectsCount,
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

    const callsLimit = Math.min(Math.max(parseInt(req.query.callsLimit, 10) || 15, 1), 50);
    const meetingsLimit = Math.min(Math.max(parseInt(req.query.meetingsLimit, 10) || 10, 1), 50);

    const [callsRes, callsCountRes, meetingsRes, meetingsCountRes, projectsRes, collision_warning] =
      await Promise.all([
        query(
          `SELECT cl.*, u.name AS staff_name
           FROM call_logs cl
           LEFT JOIN users u ON u.id = cl.user_id
           WHERE cl.lead_id = $1
           ORDER BY cl.created_at DESC
           LIMIT $2 OFFSET 0`,
          [lead.id, callsLimit]
        ),
        query('SELECT count(*)::int AS total FROM call_logs WHERE lead_id = $1', [lead.id]),
        query(
          `SELECT m.*, u.name AS creator_name
           FROM meetings m
           LEFT JOIN users u ON u.id = m.created_by
           WHERE m.lead_id = $1
           ORDER BY m.scheduled_at DESC
           LIMIT $2 OFFSET 0`,
          [lead.id, meetingsLimit]
        ),
        query('SELECT count(*)::int AS total FROM meetings WHERE lead_id = $1', [lead.id]),
        query(
          `SELECT * FROM lead_projects
           WHERE lead_id = $1
           ORDER BY
             CASE WHEN status IN ('active','upcoming','on_hold') THEN 0 ELSE 1 END ASC,
             updated_at DESC`,
          [lead.id]
        ),
        computeCollisionWarning(lead.id, req.user.id),
      ]);

    const callsTotal = callsCountRes.rows[0]?.total || 0;
    const meetingsTotal = meetingsCountRes.rows[0]?.total || 0;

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

    return res.json({
      lead,
      projects: projectsRes.rows,
      call_logs: callLogs,
      calls_total: callsTotal,
      calls_has_more: callLogs.length < callsTotal,
      meetings: meetingsRes.rows,
      meetings_total: meetingsTotal,
      meetings_has_more: meetingsRes.rows.length < meetingsTotal,
      collision_warning,
    });
  } catch (err) {
    console.error('[GET /api/leads/:id]', err);
    return res.status(err.status || 500).json({ error: err.message });
  }
});

// Helper: mirror active/upcoming/on_hold projects combined total onto leads for React Admin compatibility
async function syncLeadActiveTotals(leadId) {
  const aggRes = await query(
    `SELECT
       COALESCE(sum(deal_value) FILTER (WHERE status IN ('active', 'upcoming', 'on_hold')), 0)::numeric AS active_total,
       (SELECT title FROM lead_projects WHERE lead_id = $1 AND status IN ('active', 'upcoming', 'on_hold') ORDER BY updated_at DESC LIMIT 1) AS latest_title,
       (SELECT summary FROM lead_projects WHERE lead_id = $1 AND status IN ('active', 'upcoming', 'on_hold') ORDER BY updated_at DESC LIMIT 1) AS latest_summary
     FROM lead_projects
     WHERE lead_id = $1`,
    [leadId]
  );
  const row = aggRes.rows[0];
  await query(
    `UPDATE leads
     SET deal_value = $1,
         current_project_title = COALESCE($2, current_project_title),
         last_summary = COALESCE($3, last_summary),
         updated_at = now()
     WHERE id = $4`,
    [Number(row?.active_total || 0), row?.latest_title || null, row?.latest_summary || null, leadId]
  );
}

// ============================================================
// STRICT PROJECT-SCOPED APIs (public.lead_projects)
// ============================================================
app.get('/api/leads/:id/projects', authRequired, async (req, res) => {
  try {
    const result = await query(
      `SELECT * FROM lead_projects
       WHERE lead_id = $1
       ORDER BY
         CASE WHEN status IN ('active','upcoming','on_hold') THEN 0 ELSE 1 END ASC,
         updated_at DESC`,
      [req.params.id]
    );
    return res.json({ projects: result.rows });
  } catch (err) {
    console.error('[GET /api/leads/:id/projects]', err);
    return res.status(err.status || 500).json({ error: err.message });
  }
});

app.post('/api/leads/:id/projects', authRequired, async (req, res) => {
  try {
    const {
      title,
      status = 'active',
      stage = 'New',
      deal_value = 0,
      summary = null,
      requirements = [],
      last_promise = null,
      next_action = null,
    } = req.body || {};

    const cleanTitle = String(title || '').trim();
    if (!cleanTitle) {
      return res.status(400).json({ error: 'Project title is required' });
    }
    const validStatuses = ['upcoming', 'active', 'on_hold', 'completed', 'cancelled'];
    const safeStatus = validStatuses.includes(status) ? status : 'active';
    const safeReqs = Array.isArray(requirements)
      ? requirements.map((e) => String(e || '').trim()).filter(Boolean)
      : [];

    // STRICT ISOLATION: NEVER copy leads.requirements or any other project's requirements
    const inserted = await query(
      `INSERT INTO lead_projects (
         lead_id, title, status, stage, deal_value, summary, requirements, last_promise, next_action
       ) VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8,$9)
       RETURNING *`,
      [
        req.params.id,
        cleanTitle,
        safeStatus,
        stage || 'New',
        Number(deal_value) || 0,
        summary ? String(summary).trim() : null,
        JSON.stringify(safeReqs),
        last_promise ? String(last_promise).trim() : null,
        next_action ? String(next_action).trim() : null,
      ]
    );

    await syncLeadActiveTotals(req.params.id);
    return res.status(201).json({ project: inserted.rows[0] });
  } catch (err) {
    console.error('[POST /api/leads/:id/projects]', err);
    return res.status(err.status || 500).json({ error: err.message });
  }
});

app.patch('/api/projects/:projectId', authRequired, async (req, res) => {
  try {
    const curRes = await query('SELECT * FROM lead_projects WHERE id = $1', [req.params.projectId]);
    if (!curRes.rows.length) {
      return res.status(404).json({ error: 'Project not found' });
    }
    const cur = curRes.rows[0];
    const allowed = ['title', 'status', 'stage', 'deal_value', 'summary', 'requirements', 'last_promise', 'next_action'];
    const updates = [];
    const params = [];

    if (Object.prototype.hasOwnProperty.call(req.body || {}, 'deal_value')) {
      const oldVal = Number(cur.deal_value || 0);
      const newVal = Number(req.body.deal_value || 0);
      if (Number.isFinite(newVal) && oldVal !== newVal && oldVal > 0) {
        params.push(oldVal);
        updates.push(`previous_deal_value = $${params.length}`);
      }
    }

    for (const f of allowed) {
      if (Object.prototype.hasOwnProperty.call(req.body || {}, f)) {
        const val = req.body[f];
        if (f === 'requirements') {
          const clean = Array.isArray(val) ? val.map((e) => String(e || '').trim()).filter(Boolean) : [];
          params.push(JSON.stringify(clean));
          updates.push(`requirements = $${params.length}::jsonb`);
        } else if (f === 'deal_value') {
          params.push(Number(val) || 0);
          updates.push(`deal_value = $${params.length}`);
        } else if (f === 'status') {
          const valid = ['upcoming', 'active', 'on_hold', 'completed', 'cancelled'];
          params.push(valid.includes(val) ? val : cur.status);
          updates.push(`status = $${params.length}`);
        } else {
          params.push(val);
          updates.push(`${f} = $${params.length}`);
        }
      }
    }

    if (!updates.length) {
      return res.status(400).json({ error: 'No valid fields to update' });
    }
    updates.push('updated_at = now()');
    params.push(req.params.projectId);
    const updatedRes = await query(
      `UPDATE lead_projects SET ${updates.join(', ')} WHERE id = $${params.length} RETURNING *`,
      params
    );

    await syncLeadActiveTotals(cur.lead_id);
    return res.json({ project: updatedRes.rows[0] });
  } catch (err) {
    console.error('[PATCH /api/projects/:projectId]', err);
    return res.status(err.status || 500).json({ error: err.message });
  }
});

app.post('/api/projects/:projectId/append', authRequired, async (req, res) => {
  try {
    const { type = 'requirement', text } = req.body || {};
    const cleanText = String(text || '').trim();
    if (!cleanText) {
      return res.status(400).json({ error: 'text is required' });
    }
    const curRes = await query('SELECT * FROM lead_projects WHERE id = $1', [req.params.projectId]);
    if (!curRes.rows.length) {
      return res.status(404).json({ error: 'Project not found' });
    }
    const cur = curRes.rows[0];
    const nowLabel = new Date().toLocaleDateString('en-IN', { day: '2-digit', month: 'short' });

    const nextReqs = Array.isArray(cur.requirements) ? [...cur.requirements] : [];
    let nextSummary = cur.summary || '';
    let nextPromise = cur.last_promise || '';
    let nextAction = cur.next_action || '';

    const safeType = String(type).toLowerCase();
    if (safeType === 'summary') {
      nextSummary = nextSummary ? `[${nowLabel}] ${cleanText}\n${nextSummary}` : `[${nowLabel}] ${cleanText}`;
    } else if (safeType === 'promise') {
      nextPromise = nextPromise ? `${cleanText} • ${nextPromise}` : cleanText;
      nextAction = cleanText;
    } else {
      const dup = nextReqs.some((r) => String(r).trim().toLowerCase() === cleanText.toLowerCase());
      if (!dup) nextReqs.unshift(cleanText);
    }

    const updatedRes = await query(
      `UPDATE lead_projects
       SET requirements = $1::jsonb, summary = $2, last_promise = $3, next_action = $4, updated_at = now()
       WHERE id = $5
       RETURNING *`,
      [JSON.stringify(nextReqs), nextSummary || null, nextPromise || null, nextAction || null, req.params.projectId]
    );
    await syncLeadActiveTotals(cur.lead_id);
    return res.json({ project: updatedRes.rows[0] });
  } catch (err) {
    console.error('[POST /api/projects/:projectId/append]', err);
    return res.status(err.status || 500).json({ error: err.message });
  }
});

app.patch('/api/calls/:id/assign-project', authRequired, async (req, res) => {
  try {
    const { project_id = null } = req.body || {};
    const result = await query(
      'UPDATE call_logs SET project_id = $1 WHERE id = $2 RETURNING id, lead_id, project_id',
      [project_id || null, req.params.id]
    );
    if (!result.rows.length) {
      return res.status(404).json({ error: 'Call log not found' });
    }
    return res.json({ call_log: result.rows[0] });
  } catch (err) {
    console.error('[PATCH /api/calls/:id/assign-project]', err);
    return res.status(err.status || 500).json({ error: err.message });
  }
});

app.patch('/api/leads/:id/spam', authRequired, async (req, res) => {
  try {
    const flag = req.body?.is_personal_or_spam === true;
    const result = await query(
      'UPDATE leads SET is_personal_or_spam = $1, updated_at = now() WHERE id = $2 RETURNING *',
      [flag, req.params.id]
    );
    if (!result.rows.length) {
      return res.status(404).json({ error: 'Lead not found' });
    }
    return res.json({ lead: result.rows[0] });
  } catch (err) {
    console.error('[PATCH /api/leads/:id/spam]', err);
    return res.status(err.status || 500).json({ error: err.message });
  }
});

// Paginated Call Logs by Lead (with optional status=all|answered|missed and project_id)
app.get('/api/leads/:id/calls', authRequired, async (req, res) => {
  try {
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 15, 1), 50);
    const offset = Math.max(parseInt(req.query.offset, 10) || 0, 0);
    const status = String(req.query.status || 'all').toLowerCase();
    const projectId = String(req.query.project_id || '').trim();

    const whereParts = ['cl.lead_id = $1'];
    const params = [req.params.id];

    if (status === 'missed') {
      whereParts.push(`(cl.direction = 'missed' OR (cl.duration_seconds = 0 AND cl.audio_url IS NULL))`);
    } else if (status === 'answered') {
      whereParts.push(`(cl.direction <> 'missed' AND (cl.duration_seconds > 0 OR cl.audio_url IS NOT NULL))`);
    }
    if (projectId) {
      params.push(projectId);
      whereParts.push(`cl.project_id = $${params.length}`);
    }
    const whereSql = whereParts.join(' AND ');

    const [rowsRes, countRes] = await Promise.all([
      query(
        `SELECT cl.id, cl.lead_id, cl.project_id, cl.user_id, cl.source, cl.direction,
                cl.duration_seconds, cl.audio_url, cl.language_detected,
                cl.transcript, cl.ai_json, cl.created_at,
                u.name AS staff_name
         FROM call_logs cl
         LEFT JOIN users u ON u.id = cl.user_id
         WHERE ${whereSql}
         ORDER BY cl.created_at DESC
         LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
        [...params, limit, offset]
      ),
      query(`SELECT count(*)::int AS total FROM call_logs cl WHERE ${whereSql}`, params),
    ]);

    const total = countRes.rows[0]?.total || 0;
    const items = await Promise.all(
      rowsRes.rows.map(async (log) => {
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

    return res.json({
      items,
      total,
      hasMore: offset + items.length < total,
    });
  } catch (err) {
    console.error('[GET /api/leads/:id/calls]', err);
    return res.status(err.status || 500).json({ error: err.message });
  }
});

// Paginated Meetings by Lead
app.get('/api/leads/:id/meetings', authRequired, async (req, res) => {
  try {
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 10, 1), 50);
    const offset = Math.max(parseInt(req.query.offset, 10) || 0, 0);

    const [rowsRes, countRes] = await Promise.all([
      query(
        `SELECT m.id, m.lead_id, m.project_id, m.title, m.scheduled_at, m.notes,
                m.created_by, m.created_at, u.name AS creator_name
         FROM meetings m
         LEFT JOIN users u ON u.id = m.created_by
         WHERE m.lead_id = $1
         ORDER BY m.scheduled_at DESC
         LIMIT $2 OFFSET $3`,
        [req.params.id, limit, offset]
      ),
      query('SELECT count(*)::int AS total FROM meetings WHERE lead_id = $1', [req.params.id]),
    ]);

    const total = countRes.rows[0]?.total || 0;
    return res.json({
      items: rowsRes.rows,
      total,
      hasMore: offset + rowsRes.rows.length < total,
    });
  } catch (err) {
    console.error('[GET /api/leads/:id/meetings]', err);
    return res.status(err.status || 500).json({ error: err.message });
  }
});

// Manual Append to Active Project (does NOT overwrite older requirements or project_history)
app.post('/api/leads/:id/project/append', authRequired, async (req, res) => {
  try {
    const { type = 'requirement', text, deal_value } = req.body || {};
    const cleanText = String(text || '').trim();
    if (!cleanText) {
      return res.status(400).json({ error: 'text is required' });
    }

    const existingRes = await query('SELECT * FROM leads WHERE id = $1', [req.params.id]);
    if (!existingRes.rows.length) {
      return res.status(404).json({ error: 'Lead not found' });
    }
    const lead = existingRes.rows[0];
    const nowLabel = new Date().toLocaleDateString('en-IN', { day: '2-digit', month: 'short' });

    let nextReqs = Array.isArray(lead.requirements) ? [...lead.requirements] : [];
    let nextSummary = lead.last_summary || '';
    let nextPromise = lead.last_promise || '';
    let nextAction = lead.next_action || '';
    let nextValue = Number(lead.deal_value || 0);

    if (deal_value !== undefined && deal_value !== null && String(deal_value).trim() !== '') {
      const parsed = Number(deal_value);
      if (Number.isFinite(parsed) && parsed > 0) {
        nextValue = parsed;
      }
    }

    const safeType = String(type || 'requirement').toLowerCase();
    if (safeType === 'summary') {
      const line = `[${nowLabel}] ${cleanText}`;
      nextSummary = nextSummary ? `${line}\n${nextSummary}` : line;
    } else if (safeType === 'promise') {
      nextPromise = nextPromise ? `${cleanText} • ${nextPromise}` : cleanText;
      nextAction = cleanText;
    } else {
      const dup = nextReqs.some((r) => String(r).trim().toLowerCase() === cleanText.toLowerCase());
      if (!dup) {
        nextReqs.unshift(cleanText);
      }
    }

    const updatedRes = await query(
      `UPDATE leads
       SET requirements = $1::jsonb,
           last_summary = $2,
           last_promise = $3,
           next_action = $4,
           deal_value = $5,
           updated_at = now()
       WHERE id = $6
       RETURNING *`,
      [
        JSON.stringify(nextReqs),
        nextSummary || null,
        nextPromise || null,
        nextAction || null,
        nextValue,
        req.params.id,
      ]
    );

    return res.json({ ok: true, lead: updatedRes.rows[0] });
  } catch (err) {
    console.error('[POST /api/leads/:id/project/append]', err);
    return res.status(err.status || 500).json({ error: err.message });
  }
});

// Update a scheduled meeting (JWT-protected, FK-safe)
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function safePgError(err, fallbackMsg = 'Request could not be completed.') {
  if (err?.code === '22P02') return { status: 400, error: 'Invalid identifier format.' };
  if (err?.code === '23503') return { status: 400, error: 'Referenced record was not found. Please refresh and try again.' };
  return { status: err?.status || 500, error: fallbackMsg };
}

app.patch('/api/meetings/:id', authRequired, async (req, res) => {
  try {
    if (!UUID_RE.test(String(req.params.id || ''))) {
      return res.status(400).json({ error: 'Invalid meeting ID.' });
    }
    const curRes = await query('SELECT id, lead_id FROM meetings WHERE id = $1', [req.params.id]);
    if (!curRes.rows.length) {
      return res.status(404).json({ error: 'Meeting not found.' });
    }
    const meetingLeadId = curRes.rows[0].lead_id;

    const { title, notes, scheduled_at, project_id } = req.body || {};
    const updates = [];
    const params = [];

    if (title !== undefined) {
      const cleanTitle = String(title).trim();
      if (!cleanTitle) {
        return res.status(400).json({ error: 'Title cannot be empty.' });
      }
      params.push(cleanTitle);
      updates.push(`title = $${params.length}`);
    }
    if (notes !== undefined) {
      params.push(notes ? String(notes).trim() : null);
      updates.push(`notes = $${params.length}`);
    }
    if (scheduled_at !== undefined) {
      const dt = new Date(scheduled_at);
      if (Number.isNaN(dt.getTime())) {
        return res.status(400).json({ error: 'Invalid meeting date/time.' });
      }
      params.push(dt.toISOString());
      updates.push(`scheduled_at = $${params.length}`);
    }
    if (project_id !== undefined) {
      let safeProjectId = null;
      const rawPid = String(project_id || '').trim();
      if (rawPid && UUID_RE.test(rawPid)) {
        const pCheck = await query(
          'SELECT id FROM lead_projects WHERE id = $1 AND lead_id = $2',
          [rawPid, meetingLeadId]
        );
        if (pCheck.rows.length) safeProjectId = rawPid;
      }
      params.push(safeProjectId);
      updates.push(`project_id = $${params.length}`);
    }
    if (!updates.length) {
      return res.status(400).json({ error: 'No valid fields to update.' });
    }
    params.push(req.params.id);
    const result = await query(
      `UPDATE meetings SET ${updates.join(', ')} WHERE id = $${params.length} RETURNING *`,
      params
    );
    return res.json({ meeting: result.rows[0] });
  } catch (err) {
    console.error('[PATCH /api/meetings/:id]', err);
    const safe = safePgError(err, 'Could not update meeting.');
    return res.status(safe.status).json({ error: safe.error });
  }
});

// Delete a scheduled meeting (JWT-protected)
app.delete('/api/meetings/:id', authRequired, async (req, res) => {
  try {
    const result = await query(
      'DELETE FROM meetings WHERE id = $1 RETURNING id, lead_id',
      [req.params.id]
    );
    if (!result.rows.length) {
      return res.status(404).json({ error: 'Meeting not found' });
    }
    return res.json({ deleted: true, id: req.params.id });
  } catch (err) {
    console.error('[DELETE /api/meetings/:id]', err);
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
      'current_project_title',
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

    // Fetch current deal_value if budget is changing so we preserve previous_deal_value
    if (Object.prototype.hasOwnProperty.call(req.body || {}, 'deal_value')) {
      const curRes = await query('SELECT deal_value FROM leads WHERE id = $1', [req.params.id]);
      if (!curRes.rows.length) {
        return res.status(404).json({ error: 'Lead not found' });
      }
      const oldVal = Number(curRes.rows[0].deal_value || 0);
      const newVal = Number(req.body.deal_value || 0);
      if (Number.isFinite(newVal) && oldVal !== newVal && oldVal > 0) {
        params.push(oldVal);
        updates.push(`previous_deal_value = $${params.length}`);
      }
    }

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

// Admin endpoint: delete lead (cascades call_logs & meetings)
app.delete('/api/leads/:id', authRequired, requireRole('Admin'), async (req, res) => {
  try {
    const result = await query(
      'DELETE FROM leads WHERE id = $1 RETURNING id, lead_code',
      [req.params.id]
    );
    if (!result.rows.length) {
      return res.status(404).json({ error: 'Lead not found' });
    }
    return res.json({ deleted: true, lead: result.rows[0] });
  } catch (err) {
    console.error('[DELETE /api/leads/:id]', err);
    return res.status(err.status || 500).json({ error: err.message });
  }
});

// ============================================================
// MEETINGS (FK-safe validation for lead_id, project_id, created_by)
// ============================================================
async function handleCreateMeeting(req, res, rawLeadId) {
  try {
    const leadId = String(rawLeadId || '').trim();
    const { title, scheduled_at, notes, project_id } = req.body || {};

    if (!UUID_RE.test(leadId)) {
      return res.status(400).json({ error: 'Valid client ID is required.' });
    }
    const cleanTitle = String(title || '').trim();
    if (!cleanTitle) {
      return res.status(400).json({ error: 'Meeting title is required.' });
    }
    const dt = new Date(scheduled_at);
    if (!scheduled_at || Number.isNaN(dt.getTime())) {
      return res.status(400).json({ error: 'Valid meeting date/time is required.' });
    }

    // 1. Confirm lead exists
    const leadCheck = await query('SELECT id FROM leads WHERE id = $1', [leadId]);
    if (!leadCheck.rows.length) {
      return res.status(404).json({ error: 'Client not found.' });
    }

    // 2. Validate optional project_id strictly belongs to this lead (else store NULL)
    let safeProjectId = null;
    const rawPid = String(project_id || '').trim();
    if (rawPid && UUID_RE.test(rawPid)) {
      const projCheck = await query(
        'SELECT id FROM lead_projects WHERE id = $1 AND lead_id = $2',
        [rawPid, leadId]
      );
      if (projCheck.rows.length) safeProjectId = rawPid;
    }

    // 3. Validate created_by exists in users (prevents 23503 on stale JWT)
    let safeCreatedBy = null;
    if (req.user?.id && UUID_RE.test(String(req.user.id))) {
      const userCheck = await query('SELECT id FROM users WHERE id = $1', [req.user.id]);
      if (userCheck.rows.length) safeCreatedBy = req.user.id;
    }

    const result = await query(
      `INSERT INTO meetings (lead_id, project_id, title, scheduled_at, notes, created_by)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING *`,
      [
        leadId,
        safeProjectId,
        cleanTitle,
        dt.toISOString(),
        notes ? String(notes).trim() : null,
        safeCreatedBy,
      ]
    );
    return res.status(201).json({ meeting: result.rows[0] });
  } catch (err) {
    console.error('[POST meetings]', err);
    const safe = safePgError(err, 'Could not schedule meeting.');
    return res.status(safe.status).json({ error: safe.error });
  }
}

app.post('/api/leads/:id/meetings', authRequired, (req, res) =>
  handleCreateMeeting(req, res, req.params.id)
);

app.post('/api/meetings', authRequired, (req, res) =>
  handleCreateMeeting(req, res, req.body?.lead_id)
);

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

app.put('/api/settings', authRequired, requireRole('Admin'), async (req, res) => {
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
// INSTANT CALL METADATA LOGGING (REGISTERED LEADS ONLY)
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

    const lead = await findLeadByPhone(phone);
    if (!lead) {
      return res.status(404).json({
        registered: false,
        error: 'Caller is not a registered CRM contact.',
      });
    }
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
  uploadLimiter,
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

      // Silence / Whisper hallucination guard — NEVER send silent/"Thank you." clips to Gemini
      if (sttResult.silent || isHallucinationText(sttResult.transcript)) {
        const dupCheck = await query(
          `SELECT id, transcript FROM call_logs
           WHERE lead_id = $1 AND direction = $2 AND created_at >= now() - interval '90 seconds'
           ORDER BY created_at DESC LIMIT 1`,
          [lead.id, ['incoming', 'outgoing', 'missed'].includes(direction) ? direction : 'incoming']
        );
        if (dupCheck.rows.length) {
          return res.status(200).json({
            ok: true,
            deduplicated: true,
            silent: true,
            lead,
            call_log: dupCheck.rows[0],
            warning: 'Audio had no audible speech; kept existing call record.',
          });
        }
        return res.status(200).json({
          ok: true,
          silent: true,
          lead,
          call_log: null,
          warning: 'Recording contained silence or background noise only.',
        });
      }

      // Fetch client's existing projects for smart AI project routing
      const existingProjectsRes = await query(
        `SELECT id, title, status, summary FROM lead_projects WHERE lead_id = $1 ORDER BY updated_at DESC`,
        [lead.id]
      );
      const existingProjects = existingProjectsRes.rows;

      // 2. LLM Extraction (with project classification)
      const llmResult = await analyzeTranscript({
        transcript: sttResult.transcript,
        source,
        providerOverride: llm_provider,
        glossaryTerms,
        existingProjects,
      });

      const finalTranscript =
        llmResult.analysis.speaker_transcript || sttResult.transcript;

      // Smart Project Auto-Routing (match existing OR auto-create Pending/Upcoming project)
      let routedProjectId = null;
      let autoCreatedProject = null;
      const aiAction = llmResult.analysis.project_action;
      if (
        aiAction === 'match_existing' &&
        llmResult.analysis.matched_project_id &&
        existingProjects.some((p) => p.id === llmResult.analysis.matched_project_id)
      ) {
        routedProjectId = llmResult.analysis.matched_project_id;
        const matchedRes = await query('SELECT * FROM lead_projects WHERE id = $1', [routedProjectId]);
        if (matchedRes.rows.length) {
          const mp = matchedRes.rows[0];
          const mergedReqs = Array.from(
            new Set([
              ...(Array.isArray(mp.requirements) ? mp.requirements : []),
              ...(llmResult.analysis.requirements || []),
            ].map((s) => String(s).trim()).filter(Boolean))
          );
          const nextSummary = (llmResult.analysis.summary_bullets || []).join('\n') || mp.summary;
          const nextVal = llmResult.analysis.deal_value > 0 ? llmResult.analysis.deal_value : Number(mp.deal_value || 0);
          await query(
            `UPDATE lead_projects
             SET requirements = $1::jsonb, summary = $2, deal_value = $3,
                 last_promise = COALESCE(NULLIF($4, ''), last_promise),
                 next_action = COALESCE(NULLIF($5, ''), next_action),
                 updated_at = now()
             WHERE id = $6`,
            [
              JSON.stringify(mergedReqs),
              nextSummary || null,
              nextVal,
              llmResult.analysis.last_promise || '',
              llmResult.analysis.next_action || '',
              routedProjectId,
            ]
          );
          await syncLeadActiveTotals(lead.id);
        }
      } else if (
        aiAction === 'create_new_project' &&
        llmResult.analysis.suggested_new_project_title
      ) {
        const newProjRes = await query(
          `INSERT INTO lead_projects (
             lead_id, title, status, stage, deal_value, summary, requirements, last_promise, next_action
           ) VALUES ($1,$2,'upcoming','New',$3,$4,$5::jsonb,$6,$7)
           RETURNING *`,
          [
            lead.id,
            llmResult.analysis.suggested_new_project_title.slice(0, 80),
            Number(llmResult.analysis.deal_value || 0),
            (llmResult.analysis.summary_bullets || []).join('\n') || llmResult.analysis.project_overview || null,
            JSON.stringify(llmResult.analysis.requirements || []),
            llmResult.analysis.last_promise || null,
            llmResult.analysis.next_action || null,
          ]
        );
        autoCreatedProject = newProjRes.rows[0];
        routedProjectId = autoCreatedProject.id;
        await syncLeadActiveTotals(lead.id);
      }

      // 3. Deduplicate & attach to existing call_log (by call_log_id OR ±90s same lead/direction)
      const validSources = [
        'sim_call',
        'whatsapp_call',
        'voice_note',
        'whatsapp_text',
      ];
      const safeSource = validSources.includes(source) ? source : 'sim_call';
      const validDirs = ['incoming', 'outgoing', 'missed'];
      const safeDir = validDirs.includes(direction) ? direction : 'incoming';

      let targetCallLogId = call_log_id || null;
      if (!targetCallLogId) {
        const dupRes = await query(
          `SELECT id, transcript FROM call_logs
           WHERE lead_id = $1
             AND direction = $2
             AND created_at >= now() - interval '90 seconds'
           ORDER BY created_at DESC
           LIMIT 1`,
          [lead.id, safeDir]
        );
        if (dupRes.rows.length) {
          targetCallLogId = dupRes.rows[0].id;
          // If existing row already has a longer transcript than this upload, keep existing transcript
          const existingLen = String(dupRes.rows[0].transcript || '').trim().length;
          if (existingLen > finalTranscript.trim().length + 15) {
            const existingFull = await query('SELECT * FROM call_logs WHERE id = $1', [targetCallLogId]);
            return res.status(200).json({
              ok: true,
              deduplicated: true,
              lead,
              call_log: { ...existingFull.rows[0], playback_url: signedUrl },
              auto_created_project: autoCreatedProject,
              ai: llmResult.analysis,
            });
          }
        }
      }

      let savedLog = null;
      if (targetCallLogId) {
        const upd = await query(
          `UPDATE call_logs
           SET audio_url = COALESCE($1, audio_url),
               project_id = COALESCE($2, project_id),
               duration_seconds = GREATEST(duration_seconds, $3),
               language_detected = $4,
               stt_provider = $5,
               llm_provider = $6,
               transcript = $7,
               ai_json = $8::jsonb
           WHERE id = $9 AND lead_id = $10
           RETURNING *`,
          [
            storagePath,
            routedProjectId,
            parseInt(duration_seconds, 10) || 0,
            llmResult.analysis.language || sttResult.language || 'mixed',
            sttResult.provider,
            llmResult.provider,
            finalTranscript,
            JSON.stringify(llmResult.analysis),
            targetCallLogId,
            lead.id,
          ]
        );
        savedLog = upd.rows[0] || null;
      }

      if (!savedLog) {
        const logInsert = await query(
          `INSERT INTO call_logs (
            lead_id, project_id, user_id, source, direction, duration_seconds,
            audio_url, language_detected, stt_provider, llm_provider,
            transcript, ai_json
          )
          VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12::jsonb)
          RETURNING *`,
          [
            lead.id,
            routedProjectId,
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
        auto_created_project: autoCreatedProject,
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
    const [totalsRes, callsTodayRes, overdueRes, stagesRes] = await Promise.all([
      query(`
        SELECT
          count(*) FILTER (WHERE is_personal_or_spam = false)::int AS total_leads,
          COALESCE(sum(
            CASE
              WHEN EXISTS (SELECT 1 FROM lead_projects p WHERE p.lead_id = leads.id) THEN
                (SELECT COALESCE(sum(p.deal_value), 0) FROM lead_projects p WHERE p.lead_id = leads.id AND p.status IN ('active', 'upcoming', 'on_hold'))
              ELSE
                CASE WHEN stage <> 'Lost' THEN deal_value ELSE 0 END
            END
          ) FILTER (WHERE is_personal_or_spam = false), 0)::numeric AS pipeline_value
        FROM leads
      `),
      query(`
        SELECT
          count(*)::int AS calls_today,
          count(*) FILTER (WHERE direction = 'missed')::int AS missed_calls_today
        FROM call_logs
        WHERE created_at >= date_trunc('day', now())
      `),
      query(`
        SELECT count(*)::int AS followups_overdue
        FROM meetings
        WHERE scheduled_at < now()
      `),
      query(`
        SELECT stage, count(*)::int AS count, COALESCE(sum(deal_value), 0)::numeric AS value
        FROM leads
        WHERE is_personal_or_spam = false
        GROUP BY stage
      `),
    ]);

    const isManager = ['Admin', 'Operations'].includes(req.user.role);
    let staffStats = [];
    if (isManager) {
      const staffRes = await query(`
        SELECT
          u.id,
          u.name,
          u.email,
          u.role,
          count(DISTINCT l.id) FILTER (WHERE l.is_personal_or_spam = false)::int AS leads_owned,
          COALESCE(sum(l.deal_value) FILTER (WHERE l.is_personal_or_spam = false AND l.stage <> 'Lost'), 0)::numeric AS pipeline_value,
          (SELECT count(*)::int FROM call_logs cl WHERE cl.user_id = u.id AND cl.created_at >= date_trunc('day', now())) AS calls_today
        FROM users u
        LEFT JOIN leads l ON l.owner_id = u.id
        GROUP BY u.id, u.name, u.email, u.role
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

// ============================================================
// SILENT WHATSAPP CLOUD API AUTO-SEND
// ============================================================
app.post('/api/whatsapp/send-auto', authRequired, async (req, res) => {
  try {
    const { phone, type = 'missed', message } = req.body || {};
    if (!phone || !message) {
      return res.status(400).json({ error: 'phone and message are required' });
    }
    const phoneNumberId = (process.env.WHATSAPP_PHONE_NUMBER_ID || '').trim();
    const accessToken = (process.env.WHATSAPP_ACCESS_TOKEN || '').trim();
    const apiVersion = (process.env.WHATSAPP_API_VERSION || 'v21.0').trim();

    if (!phoneNumberId || !accessToken) {
      return res.json({
        sent: false,
        configured: false,
        reason: 'WhatsApp Cloud API credentials are not configured on backend.',
      });
    }

    const digits = String(phone).replace(/\D/g, '');
    const to = digits.length === 10 ? `91${digits}` : digits;
    const cleanMsg = String(message)
      .replace(/\{\{company_name\}\}/g, 'FireVy Co.')
      .trim();

    const axios = require('axios');
    const url = `https://graph.facebook.com/${apiVersion}/${phoneNumberId}/messages`;
    const waRes = await axios.post(
      url,
      {
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        to,
        type: 'text',
        text: { preview_url: false, body: cleanMsg },
      },
      {
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        timeout: 10000,
      }
    );

    console.log(`[WHATSAPP CLOUD] Auto-sent ${type} reply to ${to}`);
    return res.json({
      sent: true,
      configured: true,
      type,
      to,
      message_id: waRes.data?.messages?.[0]?.id || null,
    });
  } catch (err) {
    console.error('[POST /api/whatsapp/send-auto]', err.response?.data || err.message);
    return res.status(502).json({
      sent: false,
      configured: true,
      error: err.response?.data?.error?.message || err.message,
    });
  }
});

// ============================================================
// ARCHIVE CURRENT PROJECT & START NEW PROJECT (MULTI-PROJECT HISTORY)
// ============================================================
app.post('/api/leads/:id/archive-project', authRequired, async (req, res) => {
  try {
    const { next_project_title = null, completed_title = null } = req.body || {};
    const existingRes = await query('SELECT * FROM leads WHERE id = $1', [req.params.id]);
    if (!existingRes.rows.length) {
      return res.status(404).json({ error: 'Lead not found' });
    }
    const lead = existingRes.rows[0];
    const history = Array.isArray(lead.project_history) ? [...lead.project_history] : [];

    const archivedProject = {
      id: `proj_${Date.now()}`,
      title:
        (completed_title && String(completed_title).trim()) ||
        lead.current_project_title ||
        `Project #${history.length + 1}`,
      completed_at: new Date().toISOString(),
      stage: lead.stage || 'Won',
      deal_value: Number(lead.deal_value || 0),
      summary: lead.last_summary || '',
      last_promise: lead.last_promise || '',
      next_action: lead.next_action || '',
      requirements: Array.isArray(lead.requirements) ? lead.requirements : [],
      pain_points: Array.isArray(lead.pain_points) ? lead.pain_points : [],
      archived_by: req.user?.name || null,
    };

    // Newest completed project at the top of project_history
    history.unshift(archivedProject);

    const updatedRes = await query(
      `UPDATE leads
       SET project_history = $1::jsonb,
           current_project_title = $2,
           stage = 'New',
           deal_value = 0,
           last_summary = NULL,
           last_promise = NULL,
           next_action = NULL,
           requirements = '[]'::jsonb,
           pain_points = '[]'::jsonb,
           updated_at = now()
       WHERE id = $3
       RETURNING *`,
      [JSON.stringify(history), next_project_title ? String(next_project_title).trim() : null, req.params.id]
    );

    return res.json({
      ok: true,
      archived_project: archivedProject,
      lead: updatedRes.rows[0],
    });
  } catch (err) {
    console.error('[POST /api/leads/:id/archive-project]', err);
    return res.status(err.status || 500).json({ error: err.message });
  }
});

// ============================================================
// CRM CALLS API (/api/crm-calls)
// ============================================================
app.use(
  '/api/crm-calls',
  createCrmCallsRouter({
    findLeadByPhone,
    findOrCreateLead,
    getGlossaryTerms,
    updateLeadWithAi,
    computeCollisionWarning,
    syncLeadActiveTotals,
  })
);

// 404 handler
app.use((_req, res) => {
  res.status(404).json({ error: 'Endpoint not found' });
});

// Global error handler (never leaks stack traces or SQL details)
app.use((err, _req, res, _next) => {
  console.error('[SERVER ERROR]', err.message);
  const status = err.status || (err.code === 'LIMIT_FILE_SIZE' ? 400 : 500);
  const msg =
    err.code === 'LIMIT_FILE_SIZE'
      ? 'Audio file exceeds 25 MB limit.'
      : status < 500
        ? err.message
        : 'Internal server error';
  res.status(status).json({ error: msg });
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
