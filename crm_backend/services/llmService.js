const axios = require('axios');
const { GoogleGenerativeAI } = require('@google/generative-ai');

const VALID_STAGES = [
  'New',
  'Contacted',
  'Quotation Sent',
  'Negotiation',
  'Won',
  'Lost',
];
const VALID_SENTIMENTS = ['Hot', 'Warm', 'Cold', 'Frustrated'];
const VALID_URGENCY = ['High', 'Medium', 'Low'];
const VALID_LANGUAGES = ['en', 'hi', 'gu', 'mixed'];

const SYSTEM_PROMPT = `You are an expert AI CRM sales analyst for an Indian SMB team.
Analyze the call transcript or WhatsApp message (which may be in English, Hindi, Gujarati, Hinglish, or Gujlish).
Return ONLY a valid JSON object with this EXACT schema (no markdown fences, no commentary):
{
  "summary_bullets": ["concise bullet 1", "concise bullet 2", "concise bullet 3"],
  "project_overview": "1-2 sentence overview of what the client wants",
  "requirements": ["requirement 1", "requirement 2"],
  "pain_points": ["pain point 1"],
  "deal_value": 0,
  "last_promise": "Exact promise/quote made by staff (e.g. Quoted ₹45,000, promised prototype by Friday)",
  "sentiment": "Hot|Warm|Cold|Frustrated",
  "urgency": "High|Medium|Low",
  "suggested_stage": "New|Contacted|Quotation Sent|Negotiation|Won|Lost",
  "next_action": "Concrete next step with deadline if mentioned",
  "language": "en|hi|gu|mixed",
  "speaker_transcript": "Staff: ...\nClient: ...",
  "project_action": "match_existing|create_new_project|general",
  "matched_project_id": "",
  "suggested_new_project_title": ""
}
Rules:
- deal_value must be a number in INR (0 if not mentioned). Parse "45k" as 45000, "1.5 lakh" as 150000.
- summary_bullets, requirements, pain_points must always be arrays of strings.
- If NO specific promise/quote was made, return "" (empty string) for last_promise — NEVER write "None" or "No specific promise".
- Compare the conversation against Existing Client Projects (if provided):
  - Use "match_existing" + matched_project_id ONLY if clearly discussing that existing project.
  - Use "create_new_project" + concise 2-5 word suggested_new_project_title if clearly discussing a DIFFERENT/NEW project topic.
  - Use "general" if brief greeting/check-in with no project topic.
- If speaker labels are missing in the input, infer Staff vs Client in speaker_transcript.`;

function buildUserPrompt(transcript, glossaryTerms = [], source = 'sim_call', existingProjects = []) {
  const glossaryBlock = glossaryTerms.length
    ? `\nBusiness glossary (use to interpret jargon accurately):\n${glossaryTerms
        .map((g) => `- ${g.term}: ${g.meaning}`)
        .join('\n')}\n`
    : '';
  const projectsBlock = existingProjects.length
    ? `\nExisting Client Projects:\n${existingProjects
        .map((p) => `- id: ${p.id} | title: "${p.title}" | status: ${p.status} | summary: ${String(p.summary || '').slice(0, 120)}`)
        .join('\n')}\n`
    : '\nExisting Client Projects: none yet.\n';
  return `Interaction source: ${source}${glossaryBlock}${projectsBlock}\nTranscript / Message:\n${transcript}`;
}

function extractJsonObject(rawText) {
  if (!rawText) throw new Error('Empty LLM response');
  const trimmed = rawText.trim();
  const withoutFences = trimmed
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  try {
    return JSON.parse(withoutFences);
  } catch (_err) {
    const start = withoutFences.indexOf('{');
    const end = withoutFences.lastIndexOf('}');
    if (start !== -1 && end > start) {
      return JSON.parse(withoutFences.slice(start, end + 1));
    }
    throw new Error('Could not parse JSON from LLM response');
  }
}

