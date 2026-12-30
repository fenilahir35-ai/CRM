import { useEffect, useMemo, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { api } from '../api';
import { STAGES } from './LeadsView';

const RANGES = [
  { id: 'today', label: 'Today' },
  { id: '7d', label: '7D' },
  { id: 'month', label: 'Month' },
  { id: 'all', label: 'All Time' },
];

function getRangeCutoff(range) {
  const now = new Date();
  if (range === 'today') {
    return new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  }
  if (range === '7d') {
    return Date.now() - 7 * 24 * 60 * 60 * 1000;
  }
  if (range === 'month') {
    return Date.now() - 30 * 24 * 60 * 60 * 1000;
  }
  return 0;
}

export default function DashboardView({ onSelectStage }) {
  const [range, setRange] = useState('today');
  const [stats, setStats] = useState(null);
  const [leads, setLeads] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  async function loadStats() {
    setLoading(true);
    setError('');
    try {
      const [statsRes, leadsRes] = await Promise.all([
        api.getDashboardStats(),
        api.getLeads().catch(() => ({ leads: [] })),
      ]);
      setStats(statsRes);
      setLeads(leadsRes?.leads || []);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadStats();
  }, []);

  const computed = useMemo(() => {
    if (!stats) return null;
    if (range === 'today' || range === 'all') {
      const totalCallsAll = leads.reduce((sum, l) => sum + Number(l.call_count || 0), 0);
      const missedAll = leads.filter((l) => l.last_direction === 'missed').length;
      return {
        total_leads: stats.total_leads ?? 0,
        pipeline_value: Number(stats.pipeline_value || 0),
        calls_count: range === 'today' ? (stats.calls_today ?? 0) : totalCallsAll,
        missed_calls: range === 'today' ? (stats.missed_calls ?? 0) : missedAll,
        followups_overdue: stats.followups_overdue ?? 0,
        stage_breakdown: stats.stage_breakdown || [],
        staff_stats: stats.staff_stats || [],
      };
    }

    const cutoff = getRangeCutoff(range);
    const filteredLeads = leads.filter((l) => {
      const ts = new Date(l.last_talked_at || l.updated_at || l.created_at || 0).getTime();
      return ts >= cutoff;
    });

    const stageMap = new Map();
    for (const s of STAGES) stageMap.set(s, { stage: s, count: 0, value: 0 });
    let pipelineValue = 0;
    let callsCount = 0;
    let missedCount = 0;
    let overdueCount = 0;

    for (const l of filteredLeads) {
      const val = Number(l.deal_value || 0);
      if (l.stage !== 'Lost') pipelineValue += val;
      callsCount += Number(l.call_count || 0);
      if (l.last_direction === 'missed') missedCount += 1;
      overdueCount += Number(l.overdue_meetings || 0);

      const bucket = stageMap.get(l.stage) || { stage: l.stage, count: 0, value: 0 };
      bucket.count += 1;
      bucket.value += val;
      stageMap.set(l.stage, bucket);
    }

    const staffMap = new Map();
    for (const s of stats.staff_stats || []) {
      staffMap.set(s.id, {
        ...s,
        leads_owned: 0,
        pipeline_value: 0,
        calls_today: s.calls_today ?? 0,
      });
    }
    for (const l of filteredLeads) {
      if (l.owner_id && staffMap.has(l.owner_id)) {
        const entry = staffMap.get(l.owner_id);
        entry.leads_owned += 1;
        if (l.stage !== 'Lost') entry.pipeline_value += Number(l.deal_value || 0);
      }
    }

    return {
      total_leads: filteredLeads.length,
      pipeline_value: pipelineValue,
      calls_count: callsCount,
      missed_calls: missedCount,
      followups_overdue: overdueCount,
      stage_breakdown: Array.from(stageMap.values()),
      staff_stats: Array.from(staffMap.values()),
    };
  }, [stats, leads, range]);

  const orderedStages = useMemo(() => {
    const map = new Map();
    for (const row of computed?.stage_breakdown || []) {
      map.set(row.stage, row);
    }
    return STAGES.map((stage) => ({
      stage,
      count: map.get(stage)?.count || 0,
      value: map.get(stage)?.value || 0,
    }));
  }, [computed]);

  const maxCount = useMemo(
    () => Math.max(1, ...orderedStages.map((s) => s.count)),
    [orderedStages]
  );

  const maxValue = useMemo(
    () => Math.max(1, ...orderedStages.map((s) => s.value)),
    [orderedStages]
  );

  const rangeLabel =
    range === 'today'
      ? 'Today'
      : range === '7d'
        ? '7 Days'
        : range === 'month'
          ? 'Month'
          : 'All Time';

  return (
    <div>
      <div className="page-header">
        <div>
          <h1>Admin Dashboard</h1>
          <p>Live pipeline funnel, deal values, and team performance</p>
        </div>
        <div className="row" style={{ flexWrap: 'wrap' }}>
          <div className="view-toggle">
            {RANGES.map((r) => (
              <button
                key={r.id}
                type="button"
                className={range === r.id ? 'active' : ''}
                onClick={() => setRange(r.id)}
              >
                {r.label}
              </button>
            ))}
          </div>
          <button
            className="btn btn-secondary"
            onClick={loadStats}
            disabled={loading}
          >
            <RefreshCw size={16} className={loading ? 'spin' : ''} />
            {loading ? 'Refreshing...' : 'Refresh'}
          </button>
        </div>
      </div>

      {error && <div className="alert alert-error">{error}</div>}

      {loading && !computed && (
        <>
          <div className="kpi-grid">
            {[1, 2, 3, 4, 5].map((n) => (
              <div className="kpi-card" key={n}>
                <span className="skeleton skeleton-line-sm" />
                <span className="skeleton skeleton-kpi" />
              </div>
            ))}
          </div>
          <div className="two-col">
            {[1, 2].map((n) => (
              <div className="card" key={n}>
                <span
                  className="skeleton skeleton-line"
                  style={{ width: '40%', marginBottom: 16 }}
                />
                {[1, 2, 3, 4].map((r) => (
                  <span
                    key={r}
                    className="skeleton skeleton-line"
                    style={{ marginBottom: 12 }}
                  />
                ))}
              </div>
            ))}
          </div>
        </>
      )}

      {computed && (
        <>
          <div className="kpi-grid">
            <div className="kpi-card">
              <div className="kpi-label">Active Leads ({rangeLabel})</div>
              <div className="kpi-value">{computed.total_leads}</div>
            </div>
            <div className="kpi-card">
              <div className="kpi-label">Pipeline Value ({rangeLabel})</div>
              <div className="kpi-value">
                ₹{Number(computed.pipeline_value || 0).toLocaleString()}
              </div>
            </div>
            <div className="kpi-card">
              <div className="kpi-label">Calls ({rangeLabel})</div>
              <div className="kpi-value">{computed.calls_count}</div>
            </div>
            <div className="kpi-card">
              <div className="kpi-label">Missed Calls ({rangeLabel})</div>
              <div className="kpi-value" style={{ color: 'var(--danger)' }}>
                {computed.missed_calls}
              </div>
            </div>
            <div className="kpi-card">
              <div className="kpi-label">Overdue Meetings</div>
              <div className="kpi-value" style={{ color: 'var(--warning)' }}>
                {computed.followups_overdue}
              </div>
            </div>
          </div>

          <div className="two-col" style={{ marginBottom: 18 }}>
            <div className="card">
              <h3 style={{ marginTop: 0 }}>Pipeline Funnel (Leads by Stage)</h3>
              <div className="chart-list">
                {orderedStages.map((row) => (
                  <div
                    key={row.stage}
                    className="chart-row"
                    onClick={() => onSelectStage?.(row.stage)}
                    title={`View ${row.stage} leads`}
                  >
                    <div className="chart-row-head">
                      <span style={{ fontWeight: 600 }}>{row.stage}</span>
                      <span style={{ color: 'var(--text-muted)' }}>
                        <strong>{row.count}</strong> leads
                      </span>
                    </div>
                    <div className="chart-bar-track">
                      <div
                        className="chart-bar-fill"
                        style={{
                          width: `${row.count > 0 ? Math.max(4, (row.count / maxCount) * 100) : 0}%`,
                        }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className="card">
              <h3 style={{ marginTop: 0 }}>Deal Value by Stage</h3>
              <div className="chart-list">
                {orderedStages.map((row) => (
                  <div
                    key={row.stage}
                    className="chart-row"
                    onClick={() => onSelectStage?.(row.stage)}
                    title={`View ${row.stage} leads`}
                  >
                    <div className="chart-row-head">
                      <span style={{ fontWeight: 600 }}>{row.stage}</span>
                      <span style={{ color: 'var(--text-muted)' }}>
                        <strong>₹{Number(row.value || 0).toLocaleString()}</strong>
                      </span>
                    </div>
                    <div className="chart-bar-track">
                      <div
                        className="chart-bar-fill value-fill"
                        style={{
                          width: `${row.value > 0 ? Math.max(4, (row.value / maxValue) * 100) : 0}%`,
                        }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>

          <div className="card">
            <h3 style={{ marginTop: 0 }}>Team Performance ({rangeLabel})</h3>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Staff</th>
                    <th>Role</th>
                    <th>Leads Owned</th>
                    <th>Calls Today</th>
                    <th>Pipeline Value</th>
                  </tr>
                </thead>
                <tbody>
                  {(computed.staff_stats || []).map((s) => (
                    <tr key={s.id}>
                      <td>
                        <strong>{s.name}</strong>
                      </td>
                      <td>
                        <span className="badge">{s.role}</span>
                      </td>
                      <td>{s.leads_owned}</td>
                      <td>{s.calls_today}</td>
                      <td>₹{Number(s.pipeline_value || 0).toLocaleString()}</td>
                    </tr>
                  ))}
                  {(!computed.staff_stats || computed.staff_stats.length === 0) && (
                    <tr>
                      <td colSpan={5} style={{ color: 'var(--text-muted)' }}>
                        Team stats are visible to Admin and Operations roles.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
