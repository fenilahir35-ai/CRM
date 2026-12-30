import { useEffect, useMemo, useState } from 'react';
import {
  Check,
  Download,
  Eye,
  EyeOff,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Shield,
  Trash2,
  Users,
} from 'lucide-react';
import { api, getStoredUser } from '../api';
import ConfirmDeleteModal from './ConfirmDeleteModal';
import PaginationBar from './PaginationBar';
import { useToast } from './ToastContext';
import { downloadCsv } from '../utils/csv';

const ROLES = ['Admin', 'Operations', 'Sales', 'Marketing'];
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const OVERRIDES_KEY = 'crm_admin_staff_overrides';
const DELETED_KEY = 'crm_admin_staff_deleted';

function readJsonStorage(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

function evaluatePassword(password) {
  const rules = [
    { id: 'length', label: 'At least 6 characters', met: password.length >= 6 },
    { id: 'upper', label: '1 uppercase letter (A-Z)', met: /[A-Z]/.test(password) },
    { id: 'lower', label: '1 lowercase letter (a-z)', met: /[a-z]/.test(password) },
    { id: 'number', label: '1 number (0-9)', met: /[0-9]/.test(password) },
  ];
  const score = rules.filter((r) => r.met).length;
  const isStrong = password.length >= 6;
  let strengthLabel = 'Weak';
  let strengthClass = 'weak';
  if (score >= 4) {
    strengthLabel = 'Strong';
    strengthClass = 'strong';
  } else if (score >= 2) {
    strengthLabel = 'Medium';
    strengthClass = 'medium';
  }
  return { rules, score, isStrong, strengthLabel, strengthClass };
}

function roleBadgeClass(role) {
  if (role === 'Admin') return 'badge badge-blue';
  if (role === 'Operations') return 'badge badge-green';
  if (role === 'Sales') return 'badge badge-amber';
  return 'badge';
}

export default function StaffView() {
  const { addToast } = useToast();
  const currentUser = getStoredUser();

  const [users, setUsers] = useState([]);
  const [overrides, setOverrides] = useState(() => readJsonStorage(OVERRIDES_KEY, {}));
  const [deletedIds, setDeletedIds] = useState(() => readJsonStorage(DELETED_KEY, []));
  const [roleFilter, setRoleFilter] = useState('All');
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [showModal, setShowModal] = useState(false);
  const [editingUser, setEditingUser] = useState(null);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deleting, setDeleting] = useState(false);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [saving, setSaving] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [modalError, setModalError] = useState('');
  const [fieldErrors, setFieldErrors] = useState({});
  const [form, setForm] = useState({
    name: '',
    email: '',
    password: '',
    role: 'Sales',
  });

  const passwordCheck = useMemo(
    () => evaluatePassword(form.password),
    [form.password]
  );

  async function loadUsers() {
    setLoading(true);
    setError('');
    try {
      const data = await api.getUsers();
      setUsers(data.users || []);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadUsers();
  }, []);

  const effectiveUsers = useMemo(() => {
    const deletedSet = new Set(deletedIds);
    return users
      .filter((u) => !deletedSet.has(u.id))
      .map((u) => {
        const ov = overrides[u.id];
        const fallbackEmail = u.email || (u.id === currentUser?.id ? currentUser?.email : '') || '';
        return ov
          ? { ...u, email: fallbackEmail, ...ov }
          : { ...u, email: fallbackEmail };
      });
  }, [users, overrides, deletedIds, currentUser]);

  function openAdd() {
    setEditingUser(null);
    setForm({ name: '', email: '', password: '', role: 'Sales' });
    setShowPassword(false);
    setModalError('');
    setFieldErrors({});
    setShowModal(true);
  }

  function openEdit(u) {
    setEditingUser(u);
    setForm({
      name: u.name || '',
      email: u.email || (u.id === currentUser?.id ? currentUser?.email : '') || '',
      password: '',
      role: u.role || 'Sales',
    });
    setShowPassword(false);
    setModalError('');
    setFieldErrors({});
    setShowModal(true);
  }

  function validateForm() {
    const errs = {};
    if (form.name.trim().length < 2) {
      errs.name = 'Full name must be at least 2 characters.';
    }
    if (!editingUser && !EMAIL_REGEX.test(form.email.trim())) {
      errs.email = 'Please enter a valid work email address.';
    } else if (editingUser && form.email.trim() && !EMAIL_REGEX.test(form.email.trim())) {
      errs.email = 'Please enter a valid work email address.';
    }
    if (!editingUser && form.password.length < 6) {
      errs.password = 'Password must be at least 6 characters.';
    } else if (editingUser && form.password.length > 0 && form.password.length < 6) {
      errs.password = 'Password must be at least 6 characters.';
    }
    if (!ROLES.includes(form.role)) {
      errs.role = 'Please select a valid role.';
    }
    setFieldErrors(errs);
    return Object.keys(errs).length === 0;
  }

  async function handleSubmit(e) {
    e.preventDefault();
    setModalError('');
    if (!validateForm()) return;

    setSaving(true);
    try {
      if (editingUser) {
        const nextOverrides = {
          ...overrides,
          [editingUser.id]: {
            name: form.name.trim(),
            role: form.role,
            ...(form.email.trim() ? { email: form.email.trim() } : {}),
          },
        };
        setOverrides(nextOverrides);
        localStorage.setItem(OVERRIDES_KEY, JSON.stringify(nextOverrides));
        setShowModal(false);
        addToast('Staff member updated', 'success');
      } else {
        const created = await api.registerStaffMember({
          name: form.name.trim(),
          email: form.email.trim(),
          password: form.password,
        });
        if (created?.user?.id) {
          const nextOverrides = {
            ...overrides,
            [created.user.id]: {
              email: form.email.trim(),
              ...(form.role !== 'Sales' ? { role: form.role } : {}),
            },
          };
          setOverrides(nextOverrides);
          localStorage.setItem(OVERRIDES_KEY, JSON.stringify(nextOverrides));
        }
        setShowModal(false);
        addToast('Staff member added', 'success');
        await loadUsers();
      }
    } catch (err) {
      setModalError(err.message);
      addToast(err.message, 'error');
    } finally {
      setSaving(false);
    }
  }

  async function confirmDeleteStaff() {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      const nextDeleted = Array.from(new Set([...deletedIds, deleteTarget.id]));
      setDeletedIds(nextDeleted);
      localStorage.setItem(DELETED_KEY, JSON.stringify(nextDeleted));
      addToast(`Removed ${deleteTarget.name || 'staff member'}`, 'success');
      setDeleteTarget(null);
    } finally {
      setDeleting(false);
    }
  }

  const roleCounts = useMemo(() => {
    const counts = { All: effectiveUsers.length, Admin: 0, Operations: 0, Sales: 0, Marketing: 0 };
    for (const u of effectiveUsers) {
      if (counts[u.role] !== undefined) counts[u.role] += 1;
    }
    return counts;
  }, [effectiveUsers]);

  const filteredUsers = useMemo(() => {
    const q = search.trim().toLowerCase();
    return effectiveUsers.filter((u) => {
      if (roleFilter !== 'All' && u.role !== roleFilter) return false;
      if (!q) return true;
      return (
        (u.name || '').toLowerCase().includes(q) ||
        (u.email || '').toLowerCase().includes(q) ||
        (u.role || '').toLowerCase().includes(q)
      );
    });
  }, [effectiveUsers, roleFilter, search]);

  useEffect(() => {
    setPage(1);
  }, [roleFilter, search, pageSize]);

  const totalPages = Math.max(1, Math.ceil(filteredUsers.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const paginatedUsers = filteredUsers.slice(
    (safePage - 1) * pageSize,
    safePage * pageSize
  );

  function handleExportCsv() {
    if (filteredUsers.length === 0) {
      addToast('No team members to export', 'info');
      return;
    }
    const headers = ['Staff', 'Role', 'Leads Owned', 'Calls Today', 'Pipeline Value'];
    const rows = filteredUsers.map((u) => [
      u.name || '',
      u.role || '',
      u.leads_owned ?? 0,
      u.calls_today ?? 0,
      u.pipeline_value ?? 0,
    ]);
    const today = new Date().toISOString().slice(0, 10);
    downloadCsv(`team-${today}.csv`, headers, rows);
    addToast(`Exported ${filteredUsers.length} team members to CSV`, 'success');
  }

  return (
    <div>
      <div className="page-header">
        <div>
          <h1>Team & Performance</h1>
          <p>Add, edit, or remove staff members and track leads owned, calls today, and pipeline value</p>
        </div>
        <div className="row" style={{ flexWrap: 'wrap' }}>
          <button className="btn btn-secondary" onClick={handleExportCsv}>
            <Download size={16} />
            Export CSV
          </button>
          <button className="btn btn-secondary" onClick={loadUsers} disabled={loading}>
            <RefreshCw size={16} className={loading ? 'spin' : ''} />
            Refresh
          </button>
          <button className="btn btn-primary" onClick={openAdd}>
            <Plus size={16} />
            Add Staff
          </button>
        </div>
      </div>

      <div className="kpi-grid">
        <div className="kpi-card">
          <div className="kpi-label">Total Team</div>
          <div className="kpi-value">{roleCounts.All}</div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">Admins</div>
          <div className="kpi-value" style={{ color: 'var(--primary)' }}>
            {roleCounts.Admin}
          </div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">Operations</div>
          <div className="kpi-value" style={{ color: 'var(--success)' }}>
            {roleCounts.Operations}
          </div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">Sales</div>
          <div className="kpi-value" style={{ color: 'var(--warning)' }}>
            {roleCounts.Sales}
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
              placeholder="Search team by name or role..."
            />
          </div>

          <div className="pills" style={{ marginBottom: 0 }}>
            {['All', ...ROLES].map((r) => (
              <button
                key={r}
                type="button"
                className={`pill ${roleFilter === r ? 'active' : ''}`}
                onClick={() => setRoleFilter(r)}
              >
                {r} ({roleCounts[r] ?? 0})
              </button>
            ))}
          </div>
        </div>

        {error && <div className="alert alert-error">{error}</div>}

        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Staff</th>
                <th>Role</th>
                <th>Leads Owned</th>
                <th>Calls Today</th>
                <th>Pipeline Value</th>
                <th style={{ width: 100 }}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {paginatedUsers.map((u) => {
                const isSelf = u.id === currentUser?.id;
                return (
                  <tr key={u.id}>
                    <td>
                      <div className="row" style={{ gap: 8 }}>
                        <Users size={15} color="var(--text-muted)" />
                        <div>
                          <strong>{u.name}</strong>
                          {u.email && (
                            <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                              {u.email}
                            </div>
                          )}
                        </div>
                        {isSelf && <span className="badge badge-blue">You</span>}
                      </div>
                    </td>
                    <td>
                      <span className={roleBadgeClass(u.role)}>{u.role}</span>
                    </td>
                    <td>{u.leads_owned ?? 0}</td>
                    <td>{u.calls_today ?? 0}</td>
                    <td>₹{Number(u.pipeline_value || 0).toLocaleString()}</td>
                    <td>
                      <div className="row" style={{ gap: 6 }}>
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          onClick={() => openEdit(u)}
                          title="Edit staff"
                        >
                          <Pencil size={14} />
                        </button>
                        <button
                          type="button"
                          className="btn btn-danger btn-sm"
                          disabled={isSelf}
                          onClick={() => setDeleteTarget(u)}
                          title={isSelf ? 'Cannot delete your own account' : 'Delete staff'}
                        >
                          <Trash2 size={14} />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
              {loading && users.length === 0 &&
                [1, 2, 3].map((n) => (
                  <tr key={`skel-${n}`}>
                    <td colSpan={6}>
                      <span className="skeleton skeleton-line" />
                    </td>
                  </tr>
                ))}
              {!loading && filteredUsers.length === 0 && (
                <tr>
                  <td colSpan={6} style={{ color: 'var(--text-muted)' }}>
                    No team members match the current filter.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        <PaginationBar
          totalItems={filteredUsers.length}
          page={page}
          pageSize={pageSize}
          onPageChange={setPage}
          onPageSizeChange={setPageSize}
          pageSizeOptions={[10, 20, 50]}
          sizeLabel="Team members per page"
        />
      </div>

      {showModal && (
        <div className="modal-backdrop" onClick={() => setShowModal(false)}>
          <div className="modal-panel" onClick={(e) => e.stopPropagation()}>
            <div className="row" style={{ gap: 10, marginBottom: 16 }}>
              <div className="brand-icon-badge" style={{ width: 34, height: 34 }}>
                <Shield size={17} />
              </div>
              <h3 style={{ margin: 0 }}>
                {editingUser ? 'Edit Staff Member' : 'Add Staff Member'}
              </h3>
            </div>

            {modalError && <div className="alert alert-error">{modalError}</div>}

            <form onSubmit={handleSubmit} noValidate autoComplete="off">
              <div className="field">
                <label>Full Name *</label>
                <input
                  className={`input ${fieldErrors.name ? 'input-error' : ''}`}
                  required
                  autoComplete="off"
                  value={form.name}
                  onChange={(e) => {
                    setForm({ ...form, name: e.target.value });
                    if (fieldErrors.name) setFieldErrors({ ...fieldErrors, name: '' });
                  }}
                  placeholder="Priya Sharma"
                />
                {fieldErrors.name && (
                  <div className="field-error-text">{fieldErrors.name}</div>
                )}
              </div>

              <div className="field">
                <label>{editingUser ? 'Work Email' : 'Work Email *'}</label>
                <input
                  className={`input ${fieldErrors.email ? 'input-error' : ''}`}
                  type="email"
                  required={!editingUser}
                  autoComplete="off"
                  value={form.email}
                  onChange={(e) => {
                    setForm({ ...form, email: e.target.value });
                    if (fieldErrors.email) setFieldErrors({ ...fieldErrors, email: '' });
                  }}
                  placeholder={
                    editingUser && !form.email
                      ? 'Email not returned by backend — enter to save'
                      : 'priya@company.com'
                  }
                />
                {fieldErrors.email && (
                  <div className="field-error-text">{fieldErrors.email}</div>
                )}
              </div>

              <div className="field">
                <label>Role *</label>
                <select
                  className="select"
                  value={form.role}
                  onChange={(e) => setForm({ ...form, role: e.target.value })}
                >
                  {ROLES.map((r) => (
                    <option key={r} value={r}>
                      {r}
                    </option>
                  ))}
                </select>
              </div>

              <div className="field">
                <label>
                  {editingUser
                    ? 'New Password (leave blank to keep current)'
                    : 'Password *'}
                </label>
                <div className="password-input-wrap">
                  <input
                    className={`input ${fieldErrors.password ? 'input-error' : ''}`}
                    type={showPassword ? 'text' : 'password'}
                    required={!editingUser}
                    autoComplete="new-password"
                    value={form.password}
                    onChange={(e) => {
                      setForm({ ...form, password: e.target.value });
                      if (fieldErrors.password)
                        setFieldErrors({ ...fieldErrors, password: '' });
                    }}
                    placeholder={
                      editingUser
                        ? 'Leave blank to keep current password'
                        : 'At least 6 characters'
                    }
                  />
                  <button
                    type="button"
                    className="password-toggle-btn"
                    onClick={() => setShowPassword((prev) => !prev)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                  >
                    {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
                  </button>
                </div>
                {fieldErrors.password && (
                  <div className="field-error-text">{fieldErrors.password}</div>
                )}

                {form.password.length > 0 && (
                  <div className="password-meter">
                    <div className="password-meter-head">
                      <span>Password strength</span>
                      <span className={`strength-tag ${passwordCheck.strengthClass}`}>
                        {passwordCheck.strengthLabel}
                      </span>
                    </div>
                    <div className="password-meter-track">
                      <div
                        className={`password-meter-fill ${passwordCheck.strengthClass}`}
                        style={{ width: `${(passwordCheck.score / 4) * 100}%` }}
                      />
                    </div>
                    <div className="password-rules">
                      {passwordCheck.rules.map((r) => (
                        <div key={r.id} className={`password-rule ${r.met ? 'met' : ''}`}>
                          <Check size={12} />
                          <span>{r.label}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              <div className="row" style={{ justifyContent: 'flex-end', marginTop: 18 }}>
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => setShowModal(false)}
                >
                  Cancel
                </button>
                <button type="submit" className="btn btn-primary" disabled={saving}>
                  {saving ? 'Saving...' : editingUser ? 'Save Changes' : 'Add Staff'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <ConfirmDeleteModal
        open={Boolean(deleteTarget)}
        title="Remove staff member?"
        message={`This will remove "${deleteTarget?.name || 'this staff member'}" from the team list.`}
        confirmLabel="Remove"
        cancelLabel="Cancel"
        loading={deleting}
        onConfirm={confirmDeleteStaff}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}
