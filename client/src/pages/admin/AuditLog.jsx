import {
  Activity,
  ArchiveRestore,
  ArrowLeftRight,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Clock,
  KeyRound,
  LogIn,
  LogOut,
  Pencil,
  Plus,
  RotateCcw,
  ScrollText,
  Search,
  ShieldAlert,
  Trash2,
} from 'lucide-react';
import RichTable, { Avatar, StatTiles } from '../../components/RichTable';
import PageHeader from '../../components/PageHeader';
import { Fragment, useCallback, useEffect, useState } from 'react';
import { api, qs } from '../../api';
import Alert from '../../components/Alert';
import { useLive } from '../../live';

const emptyFilters = { entity: '', action: '', from: '', to: '', q: '' };

const ACTION_LABEL = {
  CREATE: 'Created',
  UPDATE: 'Updated',
  DELETE: 'Deleted',
  RESTORE: 'Restored',
  TRANSFER: 'Transferred',
  LOGIN: 'Login',
  LOGIN_FAILED: 'Login failed',
  LOGOUT: 'Logout',
  PASSWORD_CHANGE: 'Password changed',
};

const ACTION_STYLE = {
  CREATE: 'bg-emerald-50 text-emerald-700',
  UPDATE: 'bg-sky-50 text-sky-700',
  DELETE: 'bg-rose-50 text-rose-700',
  RESTORE: 'bg-teal-50 text-teal-700',
  TRANSFER: 'bg-amber-50 text-amber-700',
  LOGIN: 'bg-indigo-50 text-indigo-700',
  LOGOUT: 'bg-slate-100 text-slate-600',
  LOGIN_FAILED: 'bg-rose-50 text-rose-700',
  PASSWORD_CHANGE: 'bg-violet-50 text-violet-700',
};

const ACTION_ICON = {
  CREATE: Plus,
  UPDATE: Pencil,
  DELETE: Trash2,
  RESTORE: ArchiveRestore,
  TRANSFER: ArrowLeftRight,
  LOGIN: LogIn,
  LOGOUT: LogOut,
  LOGIN_FAILED: ShieldAlert,
  PASSWORD_CHANGE: KeyRound,
};

