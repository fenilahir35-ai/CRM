import { useEffect, useMemo, useState } from 'react';
import {
  Archive,
  ArrowLeft,
  Calendar,
  Check,
  Clock,
  Copy,
  FileText,
  FolderKanban,
  IndianRupee,
  MessageSquare,
  Mic,
  Pencil,
  Phone,
  PhoneCall,
  PhoneIncoming,
  PhoneOutgoing,
  Plus,
  RefreshCw,
  Save,
  Search,
  Sparkles,
  Trash2,
  User,
} from 'lucide-react';
import { api, getStoredUser } from '../api';
import ConfirmDeleteModal from './ConfirmDeleteModal';
import { STAGES } from './LeadsView';
import PaginationBar from './PaginationBar';
import { useToast } from './ToastContext';

function getInitials(name, phone) {
  const source = (name || phone || 'L').trim();
  const parts = source.split(/\s+/);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  }
  return source.slice(0, 2).toUpperCase();
}

function formatDuration(seconds) {
  const total = Number(seconds) || 0;
  if (total < 60) return `${total}s`;
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  if (mins < 60) return secs > 0 ? `${mins}m ${secs}s` : `${mins}m`;
  const hrs = Math.floor(mins / 60);
  const remMins = mins % 60;
  return `${hrs}h ${remMins}m`;
}

function sentimentBadgeClass(sentiment) {
  if (sentiment === 'Hot') return 'badge badge-green';
  if (sentiment === 'Warm') return 'badge badge-amber';
  if (sentiment === 'Frustrated') return 'badge badge-red';
  return 'badge';
}

function urgencyBadgeClass(urgency) {
  if (urgency === 'High') return 'badge badge-red';
  if (urgency === 'Medium') return 'badge badge-amber';
  if (urgency === 'Low') return 'badge badge-blue';
  return 'badge';
}

