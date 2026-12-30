import { useEffect, useMemo, useState } from 'react';
import {
  Calendar,
  Clock,
  Download,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  Upload,
} from 'lucide-react';
import { api } from '../api';
import ConfirmDeleteModal from './ConfirmDeleteModal';
import CsvImportModal from './CsvImportModal';
import PaginationBar from './PaginationBar';
import { useToast } from './ToastContext';
import { downloadCsv } from '../utils/csv';

export default function MeetingsView({ onOpenLead }) {
  const { addToast } = useToast();
  const [meetings, setMeetings] = useState([]);
  const [leads, setLeads] = useState([]);
  const [filter, setFilter] = useState('all');
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [showCreate, setShowCreate] = useState(false);
  const [showImport, setShowImport] = useState(false);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [creating, setCreating] = useState(false);
  const [editingMeeting, setEditingMeeting] = useState(null);
  const [editSaving, setEditSaving] = useState(false);
  const [editForm, setEditForm] = useState({ title: '', scheduled_at: '', notes: '' });
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deleting, setDeleting] = useState(false);
  const [form, setForm] = useState({
    leadId: '',
    title: '',
    scheduled_at: '',
    notes: '',
  });

  async function loadMeetings() {
    setLoading(true);
    setError('');
    try {
      const data = await api.getMeetings();
      setMeetings(data.meetings || []);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  async function openCreateModal() {
    setShowCreate(true);
    if (leads.length === 0) {
      try {
        const data = await api.getLeads();
        const list = data.leads || [];
        setLeads(list);
        if (list.length > 0 && !form.leadId) {
          setForm((prev) => ({ ...prev, leadId: list[0].id }));
        }
      } catch (err) {
        setError(err.message);
      }
    }
  }

  useEffect(() => {
    loadMeetings();
  }, []);

  async function handleCreateMeeting(e) {
    e.preventDefault();
    if (!form.leadId) {
      setError('Please select a lead.');
      return;
    }
    setCreating(true);
    setError('');
    try {
      await api.createMeeting(form.leadId, {
        title: form.title,
        scheduled_at: form.scheduled_at,
        notes: form.notes,
      });
      setShowCreate(false);
      setForm({
        leadId: leads[0]?.id || '',
        title: '',
        scheduled_at: '',
        notes: '',
      });
      addToast('Meeting scheduled', 'success');
      await loadMeetings();
    } catch (err) {
      setError(err.message);
      addToast(err.message, 'error');
    } finally {
      setCreating(false);
    }
  }

  function openEditMeeting(e, meeting) {
    e.stopPropagation();
    const dt = new Date(meeting.scheduled_at);
    const localIso = !Number.isNaN(dt.getTime())
      ? new Date(dt.getTime() - dt.getTimezoneOffset() * 60000).toISOString().slice(0, 16)
      : '';
    setEditingMeeting(meeting);
    setEditForm({
      title: meeting.title || '',
      scheduled_at: localIso,
      notes: meeting.notes || '',
    });
  }

  async function handleUpdateMeeting(e) {
    e.preventDefault();
    if (!editingMeeting) return;
    setEditSaving(true);
    setError('');
    try {
      await api.updateMeeting(editingMeeting.id, {
        title: editForm.title,
        scheduled_at: new Date(editForm.scheduled_at).toISOString(),
        notes: editForm.notes,
      });
      setEditingMeeting(null);
      addToast('Meeting updated', 'success');
      await loadMeetings();
    } catch (err) {
      setError(err.message);
      addToast(err.message, 'error');
    } finally {
      setEditSaving(false);
    }
  }

  function handleDeleteMeeting(e, meeting) {
    e.stopPropagation();
    setDeleteTarget(meeting);
  }

  async function confirmDeleteMeeting() {
    if (!deleteTarget) return;
    setDeleting(true);
    setError('');
    try {
      await api.deleteMeeting(deleteTarget.id);
      setMeetings((prev) => prev.filter((m) => m.id !== deleteTarget.id));
      addToast('Meeting deleted', 'success');
      setDeleteTarget(null);
    } catch (err) {
      setError(err.message);
      addToast(err.message, 'error');
    } finally {
      setDeleting(false);
    }
  }

  function handleExportCsv() {
    if (filteredMeetings.length === 0) {
      addToast('No meetings to export', 'info');
      return;
    }
    const headers = [
      'Title',
      'Lead Name',
      'Lead Code',
      'Lead Phone',
      'Scheduled For',
      'Status',
      'Scheduled By',
      'Notes',
    ];
    const nowTs = Date.now();
    const rows = filteredMeetings.map((m) => [
      m.title || '',
      m.lead_name || '',
      m.lead_code || '',
      m.lead_phone || '',
      new Date(m.scheduled_at).toLocaleString(),
      new Date(m.scheduled_at).getTime() < nowTs ? 'Overdue' : 'Upcoming',
      m.creator_name || 'Staff',
      m.notes || '',
    ]);
    const today = new Date().toISOString().slice(0, 10);
    downloadCsv(`meetings-${today}.csv`, headers, rows);
    addToast(`Exported ${filteredMeetings.length} meetings to CSV`, 'success');
  }

  const now = Date.now();

  const stats = useMemo(() => {
    let upcoming = 0;
    let overdue = 0;
    for (const m of meetings) {
      if (new Date(m.scheduled_at).getTime() < now) {
        overdue += 1;
      } else {
        upcoming += 1;
      }
    }
    return { total: meetings.length, upcoming, overdue };
  }, [meetings, now]);

  const filteredMeetings = useMemo(() => {
    const q = search.trim().toLowerCase();
    return meetings.filter((m) => {
      const isOverdue = new Date(m.scheduled_at).getTime() < now;
      if (filter === 'upcoming' && isOverdue) return false;
      if (filter === 'overdue' && !isOverdue) return false;
      if (!q) return true;
      return (
        (m.title || '').toLowerCase().includes(q) ||
        (m.lead_name || '').toLowerCase().includes(q) ||
        (m.lead_phone || '').toLowerCase().includes(q) ||
        (m.lead_code || '').toLowerCase().includes(q) ||
        (m.notes || '').toLowerCase().includes(q)
      );
    });
  }, [meetings, filter, search, now]);

  useEffect(() => {
    setPage(1);
  }, [filter, search, pageSize]);

  const totalPages = Math.max(1, Math.ceil(filteredMeetings.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const paginatedMeetings = filteredMeetings.slice(
    (safePage - 1) * pageSize,
    safePage * pageSize
  );

  return (
    <div>
      <div className="page-header">
        <div>
          <h1>Meetings & Follow-ups</h1>
          <p>Track scheduled client calls, demos, and overdue follow-ups</p>
        </div>
        <div className="row" style={{ flexWrap: 'wrap' }}>
          <button className="btn btn-secondary" onClick={() => setShowImport(true)}>
            <Upload size={16} />
            Import CSV
          </button>
          <button className="btn btn-secondary" onClick={handleExportCsv}>
            <Download size={16} />
            Export CSV
          </button>
          <button className="btn btn-secondary" onClick={loadMeetings} disabled={loading}>
            <RefreshCw size={16} className={loading ? 'spin' : ''} />
            Refresh
          </button>
          <button className="btn btn-primary" onClick={openCreateModal}>
            <Plus size={16} />
            Schedule Meeting
          </button>
        </div>
      </div>

      <div className="kpi-grid">
        <div className="kpi-card">
          <div className="kpi-label">Total Meetings</div>
          <div className="kpi-value">{stats.total}</div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">Upcoming</div>
          <div className="kpi-value" style={{ color: 'var(--primary)' }}>
            {stats.upcoming}
          </div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">Overdue</div>
          <div className="kpi-value" style={{ color: 'var(--danger)' }}>
            {stats.overdue}
          </div>
        </div>
      </div>

      <div className="card">
        <div className="row" style={{ flexWrap: 'wrap', marginBottom: 14 }}>
          <div className="row" style={{ flex: 1, minWidth: 240, position: 'relative' }}>
            <Search
              size={16}
              style={{
                position: 'absolute',
                left: 12,
                color: 'var(--text-muted)',
                pointerEvents: 'none',
              }}
            />
            <input
              className="input"
              style={{ paddingLeft: 36 }}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search meetings by title, lead, phone, or notes..."
            />
          </div>

          <div className="pills" style={{ marginBottom: 0 }}>
            {[
              { id: 'all', label: `All (${stats.total})` },
              { id: 'upcoming', label: `Upcoming (${stats.upcoming})` },
              { id: 'overdue', label: `Overdue (${stats.overdue})` },
            ].map((item) => (
              <button
                key={item.id}
                type="button"
                className={`pill ${filter === item.id ? 'active' : ''}`}
                onClick={() => setFilter(item.id)}
              >
                {item.label}
              </button>
            ))}
          </div>
        </div>

        {error && <div className="alert alert-error">{error}</div>}

        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Meeting</th>
                <th>Lead</th>
                <th>Scheduled For</th>
                <th>Status</th>
                <th>Scheduled By</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {paginatedMeetings.map((m) => {
                const isOverdue = new Date(m.scheduled_at).getTime() < now;
                return (
                  <tr
                    key={m.id}
                    className={m.lead_id ? 'clickable' : ''}
                    onClick={() => m.lead_id && onOpenLead?.(m.lead_id)}
                  >
                    <td>
                      <div style={{ fontWeight: 600 }}>{m.title}</div>
                      {m.notes && (
                        <div
                          style={{
                            fontSize: 12,
                            color: 'var(--text-muted)',
                            maxWidth: 280,
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                          }}
                        >
                          {m.notes}
                        </div>
                      )}
                    </td>
                    <td>
                      <div style={{ fontWeight: 600 }}>
                        {m.lead_name || 'Unknown Lead'}
                      </div>
                      <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                        {m.lead_code ? `${m.lead_code} • ` : ''}
                        {m.lead_phone || '—'}
                      </div>
                    </td>
                    <td>
                      <div className="row" style={{ gap: 6 }}>
                        <Clock size={14} color="var(--text-muted)" />
                        <span>{new Date(m.scheduled_at).toLocaleString()}</span>
                      </div>
                    </td>
                    <td>
                      <span
                        className={`badge ${
                          isOverdue ? 'badge-red' : 'badge-blue'
                        }`}
                      >
                        {isOverdue ? 'Overdue' : 'Upcoming'}
                      </span>
                    </td>
                    <td>{m.creator_name || 'Staff'}</td>
                    <td onClick={(e) => e.stopPropagation()}>
                      <div className="row" style={{ gap: 6 }}>
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          onClick={(e) => openEditMeeting(e, m)}
                          title="Edit meeting"
                        >
                          <Pencil size={14} />
                        </button>
                        <button
                          type="button"
                          className="btn btn-danger btn-sm"
                          onClick={(e) => handleDeleteMeeting(e, m)}
                          title="Delete meeting"
                        >
                          <Trash2 size={14} />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
              {loading && meetings.length === 0 &&
                [1, 2, 3, 4].map((n) => (
                  <tr key={`skel-${n}`}>
                    <td colSpan={6}>
                      <span className="skeleton skeleton-line" />
                    </td>
                  </tr>
                ))}
              {!loading && filteredMeetings.length === 0 && (
                <tr>
                  <td colSpan={6} style={{ color: 'var(--text-muted)' }}>
                    No meetings found for the selected filter.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        <PaginationBar
          totalItems={filteredMeetings.length}
          page={page}
          pageSize={pageSize}
          onPageChange={setPage}
          onPageSizeChange={setPageSize}
          pageSizeOptions={[10, 20, 50]}
          sizeLabel="Meetings per page"
        />
      </div>

      {showImport && (
        <CsvImportModal
          title="Import Meetings from CSV"
          subtitle="Matches leads by Lead Code, Phone, or Name and schedules meetings."
          sampleFilename="meetings-sample.csv"
          sampleHeaders={[
            'Title',
            'Lead Phone',
            'Lead Code',
            'Lead Name',
            'Scheduled For',
            'Notes',
          ]}
          sampleRows={[
            [
              'Product Demo',
              '+919876543210',
              '',
              'Rahul Sharma',
              '2026-12-30T15:00',
              'Walkthrough of enterprise plan',
            ],
          ]}
          previewColumns={[
            { key: 'title', label: 'Meeting Title' },
            { key: 'lead', label: 'Matched Lead' },
            { key: 'scheduled', label: 'Scheduled For' },
          ]}
          prepareRows={async (records) => {
            let leadList = leads;
            if (leadList.length === 0) {
              const data = await api.getLeads({ includeHidden: true });
              leadList = data.leads || [];
              setLeads(leadList);
            }

            const digitsOnly = (val) => String(val || '').replace(/\D/g, '');

            return records.map((r, idx) => {
              const title = (r.title || r.meeting_title || r.subject || '').trim();
              const rawDate = (
                r.scheduled_for ||
                r.scheduled_at ||
                r.date ||
                r.datetime ||
                ''
              ).trim();
              const notes = (r.notes || r.description || '').trim();
              const rawLeadId = (r.lead_id || '').trim();
              const rawCode = (r.lead_code || r.code || '').trim().toLowerCase();
              const rawPhone = digitsOnly(r.lead_phone || r.phone || r.mobile);
              const rawName = (r.lead_name || r.name || '').trim().toLowerCase();

              let matchedLead = null;
              if (rawLeadId) {
                matchedLead = leadList.find((l) => String(l.id) === rawLeadId);
              }
              if (!matchedLead && rawCode) {
                matchedLead = leadList.find(
                  (l) => (l.lead_code || '').toLowerCase() === rawCode
                );
              }
              if (!matchedLead && rawPhone) {
                matchedLead = leadList.find((l) => {
                  const lDigits = digitsOnly(l.phone);
                  if (!lDigits) return false;
                  return (
                    lDigits === rawPhone ||
                    (rawPhone.length >= 10 &&
                      lDigits.slice(-10) === rawPhone.slice(-10))
                  );
                });
              }
              if (!matchedLead && rawName) {
                matchedLead = leadList.find(
                  (l) => (l.name || '').trim().toLowerCase() === rawName
                );
              }

              const parsedDate = rawDate ? new Date(rawDate) : null;
              const dateValid = parsedDate && !Number.isNaN(parsedDate.getTime());

              let err = '';
              if (!title) err = 'Missing title';
              else if (!dateValid) err = 'Invalid date';
              else if (!matchedLead) err = 'Lead not found';

              return {
                rowNumber: idx + 2,
                valid: !err,
                error: err,
                preview: {
                  title: title || '—',
                  lead: matchedLead
                    ? `${matchedLead.name || 'Unknown'} (${matchedLead.phone})`
                    : r.lead_phone || r.lead_code || r.lead_name || '—',
                  scheduled: dateValid
                    ? parsedDate.toLocaleString()
                    : rawDate || '—',
                },
                payload: matchedLead
                  ? {
                      leadId: matchedLead.id,
                      title,
                      scheduled_at: parsedDate.toISOString(),
                      notes,
                    }
                  : null,
              };
            });
          }}
          importRow={(payload) =>
            api.createMeeting(payload.leadId, {
              title: payload.title,
              scheduled_at: payload.scheduled_at,
              notes: payload.notes,
            })
          }
          onImported={loadMeetings}
          onClose={() => setShowImport(false)}
        />
      )}

      {showCreate && (
        <div className="modal-backdrop" onClick={() => setShowCreate(false)}>
          <div className="modal-panel" onClick={(e) => e.stopPropagation()}>
            <div className="row" style={{ gap: 10, marginBottom: 16 }}>
              <div className="brand-icon-badge" style={{ width: 34, height: 34 }}>
                <Calendar size={17} />
              </div>
              <h3 style={{ margin: 0 }}>Schedule Meeting</h3>
            </div>

            <form onSubmit={handleCreateMeeting}>
              <div className="field">
                <label>Lead *</label>
                <select
                  className="select"
                  required
                  value={form.leadId}
                  onChange={(e) => setForm({ ...form, leadId: e.target.value })}
                >
                  {leads.length === 0 && <option value="">Loading leads...</option>}
                  {leads.map((lead) => (
                    <option key={lead.id} value={lead.id}>
                      {lead.name || 'Unknown Caller'} ({lead.phone})
                    </option>
                  ))}
                </select>
              </div>

              <div className="field">
                <label>Meeting Title *</label>
                <input
                  className="input"
                  required
                  value={form.title}
                  onChange={(e) => setForm({ ...form, title: e.target.value })}
                  placeholder="Product Demo / Follow-up Call"
                />
              </div>

              <div className="field">
                <label>Date & Time *</label>
                <input
                  className="input"
                  type="datetime-local"
                  required
                  value={form.scheduled_at}
                  onChange={(e) =>
                    setForm({ ...form, scheduled_at: e.target.value })
                  }
                />
              </div>

              <div className="field">
                <label>Notes</label>
                <textarea
                  className="textarea"
                  rows={3}
                  value={form.notes}
                  onChange={(e) => setForm({ ...form, notes: e.target.value })}
                  placeholder="Agenda, requirements, or call context..."
                />
              </div>

              <div className="row" style={{ justifyContent: 'flex-end' }}>
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => setShowCreate(false)}
                >
                  Cancel
                </button>
                <button type="submit" className="btn btn-primary" disabled={creating}>
                  {creating ? 'Scheduling...' : 'Schedule Meeting'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {editingMeeting && (
        <div className="modal-backdrop" onClick={() => setEditingMeeting(null)}>
          <div className="modal-panel" onClick={(e) => e.stopPropagation()}>
            <div className="row" style={{ gap: 10, marginBottom: 16 }}>
              <div className="brand-icon-badge" style={{ width: 34, height: 34 }}>
                <Pencil size={17} />
              </div>
              <h3 style={{ margin: 0 }}>Edit Meeting</h3>
            </div>
            <form onSubmit={handleUpdateMeeting}>
              <div className="field">
                <label>Meeting Title *</label>
                <input
                  className="input"
                  required
                  value={editForm.title}
                  onChange={(e) => setEditForm({ ...editForm, title: e.target.value })}
                />
              </div>
              <div className="field">
                <label>Date & Time *</label>
                <input
                  className="input"
                  type="datetime-local"
                  required
                  value={editForm.scheduled_at}
                  onChange={(e) => setEditForm({ ...editForm, scheduled_at: e.target.value })}
                />
              </div>
              <div className="field">
                <label>Notes</label>
                <textarea
                  className="textarea"
                  rows={3}
                  value={editForm.notes}
                  onChange={(e) => setEditForm({ ...editForm, notes: e.target.value })}
                />
              </div>
              <div className="row" style={{ justifyContent: 'flex-end' }}>
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => setEditingMeeting(null)}
                >
                  Cancel
                </button>
                <button type="submit" className="btn btn-primary" disabled={editSaving}>
                  {editSaving ? 'Saving...' : 'Save Changes'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <ConfirmDeleteModal
        open={Boolean(deleteTarget)}
        title="Are you sure you want to delete?"
        message={`This will permanently delete the meeting "${
          deleteTarget?.title || 'Untitled meeting'
        }".`}
        confirmLabel="OK"
        cancelLabel="Cancel"
        loading={deleting}
        onConfirm={confirmDeleteMeeting}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}
