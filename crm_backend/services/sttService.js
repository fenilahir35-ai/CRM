const axios = require('axios');
const FormData = require('form-data');

const GROQ_STT_URL = 'https://api.groq.com/openai/v1/audio/transcriptions';
const DEEPGRAM_STT_URL = 'https://api.deepgram.com/v1/listen';
const ASSEMBLYAI_BASE = 'https://api.assemblyai.com/v2';

function buildGlossaryPrompt(glossaryTerms = []) {
  const base =
    'Business sales call in India. Speakers may mix English, Hindi, Gujarati, Hinglish, and Gujlish.';
  if (!glossaryTerms.length) return base;
  const formatted = glossaryTerms
    .slice(0, 60)
    .map((g) => (g.meaning ? `${g.term} (${g.meaning})` : g.term))
    .join(', ');
  return `${base} Domain terms: ${formatted}.`;
}

function getMockTranscript() {
  return {
    transcript:
      'Staff: Namaste Rajeshbhai, FireVy CRM se baat kar raha hoon. Aapne website and inventory automation ke liye inquiry ki thi.\n' +
      'Client: Haanji, abhi hum Excel aur WhatsApp pe sab manage karte hain, kaafi follow-ups miss ho jaate hain. Humein approx 45,000 budget mein GST billing plus WhatsApp integration chahiye.\n' +
      'Staff: Perfect, main aapko 45,000 ka quotation bhej deta hoon aur Friday tak working prototype dikha dunga. Delivery 3 weeks mein ho jayegi.\n' +
      'Client: Thik hai, Friday morning ko call karna, finalize kar denge.',
    language: 'mixed',
    provider: 'mock',
  };
}

const path = require('path');

const MIME_BY_EXT = {
  '.mp3': 'audio/mpeg',
  '.m4a': 'audio/mp4',
  '.mp4': 'audio/mp4',
  '.wav': 'audio/wav',
  '.amr': 'audio/amr',
  '.3gp': 'audio/3gpp',
  '.ogg': 'audio/ogg',
  '.aac': 'audio/aac',
  '.webm': 'audio/webm',
  '.flac': 'audio/flac',
};

function resolveAudioMeta(filename, mimetype) {
  const safeName = filename || 'recording.m4a';
  const ext = path.extname(safeName).toLowerCase() || '.m4a';
  const normalizedMime =
    MIME_BY_EXT[ext] ||
    (mimetype && mimetype !== 'application/octet-stream' ? mimetype : 'audio/mp4');
  return { filename: safeName, contentType: normalizedMime };
}

const HALLUCINATION_PATTERNS = [
  /^thank\s+you\.?!*$/i,
  /^thanks(\s+a\s+lot)?\.?!*$/i,
  /^thanks?\s+for\s+watching\.?!*$/i,
  /^thank\s+you\s+for\s+watching\.?!*$/i,
  /^subtitles?\s+by\b/i,
  /^you\.?!*$/i,
  /^[\s.,!?\-—…]+$/,
  /^bye\.?!*$/i,
  /^okay\.?!*$/i,
  /^ok\.?!*$/i,
];

function isHallucinationText(rawText) {
  const cleaned = String(rawText || '').trim();
  if (!cleaned || cleaned.length < 3) return true;
  if (HALLUCINATION_PATTERNS.some((re) => re.test(cleaned))) return true;
  // Strip speaker labels if any and check again
  const stripped = cleaned.replace(/^(staff|client|you|me|agent|speaker\s*\d+)\s*:\s*/gi, '').trim();
  if (!stripped || HALLUCINATION_PATTERNS.some((re) => re.test(stripped))) return true;
  // Detect pure 1-3 word repetition loops (e.g. "thank you thank you thank you")
  const words = stripped.toLowerCase().replace(/[^a-z0-9\s]/g, '').split(/\s+/).filter(Boolean);
  if (words.length >= 2 && new Set(words).size <= 2 && words.length <= 10) {
    if (words.every((w) => ['thank', 'you', 'thanks', 'ok', 'okay', 'um', 'uh', 'bye'].includes(w))) {
      return true;
    }
  }
  return false;
}

