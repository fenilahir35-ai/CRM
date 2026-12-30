import { useEffect, useState } from 'react';
import { Calendar, Save, Trash2, X } from 'lucide-react';
import { api, getStoredUser } from '../api';
import ConfirmDeleteModal from './ConfirmDeleteModal';
import { STAGES } from './LeadsView';
import { useToast } from './ToastContext';

export default function LeadDetailDrawer({ leadId, onClose, onUpdated }) {
  const { addToast } = useToast();
  const currentUser = getStoredUser();
  const isManager = ['Admin', 'Operations'].includes(currentUser?.role);

  const [detail, setDetail] = useState(null);
  const [form, setForm] = useState(null);
  const [users, setUsers] = useState([]);
  const [meeting, setMeeting] = useState({ title: '', scheduled_at: '', notes: '' });
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  async function loadDetail() {
    setLoading(true);
    setError('');
    try {
      const data = await api.getLeadDetail(leadId);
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
  }, [leadId]);

  useEffect(() => {
    if (isManager) {
      api
        .getUsers()
        .then((data) => setUsers(data.users || []))
        .catch(() => {});
    }
  }, [isManager]);

  async function handleSaveLead(e) {
    e.preventDefault();
    setSaving(true);
    setError('');
    setNotice('');
    try {
      await api.updateLead(leadId, {
        ...form,
        deal_value: Number(form.deal_value) || 0,
        sentiment: form.sentiment || null,
        urgency: form.urgency || null,
        ...(isManager ? { owner_id: form.owner_id || null } : {}),
      });
      setNotice('Lead updated.');
      addToast('Lead updated', 'success');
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
    setError('');
    setNotice('');
    try {
      await api.createMeeting(leadId, meeting);
      setMeeting({ title: '', scheduled_at: '', notes: '' });
      setNotice('Meeting scheduled.');
      addToast('Meeting scheduled', 'success');
      await loadDetail();
    } catch (err) {
      setError(err.message);
      addToast(err.message, 'error');
    }
  }

  function handleDeleteLead() {
    if (!detail?.lead) return;
    setShowDeleteConfirm(true);
  }

  async function confirmDeleteLead() {
    if (!detail?.lead) return;
    setDeleting(true);
    try {
      await api.deleteLead(leadId);
      addToast('Lead deleted', 'success');
      setShowDeleteConfirm(false);
      onUpdated?.();
      onClose?.();
    } catch (err) {
      setError(err.message);
      addToast(err.message, 'error');
    } finally {
      setDeleting(false);
    }
  }

  return (
    <div className="drawer-backdrop" onClick={onClose}>
      <div className="drawer-panel" onClick={(e) => e.stopPropagation()}>
        <div className="row" style={{ justifyContent: 'space-between', marginBottom: 16 }}>
          <div>
            <h2 style={{ margin: 0 }}>
              {detail?.lead?.name || 'Lead Details'}
            </h2>
            <span style={{ color: 'var(--text-muted)', fontSize: 13 }}>
              {detail?.lead?.lead_code} • {detail?.lead?.phone}
            </span>
          </div>
          <div className="row" style={{ gap: 8 }}>
            {detail?.lead && (
              <button
                type="button"
                className="btn btn-danger btn-sm"
                onClick={handleDeleteLead}
                title="Delete lead"
              >
                <Trash2 size={14} />
                Delete
              </button>
            )}
            <button className="btn btn-secondary btn-sm" onClick={onClose}>
              <X size={16} />
            </button>
          </div>
        </div>

        {loading && !detail && (
          <div>
            {[1, 2].map((n) => (
              <div className="card" key={n} style={{ marginBottom: 16 }}>
                <span className="skeleton skeleton-line" style={{ width: '45%', marginBottom: 14 }} />
                <span className="skeleton skeleton-line" style={{ marginBottom: 10 }} />
                <span className="skeleton skeleton-line" style={{ width: '80%' }} />
              </div>
            ))}
          </div>
        )}
        {error && <div className="alert alert-error">{error}</div>}
        {notice && <div className="alert alert-success">{notice}</div>}

        {detail?.collision_warning && (
          <div className="alert alert-warning">
            {detail.collision_warning}
          </div>
        )}

        {detail && form && (
          <>
            <form onSubmit={handleSaveLead} className="card" style={{ marginBottom: 16 }}>
              <h3 style={{ marginTop: 0 }}>Lead Info & Stage</h3>
              <div className="row">
                <div className="field" style={{ flex: 1 }}>
                  <label>Name</label>
                  <input
                    className="input"
                    value={form.name}
                    onChange={(e) => setForm({ ...form, name: e.target.value })}
                  />
                </div>
                <div className="field" style={{ flex: 1 }}>
                  <label>Stage</label>
                  <select
                    className="select"
                    value={form.stage}
                    onChange={(e) => setForm({ ...form, stage: e.target.value })}
                  >
                    {STAGES.map((s) => (
                      <option key={s} value={s}>
                        {s}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="row">
                <div className="field" style={{ flex: 1 }}>
                  <label>Deal Value (₹)</label>
                  <input
                    className="input"
                    type="number"
                    value={form.deal_value}
                    onChange={(e) => setForm({ ...form, deal_value: e.target.value })}
                  />
                </div>
                <div className="field" style={{ flex: 1 }}>
                  <label>Sentiment</label>
                  <select
                    className="select"
                    value={form.sentiment}
                    onChange={(e) => setForm({ ...form, sentiment: e.target.value })}
                  >
                    <option value="">—</option>
                    <option value="Hot">Hot</option>
                    <option value="Warm">Warm</option>
                    <option value="Cold">Cold</option>
                    <option value="Frustrated">Frustrated</option>
                  </select>
                </div>
                <div className="field" style={{ flex: 1 }}>
                  <label>Urgency</label>
                  <select
                    className="select"
                    value={form.urgency}
                    onChange={(e) => setForm({ ...form, urgency: e.target.value })}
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
                    onChange={(e) => setForm({ ...form, owner_id: e.target.value })}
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
                  onChange={(e) => setForm({ ...form, next_action: e.target.value })}
                />
              </div>

              <div className="row" style={{ justifyContent: 'space-between' }}>
                <label className="row" style={{ fontSize: 13, cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={form.is_personal_or_spam}
                    onChange={(e) =>
                      setForm({ ...form, is_personal_or_spam: e.target.checked })
                    }
                  />
                  Mark as Personal / Spam
                </label>

                <button type="submit" className="btn btn-primary" disabled={saving}>
                  <Save size={15} />
                  {saving ? 'Saving...' : 'Save Changes'}
                </button>
              </div>
            </form>

            {(detail.lead.last_summary || detail.lead.last_promise) && (
              <div className="card" style={{ marginBottom: 16 }}>
                <h3 style={{ marginTop: 0 }}>AI Insights</h3>
                {detail.lead.last_summary && (
                  <p>
                    <strong>Summary:</strong> {detail.lead.last_summary}
                  </p>
                )}
                {detail.lead.last_promise && (
                  <p>
                    <strong>Last Promise:</strong> {detail.lead.last_promise}
                  </p>
                )}
                {Array.isArray(detail.lead.requirements) &&
                  detail.lead.requirements.length > 0 && (
                    <p>
                      <strong>Requirements:</strong>{' '}
                      {detail.lead.requirements.join(', ')}
                    </p>
                  )}
                {Array.isArray(detail.lead.pain_points) &&
                  detail.lead.pain_points.length > 0 && (
                    <p>
                      <strong>Pain Points:</strong>{' '}
                      {detail.lead.pain_points.join(', ')}
                    </p>
                  )}
              </div>
            )}

            <div className="card" style={{ marginBottom: 16 }}>
              <h3 style={{ marginTop: 0 }}>Meetings ({detail.meetings?.length || 0})</h3>
              {(detail.meetings || []).map((m) => (
                <div
                  key={m.id}
                  style={{
                    padding: '8px 0',
                    borderBottom: '1px solid var(--border)',
                  }}
                >
                  <strong>{m.title}</strong>
                  <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                    {new Date(m.scheduled_at).toLocaleString()} • {m.creator_name || 'Staff'}
                  </div>
                  {m.notes && <div style={{ fontSize: 13 }}>{m.notes}</div>}
                </div>
              ))}

              <form onSubmit={handleAddMeeting} style={{ marginTop: 12 }}>
                <div className="row">
                  <input
                    className="input"
                    required
                    placeholder="Meeting title"
                    value={meeting.title}
                    onChange={(e) => setMeeting({ ...meeting, title: e.target.value })}
                  />
                  <input
                    className="input"
                    required
                    type="datetime-local"
                    value={meeting.scheduled_at}
                    onChange={(e) =>
                      setMeeting({ ...meeting, scheduled_at: e.target.value })
                    }
                  />
                </div>
                <div className="row" style={{ marginTop: 8 }}>
                  <input
                    className="input"
                    placeholder="Notes (optional)"
                    value={meeting.notes}
                    onChange={(e) => setMeeting({ ...meeting, notes: e.target.value })}
                  />
                  <button type="submit" className="btn btn-secondary">
                    <Calendar size={15} />
                    Schedule
                  </button>
                </div>
              </form>
            </div>

            <div className="card">
              <h3 style={{ marginTop: 0 }}>Call Logs ({detail.call_logs?.length || 0})</h3>
              {(detail.call_logs || []).length === 0 && (
                <p style={{ color: 'var(--text-muted)' }}>No call logs yet.</p>
              )}
              {(detail.call_logs || []).map((log) => (
                <div
                  key={log.id}
                  style={{
                    padding: '12px 0',
                    borderBottom: '1px solid var(--border)',
                  }}
                >
                  <div className="row" style={{ justifyContent: 'space-between' }}>
                    <div className="row">
                      <span className="badge badge-blue">{log.source}</span>
                      <span className="badge">{log.direction}</span>
                      <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                        {log.duration_seconds || 0}s
                      </span>
                    </div>
                    <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                      {new Date(log.created_at).toLocaleString()}
                    </span>
                  </div>
                  {log.playback_url && (
                    <audio
                      controls
                      src={log.playback_url}
                      style={{ width: '100%', marginTop: 8 }}
                    />
                  )}
                  {log.transcript && (
                    <pre
                      style={{
                        whiteSpace: 'pre-wrap',
                        background: 'var(--surface-muted)',
                        padding: 10,
                        borderRadius: 8,
                        fontSize: 12,
                        marginTop: 8,
                      }}
                    >
                      {log.transcript}
                    </pre>
                  )}
                </div>
              ))}
            </div>
          </>
        )}
      </div>

      <ConfirmDeleteModal
        open={showDeleteConfirm}
        title="Are you sure you want to delete?"
        message={`This will permanently delete "${
          detail?.lead?.name ||
          detail?.lead?.phone ||
          detail?.lead?.lead_code ||
          'this lead'
        }" along with its call logs and meetings.`}
        confirmLabel="OK"
        cancelLabel="Cancel"
        loading={deleting}
        onConfirm={confirmDeleteLead}
        onCancel={() => setShowDeleteConfirm(false)}
      />
    </div>
  );
}
