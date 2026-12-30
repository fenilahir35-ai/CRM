import { useEffect, useMemo, useState } from 'react';
import {
  Columns3,
  Download,
  List,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  Upload,
} from 'lucide-react';
import { api, getStoredUser } from '../api';
import ConfirmDeleteModal from './ConfirmDeleteModal';
import CsvImportModal from './CsvImportModal';
import PaginationBar from './PaginationBar';
import { useToast } from './ToastContext';
import { downloadCsv } from '../utils/csv';

export const STAGES = [
  'New',
  'Contacted',
  'Quotation Sent',
  'Negotiation',
  'Won',
  'Lost',
];

function sentimentBadgeClass(sentiment) {
  if (sentiment === 'Hot') return 'badge badge-green';
  if (sentiment === 'Warm') return 'badge badge-amber';
  if (sentiment === 'Frustrated') return 'badge badge-red';
  return 'badge';
}

export default function LeadsView({ initialStage = 'All', onOpenLead }) {
  const { addToast } = useToast();
  const currentUser = getStoredUser();
  const isManager = ['Admin', 'Operations'].includes(currentUser?.role);

  const [leads, setLeads] = useState([]);
  const [users, setUsers] = useState([]);
  const [viewMode, setViewMode] = useState('table');
  const [stage, setStage] = useState(initialStage);
  const [search, setSearch] = useState('');
  const [includeHidden, setIncludeHidden] = useState(true);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [showCreate, setShowCreate] = useState(false);
  const [showImport, setShowImport] = useState(false);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [newLead, setNewLead] = useState({
    phone: '',
    name: '',
    stage: 'New',
    deal_value: '',
  });
  const [creating, setCreating] = useState(false);

  // Drag-and-drop state for Kanban
  const [draggedLeadId, setDraggedLeadId] = useState(null);
  const [dragOverStage, setDragOverStage] = useState(null);

  // Bulk selection state for Table
  const [selectedIds, setSelectedIds] = useState([]);
  const [bulkStage, setBulkStage] = useState('');
  const [bulkOwnerId, setBulkOwnerId] = useState('');
  const [bulkSaving, setBulkSaving] = useState(false);

  // Delete confirmation modal state ({ type: 'single', lead } | { type: 'bulk' } | null)
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    setStage(initialStage);
  }, [initialStage]);

  async function loadLeads() {
    setLoading(true);
    setError('');
    try {
      const data = await api.getLeads({
        stage: viewMode === 'kanban' ? 'All' : stage,
        search,
        includeHidden,
      });
      setLeads(data.leads || []);
      setSelectedIds([]);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    setPage(1);
    loadLeads();
  }, [stage, includeHidden, viewMode]);

  useEffect(() => {
    setPage(1);
  }, [pageSize]);

  useEffect(() => {
    if (isManager) {
      api
        .getUsers()
        .then((data) => setUsers(data.users || []))
        .catch(() => {});
    }
  }, [isManager]);

  async function handleCreateLead(e) {
    e.preventDefault();
    setCreating(true);
    setError('');
    try {
      await api.createLead({
        phone: newLead.phone,
        name: newLead.name || 'Unknown Caller',
        stage: newLead.stage,
        deal_value: Number(newLead.deal_value) || 0,
      });
      setShowCreate(false);
      setNewLead({ phone: '', name: '', stage: 'New', deal_value: '' });
      addToast('Lead created successfully', 'success');
      await loadLeads();
    } catch (err) {
      setError(err.message);
      addToast(err.message, 'error');
    } finally {
      setCreating(false);
    }
  }

  async function handleKanbanDrop(targetStage) {
    setDragOverStage(null);
    if (!draggedLeadId) return;
    const lead = leads.find((l) => l.id === draggedLeadId);
    setDraggedLeadId(null);
    if (!lead || lead.stage === targetStage) return;

    const prevStage = lead.stage;
    setLeads((prev) =>
      prev.map((l) => (l.id === lead.id ? { ...l, stage: targetStage } : l))
    );
    try {
      await api.updateLead(lead.id, { stage: targetStage });
      addToast(`Moved "${lead.name || lead.phone}" to ${targetStage}`, 'success');
    } catch (err) {
      setLeads((prev) =>
        prev.map((l) => (l.id === lead.id ? { ...l, stage: prevStage } : l))
      );
      addToast(`Failed to move lead: ${err.message}`, 'error');
    }
  }

  function toggleSelectAll(checked) {
    if (checked) {
      setSelectedIds(leads.map((l) => l.id));
    } else {
      setSelectedIds([]);
    }
  }

  function toggleSelectOne(id) {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  }

  async function handleBulkApply() {
    if (!selectedIds.length) return;
    if (!bulkStage && !bulkOwnerId) {
      addToast('Select a stage or owner to apply', 'info');
      return;
    }
    setBulkSaving(true);
    try {
      const payload = { ids: selectedIds };
      if (bulkStage) payload.stage = bulkStage;
      if (bulkOwnerId) payload.owner_id = bulkOwnerId === '__unassign__' ? null : bulkOwnerId;
      await api.bulkUpdateLeads(payload);
      addToast(`Updated ${selectedIds.length} lead(s)`, 'success');
      setBulkStage('');
      setBulkOwnerId('');
      await loadLeads();
    } catch (err) {
      addToast(err.message, 'error');
    } finally {
      setBulkSaving(false);
    }
  }

  function handleDeleteLead(lead) {
    setDeleteTarget({ type: 'single', lead });
  }

  function handleBulkDelete() {
    if (!selectedIds.length) return;
    setDeleteTarget({ type: 'bulk' });
  }

  async function confirmDeleteAction() {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      if (deleteTarget.type === 'single') {
        const targetId = deleteTarget.lead.id;
        await api.deleteLead(targetId);
        addToast('Lead deleted', 'success');
        setSelectedIds((prev) => prev.filter((id) => id !== targetId));
      } else {
        await api.bulkDeleteLeads(selectedIds);
        addToast(`Deleted ${selectedIds.length} lead(s)`, 'success');
        setSelectedIds([]);
      }
      setDeleteTarget(null);
      await loadLeads();
    } catch (err) {
      addToast(err.message, 'error');
    } finally {
      setDeleting(false);
    }
  }

  function handleExportCsv() {
    if (leads.length === 0) {
      addToast('No leads to export', 'info');
      return;
    }
    const headers = [
      'Lead Code',
      'Name',
      'Phone',
      'Stage',
      'Deal Value',
      'Sentiment',
      'Urgency',
      'Owner',
      'Calls',
      'Next Action',
    ];
    const rows = leads.map((l) => [
      l.lead_code || '',
      l.name || 'Unknown Caller',
      l.phone || '',
      l.stage || '',
      l.deal_value ?? 0,
      l.sentiment || '',
      l.urgency || '',
      l.owner_name || '',
      l.call_count ?? 0,
      l.next_action || '',
    ]);
    const today = new Date().toISOString().slice(0, 10);
    downloadCsv(`leads-${today}.csv`, headers, rows);
    addToast(`Exported ${leads.length} leads to CSV`, 'success');
  }

  const leadsByStage = useMemo(() => {
    const map = {};
    for (const s of STAGES) map[s] = [];
    for (const lead of leads) {
      const bucket = map[lead.stage] ? lead.stage : 'New';
      map[bucket].push(lead);
    }
    return map;
  }, [leads]);

  const totalPages = Math.max(1, Math.ceil(leads.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const paginatedLeads = leads.slice(
    (safePage - 1) * pageSize,
    safePage * pageSize
  );

  const allSelected =
    paginatedLeads.length > 0 &&
    paginatedLeads.every((l) => selectedIds.includes(l.id));

  function toggleSelectPage(checked) {
    if (checked) {
      const pageIds = paginatedLeads.map((l) => l.id);
      setSelectedIds((prev) => Array.from(new Set([...prev, ...pageIds])));
    } else {
      const pageSet = new Set(paginatedLeads.map((l) => l.id));
      setSelectedIds((prev) => prev.filter((id) => !pageSet.has(id)));
    }
  }

  return (
    <div>
      <div className="page-header">
        <div>
          <h1>Leads & Pipeline</h1>
          <p>Manage leads, drag cards across stages, and export pipeline data</p>
        </div>
        <div className="row" style={{ flexWrap: 'wrap' }}>
          <div className="view-toggle">
            <button
              type="button"
              className={viewMode === 'table' ? 'active' : ''}
              onClick={() => setViewMode('table')}
            >
              <List size={15} />
              Table
            </button>
            <button
              type="button"
              className={viewMode === 'kanban' ? 'active' : ''}
              onClick={() => setViewMode('kanban')}
            >
              <Columns3 size={15} />
              Kanban
            </button>
          </div>
          <button className="btn btn-secondary" onClick={() => setShowImport(true)}>
            <Upload size={16} />
            Import CSV
          </button>
          <button className="btn btn-secondary" onClick={handleExportCsv}>
            <Download size={16} />
            Export CSV
          </button>
          <button className="btn btn-secondary" onClick={loadLeads} disabled={loading}>
            <RefreshCw size={16} className={loading ? 'spin' : ''} />
            Refresh
          </button>
          <button className="btn btn-primary" onClick={() => setShowCreate(true)}>
            <Plus size={16} />
            Add Lead
          </button>
        </div>
      </div>

      <div className="card" style={{ marginBottom: 16 }}>
        <div className="row" style={{ flexWrap: 'wrap', marginBottom: 12 }}>
          <form
            className="row"
            style={{ flex: 1, minWidth: 240 }}
              onSubmit={(e) => {
              e.preventDefault();
              setPage(1);
              loadLeads();
            }}
          >
            <input
              className="input"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search by name, phone, or lead code..."
            />
            <button type="submit" className="btn btn-secondary">
              <Search size={16} />
              Search
            </button>
          </form>

          <label className="row" style={{ fontSize: 13, cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={includeHidden}
              onChange={(e) => setIncludeHidden(e.target.checked)}
            />
            Include Personal / Spam
          </label>
        </div>

        {viewMode === 'table' && (
          <div className="pills">
            {['All', ...STAGES, 'Personal / Spam'].map((s) => (
              <button
                key={s}
                type="button"
                className={`pill ${stage === s ? 'active' : ''}`}
                onClick={() => setStage(s)}
              >
                {s}
              </button>
            ))}
          </div>
        )}

        {viewMode === 'table' && selectedIds.length > 0 && (
          <div className="bulk-bar">
            <strong style={{ fontSize: 13 }}>
              {selectedIds.length} lead(s) selected
            </strong>
            <div className="row" style={{ flexWrap: 'wrap' }}>
              <select
                className="select"
                style={{ width: 'auto', minWidth: 150 }}
                value={bulkStage}
                onChange={(e) => setBulkStage(e.target.value)}
              >
                <option value="">Change Stage...</option>
                {STAGES.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>

              {isManager && (
                <select
                  className="select"
                  style={{ width: 'auto', minWidth: 165 }}
                  value={bulkOwnerId}
                  onChange={(e) => setBulkOwnerId(e.target.value)}
                >
                  <option value="">Assign Owner...</option>
                  <option value="__unassign__">Unassigned</option>
                  {users.map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.name} ({u.role})
                    </option>
                  ))}
                </select>
              )}

              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={handleBulkApply}
                disabled={bulkSaving}
              >
                {bulkSaving ? 'Applying...' : 'Apply'}
              </button>
              <button
                type="button"
                className="btn btn-danger btn-sm"
                onClick={handleBulkDelete}
                disabled={bulkSaving}
              >
                <Trash2 size={14} />
                Delete ({selectedIds.length})
              </button>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => setSelectedIds([])}
              >
                Clear
              </button>
            </div>
          </div>
        )}

        {error && <div className="alert alert-error">{error}</div>}

        {viewMode === 'table' ? (
          <>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th style={{ width: 40 }}>
                      <input
                        type="checkbox"
                        checked={allSelected}
                        onChange={(e) => toggleSelectPage(e.target.checked)}
                        aria-label="Select all leads on page"
                      />
                    </th>
                    <th>Code</th>
                    <th>Name</th>
                    <th>Phone</th>
                    <th>Stage</th>
                    <th>Value</th>
                    <th>Sentiment</th>
                    <th>Owner</th>
                    <th>Calls</th>
                    <th style={{ width: 64 }}>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {paginatedLeads.map((lead) => (
                  <tr
                    key={lead.id}
                    className="clickable"
                    onClick={() => onOpenLead?.(lead.id)}
                  >
                    <td onClick={(e) => e.stopPropagation()}>
                      <input
                        type="checkbox"
                        checked={selectedIds.includes(lead.id)}
                        onChange={() => toggleSelectOne(lead.id)}
                        aria-label={`Select ${lead.name || lead.phone}`}
                      />
                    </td>
                    <td>
                      <code>{lead.lead_code || '—'}</code>
                    </td>
                    <td>
                      <div style={{ fontWeight: 600 }}>
                        {lead.name || 'Unknown Caller'}
                        {lead.is_personal_or_spam && (
                          <span className="badge badge-red" style={{ marginLeft: 6 }}>
                            Spam/Personal
                          </span>
                        )}
                        {Number(lead.overdue_meetings || 0) > 0 && (
                          <span className="badge badge-amber" style={{ marginLeft: 6 }}>
                            {lead.overdue_meetings} overdue
                          </span>
                        )}
                      </div>
                      {(lead.last_called_project?.title || lead.current_project_title) && (
                        <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 2 }}>
                          Project: <strong>{lead.last_called_project?.title || lead.current_project_title}</strong>
                          {Number(lead.other_projects_count || 0) > 0 && (
                            <span> (+{lead.other_projects_count} more)</span>
                          )}
                        </div>
                      )}
                    </td>
                    <td>{lead.phone}</td>
                    <td>
                      <span className="badge badge-blue">{lead.stage}</span>
                    </td>
                    <td>₹{Number(lead.deal_value || 0).toLocaleString()}</td>
                    <td>
                      {lead.sentiment ? (
                        <span className={sentimentBadgeClass(lead.sentiment)}>
                          {lead.sentiment}
                        </span>
                      ) : (
                        '—'
                      )}
                    </td>
                    <td>{lead.owner_name || '—'}</td>
                    <td>{lead.call_count ?? 0}</td>
                    <td onClick={(e) => e.stopPropagation()}>
                      <button
                        type="button"
                        className="btn btn-danger btn-sm"
                        onClick={() => handleDeleteLead(lead)}
                        title="Delete lead"
                        aria-label={`Delete ${lead.name || lead.phone}`}
                      >
                        <Trash2 size={14} />
                      </button>
                    </td>
                  </tr>
                ))}
                {loading &&
                  leads.length === 0 &&
                  [1, 2, 3, 4, 5].map((n) => (
                    <tr key={`skel-${n}`}>
                      <td colSpan={10}>
                        <span className="skeleton skeleton-line" />
                      </td>
                    </tr>
                  ))}
                {!loading && leads.length === 0 && (
                  <tr>
                    <td colSpan={10} style={{ color: 'var(--text-muted)' }}>
                      No leads match the current filter.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          <PaginationBar
            totalItems={leads.length}
            page={page}
            pageSize={pageSize}
            onPageChange={setPage}
            onPageSizeChange={setPageSize}
            pageSizeOptions={[10, 20, 50]}
            sizeLabel="Leads per page"
          />
        </>
        ) : (
          <div className="kanban-board">
            {STAGES.map((colStage) => {
              const items = leadsByStage[colStage] || [];
              const totalVal = items.reduce(
                (acc, item) => acc + Number(item.deal_value || 0),
                0
              );
              return (
                <div
                  key={colStage}
                  className={`kanban-col ${dragOverStage === colStage ? 'drag-over' : ''}`}
                  onDragOver={(e) => {
                    e.preventDefault();
                    if (dragOverStage !== colStage) setDragOverStage(colStage);
                  }}
                  onDragLeave={() => {
                    if (dragOverStage === colStage) setDragOverStage(null);
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    handleKanbanDrop(colStage);
                  }}
                >
                  <div className="kanban-col-header">
                    <div>
                      <div className="kanban-col-title">{colStage}</div>
                      <div className="kanban-col-sum">
                        ₹{totalVal.toLocaleString()}
                      </div>
                    </div>
                    <span className="badge badge-blue">{items.length}</span>
                  </div>

                  <div className="kanban-col-body">
                    {items.map((lead) => (
                      <div
                        key={lead.id}
                        className="kanban-card"
                        draggable
                        onDragStart={() => setDraggedLeadId(lead.id)}
                        onDragEnd={() => {
                          setDraggedLeadId(null);
                          setDragOverStage(null);
                        }}
                        onClick={() => onOpenLead?.(lead.id)}
                      >
                        <div className="kanban-card-top">
                          <span className="kanban-card-name">
                            {lead.name || 'Unknown Caller'}
                          </span>
                          <code style={{ fontSize: 11 }}>
                            {lead.lead_code || '—'}
                          </code>
                        </div>
                        <div className="kanban-card-meta">
                          {lead.phone} • {lead.owner_name || 'Unassigned'}
                        </div>
                        <div className="kanban-card-footer">
                          <strong style={{ fontSize: 13 }}>
                            ₹{Number(lead.deal_value || 0).toLocaleString()}
                          </strong>
                          {lead.sentiment && (
                            <span className={sentimentBadgeClass(lead.sentiment)}>
                              {lead.sentiment}
                            </span>
                          )}
                        </div>
                      </div>
                    ))}
                    {!loading && items.length === 0 && (
                      <div
                        style={{
                          fontSize: 12,
                          color: 'var(--text-muted)',
                          textAlign: 'center',
                          padding: '20px 8px',
                        }}
                      >
                        Drop leads here
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {showImport && (
        <CsvImportModal
          title="Import Leads from CSV"
          subtitle="Upload a CSV with Name, Phone, Stage, and Deal Value columns."
          sampleFilename="leads-sample.csv"
          sampleHeaders={[
            'Name',
            'Phone',
            'Stage',
            'Deal Value',
            'Sentiment',
            'Urgency',
            'Next Action',
          ]}
          sampleRows={[
            [
              'Rahul Sharma',
              '+919876543210',
              'New',
              '50000',
              'Hot',
              'High',
              'Send product brochure',
            ],
            [
              'Priya Patel',
              '+919812345678',
              'Contacted',
              '120000',
              'Warm',
              'Medium',
              'Schedule demo call',
            ],
          ]}
          previewColumns={[
            { key: 'name', label: 'Name' },
            { key: 'phone', label: 'Phone' },
            { key: 'stage', label: 'Stage' },
            { key: 'deal_value', label: 'Value' },
          ]}
          prepareRows={(records) =>
            records.map((r, idx) => {
              const phone = (
                r.phone ||
                r.phone_number ||
                r.mobile ||
                r.contact ||
                ''
              ).trim();
              const name = (
                r.name ||
                r.lead_name ||
                r.full_name ||
                r.client_name ||
                'Unknown Caller'
              ).trim();
              const rawStage = (
                r.stage ||
                r.status ||
                r.pipeline_stage ||
                'New'
              ).trim();
              const matchedStage =
                STAGES.find(
                  (s) => s.toLowerCase() === rawStage.toLowerCase()
                ) || 'New';
              const rawVal = String(
                r.deal_value || r.value || r.amount || '0'
              ).replace(/[^0-9.-]/g, '');
              const dealValue = Number(rawVal) || 0;
              const sentiment = (r.sentiment || '').trim();
              const urgency = (r.urgency || '').trim();
              const nextAction = (r.next_action || '').trim();

              const valid = Boolean(phone);
              return {
                rowNumber: idx + 2,
                valid,
                error: valid ? '' : 'Missing phone',
                preview: {
                  name,
                  phone,
                  stage: matchedStage,
                  deal_value: `₹${dealValue.toLocaleString()}`,
                },
                payload: {
                  phone,
                  name,
                  stage: matchedStage,
                  deal_value: dealValue,
                  ...(sentiment ? { sentiment } : {}),
                  ...(urgency ? { urgency } : {}),
                  ...(nextAction ? { next_action: nextAction } : {}),
                },
              };
            })
          }
          importRow={(payload) => api.createLead(payload)}
          onImported={loadLeads}
          onClose={() => setShowImport(false)}
        />
      )}

      {showCreate && (
        <div className="modal-backdrop" onClick={() => setShowCreate(false)}>
          <div className="modal-panel" onClick={(e) => e.stopPropagation()}>
            <h3 style={{ marginTop: 0 }}>Create New Lead</h3>
            <form onSubmit={handleCreateLead}>
              <div className="field">
                <label>Phone Number *</label>
                <input
                  className="input"
                  required
                  value={newLead.phone}
                  onChange={(e) => setNewLead({ ...newLead, phone: e.target.value })}
                  placeholder="+919876543210"
                />
              </div>
              <div className="field">
                <label>Name</label>
                <input
                  className="input"
                  value={newLead.name}
                  onChange={(e) => setNewLead({ ...newLead, name: e.target.value })}
                  placeholder="Client Name"
                />
              </div>
              <div className="row">
                <div className="field" style={{ flex: 1 }}>
                  <label>Stage</label>
                  <select
                    className="select"
                    value={newLead.stage}
                    onChange={(e) => setNewLead({ ...newLead, stage: e.target.value })}
                  >
                    {STAGES.map((s) => (
                      <option key={s} value={s}>
                        {s}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="field" style={{ flex: 1 }}>
                  <label>Deal Value (₹)</label>
                  <input
                    className="input"
                    type="number"
                    value={newLead.deal_value}
                    onChange={(e) =>
                      setNewLead({ ...newLead, deal_value: e.target.value })
                    }
                    placeholder="50000"
                  />
                </div>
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
                  {creating ? 'Creating...' : 'Create Lead'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <ConfirmDeleteModal
        open={Boolean(deleteTarget)}
        title="Are you sure you want to delete?"
        message={
          deleteTarget?.type === 'bulk'
            ? `This will permanently delete ${selectedIds.length} selected lead(s) along with their call logs and meetings.`
            : `This will permanently delete "${
                deleteTarget?.lead?.name ||
                deleteTarget?.lead?.phone ||
                deleteTarget?.lead?.lead_code ||
                'this lead'
              }" along with its call logs and meetings.`
        }
        confirmLabel="OK"
        cancelLabel="Cancel"
        loading={deleting}
        onConfirm={confirmDeleteAction}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}