function normalizeWhisperLanguage(language) {
  const code = String(language || '').trim().toLowerCase();
  if (['en', 'hi', 'gu'].includes(code)) return code;
  if (code.startsWith('english')) return 'en';
  if (code.startsWith('hindi')) return 'hi';
  if (code.startsWith('gujarati')) return 'gu';
  return '';
}

async function transcribeWithGroq(buffer, filename, mimetype, glossaryTerms, language = '') {
  const apiKey = process.env.GROQ_API_KEY;
  if (!apiKey) {
    const err = new Error('GROQ_API_KEY is missing in crm_backend/.env');
    err.status = 503;
    throw err;
  }
  const meta = resolveAudioMeta(filename, mimetype);
  const prompt = buildGlossaryPrompt(glossaryTerms);
  const langCode = normalizeWhisperLanguage(language);
  const models = ['whisper-large-v3-turbo', 'whisper-large-v3'];
  let lastError = null;

  for (const model of models) {
    try {
      const form = new FormData();
      form.append('file', buffer, {
        filename: meta.filename,
        contentType: meta.contentType,
        knownLength: buffer.length,
      });
      form.append('model', model);
      form.append('response_format', 'verbose_json');
      form.append('temperature', '0');
      form.append('prompt', prompt);
      if (langCode) {
        form.append('language', langCode);
      }

      const response = await axios.post(GROQ_STT_URL, form, {
        headers: {
          ...form.getHeaders(),
          Authorization: `Bearer ${apiKey}`,
        },
        maxBodyLength: Infinity,
        maxContentLength: Infinity,
        timeout: 120000,
      });

      const data = response.data || {};
      const segments = Array.isArray(data.segments) ? data.segments : [];
      let text = '';
      if (segments.length) {
        // Drop silent / high no_speech_prob segments and hallucinated filler phrases
        const kept = segments
          .filter((seg) => {
            const noSpeech = Number(seg.no_speech_prob ?? 0);
            const segText = String(seg.text || '').trim();
            if (noSpeech > 0.6) return false;
            if (!segText || isHallucinationText(segText)) return false;
            return true;
          })
          .map((seg) => String(seg.text || '').trim());
        text = kept.join(' ').trim();
      } else {
        const raw = String(data.text || '').trim();
        text = isHallucinationText(raw) ? '' : raw;
      }

      if (!text || isHallucinationText(text)) {
        return {
          transcript: '',
          language: data.language || 'en',
          provider: `groq:${model}`,
          silent: true,
        };
      }
      return {
        transcript: text,
        language: data.language || 'mixed',
        provider: `groq:${model}`,
        silent: false,
      };
    } catch (err) {
      const detail = err.response?.data?.error?.message || err.message;
      lastError = new Error(`Groq Whisper (${model}) failed: ${detail}`);
      lastError.status = err.response?.status || err.status || 502;
      const status = err.response?.status;
      if (status && status < 500 && status !== 429 && status !== 404) {
        break;
      }
    }
  }
  throw lastError || new Error('Groq Whisper transcription failed');
}

async function transcribeWithDeepgram(buffer, mimetype) {
  const apiKey = process.env.DEEPGRAM_API_KEY;
  if (!apiKey) {
    throw new Error('DEEPGRAM_API_KEY_MISSING');
  }

  const response = await axios.post(DEEPGRAM_STT_URL, buffer, {
    params: {
      model: 'nova-3',
      diarize: 'true',
      smart_format: 'true',
      detect_language: 'true',
      utterances: 'true',
    },
    headers: {
      Authorization: `Token ${apiKey}`,
      'Content-Type': mimetype || 'audio/mp4',
    },
    maxBodyLength: Infinity,
    maxContentLength: Infinity,
    timeout: 120000,
  });

  const data = response.data || {};
  const utterances = data.results?.utterances || [];
  let transcript = '';
  if (utterances.length) {
    transcript = utterances
      .map((u) => `Speaker ${(u.speaker ?? 0) + 1}: ${u.transcript}`)
      .join('\n');
  } else {
    transcript = data.results?.channels?.[0]?.alternatives?.[0]?.transcript || '';
  }

  const language =
    data.results?.channels?.[0]?.detected_language || 'mixed';

  return {
    transcript,
    language,
    provider: 'deepgram:nova-3',
  };
}

