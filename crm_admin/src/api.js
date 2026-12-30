const STORAGE_URL_KEY = 'crm_admin_base_url';
const STORAGE_TOKEN_KEY = 'crm_admin_token';
const STORAGE_USER_KEY = 'crm_admin_user';

export const DEFAULT_BASE_URL = 'http://localhost:5000';

export function getBaseUrl() {
  return localStorage.getItem(STORAGE_URL_KEY) || DEFAULT_BASE_URL;
}

export function setBaseUrl(url) {
  const cleaned = (url || DEFAULT_BASE_URL).trim().replace(/\/+$/, '').replace(/\/api$/, '');
  localStorage.setItem(STORAGE_URL_KEY, cleaned || DEFAULT_BASE_URL);
  return getBaseUrl();
}

export function getToken() {
  return localStorage.getItem(STORAGE_TOKEN_KEY);
}

export function getStoredUser() {
  try {
    const raw = localStorage.getItem(STORAGE_USER_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function saveSession(token, user) {
  localStorage.setItem(STORAGE_TOKEN_KEY, token);
  localStorage.setItem(STORAGE_USER_KEY, JSON.stringify(user));
}

export function clearSession() {
  localStorage.removeItem(STORAGE_TOKEN_KEY);
  localStorage.removeItem(STORAGE_USER_KEY);
}

async function request(path, options = {}) {
  const baseUrl = getBaseUrl();
  const token = getToken();
  const isFormData = typeof FormData !== 'undefined' && options.body instanceof FormData;
  const headers = {
    ...(isFormData ? {} : { 'Content-Type': 'application/json' }),
    ...(options.headers || {}),
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  const res = await fetch(`${baseUrl}${path}`, {
    ...options,
    headers,
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 401) {
      clearSession();
    }
    throw new Error(data.error || `Request failed (${res.status})`);
  }
  return data;
}

async function mapInBatches(items, batchSize, mapper) {
  const results = [];
  for (let i = 0; i < items.length; i += batchSize) {
    const batch = items.slice(i, i + batchSize);
    const batchResults = await Promise.all(batch.map(mapper));
    results.push(...batchResults);
  }
  return results;
}

export const api = {
  health: () => request('/api/health'),

  login: async (email, password) => {
    const data = await request('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    });
    saveSession(data.token, data.user);
    return data;
  },

  register: async ({ name, email, password, role }) => {
    const data = await request('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify({ name, email, password, role }),
    });
    saveSession(data.token, data.user);
    return data;
  },

  // Registers a new Sales user without overwriting the current Admin session
  registerStaffMember: async ({ name, email, password }) => {
    const baseUrl = getBaseUrl();
    const res = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, email, password, role: 'Sales' }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.error || `Request failed (${res.status})`);
    }
    return data;
  },

  getDashboardStats: () => request('/api/dashboard/stats'),

  // Backend exposes team stats via /api/dashboard/stats (for Admin / Operations)
  getUsers: async () => {
    const data = await request('/api/dashboard/stats');
    return { users: data.staff_stats || [] };
  },

  getLeads: ({ stage = 'All', search = '', includeHidden = false, spamOnly = false } = {}) => {
    const params = new URLSearchParams();
    if (spamOnly || stage === 'Personal / Spam') {
      params.set('spamOnly', 'true');
    } else {
      if (stage && stage !== 'All') params.set('stage', stage);
      if (includeHidden) params.set('includeHidden', 'true');
    }
    if (search.trim()) params.set('search', search.trim());
    const qs = params.toString();
    return request(`/api/leads${qs ? `?${qs}` : ''}`);
  },

  getLeadDetail: (id, { callsLimit = 15, meetingsLimit = 10 } = {}) =>
    request(`/api/leads/${id}?callsLimit=${callsLimit}&meetingsLimit=${meetingsLimit}`),

  getLeadCallsPage: (id, { limit = 15, offset = 0, status = 'all', projectId = '' } = {}) => {
    const params = new URLSearchParams({
      limit: String(limit),
      offset: String(offset),
      status,
    });
    if (projectId) params.set('project_id', projectId);
    return request(`/api/leads/${id}/calls?${params.toString()}`);
  },

  getLeadMeetingsPage: (id, { limit = 20, offset = 0 } = {}) =>
    request(`/api/leads/${id}/meetings?limit=${limit}&offset=${offset}`),

  createLead: (payload) =>
    request('/api/leads', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateLead: (id, payload) =>
    request(`/api/leads/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  setLeadSpam: (id, isSpam) =>
    request(`/api/leads/${id}/spam`, {
      method: 'PATCH',
      body: JSON.stringify({ is_personal_or_spam: Boolean(isSpam) }),
    }),

  bulkUpdateLeads: async ({ ids, stage, owner_id }) => {
    const payload = {};
    if (stage) payload.stage = stage;
    if (owner_id !== undefined) payload.owner_id = owner_id || null;
    await mapInBatches(ids, 6, (id) =>
      request(`/api/leads/${id}`, {
        method: 'PATCH',
        body: JSON.stringify(payload),
      })
    );
    return { updated: ids.length };
  },

  deleteLead: (id) =>
    request(`/api/leads/${id}`, {
      method: 'DELETE',
    }),

  bulkDeleteLeads: async (ids) => {
    await mapInBatches(ids, 6, (id) =>
      request(`/api/leads/${id}`, { method: 'DELETE' })
    );
    return { deleted: ids.length };
  },

  // Projects (lead_projects)
  getLeadProjects: (leadId) => request(`/api/leads/${leadId}/projects`),

  createProject: (leadId, payload) =>
    request(`/api/leads/${leadId}/projects`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateProject: (projectId, payload) =>
    request(`/api/projects/${projectId}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  appendToProject: (projectId, payload) =>
    request(`/api/projects/${projectId}/append`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  assignCallProject: (callId, projectId) =>
    request(`/api/calls/${callId}/assign-project`, {
      method: 'PATCH',
      body: JSON.stringify({ project_id: projectId || null }),
    }),

  archiveCurrentProject: (leadId, payload = {}) =>
    request(`/api/leads/${leadId}/archive-project`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  // Aggregate meetings across leads using GET /api/leads + GET /api/leads/:id/meetings
  getMeetings: async () => {
    const { leads = [] } = await request('/api/leads?includeHidden=true');
    const perLead = await mapInBatches(leads, 8, async (lead) => {
      try {
        const res = await request(`/api/leads/${lead.id}/meetings?limit=50&offset=0`);
        return (res.items || []).map((m) => ({
          ...m,
          lead_id: m.lead_id || lead.id,
          lead_name: lead.name,
          lead_code: lead.lead_code,
          lead_phone: lead.phone,
        }));
      } catch {
        return [];
      }
    });
    const meetings = perLead
      .flat()
      .sort((a, b) => new Date(a.scheduled_at).getTime() - new Date(b.scheduled_at).getTime());
    return { meetings };
  },

  createMeeting: (leadId, payload) =>
    request(`/api/leads/${leadId}/meetings`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateMeeting: (id, payload) =>
    request(`/api/meetings/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  deleteMeeting: (id) =>
    request(`/api/meetings/${id}`, {
      method: 'DELETE',
    }),

  getGlossary: () => request('/api/glossary'),

  saveGlossaryTerm: (term, meaning) =>
    request('/api/glossary', {
      method: 'POST',
      body: JSON.stringify({ term, meaning }),
    }),

  deleteGlossaryTerm: (id) =>
    request(`/api/glossary/${id}`, {
      method: 'DELETE',
    }),

  getSettings: () => request('/api/settings'),

  saveSettings: (settingsObj) =>
    request('/api/settings', {
      method: 'PUT',
      body: JSON.stringify(settingsObj),
    }),

  testTranscript: (payload) =>
    request('/api/calls/test-transcript', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  uploadCallAudio: (formData) =>
    request('/api/calls/upload', {
      method: 'POST',
      body: formData,
    }),

  getCallAudioUrl: (callId) => request(`/api/calls/${callId}/audio-url`),

  sendWhatsAppAuto: (payload) =>
    request('/api/whatsapp/send-auto', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
};