function normalizeAiResult(parsed, fallbackTranscript = '') {
  const toArray = (v) =>
    Array.isArray(v)
      ? v.map((x) => String(x || '').trim()).filter(Boolean)
      : [];

  const numVal = Number(
    typeof parsed.deal_value === 'string'
      ? parsed.deal_value.replace(/[^\d.]/g, '')
      : parsed.deal_value
  );

  const rawPromise = String(parsed.last_promise || '').trim();
  const cleanPromise =
    !rawPromise ||
    /^(none|n\/a|na|no specific promise|no promise|nil|-|null)$/i.test(rawPromise) ||
    /no\s+(specific\s+)?(promise|quote|commitment)/i.test(rawPromise) ||
    /not\s+mentioned/i.test(rawPromise)
      ? ''
      : rawPromise;

  const validActions = ['match_existing', 'create_new_project', 'general'];
  const projectAction = validActions.includes(parsed.project_action)
    ? parsed.project_action
    : 'general';

  return {
    summary_bullets: toArray(parsed.summary_bullets).slice(0, 6),
    project_overview: String(parsed.project_overview || '').trim(),
    requirements: toArray(parsed.requirements),
    pain_points: toArray(parsed.pain_points),
    deal_value: Number.isFinite(numVal) && numVal >= 0 ? numVal : 0,
    last_promise: cleanPromise,
    sentiment: VALID_SENTIMENTS.includes(parsed.sentiment)
      ? parsed.sentiment
      : 'Warm',
    urgency: VALID_URGENCY.includes(parsed.urgency) ? parsed.urgency : 'Medium',
    suggested_stage: VALID_STAGES.includes(parsed.suggested_stage)
      ? parsed.suggested_stage
      : 'Contacted',
    next_action: String(parsed.next_action || '').trim(),
    language: VALID_LANGUAGES.includes(parsed.language)
      ? parsed.language
      : 'mixed',
    speaker_transcript: String(
      parsed.speaker_transcript || fallbackTranscript || ''
    ).trim(),
    project_action: projectAction,
    matched_project_id: String(parsed.matched_project_id || '').trim(),
    suggested_new_project_title: String(parsed.suggested_new_project_title || '').trim(),
  };
}

function buildMockAiAnalysis(transcript) {
  const text = String(transcript || '');
  const lower = text.toLowerCase();

  // Heuristic INR deal value extraction so mock mode feels responsive
  let dealValue = 45000;
  const lakhMatch = lower.match(/(\d+(?:\.\d+)?)\s*(?:lakh|lac|l\b)/);
  const kMatch = lower.match(/(?:₹|rs\.?|inr)?\s*(\d+(?:\.\d+)?)\s*k\b/);
  const rupeeMatch = lower.match(/(?:₹|rs\.?|inr)\s*([\d,]+)/);
  if (lakhMatch) {
    dealValue = Math.round(parseFloat(lakhMatch[1]) * 100000);
  } else if (rupeeMatch) {
    dealValue = parseInt(rupeeMatch[1].replace(/,/g, ''), 10) || 45000;
  } else if (kMatch) {
    dealValue = Math.round(parseFloat(kMatch[1]) * 1000);
  }

  let sentiment = 'Warm';
  let urgency = 'Medium';
  let stage = 'Quotation Sent';
  if (/(urgent|today|tomorrow|asap|jaldi|finalize|ready|confirm)/i.test(text)) {
    sentiment = 'Hot';
    urgency = 'High';
    stage = 'Negotiation';
  } else if (/(angry|frustrated|delay|issue|problem|complain|late)/i.test(text)) {
    sentiment = 'Frustrated';
    urgency = 'High';
  } else if (/(later|next month|maybe|just checking)/i.test(text)) {
    sentiment = 'Cold';
    urgency = 'Low';
    stage = 'Contacted';
  }

  const formattedVal = dealValue.toLocaleString('en-IN');
  const hasHindiOrGuj = /(namaste|haanji|thik|aap|karna|chahiye|bhej|humein|tamne|che|bhai)/i.test(text);

  return {
    summary_bullets: [
      'Client discussed workflow automation and CRM/billing requirements.',
      `Estimated budget/quote discussed around ₹${formattedVal}.`,
      'Requested follow-up call with quotation and working demo/prototype.',
    ],
    project_overview:
      'Client is moving away from manual Excel/WhatsApp tracking and wants a streamlined digital workflow with billing and WhatsApp follow-ups.',
    requirements: [
      'Automated lead & follow-up tracking',
      'GST billing / quotation generation',
      'WhatsApp integration for customer updates',
    ],
    pain_points: [
      'Missed follow-ups while managing inquiries manually on WhatsApp/Excel',
      'Slow quotation turnaround time',
    ],
    deal_value: dealValue,
    last_promise: `Quoted ₹${formattedVal}, promised prototype/proposal follow-up shortly`,
    sentiment,
    urgency,
    suggested_stage: stage,
    next_action: 'Send quotation PDF on WhatsApp and schedule demo call',
    language: hasHindiOrGuj ? 'mixed' : 'en',
    speaker_transcript: text.includes('Staff:') || text.includes('Client:')
      ? text
      : `Client: ${text}\nStaff: Noted! I will share the quotation and follow up with the next steps.`,
  };
}