export default function LeadDetailPage({
  leadId,
  backLabel = 'Back to Leads & Pipeline',
  onBack,
  onUpdated,
}) {
  const { addToast } = useToast();
  const currentUser = getStoredUser();
  const isManager = ['Admin', 'Operations'].includes(currentUser?.role);

  const [detail, setDetail] = useState(null);
  const [form, setForm] = useState(null);
  const [users, setUsers] = useState([]);
  const [meeting, setMeeting] = useState({
    title: '',
    scheduled_at: '',
    notes: '',
    project_id: '',
  });
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [scheduling, setScheduling] = useState(false);
  const [error, setError] = useState('');
  const [copiedPhone, setCopiedPhone] = useState(false);
  const [copiedLogId, setCopiedLogId] = useState(null);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [deleteMeetingTarget, setDeleteMeetingTarget] = useState(null);
  const [deleting, setDeleting] = useState(false);
  const [expandedLogs, setExpandedLogs] = useState({});
  const [callSearch, setCallSearch] = useState('');
  const [callProjectFilter, setCallProjectFilter] = useState('');
  const [callPage, setCallPage] = useState(1);
  const [callPageSize, setCallPageSize] = useState(5);
  const [meetingPage, setMeetingPage] = useState(1);
  const [meetingPageSize, setMeetingPageSize] = useState(5);
  const [projectPage, setProjectPage] = useState(1);

  // Project management state
  const [showProjectModal, setShowProjectModal] = useState(false);
  const [editingProject, setEditingProject] = useState(null);
  const [projectSaving, setProjectSaving] = useState(false);
  const [projectForm, setProjectForm] = useState({
    title: '',
    status: 'active',
    stage: 'New',
    deal_value: 0,
    summary: '',
    requirementsText: '',
    last_promise: '',
    next_action: '',
  });
  const [appendTarget, setAppendTarget] = useState(null);
  const [appendForm, setAppendForm] = useState({ type: 'requirement', text: '' });
  const [appending, setAppending] = useState(false);
  const [showArchiveModal, setShowArchiveModal] = useState(false);
  const [archiveForm, setArchiveForm] = useState({ completed_title: '', next_project_title: '' });
  const [archiving, setArchiving] = useState(false);
  const [showWaModal, setShowWaModal] = useState(false);
  const [waMessage, setWaMessage] = useState('');
  const [waSending, setWaSending] = useState(false);

  async function loadDetail() {
    setLoading(true);
    setError('');
    try {
      const data = await api.getLeadDetail(leadId, { callsLimit: 50, meetingsLimit: 50 });
      setDetail(data);
      const l = data.lead;
      setForm({
        name: l.name || '',
        stage: l.stage || 'New',
        deal_value: l.deal_value ?? 0,
        sentiment: l.sentiment || '',
        urgency: l.urgency || '',
        owner_id: l.owner_id || '',
        next_action: l.next_action || '',
        is_personal_or_spam: Boolean(l.is_personal_or_spam),
      });
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadDetail();
    setExpandedLogs({});
    setCallSearch('');
    setCallPage(1);
    setMeetingPage(1);
    setProjectPage(1);
  }, [leadId]);

  useEffect(() => {
    if (isManager) {
      api
        .getUsers()
        .then((data) => setUsers(data.users || []))
        .catch(() => { });
    }
  }, [isManager]);

  async function handleSaveLead(e) {
    e.preventDefault();
    setSaving(true);
    setError('');
    try {
      await api.updateLead(leadId, {
        ...form,
        deal_value: Number(form.deal_value) || 0,
        sentiment: form.sentiment || null,
        urgency: form.urgency || null,
        ...(isManager ? { owner_id: form.owner_id || null } : {}),
      });
      addToast('Lead updated successfully', 'success');
      await loadDetail();
      onUpdated?.();
    } catch (err) {
      setError(err.message);
      addToast(err.message, 'error');
    } finally {
      setSaving(false);
    }
  }

  async function handleAddMeeting(e) {
    e.preventDefault();
    setScheduling(true);
    setError('');
    try {
      await api.createMeeting(leadId, {
        title: meeting.title,
        scheduled_at: meeting.scheduled_at,
        notes: meeting.notes,
        ...(meeting.project_id ? { project_id: meeting.project_id } : {}),
      });
      setMeeting({ title: '', scheduled_at: '', notes: '', project_id: '' });
      addToast('Meeting scheduled', 'success');
      await loadDetail();
      onUpdated?.();
    } catch (err) {
      setError(err.message);
      addToast(err.message, 'error');
    } finally {
      setScheduling(false);
    }
  }

  function openNewProjectModal() {
    setEditingProject(null);
    setProjectForm({
      title: '',
      status: 'active',
      stage: 'New',
      deal_value: 0,
      summary: '',
      requirementsText: '',
      last_promise: '',
      next_action: '',
    });
    setShowProjectModal(true);
  }

  function openEditProjectModal(proj) {
    setEditingProject(proj);
    setProjectForm({
      title: proj.title || '',
      status: proj.status || 'active',
      stage: proj.stage || 'New',
      deal_value: proj.deal_value ?? 0,
      summary: proj.summary || '',
      requirementsText: Array.isArray(proj.requirements) ? proj.requirements.join('\n') : '',
      last_promise: proj.last_promise || '',
      next_action: proj.next_action || '',
    });
    setShowProjectModal(true);
  }

  async function handleSaveProject(e) {
    e.preventDefault();
    setProjectSaving(true);
    try {
      const requirements = projectForm.requirementsText
        .split('\n')
        .map((s) => s.trim())
        .filter(Boolean);
      const payload = {
        title: projectForm.title.trim(),
        status: projectForm.status,
        stage: projectForm.stage,
        deal_value: Number(projectForm.deal_value) || 0,
        summary: projectForm.summary.trim() || null,
        requirements,
        last_promise: projectForm.last_promise.trim() || null,
        next_action: projectForm.next_action.trim() || null,
      };
      if (editingProject) {
        await api.updateProject(editingProject.id, payload);
        addToast('Project updated', 'success');
      } else {
        await api.createProject(leadId, payload);
        addToast('Project created', 'success');
      }
      setShowProjectModal(false);
      await loadDetail();
      onUpdated?.();
    } catch (err) {
      addToast(err.message, 'error');
    } finally {
      setProjectSaving(false);
    }
  }

  async function handleAppendProject(e) {
    e.preventDefault();
    if (!appendTarget || !appendForm.text.trim()) return;
    setAppending(true);
    try {
      if (appendForm.type === 'requirement') {
        const lines = appendForm.text
          .split(/\r?\n/)
          .map((s) => s.trim())
          .filter(Boolean);
        for (const line of lines) {
          await api.appendToProject(appendTarget.id, {
            type: 'requirement',
            text: line,
          });
        }
      } else {
        await api.appendToProject(appendTarget.id, {
          type: appendForm.type,
          text: appendForm.text.trim(),
        });
      }
      addToast('Added to project', 'success');
      setAppendTarget(null);
      setAppendForm({ type: 'requirement', text: '' });
      await loadDetail();
    } catch (err) {
      addToast(err.message, 'error');
    } finally {
      setAppending(false);
    }
  }

  async function handleAssignCallProject(callId, projectId) {
    try {
      await api.assignCallProject(callId, projectId || null);
      addToast('Call linked to project', 'success');
      await loadDetail();
    } catch (err) {
      addToast(err.message, 'error');
    }
  }

  async function handleArchiveProject(e) {
    e.preventDefault();
    setArchiving(true);
    try {
      await api.archiveCurrentProject(leadId, {
        completed_title: archiveForm.completed_title.trim() || null,
        next_project_title: archiveForm.next_project_title.trim() || null,
      });
      addToast('Current project archived to history', 'success');
      setShowArchiveModal(false);
      setArchiveForm({ completed_title: '', next_project_title: '' });
      await loadDetail();
      onUpdated?.();
    } catch (err) {
      addToast(err.message, 'error');
    } finally {
      setArchiving(false);
    }
  }

  function getWhatsAppUrl(phone, text = '') {
    const digits = String(phone || '').replace(/\D/g, '');
    const to = digits.length === 10 ? `91${digits}` : digits;
    const qs = text.trim() ? `?text=${encodeURIComponent(text.trim())}` : '';
    return `https://wa.me/${to}${qs}`;
  }

  async function handleSendWhatsApp(e) {
    e.preventDefault();
    if (!lead?.phone || !waMessage.trim()) return;
    setWaSending(true);
    try {
      const res = await api.sendWhatsAppAuto({
        phone: lead.phone,
        type: 'manual',
        message: waMessage.trim(),
      });
      if (res.sent) {
        addToast('WhatsApp message sent via Cloud API', 'success');
        setShowWaModal(false);
        setWaMessage('');
      } else {
        window.open(getWhatsAppUrl(lead.phone, waMessage), '_blank', 'noopener,noreferrer');
        addToast('Cloud API not configured — opened WhatsApp Web/App to send', 'info');
        setShowWaModal(false);
        setWaMessage('');
      }
    } catch (err) {
      addToast(err.message, 'error');
    } finally {
      setWaSending(false);
    }
  }

  function handleDeleteMeeting(meetingId) {
    const target = meetings.find((m) => m.id === meetingId) || { id: meetingId };
    setDeleteMeetingTarget(target);
  }

  async function confirmDeleteMeeting() {
    if (!deleteMeetingTarget) return;
    setDeleting(true);
    try {
      await api.deleteMeeting(deleteMeetingTarget.id);
      addToast('Meeting deleted', 'success');
      setDeleteMeetingTarget(null);
      await loadDetail();
      onUpdated?.();
    } catch (err) {
      addToast(err.message, 'error');
    } finally {
      setDeleting(false);
    }
  }

  function handleDeleteLead() {
    if (!lead) return;
    setShowDeleteConfirm(true);
  }

  async function confirmDeleteLead() {
    if (!lead) return;
    setDeleting(true);
    try {
      await api.deleteLead(lead.id);
      addToast('Lead deleted', 'success');
      setShowDeleteConfirm(false);
      onUpdated?.();
      onBack?.();
    } catch (err) {
      addToast(err.message, 'error');
    } finally {
      setDeleting(false);
    }
  }

  function handleCopyPhone(phone) {
    if (!phone) return;
    navigator.clipboard?.writeText(phone);
    setCopiedPhone(true);
    addToast('Phone number copied', 'success');
    setTimeout(() => setCopiedPhone(false), 1800);
  }

  function handleCopyTranscript(logId, text) {
    if (!text) return;
    navigator.clipboard?.writeText(text);
    setCopiedLogId(logId);
    addToast('Transcript copied', 'success');
    setTimeout(() => setCopiedLogId(null), 1800);
  }

  const lead = detail?.lead;
  const projects = detail?.projects || [];
  const safeProjectPage = Math.min(projectPage, Math.max(1, projects.length));
  const paginatedProjects = projects.slice(safeProjectPage - 1, safeProjectPage);
  const callLogs = detail?.call_logs || [];
  const meetings = detail?.meetings || [];

  const filteredCallLogs = useMemo(() => {
    const q = callSearch.trim().toLowerCase();
    return callLogs.filter((log) => {
      if (callProjectFilter === '__unassigned__' && log.project_id) return false;
      if (callProjectFilter && callProjectFilter !== '__unassigned__' && log.project_id !== callProjectFilter) {
        return false;
      }
      if (!q) return true;
      return (
        (log.transcript || '').toLowerCase().includes(q) ||
        (log.source || '').toLowerCase().includes(q) ||
        (log.direction || '').toLowerCase().includes(q) ||
        (log.summary || '').toLowerCase().includes(q)
      );
    });
  }, [callLogs, callSearch, callProjectFilter]);

  useEffect(() => {
    setCallPage(1);
  }, [callSearch, callProjectFilter, callPageSize]);

  useEffect(() => {
    setMeetingPage(1);
  }, [meetingPageSize]);

  const totalCallPages = Math.max(
    1,
    Math.ceil(filteredCallLogs.length / callPageSize)
  );
  const safeCallPage = Math.min(callPage, totalCallPages);
  const callStartIndex = (safeCallPage - 1) * callPageSize;
  const paginatedCallLogs = filteredCallLogs.slice(
    callStartIndex,
    callStartIndex + callPageSize
  );

  const totalMeetingPages = Math.max(
    1,
    Math.ceil(meetings.length / meetingPageSize)
  );
  const safeMeetingPage = Math.min(meetingPage, totalMeetingPages);
  const meetingStartIndex = (safeMeetingPage - 1) * meetingPageSize;
  const paginatedMeetings = meetings.slice(
    meetingStartIndex,
    meetingStartIndex + meetingPageSize
  );

  const ownerName = useMemo(() => {
    if (!lead) return 'Unassigned';
    if (lead.owner_name) return lead.owner_name;
    const match = users.find((u) => u.id === lead.owner_id);
    return match ? match.name : 'Unassigned';
  }, [lead, users]);

  const nowTs = Date.now();

  return (
    <div>
      <div className="page-header" style={{ marginBottom: 16 }}>
        <button type="button" className="btn btn-secondary" onClick={onBack}>
          <ArrowLeft size={16} />
          {backLabel}
        </button>

        <button
          type="button"
          className="btn btn-secondary"
          onClick={loadDetail}
          disabled={loading}
        >
          <RefreshCw size={16} className={loading ? 'spin' : ''} />
          Refresh
        </button>
      </div>

      {error && <div className="alert alert-error">{error}</div>}

      {loading && !detail && (
        <div className="lead-detail-skeleton">
          <div className="card" style={{ marginBottom: 18 }}>
            <span
              className="skeleton skeleton-line"
              style={{ width: '35%', height: 22, marginBottom: 12 }}
            />
            <span className="skeleton skeleton-line" style={{ width: '55%' }} />
          </div>
          <div className="lead-detail-layout">
            <div className="card">
              <span
                className="skeleton skeleton-line"
                style={{ width: '40%', marginBottom: 16 }}
              />
              <span className="skeleton skeleton-line" style={{ marginBottom: 12 }} />
              <span className="skeleton skeleton-line" style={{ marginBottom: 12 }} />
              <span className="skeleton skeleton-line" style={{ width: '75%' }} />
            </div>
            <div className="card">
              <span
                className="skeleton skeleton-line"
                style={{ width: '40%', marginBottom: 16 }}
              />
              <span className="skeleton skeleton-line" style={{ marginBottom: 12 }} />
              <span className="skeleton skeleton-line" style={{ width: '80%' }} />
            </div>
          </div>
        </div>
      )}

      {detail?.collision_warning && (
        <div className="alert alert-warning">{detail.collision_warning}</div>
      )}

      {lead && form && (
        <>
          {/* Hero Header Card */}
          <div className="card lead-hero-card">
            <div className="lead-hero-top">
              <div className="lead-hero-identity">
                <div className="lead-avatar">
                  {getInitials(lead.name, lead.phone)}
                </div>
                <div style={{ minWidth: 0 }}>
                  <div className="row" style={{ flexWrap: 'wrap', gap: 8 }}>
                    <h1 className="lead-hero-name">
                      {lead.name || 'Unknown Caller'}
                    </h1>
                    {lead.lead_code && (
                      <code className="lead-code-pill">{lead.lead_code}</code>
                    )}
                    <span className="badge badge-blue">{lead.stage}</span>
                    {lead.sentiment && (
                      <span className={sentimentBadgeClass(lead.sentiment)}>
                        {lead.sentiment}
                      </span>
                    )}
                    {lead.urgency && (
                      <span className={urgencyBadgeClass(lead.urgency)}>
                        {lead.urgency} Urgency
                      </span>
                    )}
                    {lead.is_personal_or_spam && (
                      <span className="badge badge-red">Personal / Spam</span>
                    )}
                  </div>

                  <div className="lead-hero-sub">
                    {lead.phone && (
                      <span className="row" style={{ gap: 6 }}>
                        <Phone size={14} color="var(--text-muted)" />
                        <a
                          href={`tel:${lead.phone}`}
                          className="lead-phone-link"
                        >
                          {lead.phone}
                        </a>
                        <button
                          type="button"
                          className="icon-btn-subtle"
                          onClick={() => handleCopyPhone(lead.phone)}
                          title="Copy phone number"
                        >
                          {copiedPhone ? (
                            <Check size={13} color="var(--success)" />
                          ) : (
                            <Copy size={13} />
                          )}
                        </button>
                      </span>
                    )}
                    {lead.created_at && (
                      <span style={{ color: 'var(--text-muted)', fontSize: 13 }}>
                        • Added {new Date(lead.created_at).toLocaleDateString()}
                      </span>
                    )}
                  </div>
                </div>
              </div>
              <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
                {lead.phone && (
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => setShowWaModal(true)}
                  >
                    <MessageSquare size={14} />
                    WhatsApp
                  </button>
                )}

                <button
                  type="button"
                  className="btn btn-danger btn-sm"
                  onClick={handleDeleteLead}
                  title="Delete lead"
                >
                  <Trash2 size={14} />
                  Delete Lead
                </button>
              </div>
            </div>

            <div className="lead-hero-stats">
              <div className="lead-stat-box">
                <div className="lead-stat-label">
                  <IndianRupee size={13} />
                  Deal Value
                </div>
                <div className="lead-stat-value">
                  ₹{Number(lead.deal_value || 0).toLocaleString()}
                </div>
              </div>
              <div className="lead-stat-box">
                <div className="lead-stat-label">
                  <PhoneCall size={13} />
                  Call Logs
                </div>
                <div className="lead-stat-value">{callLogs.length}</div>
              </div>
              <div className="lead-stat-box">
                <div className="lead-stat-label">
                  <Calendar size={13} />
                  Meetings
                </div>
                <div className="lead-stat-value">{meetings.length}</div>
              </div>
              <div className="lead-stat-box">
                <div className="lead-stat-label">
                  <User size={13} />
                  Owner
                </div>
                <div className="lead-stat-value" style={{ fontSize: 16 }}>
                  {ownerName}
                </div>
              </div>
            </div>
          </div>

          {/* Main 2-column Detail Layout */}
          <div className="lead-detail-layout">
            {/* Left Column: Edit Form, AI Insights, Meetings */}
            <div className="lead-detail-col">
              <form onSubmit={handleSaveLead} className="card">
                <h3 style={{ marginTop: 0, marginBottom: 16 }}>
                  Lead Information & Stage
                </h3>

                <div className="row" style={{ flexWrap: 'wrap' }}>
                  <div className="field" style={{ flex: 1, minWidth: 180 }}>
                    <label>Name</label>
                    <input
                      className="input"
                      value={form.name}
                      onChange={(e) =>
                        setForm({ ...form, name: e.target.value })
                      }
                    />
                  </div>
                  <div className="field" style={{ flex: 1, minWidth: 180 }}>
                    <label>Pipeline Stage</label>
                    <select
                      className="select"
                      value={form.stage}
                      onChange={(e) =>
                        setForm({ ...form, stage: e.target.value })
                      }
                    >
                      {STAGES.map((s) => (
                        <option key={s} value={s}>
                          {s}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="row" style={{ flexWrap: 'wrap' }}>
                  <div className="field" style={{ flex: 1, minWidth: 130 }}>
                    <label>Deal Value (₹)</label>
                    <input
                      className="input"
                      type="number"
                      value={form.deal_value}
                      onChange={(e) =>
                        setForm({ ...form, deal_value: e.target.value })
                      }
                    />
                  </div>
                  <div className="field" style={{ flex: 1, minWidth: 130 }}>
                    <label>Sentiment</label>
                    <select
                      className="select"
                      value={form.sentiment}
                      onChange={(e) =>
                        setForm({ ...form, sentiment: e.target.value })
                      }
                    >
                      <option value="">—</option>
                      <option value="Hot">Hot</option>
                      <option value="Warm">Warm</option>
                      <option value="Cold">Cold</option>
                      <option value="Frustrated">Frustrated</option>
                    </select>
                  </div>
                  <div className="field" style={{ flex: 1, minWidth: 130 }}>
                    <label>Urgency</label>
                    <select
                      className="select"
                      value={form.urgency}
                      onChange={(e) =>
                        setForm({ ...form, urgency: e.target.value })
                      }
                    >
                      <option value="">—</option>
                      <option value="High">High</option>
                      <option value="Medium">Medium</option>
                      <option value="Low">Low</option>
                    </select>
                  </div>
                </div>

                {isManager && (
                  <div className="field">
                    <label>Assigned Owner</label>
                    <select
                      className="select"
                      value={form.owner_id}
                      onChange={(e) =>
                        setForm({ ...form, owner_id: e.target.value })
                      }
                    >
                      <option value="">Unassigned</option>
                      {users.map((u) => (
                        <option key={u.id} value={u.id}>
                          {u.name} ({u.role})
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                <div className="field">
                  <label>Next Action</label>
                  <input
                    className="input"
                    value={form.next_action}
                    placeholder="e.g. Send revised quotation by Friday"
                    onChange={(e) =>
                      setForm({ ...form, next_action: e.target.value })
                    }
                  />
                </div>

                <div
                  className="row"
                  style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}
                >
                  <label
                    className="row"
                    style={{ fontSize: 13, cursor: 'pointer' }}
                  >
                    <input
                      type="checkbox"
                      checked={form.is_personal_or_spam}
                      onChange={(e) =>
                        setForm({
                          ...form,
                          is_personal_or_spam: e.target.checked,
                        })
                      }
                    />
                    Mark as Personal / Spam
                  </label>

                  <button
                    type="submit"
                    className="btn btn-primary"
                    disabled={saving}
                  >
                    <Save size={15} />
                    {saving ? 'Saving...' : 'Save Changes'}
                  </button>
                </div>
              </form>

              <div className="card">
                <div
                  className="row"
                  style={{ justifyContent: 'space-between', marginBottom: 14 }}
                >
                  <div className="row" style={{ gap: 8 }}>
                    <FolderKanban size={17} color="var(--primary)" />
                    <h3 style={{ margin: 0 }}>Projects ({projects.length})</h3>
                  </div>
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    onClick={openNewProjectModal}
                  >
                    <Plus size={14} />
                    New Project
                  </button>
                </div>

                {projects.length === 0 ? (
                  <p style={{ color: 'var(--text-muted)', fontSize: 13.5, margin: 0 }}>
                    No scoped projects yet. Create one to track requirements, deal value, and calls per project.
                  </p>
                ) : (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                    {paginatedProjects.map((p) => (
                      <div
                        key={p.id}
                        style={{
                          border: '1px solid var(--border)',
                          borderRadius: 10,
                          padding: 12,
                          background: 'var(--surface-muted)',
                        }}
                      >
                        <div className="row" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
                          <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
                            <strong style={{ fontSize: 14 }}>{p.title}</strong>
                            <span className="badge badge-blue">{p.status}</span>
                            <span className="badge">{p.stage}</span>
                          </div>
                          <strong style={{ fontSize: 14 }}>
                            ₹{Number(p.deal_value || 0).toLocaleString()}
                          </strong>
                        </div>

                        {p.summary && (
                          <div
                            style={{
                              fontSize: 13,
                              color: 'var(--text-muted)',
                              marginTop: 6,
                              whiteSpace: 'pre-line',
                              lineHeight: 1.5,
                            }}
                          >
                            {p.summary}
                          </div>
                        )}

                        {Array.isArray(p.requirements) && p.requirements.length > 0 && (
                          <ul style={{ margin: '8px 0 0', paddingLeft: 18, fontSize: 12.5 }}>
                            {p.requirements.map((req, idx) => (
                              <li key={idx} style={{ marginBottom: 3 }}>{req}</li>
                            ))}
                          </ul>
                        )}

                        {(p.last_promise || p.next_action) && (
                          <div style={{ fontSize: 12.5, marginTop: 8, color: 'var(--text-muted)', whiteSpace: 'pre-line' }}>
                            {p.last_promise && <div><strong>Promise:</strong> {p.last_promise}</div>}
                            {p.next_action && <div><strong>Next:</strong> {p.next_action}</div>}
                          </div>
                        )}

                        <div className="row" style={{ gap: 8, marginTop: 10 }}>
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm"
                            onClick={() => openEditProjectModal(p)}
                          >
                            <Pencil size={12} />
                            Edit
                          </button>
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm"
                            onClick={() => {
                              setAppendTarget(p);
                              setAppendForm({ type: 'requirement', text: '' });
                            }}
                          >
                            <Plus size={12} />
                            Append Note/Req
                          </button>
                        </div>
                      </div>
                    ))}

                    {projects.length > 1 && (
                      <PaginationBar
                        totalItems={projects.length}
                        page={safeProjectPage}
                        pageSize={1}
                        onPageChange={setProjectPage}
                        pageSizeOptions={[1]}
                        sizeLabel="Projects per page"
                      />
                    )}
                  </div>
                )}
              </div>

              {(lead.last_summary ||
                lead.last_promise ||
                (Array.isArray(lead.requirements) &&
                  lead.requirements.length > 0) ||
                (Array.isArray(lead.pain_points) &&
                  lead.pain_points.length > 0)) && (
                  <div className="card">
                    <div
                      className="row"
                      style={{ gap: 8, marginBottom: 14 }}
                    >
                      <Sparkles size={17} color="var(--primary)" />
                      <h3 style={{ margin: 0 }}>AI Call Insights</h3>
                    </div>

                    {lead.last_summary && (
                      <div className="insight-block">
                        <div className="insight-label">Latest Summary</div>
                        <p className="insight-text">{lead.last_summary}</p>
                      </div>
                    )}

                    {lead.last_promise && (
                      <div className="insight-block">
                        <div className="insight-label">Last Promise</div>
                        <p className="insight-text">{lead.last_promise}</p>
                      </div>
                    )}

                    {Array.isArray(lead.requirements) &&
                      lead.requirements.length > 0 && (
                        <div className="insight-block">
                          <div className="insight-label">Requirements</div>
                          <div className="tag-list">
                            {lead.requirements.map((req, idx) => (
                              <span key={idx} className="badge badge-blue">
                                {req}
                              </span>
                            ))}
                          </div>
                        </div>
                      )}

                    {Array.isArray(lead.pain_points) &&
                      lead.pain_points.length > 0 && (
                        <div className="insight-block" style={{ marginBottom: 0 }}>
                          <div className="insight-label">Pain Points</div>
                          <div className="tag-list">
                            {lead.pain_points.map((pt, idx) => (
                              <span key={idx} className="badge badge-amber">
                                {pt}
                              </span>
                            ))}
                          </div>
                        </div>
                      )}
                  </div>
                )}

            </div>

            {/* Right Column: Call Logs, Schedule Meeting, Meetings */}
            <div className="lead-detail-col">
              <div className="card">
                <div
                  className="row"
                  style={{
                    justifyContent: 'space-between',
                    flexWrap: 'wrap',
                    marginBottom: 14,
                  }}
                >
                  <div className="row" style={{ gap: 8 }}>
                    <PhoneCall size={18} color="var(--primary)" />
                    <h3 style={{ margin: 0 }}>Call Logs</h3>
                    <span className="badge badge-blue">{callLogs.length}</span>
                  </div>

                  {callLogs.length > 0 && (
                    <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
                      {projects.length > 0 && (
                        <select
                          className="select"
                          style={{ width: 'auto', minWidth: 150, paddingTop: 7, paddingBottom: 7, fontSize: 13 }}
                          value={callProjectFilter}
                          onChange={(e) => setCallProjectFilter(e.target.value)}
                        >
                          <option value="">All Projects</option>
                          <option value="__unassigned__">Unassigned Calls</option>
                          {projects.map((p) => (
                            <option key={p.id} value={p.id}>
                              {p.title}
                            </option>
                          ))}
                        </select>
                      )}
                      <div
                        style={{
                          position: 'relative',
                          minWidth: 200,
                          flex: '0 1 240px',
                        }}
                      >
                        <Search
                          size={14}
                          style={{
                            position: 'absolute',
                            left: 10,
                            top: '50%',
                            transform: 'translateY(-50%)',
                            color: 'var(--text-muted)',
                            pointerEvents: 'none',
                          }}
                        />
                        <input
                          className="input"
                          style={{ paddingLeft: 32, paddingTop: 7, paddingBottom: 7, fontSize: 13 }}
                          value={callSearch}
                          onChange={(e) => setCallSearch(e.target.value)}
                          placeholder="Search call logs..."
                        />
                      </div>
                    </div>
                  )}
                </div>

                {callLogs.length === 0 ? (
                  <div className="empty-call-logs">
                    <div className="empty-call-icon">
                      <PhoneCall size={24} />
                    </div>
                    <strong>No call logs recorded yet</strong>
                    <span>
                      Incoming and outgoing call recordings and AI transcripts
                      for this lead will appear here.
                    </span>
                  </div>
                ) : filteredCallLogs.length === 0 ? (
                  <p style={{ color: 'var(--text-muted)', fontSize: 13.5 }}>
                    No call logs match "{callSearch}".
                  </p>
                ) : (
                  <div className="call-log-timeline">
                    {paginatedCallLogs.map((log, index) => {
                      const isInbound =
                        String(log.direction || '').toLowerCase() ===
                        'inbound';
                      const audioSrc =
                        log.playback_url ||
                        log.audio_url ||
                        log.recording_url;
                      const transcript = log.transcript || '';
                      const isLong = transcript.length > 420;
                      const isExpanded = Boolean(expandedLogs[log.id]);
                      const displayTranscript =
                        isLong && !isExpanded
                          ? `${transcript.slice(0, 420)}...`
                          : transcript;

                      return (
                        <div key={log.id || index} className="call-log-card">
                          <div className="call-log-header">
                            <div
                              className="row"
                              style={{ gap: 8, flexWrap: 'wrap' }}
                            >
                              <span
                                className={`call-dir-icon ${isInbound ? 'inbound' : 'outbound'
                                  }`}
                              >
                                {isInbound ? (
                                  <PhoneIncoming size={14} />
                                ) : (
                                  <PhoneOutgoing size={14} />
                                )}
                              </span>
                              <span className="badge badge-blue">
                                {log.source || 'Call'}
                              </span>
                              <span className="badge">
                                {log.direction || 'Unknown'}
                              </span>
                              <span className="call-duration-pill">
                                <Clock size={12} />
                                {formatDuration(log.duration_seconds)}
                              </span>
                              {log.sentiment && (
                                <span
                                  className={sentimentBadgeClass(log.sentiment)}
                                >
                                  {log.sentiment}
                                </span>
                              )}
                            </div>

                            <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
                              {projects.length > 0 && log.id && (
                                <select
                                  className="select"
                                  style={{ width: 'auto', minWidth: 140, padding: '4px 8px', fontSize: 12 }}
                                  value={log.project_id || ''}
                                  onChange={(e) => handleAssignCallProject(log.id, e.target.value)}
                                  title="Assign call to project"
                                >
                                  <option value="">No Project</option>
                                  {projects.map((p) => (
                                    <option key={p.id} value={p.id}>
                                      {p.title}
                                    </option>
                                  ))}
                                </select>
                              )}
                              <span className="call-timestamp">
                                {log.created_at
                                  ? new Date(log.created_at).toLocaleString()
                                  : '—'}
                              </span>
                            </div>
                          </div>

                          {log.summary && (
                            <div className="call-summary-box">
                              <strong>Summary:</strong> {log.summary}
                            </div>
                          )}

                          {audioSrc && (
                            <div className="call-audio-wrap">
                              <div className="call-audio-label">
                                <Mic size={13} />
                                <span>Call Recording</span>
                              </div>
                              <audio
                                controls
                                preload="none"
                                src={audioSrc}
                                style={{ width: '100%' }}
                              />
                            </div>
                          )}

                          {transcript ? (
                            <div className="call-transcript-wrap">
                              <div className="call-transcript-head">
                                <span className="row" style={{ gap: 6 }}>
                                  <FileText size={13} />
                                  <span>Transcript</span>
                                </span>
                                <div className="row" style={{ gap: 6 }}>
                                  {isLong && (
                                    <button
                                      type="button"
                                      className="btn btn-secondary btn-sm"
                                      onClick={() =>
                                        setExpandedLogs((prev) => ({
                                          ...prev,
                                          [log.id]: !prev[log.id],
                                        }))
                                      }
                                    >
                                      {isExpanded ? 'Show Less' : 'Read Full'}
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    className="btn btn-secondary btn-sm"
                                    onClick={() =>
                                      handleCopyTranscript(log.id, transcript)
                                    }
                                  >
                                    {copiedLogId === log.id ? (
                                      <Check size={12} color="var(--success)" />
                                    ) : (
                                      <Copy size={12} />
                                    )}
                                    Copy
                                  </button>
                                </div>
                              </div>
                              <pre className="call-transcript-body">
                                {displayTranscript}
                              </pre>
                            </div>
                          ) : (
                            <div className="call-no-transcript">
                              No transcript available for this call.
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}

                <PaginationBar
                  totalItems={filteredCallLogs.length}
                  page={callPage}
                  pageSize={callPageSize}
                  onPageChange={setCallPage}
                  onPageSizeChange={setCallPageSize}
                  sizeLabel="Call logs per page"
                />
              </div>

              <form onSubmit={handleAddMeeting} className="card">
                <div className="row" style={{ gap: 8, marginBottom: 14 }}>
                  <Calendar size={17} color="var(--primary)" />
                  <h3 style={{ margin: 0 }}>Schedule New Meeting</h3>
                </div>

                <div className="row" style={{ flexWrap: 'wrap' }}>
                  <div className="field" style={{ flex: 1, minWidth: 180 }}>
                    <label>Meeting Title *</label>
                    <input
                      className="input"
                      required
                      placeholder="Product Demo / Follow-up Call"
                      value={meeting.title}
                      onChange={(e) =>
                        setMeeting({ ...meeting, title: e.target.value })
                      }
                    />
                  </div>
                  <div className="field" style={{ flex: 1, minWidth: 180 }}>
                    <label>Date & Time *</label>
                    <input
                      className="input"
                      required
                      type="datetime-local"
                      value={meeting.scheduled_at}
                      onChange={(e) =>
                        setMeeting({
                          ...meeting,
                          scheduled_at: e.target.value,
                        })
                      }
                    />
                  </div>
                </div>

                {projects.length > 0 && (
                  <div className="field">
                    <label>Link to Project (optional)</label>
                    <select
                      className="select"
                      value={meeting.project_id}
                      onChange={(e) =>
                        setMeeting({ ...meeting, project_id: e.target.value })
                      }
                    >
                      <option value="">No specific project</option>
                      {projects.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.title} ({p.status})
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                <div className="field">
                  <label>Notes (optional)</label>
                  <input
                    className="input"
                    placeholder="Agenda, requirements, or call context..."
                    value={meeting.notes}
                    onChange={(e) =>
                      setMeeting({ ...meeting, notes: e.target.value })
                    }
                  />
                </div>

                <div className="row" style={{ justifyContent: 'flex-end' }}>
                  <button
                    type="submit"
                    className="btn btn-primary"
                    disabled={scheduling}
                  >
                    <Calendar size={15} />
                    {scheduling ? 'Scheduling...' : 'Schedule Meeting'}
                  </button>
                </div>
              </form>

              <div className="card">
                <div
                  className="row"
                  style={{
                    justifyContent: 'space-between',
                    marginBottom: 12,
                  }}
                >
                  <div className="row" style={{ gap: 8 }}>
                    <Calendar size={17} color="var(--primary)" />
                    <h3 style={{ margin: 0 }}>
                      Meetings ({meetings.length})
                    </h3>
                  </div>
                </div>

                {meetings.length === 0 ? (
                  <p
                    style={{
                      color: 'var(--text-muted)',
                      fontSize: 13.5,
                      marginTop: 0,
                    }}
                  >
                    No meetings scheduled for this lead yet.
                  </p>
                ) : (
                  <>
                    <div className="meeting-mini-list">
                      {paginatedMeetings.map((m) => {
                        const isOverdue =
                          new Date(m.scheduled_at).getTime() < nowTs;
                        return (
                          <div key={m.id} className="meeting-mini-item">
                            <div style={{ minWidth: 0, flex: 1 }}>
                              <div
                                className="row"
                                style={{ gap: 8, flexWrap: 'wrap' }}
                              >
                                <strong style={{ fontSize: 14 }}>
                                  {m.title}
                                </strong>
                                <span
                                  className={`badge ${isOverdue ? 'badge-red' : 'badge-blue'
                                    }`}
                                >
                                  {isOverdue ? 'Overdue' : 'Upcoming'}
                                </span>
                              </div>
                              <div
                                className="row"
                                style={{
                                  gap: 6,
                                  fontSize: 12.5,
                                  color: 'var(--text-muted)',
                                  marginTop: 4,
                                }}
                              >
                                <Clock size={12} />
                                <span>
                                  {new Date(m.scheduled_at).toLocaleString()}
                                </span>
                                <span>• {m.creator_name || 'Staff'}</span>
                              </div>
                              {m.notes && (
                                <div
                                  style={{
                                    fontSize: 13,
                                    marginTop: 6,
                                    color: 'var(--text)',
                                  }}
                                >
                                  {m.notes}
                                </div>
                              )}
                            </div>
                            <button
                              type="button"
                              className="btn btn-danger btn-sm"
                              onClick={() => handleDeleteMeeting(m.id)}
                              title="Delete meeting"
                            >
                              <Trash2 size={13} />
                            </button>
                          </div>
                        );
                      })}
                    </div>

                    <PaginationBar
                      totalItems={meetings.length}
                      page={meetingPage}
                      pageSize={meetingPageSize}
                      onPageChange={setMeetingPage}
                      onPageSizeChange={setMeetingPageSize}
                      sizeLabel="Meetings per page"
                    />
                  </>
                )}
              </div>
            </div>
          </div>
        </>
      )}

      {showProjectModal && (
        <div className="modal-backdrop" onClick={() => setShowProjectModal(false)}>
          <div className="modal-panel" onClick={(e) => e.stopPropagation()}>
            <h3 style={{ marginTop: 0 }}>
              {editingProject ? 'Edit Project' : 'Create New Project'}
            </h3>
            <form onSubmit={handleSaveProject}>
              <div className="field">
                <label>Project Title *</label>
                <input
                  className="input"
                  required
                  value={projectForm.title}
                  onChange={(e) => setProjectForm({ ...projectForm, title: e.target.value })}
                  placeholder="e.g. Website Redesign Phase 2"
                />
              </div>
              <div className="row" style={{ flexWrap: 'wrap' }}>
                <div className="field" style={{ flex: 1 }}>
                  <label>Status</label>
                  <select
                    className="select"
                    value={projectForm.status}
                    onChange={(e) => setProjectForm({ ...projectForm, status: e.target.value })}
                  >
                    <option value="active">Active</option>
                    <option value="upcoming">Upcoming</option>
                    <option value="on_hold">On Hold</option>
                    <option value="completed">Completed</option>
                    <option value="cancelled">Cancelled</option>
                  </select>
                </div>
                <div className="field" style={{ flex: 1 }}>
                  <label>Stage</label>
                  <select
                    className="select"
                    value={projectForm.stage}
                    onChange={(e) => setProjectForm({ ...projectForm, stage: e.target.value })}
                  >
                    {STAGES.map((s) => (
                      <option key={s} value={s}>{s}</option>
                    ))}
                  </select>
                </div>
                <div className="field" style={{ flex: 1 }}>
                  <label>Deal Value (₹)</label>
                  <input
                    className="input"
                    type="number"
                    value={projectForm.deal_value}
                    onChange={(e) => setProjectForm({ ...projectForm, deal_value: e.target.value })}
                  />
                </div>
              </div>
              <div className="field">
                <label>Summary</label>
                <textarea
                  className="textarea"
                  rows={2}
                  value={projectForm.summary}
                  onChange={(e) => setProjectForm({ ...projectForm, summary: e.target.value })}
                />
              </div>
              <div className="field">
                <label>Requirements (one per line)</label>
                <textarea
                  className="textarea"
                  rows={3}
                  value={projectForm.requirementsText}
                  onChange={(e) => setProjectForm({ ...projectForm, requirementsText: e.target.value })}
                />
              </div>
              <div className="row" style={{ flexWrap: 'wrap' }}>
                <div className="field" style={{ flex: 1 }}>
                  <label>Last Promise</label>
                  <input
                    className="input"
                    value={projectForm.last_promise}
                    onChange={(e) => setProjectForm({ ...projectForm, last_promise: e.target.value })}
                  />
                </div>
                <div className="field" style={{ flex: 1 }}>
                  <label>Next Action</label>
                  <input
                    className="input"
                    value={projectForm.next_action}
                    onChange={(e) => setProjectForm({ ...projectForm, next_action: e.target.value })}
                  />
                </div>
              </div>
              <div className="row" style={{ justifyContent: 'flex-end' }}>
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => setShowProjectModal(false)}
                >
                  Cancel
                </button>
                <button type="submit" className="btn btn-primary" disabled={projectSaving}>
                  {projectSaving ? 'Saving...' : 'Save Project'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {appendTarget && (
        <div className="modal-backdrop" onClick={() => setAppendTarget(null)}>
          <div className="modal-panel" onClick={(e) => e.stopPropagation()}>
            <h3 style={{ marginTop: 0 }}>Append to {appendTarget.title}</h3>
            <form onSubmit={handleAppendProject}>
              <div className="field">
                <label>Type</label>
                <select
                  className="select"
                  value={appendForm.type}
                  onChange={(e) => setAppendForm({ ...appendForm, type: e.target.value })}
                >
                  <option value="requirement">Requirement (new line per item)</option>
                  <option value="summary">Summary Note</option>
                  <option value="promise">Promise / Next Action</option>
                </select>
              </div>
              <div className="field">
                <label>Text *</label>
                <textarea
                  className="textarea"
                  rows={4}
                  required
                  value={appendForm.text}
                  onChange={(e) => setAppendForm({ ...appendForm, text: e.target.value })}
                  placeholder={
                    appendForm.type === 'requirement'
                      ? 'Add one or more requirements (each new line becomes a bullet)...'
                      : 'Enter detail to append...'
                  }
                />
              </div>
              <div className="row" style={{ justifyContent: 'flex-end' }}>
                <button type="button" className="btn btn-secondary" onClick={() => setAppendTarget(null)}>
                  Cancel
                </button>
                <button type="submit" className="btn btn-primary" disabled={appending}>
                  {appending ? 'Adding...' : 'Append'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {showArchiveModal && (
        <div className="modal-backdrop" onClick={() => setShowArchiveModal(false)}>
          <div className="modal-panel" onClick={(e) => e.stopPropagation()}>
            <h3 style={{ marginTop: 0 }}>Archive Current Project</h3>
            <p style={{ fontSize: 13.5, color: 'var(--text-muted)' }}>
              Moves the lead's current stage, deal value, summary, and requirements into Project History and resets the active slate for a new project.
            </p>
            <form onSubmit={handleArchiveProject}>
              <div className="field">
                <label>Completed Project Title (optional)</label>
                <input
                  className="input"
                  value={archiveForm.completed_title}
                  onChange={(e) => setArchiveForm({ ...archiveForm, completed_title: e.target.value })}
                  placeholder={lead?.current_project_title || 'e.g. Phase 1 Delivery'}
                />
              </div>
              <div className="field">
                <label>Next Project Title (optional)</label>
                <input
                  className="input"
                  value={archiveForm.next_project_title}
                  onChange={(e) => setArchiveForm({ ...archiveForm, next_project_title: e.target.value })}
                  placeholder="e.g. Annual Maintenance"
                />
              </div>
              <div className="row" style={{ justifyContent: 'flex-end' }}>
                <button type="button" className="btn btn-secondary" onClick={() => setShowArchiveModal(false)}>
                  Cancel
                </button>
                <button type="submit" className="btn btn-primary" disabled={archiving}>
                  {archiving ? 'Archiving...' : 'Archive & Reset'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {showWaModal && (
        <div className="modal-backdrop" onClick={() => setShowWaModal(false)}>
          <div className="modal-panel" onClick={(e) => e.stopPropagation()}>
            <div className="row" style={{ gap: 10, marginBottom: 12 }}>
              <div className="brand-icon-badge" style={{ width: 34, height: 34 }}>
                <MessageSquare size={17} />
              </div>
              <div>
                <h3 style={{ margin: 0 }}>WhatsApp Connect & Send</h3>
                <div style={{ fontSize: 12.5, color: 'var(--text-muted)' }}>
                  {lead?.name || 'Lead'} • {lead?.phone}
                </div>
              </div>
            </div>

            <div className="pills" style={{ marginBottom: 12 }}>
              {[
                {
                  label: 'Follow-up',
                  text: `Hello ${lead?.name || ''}, following up on our recent call regarding your project. Let us know a good time to connect. - FireVy Co.`,
                },
                {
                  label: 'Quotation',
                  text: `Hello ${lead?.name || ''}, we have prepared the quotation for your project. Please let us know if you would like to review it together. - FireVy Co.`,
                },
                {
                  label: 'Meeting Reminder',
                  text: `Hello ${lead?.name || ''}, just a quick reminder about our scheduled call/meeting. Looking forward to speaking with you! - FireVy Co.`,
                },
              ].map((tpl) => (
                <button
                  key={tpl.label}
                  type="button"
                  className="pill"
                  onClick={() => setWaMessage(tpl.text.replace(/\s+/g, ' ').trim())}
                >
                  {tpl.label}
                </button>
              ))}
            </div>

            <form onSubmit={handleSendWhatsApp}>
              <div className="field">
                <label>Message *</label>
                <textarea
                  className="textarea"
                  rows={4}
                  required
                  value={waMessage}
                  onChange={(e) => setWaMessage(e.target.value)}
                  placeholder="Type your WhatsApp message..."
                />
              </div>
              <div className="row" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
                <a
                  className="btn btn-secondary"
                  href={`https://wa.me/${(() => {
                    const d = String(lead?.phone || '').replace(/\D/g, '');
                    return d.length === 10 ? `91${d}` : d;
                  })()}?text=${encodeURIComponent(waMessage)}`}
                  target="_blank"
                  rel="noreferrer"
                >
                  <MessageSquare size={14} />
                  Connect on WhatsApp
                </a>
                <div className="row" style={{ gap: 8 }}>
                  <button type="button" className="btn btn-secondary" onClick={() => setShowWaModal(false)}>
                    Cancel
                  </button>
                  <button type="submit" className="btn btn-primary" disabled={waSending}>
                    {waSending ? 'Sending...' : 'Send via Cloud API'}
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}

      <ConfirmDeleteModal
        open={showDeleteConfirm}
        title="Are you sure you want to delete?"
        message={`This will permanently delete "${lead?.name || lead?.phone || lead?.lead_code || 'this lead'
          }" along with its call logs and meetings.`}
        confirmLabel="OK"
        cancelLabel="Cancel"
        loading={deleting}
        onConfirm={confirmDeleteLead}
        onCancel={() => setShowDeleteConfirm(false)}
      />

      {showProjectModal && (
        <div className="modal-backdrop" onClick={() => setShowProjectModal(false)}>
          <div className="modal-panel" onClick={(e) => e.stopPropagation()}>
            <h3 style={{ marginTop: 0 }}>
              {editingProject ? 'Edit Project' : 'Create New Project'}
            </h3>
            <form onSubmit={handleSaveProject}>
              <div className="field">
                <label>Project Title *</label>
                <input
                  className="input"
                  required
                  value={projectForm.title}
                  onChange={(e) => setProjectForm({ ...projectForm, title: e.target.value })}
                  placeholder="e.g. Website Redesign Phase 2"
                />
              </div>
              <div className="row" style={{ flexWrap: 'wrap' }}>
                <div className="field" style={{ flex: 1 }}>
                  <label>Status</label>
                  <select
                    className="select"
                    value={projectForm.status}
                    onChange={(e) => setProjectForm({ ...projectForm, status: e.target.value })}
                  >
                    <option value="active">Active</option>
                    <option value="upcoming">Upcoming</option>
                    <option value="on_hold">On Hold</option>
                    <option value="completed">Completed</option>
                    <option value="cancelled">Cancelled</option>
                  </select>
                </div>
                <div className="field" style={{ flex: 1 }}>
                  <label>Stage</label>
                  <select
                    className="select"
                    value={projectForm.stage}
                    onChange={(e) => setProjectForm({ ...projectForm, stage: e.target.value })}
                  >
                    {STAGES.map((s) => (
                      <option key={s} value={s}>{s}</option>
                    ))}
                  </select>
                </div>
                <div className="field" style={{ flex: 1 }}>
                  <label>Deal Value (₹)</label>
                  <input
                    className="input"
                    type="number"
                    value={projectForm.deal_value}
                    onChange={(e) => setProjectForm({ ...projectForm, deal_value: e.target.value })}
                  />
                </div>
              </div>
              <div className="field">
                <label>Summary</label>
                <textarea
                  className="textarea"
                  rows={2}
                  value={projectForm.summary}
                  onChange={(e) => setProjectForm({ ...projectForm, summary: e.target.value })}
                />
              </div>
              <div className="field">
                <label>Requirements (one per line)</label>
                <textarea
                  className="textarea"
                  rows={3}
                  value={projectForm.requirementsText}
                  onChange={(e) => setProjectForm({ ...projectForm, requirementsText: e.target.value })}
                />
              </div>
              <div className="row" style={{ flexWrap: 'wrap' }}>
                <div className="field" style={{ flex: 1 }}>
                  <label>Last Promise</label>
                  <input
                    className="input"
                    value={projectForm.last_promise}
                    onChange={(e) => setProjectForm({ ...projectForm, last_promise: e.target.value })}
                  />
                </div>
                <div className="field" style={{ flex: 1 }}>
                  <label>Next Action</label>
                  <input
                    className="input"
                    value={projectForm.next_action}
                    onChange={(e) => setProjectForm({ ...projectForm, next_action: e.target.value })}
                  />
                </div>
              </div>
              <div className="row" style={{ justifyContent: 'flex-end' }}>
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => setShowProjectModal(false)}
                >
                  Cancel
                </button>
                <button type="submit" className="btn btn-primary" disabled={projectSaving}>
                  {projectSaving ? 'Saving...' : 'Save Project'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {appendTarget && (
        <div className="modal-backdrop" onClick={() => setAppendTarget(null)}>
          <div className="modal-panel" onClick={(e) => e.stopPropagation()}>
            <h3 style={{ marginTop: 0 }}>Append to {appendTarget.title}</h3>
            <form onSubmit={handleAppendProject}>
              <div className="field">
                <label>Type</label>
                <select
                  className="select"
                  value={appendForm.type}
                  onChange={(e) => setAppendForm({ ...appendForm, type: e.target.value })}
                >
                  <option value="requirement">Requirement (new line per item)</option>
                  <option value="summary">Summary Note</option>
                  <option value="promise">Promise / Next Action</option>
                </select>
              </div>
              <div className="field">
                <label>Text *</label>
                <textarea
                  className="textarea"
                  rows={4}
                  required
                  value={appendForm.text}
                  onChange={(e) => setAppendForm({ ...appendForm, text: e.target.value })}
                  placeholder={
                    appendForm.type === 'requirement'
                      ? 'Add one or more requirements (each new line becomes a bullet)...'
                      : 'Enter detail to append...'
                  }
                />
              </div>
              <div className="row" style={{ justifyContent: 'flex-end' }}>
                <button type="button" className="btn btn-secondary" onClick={() => setAppendTarget(null)}>
                  Cancel
                </button>
                <button type="submit" className="btn btn-primary" disabled={appending}>
                  {appending ? 'Adding...' : 'Append'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {showArchiveModal && (
        <div className="modal-backdrop" onClick={() => setShowArchiveModal(false)}>
          <div className="modal-panel" onClick={(e) => e.stopPropagation()}>
            <h3 style={{ marginTop: 0 }}>Archive Current Project</h3>
            <p style={{ fontSize: 13.5, color: 'var(--text-muted)' }}>
              Moves the lead's current stage, deal value, summary, and requirements into Project History and resets the active slate for a new project.
            </p>
            <form onSubmit={handleArchiveProject}>
              <div className="field">
                <label>Completed Project Title (optional)</label>
                <input
                  className="input"
                  value={archiveForm.completed_title}
                  onChange={(e) => setArchiveForm({ ...archiveForm, completed_title: e.target.value })}
                  placeholder={lead?.current_project_title || 'e.g. Phase 1 Delivery'}
                />
              </div>
              <div className="field">
                <label>Next Project Title (optional)</label>
                <input
                  className="input"
                  value={archiveForm.next_project_title}
                  onChange={(e) => setArchiveForm({ ...archiveForm, next_project_title: e.target.value })}
                  placeholder="e.g. Annual Maintenance"
                />
              </div>
              <div className="row" style={{ justifyContent: 'flex-end' }}>
                <button type="button" className="btn btn-secondary" onClick={() => setShowArchiveModal(false)}>
                  Cancel
                </button>
                <button type="submit" className="btn btn-primary" disabled={archiving}>
                  {archiving ? 'Archiving...' : 'Archive & Reset'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {showWaModal && (
        <div className="modal-backdrop" onClick={() => setShowWaModal(false)}>
          <div className="modal-panel" onClick={(e) => e.stopPropagation()}>
            <div className="row" style={{ gap: 10, marginBottom: 12 }}>
              <div className="brand-icon-badge" style={{ width: 34, height: 34 }}>
                <MessageSquare size={17} />
              </div>
              <div>
                <h3 style={{ margin: 0 }}>WhatsApp Connect & Send</h3>
                <div style={{ fontSize: 12.5, color: 'var(--text-muted)' }}>
                  {lead?.name || 'Lead'} • {lead?.phone}
                </div>
              </div>
            </div>

            <div className="pills" style={{ marginBottom: 12 }}>
              {[
                {
                  label: 'Follow-up',
                  text: `Hello ${lead?.name || ''}, following up on our recent call regarding your project. Let us know a good time to connect. - FireVy Co.`,
                },
                {
                  label: 'Quotation',
                  text: `Hello ${lead?.name || ''}, we have prepared the quotation for your project. Please let us know if you would like to review it together. - FireVy Co.`,
                },
                {
                  label: 'Meeting Reminder',
                  text: `Hello ${lead?.name || ''}, just a quick reminder about our scheduled call/meeting. Looking forward to speaking with you! - FireVy Co.`,
                },
              ].map((tpl) => (
                <button
                  key={tpl.label}
                  type="button"
                  className="pill"
                  onClick={() => setWaMessage(tpl.text.replace(/\s+/g, ' ').trim())}
                >
                  {tpl.label}
                </button>
              ))}
            </div>

            <form onSubmit={handleSendWhatsApp}>
              <div className="field">
                <label>Message *</label>
                <textarea
                  className="textarea"
                  rows={4}
                  required
                  value={waMessage}
                  onChange={(e) => setWaMessage(e.target.value)}
                  placeholder="Type your WhatsApp message..."
                />
              </div>
              <div className="row" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>

                <div className="row" style={{ gap: 8 }}>
                  <button type="button" className="btn btn-secondary" onClick={() => setShowWaModal(false)}>
                    Cancel
                  </button>
                  <button type="submit" className="btn btn-primary" disabled={waSending}>
                    {waSending ? 'Sending...' : ' Connect on WhatsApp'}
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}

      <ConfirmDeleteModal
        open={Boolean(deleteMeetingTarget)}
        title="Are you sure you want to delete?"
        message={`This will permanently delete the meeting "${deleteMeetingTarget?.title || 'Untitled meeting'
          }".`}
        confirmLabel="OK"
        cancelLabel="Cancel"
        loading={deleting}
        onConfirm={confirmDeleteMeeting}
        onCancel={() => setDeleteMeetingTarget(null)}
      />
    </div>
  );
}