const fmtTime = (v) =>
  new Date(v).toLocaleString('en-IN', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit' });

const show = (v) => (v === null || v === undefined || v === '' ? <span className="text-slate-400">—</span> : String(v));

/** Before/after detail for one log entry. */
function Details({ item }) {
  if (item.changes?.length) {
    return (
      <div className="space-y-2">
        <div className="text-[11px] font-bold tracking-wider text-slate-500 uppercase">Changes ({item.changes.length})</div>
        {item.changes.map((c) => (
          <div key={c.field} className="grid gap-2 rounded-lg bg-surface p-3 text-xs ring-1 ring-slate-200/70 sm:grid-cols-[10rem_1fr_1fr] dark:ring-white/10">
            <div className="font-bold text-slate-700">{c.field}</div>
            <div className="rounded-md bg-rose-50 px-2 py-1 whitespace-pre-wrap text-rose-700 line-through decoration-rose-300 dark:bg-rose-500/10">{show(c.from)}</div>
            <div className="rounded-md bg-emerald-50 px-2 py-1 whitespace-pre-wrap text-emerald-700 dark:bg-emerald-500/10">{show(c.to)}</div>
          </div>
        ))}
      </div>
    );
  }
  const snap = item.after || item.before;
  if (!snap) return <div className="text-xs text-slate-500">No further details.</div>;
  return (
    <div>
      <div className="mb-2 text-[11px] font-bold tracking-wider text-slate-500 uppercase">{item.after ? 'Saved data' : 'Data at the time of deletion'}</div>
      <dl className="grid gap-x-4 gap-y-1.5 text-xs sm:grid-cols-[max-content_1fr]">
        {Object.entries(snap).map(([k, v]) => (
          <Fragment key={k}>
            <dt className="font-bold text-slate-600">{k}</dt>
            <dd className="whitespace-pre-wrap text-slate-800">{show(v)}</dd>
          </Fragment>
        ))}
      </dl>
    </div>
  );
}

export default function AuditLog() {
  const [filters, setFilters] = useState(emptyFilters);
  const [page, setPage] = useState(1);
  const [data, setData] = useState({ items: [], total: 0, pages: 1, entities: [], actions: [] });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    setError('');
    try {
      setData(await api.get(`/audit${qs({ ...filters, page, limit: 50 })}`));
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, [filters, page]);

  useEffect(() => {
    load();
  }, [load]);

  useLive(['audit'], () => load(true), 1000);

  const setFilter = (key) => (e) => {
    setPage(1);
    setFilters((f) => ({ ...f, [key]: e.target.value }));
  };

  return (
    <div>
      <PageHeader icon={ScrollText} title="Audit Log" subtitle="Every change in the system: who did it, when, and the previous and new values" />

      <StatTiles
        tiles={[
          { icon: Clock, label: 'Events today', value: data.stats?.today, tone: 'teal' },
          { icon: CalendarDays, label: 'Last 7 days', value: data.stats?.week, tone: 'sky' },
          { icon: Trash2, label: 'Deletes (7 days)', value: data.stats?.deletes, tone: 'rose' },
          { icon: ShieldAlert, label: 'Failed logins (7 days)', value: data.stats?.failedLogins, tone: 'amber' },
        ]}
      />

      <div className="card mb-4 grid gap-3 p-4 sm:grid-cols-2 lg:grid-cols-6">
        <select className="input" value={filters.entity} onChange={setFilter('entity')}>
          <option value="">All types</option>
          {data.entities.map((e) => (
            <option key={e} value={e}>{e === 'Auth' ? 'Login / Password' : e}</option>
          ))}
        </select>
        <select className="input" value={filters.action} onChange={setFilter('action')}>
          <option value="">All actions</option>
          {data.actions.map((a) => (
            <option key={a} value={a}>{ACTION_LABEL[a] || a}</option>
          ))}
        </select>
        <input type="date" className="input" title="From date" value={filters.from} onChange={setFilter('from')} />
        <input type="date" className="input" title="To date" value={filters.to} onChange={setFilter('to')} />
        <div className="relative">
          <Search className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input className="input pl-10" placeholder="Search user or text" value={filters.q} onChange={setFilter('q')} />
        </div>
        <button
          className="btn-secondary"
          onClick={() => {
            setFilters(emptyFilters);
            setPage(1);
          }}
        >
          <RotateCcw /> Reset
        </button>
      </div>

      <Alert>{error}</Alert>

      <RichTable
        rows={data.items}
        loading={loading}
        empty={{ icon: ScrollText, title: 'No log entries', text: 'Try another filter or date range.' }}
        columns={[
          {
            key: 'what',
            label: 'What happened',
            primary: true,
            render: (item) => {
              const Icon = ACTION_ICON[item.action] || Activity;
              return (
                <div className="flex items-center gap-3">
                  <Avatar icon={Icon} tone={ACTION_STYLE[item.action] || 'bg-slate-100 text-slate-600'} />
                  <div className="min-w-0">
                    <div className="text-sm font-semibold text-slate-900">{item.summary}</div>
                    <div className="mt-0.5 flex flex-wrap items-center gap-1.5">
                      <span className={`badge ${ACTION_STYLE[item.action] || 'bg-slate-100 text-slate-600'}`}>{ACTION_LABEL[item.action] || item.action}</span>
                      <span className="badge bg-slate-100 text-slate-600">{item.entity === 'Auth' ? 'Login' : item.entity}</span>
                    </div>
                  </div>
                </div>
              );
            },
          },
          {
            key: 'user',
            label: 'User',
            render: (item) =>
              item.actorName ? (
                <div className="flex items-center justify-end gap-2.5 md:justify-start">
                  <Avatar name={item.actorName} className="!h-8 !w-8 !rounded-lg text-[10px]" />
                  <div className="min-w-0 text-left">
                    <div className="text-sm font-semibold text-slate-800">{item.actorName}</div>
                    {item.actorMobile && <div className="text-xs text-slate-500">{item.actorMobile}</div>}
                  </div>
                </div>
              ) : (
                <span className="text-slate-400">—</span>
              ),
          },
          {
            key: 'at',
            label: 'Date & time',
            className: 'whitespace-nowrap',
            render: (item) => {
              const [d, t] = fmtTime(item.at).split(', ');
              return (
                <div>
                  <div className="text-sm font-semibold text-slate-700">{d}</div>
                  <div className="text-xs text-slate-500">{t}</div>
                </div>
              );
            },
          },
        ]}
        details={(item) => (item.changes?.length || item.before || item.after ? <Details item={item} /> : null)}
      />

      <div className="mt-3 flex items-center justify-between text-sm text-slate-600">
        <span>{data.total} entries</span>
        <div className="flex items-center gap-2">
          <button className="btn-secondary px-3" disabled={page <= 1} onClick={() => setPage((p) => p - 1)} aria-label="Previous page"><ChevronLeft /><span className="hidden sm:inline">Prev</span></button>
          <span>Page {data.page || page} of {data.pages}</span>
          <button className="btn-secondary px-3" disabled={page >= data.pages} onClick={() => setPage((p) => p + 1)} aria-label="Next page"><span className="hidden sm:inline">Next</span><ChevronRight /></button>
        </div>
      </div>
    </div>
  );
}