async function transcribeWithAssemblyAI(buffer) {
  const apiKey = process.env.ASSEMBLYAI_API_KEY;
  if (!apiKey) {
    throw new Error('ASSEMBLYAI_API_KEY_MISSING');
  }

  const uploadRes = await axios.post(`${ASSEMBLYAI_BASE}/upload`, buffer, {
    headers: {
      authorization: apiKey,
      'content-type': 'application/octet-stream',
    },
    maxBodyLength: Infinity,
    maxContentLength: Infinity,
    timeout: 120000,
  });

  const createRes = await axios.post(
    `${ASSEMBLYAI_BASE}/transcript`,
    {
      audio_url: uploadRes.data.upload_url,
      speaker_labels: true,
      language_detection: true,
    },
    {
      headers: {
        authorization: apiKey,
        'content-type': 'application/json',
      },
      timeout: 30000,
    }
  );

  const transcriptId = createRes.data.id;
  for (let i = 0; i < 45; i++) {
    await new Promise((resolve) => setTimeout(resolve, 2500));
    const poll = await axios.get(`${ASSEMBLYAI_BASE}/transcript/${transcriptId}`, {
      headers: { authorization: apiKey },
      timeout: 30000,
    });
    if (poll.data.status === 'completed') {
      const utterances = poll.data.utterances || [];
      const transcript = utterances.length
        ? utterances.map((u) => `Speaker ${u.speaker}: ${u.text}`).join('\n')
        : poll.data.text || '';
      return {
        transcript,
        language: poll.data.language_code || 'mixed',
        provider: 'assemblyai',
      };
    }
    if (poll.data.status === 'error') {
      throw new Error(poll.data.error || 'AssemblyAI transcription error');
    }
  }
  throw new Error('AssemblyAI transcription timed out');
}

async function transcribeAudio({
  buffer,
  filename,
  mimetype,
  providerOverride,
  glossaryTerms = [],
  language = '',
}) {
  const provider = String(
    providerOverride || process.env.STT_PROVIDER || 'groq'
  ).toLowerCase();
  const mockEnabled =
    String(process.env.MOCK_AI_WHEN_MISSING_KEYS || 'false').toLowerCase() ===
    'true';

  const hasKey = {
    groq: Boolean(process.env.GROQ_API_KEY),
    deepgram: Boolean(process.env.DEEPGRAM_API_KEY),
    assemblyai: Boolean(process.env.ASSEMBLYAI_API_KEY),
  };

  if (provider === 'mock') {
    return getMockTranscript();
  }

  if (!hasKey[provider]) {
    if (mockEnabled) {
      return getMockTranscript();
    }
    const keyName =
      provider === 'deepgram'
        ? 'DEEPGRAM_API_KEY'
        : provider === 'assemblyai'
          ? 'ASSEMBLYAI_API_KEY'
          : 'GROQ_API_KEY';
    const err = new Error(
      `STT failed: ${keyName} is missing in crm_backend/.env. Add it and restart the backend.`
    );
    err.status = 503;
    throw err;
  }

  if (provider === 'deepgram') {
    return transcribeWithDeepgram(buffer, mimetype);
  }
  if (provider === 'assemblyai') {
    return transcribeWithAssemblyAI(buffer);
  }
  return transcribeWithGroq(buffer, filename, mimetype, glossaryTerms, language);
}

module.exports = { transcribeAudio, getMockTranscript, isHallucinationText };