async function callGemini(transcript, glossaryTerms, source, existingProjects = []) {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY_MISSING');
  }
  const genAI = new GoogleGenerativeAI(apiKey);
  const modelName = process.env.GEMINI_LLM_MODEL || 'gemini-3.5-flash-lite';
  const model = genAI.getGenerativeModel({
    model: modelName,
    generationConfig: {
      responseMimeType: 'application/json',
      temperature: 0.2,
    },
    systemInstruction: SYSTEM_PROMPT,
  });

  const result = await model.generateContent(
    buildUserPrompt(transcript, glossaryTerms, source, existingProjects)
  );
  const text = result.response.text();
  const parsed = extractJsonObject(text);
  return {
    analysis: normalizeAiResult(parsed, transcript),
    provider: `gemini:${modelName}`,
  };
}

async function callGroqLlm(transcript, glossaryTerms, source, existingProjects = []) {
  const apiKey = process.env.GROQ_API_KEY;
  if (!apiKey) {
    throw new Error('GROQ_API_KEY_MISSING');
  }
  const model = process.env.GROQ_LLM_MODEL || 'openai/gpt-oss-120b';
  const response = await axios.post(
    'https://api.groq.com/openai/v1/chat/completions',
    {
      model,
      temperature: 0.2,
      response_format: { type: 'json_object' },
      messages: [
        { role: 'system', content: SYSTEM_PROMPT },
        { role: 'user', content: buildUserPrompt(transcript, glossaryTerms, source, existingProjects) },
      ],
    },
    {
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      timeout: 60000,
    }
  );
  const text = response.data?.choices?.[0]?.message?.content || '';
  const parsed = extractJsonObject(text);
  return {
    analysis: normalizeAiResult(parsed, transcript),
    provider: `groq:${model}`,
  };
}

async function analyzeTranscript({
  transcript,
  source = 'sim_call',
  providerOverride,
  glossaryTerms = [],
  existingProjects = [],
}) {
  const cleanTranscript = String(transcript || '').trim();
  if (!cleanTranscript) {
    const err = new Error('Transcript is empty; cannot generate AI summary.');
    err.status = 422;
    throw err;
  }

  const preferred = String(
    providerOverride || process.env.LLM_PROVIDER || 'gemini'
  ).toLowerCase();
  const mockEnabled =
    String(process.env.MOCK_AI_WHEN_MISSING_KEYS || 'false').toLowerCase() ===
    'true';

  if (preferred === 'mock') {
    return { analysis: buildMockAiAnalysis(cleanTranscript), provider: 'mock' };
  }

  const order =
    preferred === 'groq' ? ['groq', 'gemini'] : ['gemini', 'groq'];

  let lastError = null;
  for (const provider of order) {
    const hasKey =
      provider === 'gemini'
        ? Boolean(process.env.GEMINI_API_KEY)
        : Boolean(process.env.GROQ_API_KEY);
    if (!hasKey) continue;

    try {
      if (provider === 'gemini') {
        return await callGemini(cleanTranscript, glossaryTerms, source, existingProjects);
      }
      return await callGroqLlm(cleanTranscript, glossaryTerms, source, existingProjects);
    } catch (err) {
      lastError = err;
      const status = err.response?.status || err.status;
      console.warn(
        `[LLM] ${provider} failed (status=${status || 'n/a'}): ${err.message}. Trying fallback...`
      );
    }
  }

  if (mockEnabled) {
    return {
      analysis: buildMockAiAnalysis(cleanTranscript),
      provider: 'mock',
    };
  }
  const err =
    lastError ||
    new Error(
      'AI summary failed: GEMINI_API_KEY and GROQ_API_KEY are missing in crm_backend/.env. Add at least one key and restart the backend.'
    );
  err.status = err.status || 503;
  throw err;
}

module.exports = { analyzeTranscript, buildMockAiAnalysis };
