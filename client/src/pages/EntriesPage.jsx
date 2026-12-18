import {
  ArchiveRestore,
  Calendar,
  CalendarClock,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Eye,
  EyeOff,
  FileSpreadsheet,
  FileText,
  Hash,
  History,
  Inbox,
  LayoutGrid,
  Layers,
  MapPin,
  Pencil,
  Plus,
  RotateCcw,
  Rows3,
  Search,
  ShieldAlert,
  Trash2,
  TrendingUp,
  AlertTriangle,
  CheckCircle2,
  ListFilter,
} from 'lucide-react';
import { initials } from '../components/Layout';
import RichTable, { TitleCell } from '../components/RichTable';
import { avatarTone, CATEGORY_ICON, timeAgo } from './Home';
import { fmtDateTime, HistoryModal } from '../components/EditHistory';
import PageHeader from '../components/PageHeader';
import { Fragment, useCallback, useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api, download, fmtDate, qs } from '../api';
import { useAuth } from '../auth/AuthContext';
import { useActivities, useJamaats, useJamiats, usePortal } from '../hooks';
import NotAvailable, { EmptyState } from '../components/NotAvailable';
import Alert from '../components/Alert';
import Modal from '../components/Modal';
import { confirmDialog } from '../components/Confirm';
import { SubAnswersView } from '../components/SubActivities';
import EntryForm from './EntryForm';
import { EXPORT_LAYOUTS, KINDS } from './entryKinds';
import { CATEGORIES, CATEGORY_STYLE, entryCategory, groupByCategory, isMovedActivity } from '../categories';
import { activityAllowed, allowedInJamiat, hasAccess, jamiatIdsFor } from '../access';
import { useLive } from '../live';

const emptyFilters = { q: '', user: '', jamiat: '', jamaat: '', category: '', activity: '', from: '', to: '' };

function SortHeader(props) {
  const active = props.sort.key === props.sortKey;
  return (
    <th className="th" aria-sort={active ? (props.sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'}>
      <SortButton {...props} />
    </th>
  );
}

function SortButton({ label, sortKey, sort, onSort }) {
  const active = sort.key === sortKey;
  return (
      <button
        type="button"
        onClick={() => onSort(sortKey)}
        title={`Sort by ${label}`}
        className={`group inline-flex items-center gap-1 [text-transform:inherit] hover:text-brand-600 ${
          active ? 'text-brand-600' : ''
        }`}
      >
        {label}
        <span className={active ? '' : 'text-slate-300 group-hover:text-brand-400'}>
          {active ? (sort.dir === 'asc' ? '▲' : '▼') : '↕'}
        </span>
      </button>
  );
}

/** Jamaats with no entry for the selected activity (the "Not filled" view). */
function NotFilledTable({ data, loading, needActivity, filters, canAdd, onAdd, title }) {
  const anyAdd = data.items.some((j) => canAdd(j.jamiat._id));
  const range = [filters.from && `from ${fmtDate(filters.from)}`, filters.to && `to ${fmtDate(filters.to)}`].filter(Boolean).join(' ');
  if (needActivity) {
    return (
      <div className="card flex flex-col items-center p-12 text-center">
        <div className="mb-4 flex h-16 w-16 items-center justify-center rounded-2xl bg-gradient-to-br from-amber-50 to-orange-50 text-amber-500 ring-1 ring-amber-100 dark:from-white/5 dark:to-white/5">
          <ListFilter className="h-7 w-7" />
        </div>
        <div className="font-bold text-slate-900">Pick an activity</div>
        <p className="mt-1 text-sm text-slate-500">Select an activity above to see which Jamaats have not filled it.</p>
      </div>
    );
  }
  return (
    <div>
      {data.activity && (
        <div className="mb-3 flex items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50 p-3.5 text-sm text-amber-800 dark:border-amber-400/20 dark:bg-amber-400/5">
          <AlertTriangle className="mt-px h-[18px] w-[18px] shrink-0" />
          <div>
            <b>{loading ? '…' : data.total ?? data.items.length}</b> Jamaat{(data.total ?? data.items.length) === 1 ? '' : 's'} with no {title} entry for <b>{data.activity.name}</b>
            {range && <> dated {range}</>}
          </div>
        </div>
      )}
      <RichTable
        rows={data.items}
        loading={loading}
        empty={{ icon: CheckCircle2, title: 'All done!', text: 'Every Jamaat has filled this activity.' }}
        columns={[
          {
            key: 'jamaat',
            label: 'Jamaat',
            primary: true,
            render: (j) => (
              <TitleCell
                name={j.name}
                title={j.name}
                subtitle={
                  <span className="inline-flex items-center gap-1">
                    <MapPin className="h-3 w-3" /> {j.jamiat?.name}
                  </span>
                }
              />
            ),
          },
          {
            key: 'status',
            label: 'Status',
            render: () => (
              <span className="badge bg-amber-50 text-amber-700">
                <AlertTriangle className="h-3 w-3" /> Not filled
              </span>
            ),
          },
        ]}
        actions={
          anyAdd
            ? (j) =>
                canAdd(j.jamiat._id) ? (
                  <button className="btn-secondary px-3 py-1.5 text-xs" onClick={() => onAdd(j)}>
                    <Plus /> Add entry
                  </button>
                ) : null
            : undefined
        }
      />
    </div>
  );
}

/** Summary tiles above the list: same filters as the list. */
function SummaryTiles({ summary, title }) {
  const tiles = [
    { icon: Hash, label: `Total ${title === 'Report' ? 'reports' : 'follow-ups'}`, value: summary?.total, tone: 'from-teal-400 to-teal-600 shadow-teal-500/30 dark:from-emerald-400 dark:to-emerald-600' },
    { icon: CalendarDays, label: 'Saved this month', value: summary?.thisMonth, tone: 'from-sky-400 to-sky-600 shadow-sky-500/30 dark:from-cyan-400 dark:to-cyan-600' },
    { icon: TrendingUp, label: 'Last 7 days', value: summary?.last7, tone: 'from-amber-300 to-orange-500 shadow-orange-500/30' },
    { icon: MapPin, label: 'Jamaats covered', value: summary?.jamaats, tone: 'from-rose-400 to-pink-600 shadow-pink-500/30 dark:from-fuchsia-400 dark:to-fuchsia-600' },
  ];
  return (
    <div className="mb-5 grid grid-cols-2 gap-3 xl:grid-cols-4">
      {tiles.map((t) => (
        <div key={t.label} className="card flex items-center gap-3 p-4">
          <div className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br text-white shadow-lg ${t.tone}`}>
            <t.icon className="h-5 w-5" />
          </div>
          <div className="min-w-0">
            <div className="text-2xl leading-tight font-extrabold text-slate-900 tabular-nums">{t.value === undefined ? '–' : t.value.toLocaleString('en-IN')}</div>
            <div className="truncate text-xs font-semibold text-slate-500">{t.label}</div>
          </div>
        </div>
      ))}
    </div>
  );
}

const activityName = (item) => item.customActivity || item.activity?.name;

/** Activity name, "new" tag and category chip. */
function ActivityInfo({ item, compact }) {
  const cat = entryCategory(item);
  const Icon = CATEGORY_ICON[cat];
  return (
    <div className="min-w-0">
      <div className={`font-semibold text-slate-800 ${compact ? 'text-sm' : ''}`}>
        {activityName(item)}
        {item.customActivity && <span className="badge ml-1.5 bg-accent-50 text-accent-700">new</span>}
      </div>
      {item.inPlaceOf && <div className="text-xs text-slate-500">in place of {item.inPlaceOf.name}</div>}
      {cat && (
        <span className={`badge mt-1.5 ${CATEGORY_STYLE[cat] || ''}`}>
          {Icon && <Icon className="h-3 w-3" />}
          {cat}
        </span>
      )}
    </div>
  );
}

/** The answers ticked on the entry, as chips (first few, then "+n"). */
function AnswerChips({ item, max = 2 }) {
  const a = item.activityAnswers || {};
  const list = [...(a.answers || []), ...(a.other ? ['Other'] : [])];
  if (!list.length) return <span className="text-xs text-slate-400">—</span>;
  return (
    <div className="flex flex-wrap gap-1">
      {list.slice(0, max).map((x) => (
        <span key={x} className="badge bg-emerald-50 text-emerald-700">
          <span className="h-1.5 w-1.5 rounded-full bg-current" />
          {x}
        </span>
      ))}
      {list.length > max && <span className="badge bg-slate-100 text-slate-600">+{list.length - max}</span>}
    </div>
  );
}

/**
 * The remarks picked on the entry, as chips (first few, then "+n"). Sub activity remarks are listed as
 * "Sub activity: remark".
 */
function RemarkChips({ item, max = 2 }) {
  const list = [
    ...(item.activityRemarks?.answers || []),
    ...(item.subRemarks || []).flatMap((s) => (s.answers || []).map((x) => `${s.name}: ${x}`)),
  ];
  if (!list.length) return <span className="text-xs text-slate-400">—</span>;
  return (
    <div className="flex flex-wrap gap-1" title={list.join('\n')}>
      {list.slice(0, max).map((x) => (
        <span key={x} className="badge bg-amber-50 text-amber-800">
          <span className="h-1.5 w-1.5 rounded-full bg-current" />
          {x}
        </span>
      ))}
      {list.length > max && <span className="badge bg-slate-100 text-slate-600">+{list.length - max}</span>}
    </div>
  );
}

function Person({ user, at, tone }) {
  if (!user) return <span className="text-xs text-slate-400">—</span>;
  return (
    <div className="flex items-center gap-2">
      <span className={`inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[10px] font-bold ${tone || avatarTone(user.name)}`}>{initials(user.name)}</span>
      <div className="min-w-0 leading-tight">
        <div className="truncate text-xs font-semibold text-slate-800">{user.name}</div>
        <div className="text-[11px] text-slate-400" title={fmtDateTime(at)}>{timeAgo(at)}</div>
      </div>
    </div>
  );
}

/** Everything about one entry: text boxes, extra activities, answers, history. */
function EntryDetails({ item, cfg, historyUrl }) {
  const [history, setHistory] = useState(false);
  return (
    <div className="grid gap-5 text-sm sm:grid-cols-2 lg:grid-cols-4">
      {cfg.textFields.map((f) => (
        <div key={f.key}>
          <div className="mb-1 text-[11px] font-bold tracking-wider text-slate-400 uppercase">{f.label}</div>
          <div className="break-words whitespace-pre-wrap text-slate-700">{item[f.key] || <span className="text-slate-400">—</span>}</div>
        </div>
      ))}
      <div>
        <div className="mb-1 text-[11px] font-bold tracking-wider text-slate-400 uppercase">Extra activities</div>
        {item.extraActivities.length === 0 ? (
          <span className="text-slate-400">—</span>
        ) : (
          <div className="flex flex-wrap gap-1.5">
            {item.extraActivities.map((e, i) => (
              <span key={i} className="rounded-lg border border-slate-200 bg-surface px-2 py-1 text-xs font-medium text-slate-700 dark:border-white/10">
                {e.name}
                {e.date && <span className="text-slate-400"> · {fmtDate(e.date)}</span>}
              </span>
            ))}
          </div>
        )}
      </div>
      <div className="sm:col-span-2 lg:col-span-1">
        <div className="mb-1 text-[11px] font-bold tracking-wider text-slate-400 uppercase">History</div>
        <ul className="space-y-1.5 text-xs text-slate-600">
          <li className="flex items-center gap-2">
            <span className="h-2 w-2 rounded-full bg-emerald-400" />
            Created by {item.createdBy?.name || '—'} · {fmtDateTime(item.createdAt)}
          </li>
          {item.updatedBy && (
            <li className="flex items-center gap-2">
              <span className="h-2 w-2 rounded-full bg-amber-400" />
              Edited by {item.updatedBy.name} · {fmtDateTime(item.editedAt || item.updatedAt)}
            </li>
          )}
          {item.deletedBy && (
            <li className="flex items-center gap-2">
              <span className="h-2 w-2 rounded-full bg-rose-500" />
              Deleted by {item.deletedBy.name} · {fmtDateTime(item.deletedAt)}
            </li>
          )}
        </ul>
        <button type="button" className="link-action mt-2 -ml-2 text-xs" onClick={() => setHistory(true)}>
          <History className="h-3.5 w-3.5" /> Full edit history
        </button>
        {history && <HistoryModal url={historyUrl} title="Edit history" onClose={() => setHistory(false)} />}
      </div>
      {(item.activityAnswers?.answers?.length > 0 ||
        item.activityAnswers?.other ||
        (item.subAnswers || []).length > 0 ||
        item.activityRemarks?.answers?.length > 0 ||
        (item.subRemarks || []).length > 0) && (
        <div className="sm:col-span-2 lg:col-span-4">
          <SubAnswersView item={item} />
        </div>
      )}
    </div>
  );
}

function RowActions({ item, isAdmin, showDeleted, onEdit, onDelete, onRestore, onToggle, open }) {
  return (
    <div className="inline-flex items-center gap-0.5">
      <button type="button" className="icon-btn" onClick={onToggle} title={open ? 'Hide details' : 'Show details'} aria-label="Details">
        {open ? <EyeOff /> : <Eye />}
      </button>
      {isAdmin && showDeleted && (
        <button type="button" className="link-action" onClick={() => onRestore(item)}>
          <ArchiveRestore className="h-4 w-4" /> Restore
        </button>
      )}
      {!isAdmin && item.can?.update && (
        <button type="button" className="icon-btn" onClick={() => onEdit(item)} title="Edit" aria-label="Edit">
          <Pencil />
        </button>
      )}
      {!isAdmin && item.can?.delete && (
        <button type="button" className="icon-btn danger" onClick={() => onDelete(item)} title="Delete" aria-label="Delete">
          <Trash2 />
        </button>
      )}
      {!isAdmin && !item.can?.update && !item.can?.delete && <span className="ml-1 text-[11px] text-slate-400">View only</span>}
    </div>
  );
}

/** Filled entries: rich table (click a row for details) or card grid. */
function EntryList({ items, loading, cfg, kind, layout, isAdmin, showDeleted, sort, toggleSort, onEdit, onDelete, onRestore }) {
  const [openId, setOpenId] = useState(null);
  const toggle = (id) => setOpenId((o) => (o === id ? null : id));
  const historyUrl = (item) => `${cfg.endpoint}/${item._id}/history`;
  const dateLabel = kind === 'report' ? 'Conducted' : 'Planned';
  const actions = { isAdmin, showDeleted, onEdit, onDelete, onRestore };

  if (loading) {
    return (
      <div className="card space-y-3 p-5">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="flex animate-pulse items-center gap-4">
            <div className="h-10 w-10 rounded-xl bg-slate-100" />
            <div className="flex-1 space-y-2">
              <div className="h-3 w-1/3 rounded bg-slate-100" />
              <div className="h-3 w-1/5 rounded bg-slate-100" />
            </div>
          </div>
        ))}
      </div>
    );
  }
  if (!items.length) {
    return (
      <div className="card flex flex-col items-center p-12 text-center">
        <div className="mb-4 flex h-16 w-16 items-center justify-center rounded-2xl bg-gradient-to-br from-brand-50 to-accent-50 text-accent-500 ring-1 ring-accent-100">
          <Inbox className="h-7 w-7" />
        </div>
        <div className="font-bold text-slate-900">No entries found</div>
        <p className="mt-1 text-sm text-slate-500">Try another filter, or add a new {cfg.title.toLowerCase()}.</p>
      </div>
    );
  }

  if (layout === 'cards') {
    return (
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
        {items.map((item) => {
          const open = openId === item._id;
          return (
            <div key={item._id} className={`card group relative flex flex-col overflow-hidden p-5 transition duration-200 hover:-translate-y-0.5 hover:shadow-lift ${open ? 'sm:col-span-2' : ''}`}>
              <div className="absolute inset-x-0 top-0 h-1 bg-grad" />
              <div className="flex items-start gap-3">
                <span className={`avatar ${avatarTone(item.jamaat?.name)}`}>{initials(item.jamaat?.name)}</span>
                <div className="min-w-0 flex-1">
                  <div className="truncate font-bold text-slate-900">{item.jamaat?.name}</div>
                  <div className="flex items-center gap-1 text-xs text-slate-500">
                    <MapPin className="h-3 w-3" /> {item.jamiat?.name}
                  </div>
                </div>
                <AnswerChips item={item} max={1} />
              </div>
              <div className="mt-4">
                <ActivityInfo item={item} compact />
              </div>
              {(item.activityRemarks?.answers?.length > 0 || (item.subRemarks || []).length > 0) && (
                <div className="mt-2 flex items-center gap-2">
                  <span className="text-xs text-slate-500">Remarks:</span>
                  <RemarkChips item={item} max={2} />
                </div>
              )}
              <div className="mt-3 flex items-center gap-2 text-sm text-slate-600">
                <Calendar className="h-4 w-4 text-slate-400" />
                {item[cfg.dateField] ? fmtDate(item[cfg.dateField]) : <span className="text-slate-400">No date</span>}
              </div>
              {!open && cfg.textFields.some((f) => item[f.key]) && (
                <p className="mt-2 line-clamp-2 text-xs text-slate-500">{cfg.textFields.map((f) => item[f.key]).filter(Boolean).join(' · ')}</p>
              )}
              {open && (
                <div className="mt-4 rounded-xl border-l-4 border-accent-400 bg-accent-50/60 p-4 dark:bg-white/[0.03]">
                  <EntryDetails item={item} cfg={cfg} historyUrl={historyUrl(item)} />
                </div>
              )}
              <div className="mt-auto flex items-center justify-between gap-2 border-t border-slate-100 pt-3 dark:border-white/10" style={{ marginTop: '1rem' }}>
                <Person user={item.createdBy} at={item.createdAt} />
                <RowActions item={item} {...actions} open={open} onToggle={() => toggle(item._id)} />
              </div>
            </div>
          );
        })}
      </div>
    );
  }

  const cols = 8 + (showDeleted ? 1 : 0);
  return (
    <div className="card overflow-hidden">
      <div className="overflow-x-auto">
        <table className="rich no-cards min-w-full">
          <thead>
            <tr>
              <th className="th w-10" />
              <th className="th">
                <span className="inline-flex items-center gap-3">
                  <SortButton label="Jamaat" sortKey="jamaat" sort={sort} onSort={toggleSort} />
                  <SortButton label="Jamiat" sortKey="jamiat" sort={sort} onSort={toggleSort} />
                </span>
              </th>
              <th className="th">Activity</th>
              <SortHeader label={dateLabel} sortKey="date" sort={sort} onSort={toggleSort} />
              <th className="th">Answer</th>
              <th className="th">Remarks</th>
              <th className="th">Created by</th>
              <th className="th">Edited by</th>
              {showDeleted && <th className="th">Deleted by</th>}
              <th className="th text-right">Actions</th>
            </tr>
          </thead>
          <tbody>
            {items.map((item, i) => {
              const open = openId === item._id;
              return (
                <Fragment key={item._id}>
                  <tr className={`data-row cursor-pointer ${i % 2 ? 'zebra' : ''} ${open ? '!bg-accent-50/70 dark:!bg-white/[0.04]' : ''}`} onClick={(e) => !e.target.closest('button, a') && toggle(item._id)}>
                    <td className="td w-10 pr-0 align-middle">
                      <ChevronRight className={`h-4 w-4 text-slate-400 transition ${open ? 'rotate-90 text-accent-500' : ''}`} />
                    </td>
                    <td className="td align-middle">
                      <div className="flex items-center gap-3">
                        <span className={`avatar ${avatarTone(item.jamaat?.name)}`}>{initials(item.jamaat?.name)}</span>
                        <div className="min-w-0">
                          <div className="font-semibold text-slate-900">{item.jamaat?.name}</div>
                          <div className="flex items-center gap-1 text-xs text-slate-500">
                            <MapPin className="h-3 w-3" /> {item.jamiat?.name}
                          </div>
                        </div>
                      </div>
                    </td>
                    <td className="td">
                      <ActivityInfo item={item} />
                    </td>
                    <td className="td align-middle whitespace-nowrap">
                      <span className="inline-flex items-center gap-1.5 text-slate-600">
                        <Calendar className="h-4 w-4 text-slate-400" />
                        {item[cfg.dateField] ? fmtDate(item[cfg.dateField]) : '—'}
                      </span>
                    </td>
                    <td className="td align-middle">
                      <AnswerChips item={item} />
                    </td>
                    <td className="td align-middle">
                      <RemarkChips item={item} />
                    </td>
                    <td className="td align-middle">
                      <Person user={item.createdBy} at={item.createdAt} />
                    </td>
                    <td className="td align-middle">
                      <Person user={item.updatedBy} at={item.editedAt || item.updatedAt} />
                    </td>
                    {showDeleted && (
                      <td className="td align-middle">
                        <Person user={item.deletedBy} at={item.deletedAt} tone="bg-rose-100 text-rose-700" />
                      </td>
                    )}
                    <td className="td text-right align-middle whitespace-nowrap">
                      <RowActions item={item} {...actions} open={open} onToggle={() => toggle(item._id)} />
                    </td>
                  </tr>
                  {open && (
                    <tr>
                      <td colSpan={cols} className="p-0">
                        <div className="m-3 mt-1 animate-pop rounded-xl border-l-4 border-accent-400 bg-accent-50/60 p-5 dark:bg-white/[0.03]">
                          <EntryDetails item={item} cfg={cfg} historyUrl={historyUrl(item)} />
                        </div>
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export default function EntriesPage({ kind }) {
  const cfg = KINDS[kind];
  const { user, isAdmin } = useAuth();
  // A JC needs a full Jamiat or an active limited grant for this module.
  const noAccess = !isAdmin && !hasAccess(user, cfg.activityType);
  const canCreate = !isAdmin && jamiatIdsFor(user, cfg.activityType, 'create').size > 0;
  // Report / Follow-up Bulk: JCs who can add or edit entries here.
  const canBulk = !isAdmin && (canCreate || jamiatIdsFor(user, cfg.activityType, 'update').size > 0);

  const portal = usePortal();
  const hidden = !isAdmin && !(kind === 'report' ? portal.showReport : portal.showFollowUp);
  const [filters, setFilters] = useState(emptyFilters);
  // Jamaat name search: typed text, applied to the filters after a short pause.
  const [search, setSearch] = useState('');
  useEffect(() => {
    const t = setTimeout(() => {
      const q = search.trim();
      setFilters((f) => (f.q === q ? f : { ...f, q }));
      setPage(1);
    }, 350);
    return () => clearTimeout(t);
  }, [search]);
  const [page, setPage] = useState(1);
  const [data, setData] = useState({ items: [], total: 0, pages: 1 });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [editing, setEditing] = useState(null); // null | 'new' | item
  const [exporting, setExporting] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [exportLayout, setExportLayout] = useState('all');
  const [showDeleted, setShowDeleted] = useState(false); // Super Admin: view soft-deleted entries
  const [sort, setSort] = useState({ key: '', dir: 'asc' });
  // Table or card grid; remembered per device. Default: table on desktop, cards on phones.
  const [layout, setLayoutState] = useState(() => {
    try {
      const saved = localStorage.getItem('entriesLayout');
      if (saved === 'table' || saved === 'cards') return saved;
    } catch {
      /* ignore */
    }
    return window.matchMedia('(max-width: 767px)').matches ? 'cards' : 'table';
  });
  const setLayout = (v) => {
    setLayoutState(v);
    try {
      localStorage.setItem('entriesLayout', v);
    } catch {
      /* ignore */
    }
  };
  const [summary, setSummary] = useState(null);
  // Links from Home / the phone "+" button: ?add=1 opens the Add form, ?q= searches a Jamaat.
  const [params, setParams] = useSearchParams();
  // 'filled': entries (default). 'notFilled': Jamaats with no entry for the selected activity.
  const [view, setView] = useState('filled');
  const notFilled = view === 'notFilled';
  const needActivity = notFilled && !filters.activity;

  const jamiats = useJamiats();
  const singleJamiat = jamiats.length === 1 ? jamiats[0] : null;

  useEffect(() => {
    if (singleJamiat && filters.jamiat !== singleJamiat._id) {
      setFilters((f) => ({ ...f, jamiat: singleJamiat._id }));
    }
  }, [singleJamiat, filters.jamiat]);

  const jamaats = useJamaats(filters.jamiat);
  // Super Admin: JCs (active + inactive) for the "user" filter.
  const [jcUsers, setJcUsers] = useState([]);
  const loadUsers = useCallback(() => {
    if (!isAdmin) return;
    api
      .get('/users')
      .then(({ users }) =>
        setJcUsers(
          users
            .filter((u) => u.role === 'JC')
            .sort((a, b) => (a.isActive === b.isActive ? a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }) : a.isActive ? -1 : 1))
        )
      )
      .catch(() => setJcUsers([]));
  }, [isAdmin]);
  useEffect(() => loadUsers(), [loadUsers]);
  useLive(['users'], loadUsers);
  const activities = useActivities(cfg.activityType);
  // JC Follow-up tab: moved activities live only in "Ready for Report".
  const hideMoved = !isAdmin && kind === 'followup';
  const activityGroups = groupByCategory(
    activities.filter((a) => (!filters.category || a.category === filters.category) && !(hideMoved && isMovedActivity(a)))
  );

  // `silent`: live refresh, keeps the table on screen instead of showing "Loading…".
  const load = useCallback(async (silent = false) => {
    setError('');
    if (view === 'notFilled' && !filters.activity) {
      setData({ items: [], total: 0, pages: 1 });
      setLoading(false);
      return;
    }
    if (!silent) setLoading(true);
    try {
      if (view === 'notFilled') {
        const { q, user: byUser, jamiat, jamaat, activity, from, to } = filters;
        setData(await api.get(`${cfg.endpoint}/not-filled${qs({ q, user: byUser, jamiat, jamaat, activity, from, to, page, limit: 20 })}`));
      } else {
        const [list, sum] = await Promise.all([
          api.get(`${cfg.endpoint}${qs({ ...filters, page, limit: 20, deleted: showDeleted ? 'true' : '', sortBy: sort.key, sortDir: sort.dir })}`),
          showDeleted ? null : api.get(`${cfg.endpoint}/summary${qs({ ...filters, recent: 1 })}`).catch(() => null),
        ]);
        setData(list);
        setSummary(sum);
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, [cfg.endpoint, filters, page, showDeleted, sort, view]);

  useEffect(() => {
    load();
  }, [load]);

  // Someone added / edited / deleted an entry, or access / activities changed: refresh in place.
  useLive(['entries', 'activities', 'masters', 'me', 'users'], () => load(true));

  const setFilter = (key) => (e) => {
    const value = e.target.value;
    setPage(1);
    setFilters((f) => ({ ...f, [key]: value, ...(key === 'jamiat' ? { jamaat: '' } : {}), ...(key === 'category' ? { activity: '' } : {}) }));
  };

  useEffect(() => {
    const add = params.get('add');
    const q = params.get('q');
    if (!add && q === null) return;
    if (add && canCreate) setEditing('new');
    if (q !== null) setSearch(q);
    setParams({}, { replace: true });
  }, [params, setParams, canCreate]);

  const toggleSort = (key) => {
    setPage(1);
    setSort((s) => {
      if (s.key !== key) return { key, dir: 'asc' };
      if (s.dir === 'asc') return { key, dir: 'desc' };
      return { key: '', dir: 'asc' };
    });
  };

  const onRestore = async (item) => {
    setError('');
    try {
      await api.post(`${cfg.endpoint}/${item._id}/restore`);
      load();
    } catch (err) {
      setError(err.message);
    }
  };

  const onDelete = async (item) => {
    if (!(await confirmDialog({ title: `Delete this ${cfg.title.toLowerCase()} entry?`, message: `${activityName(item)} for ${item.jamaat?.name}. The Super Admin can restore it.`, confirmText: 'Delete', tone: 'danger' }))) return;
    try {
      await api.del(`${cfg.endpoint}/${item._id}`);
      load();
    } catch (err) {
      setError(err.message);
    }
  };

  const switchView = (next) => {
    if (next === view) return;
    setData({ items: [], total: 0, pages: 1 });
    setView(next);
    setPage(1);
    setShowDeleted(false);
  };

  const onExportNotFilled = async () => {
    setExporting(true);
    try {
      const { q, user: byUser, jamiat, jamaat, activity, from, to } = filters;
      await download(`${cfg.endpoint}/not-filled/export${qs({ q, user: byUser, jamiat, jamaat, activity, from, to })}`, 'Not_filled.xlsx');
    } catch (err) {
      setError(err.message);
    } finally {
      setExporting(false);
    }
  };

  const onExport = async () => {
    setExporting(true);
    setExportOpen(false);
    try {
      await download(`${cfg.endpoint}/export${qs({ ...filters, layout: exportLayout })}`, cfg.exportName);
    } catch (err) {
      setError(err.message);
    } finally {
      setExporting(false);
    }
  };

  const onSaved = () => {
    setEditing(null);
    load();
  };

  // A JC without any Jamiat has no access until the Super Admin assigns one.
  if (hidden) return <NotAvailable title={cfg.title} />;

  if (noAccess) {
    return <EmptyState icon={ShieldAlert} tone="amber" title="No access" text={`No Jamiat has been assigned to you for ${cfg.title} (or your limited access has ended), so you cannot view or enter ${cfg.title} data. Please contact the Super Admin.`} note="Once a Jamiat is assigned, reload this page." />;
  }

  return (
    <div>
      <PageHeader icon={kind === 'report' ? FileText : CalendarClock} title={cfg.title} subtitle={cfg.subtitle}>
          <div className="chip-group" role="group" aria-label="Show">
            {[
              ['filled', 'Filled'],
              ['notFilled', 'Not filled'],
            ].map(([v, label]) => (
              <button key={v} type="button" aria-pressed={view === v} onClick={() => switchView(v)}>
                {label}
              </button>
            ))}
          </div>
          {!notFilled && (
            <div className="chip-group" role="group" aria-label="Layout">
              <button type="button" aria-pressed={layout === 'table'} onClick={() => setLayout('table')} title="Table">
                <Rows3 /> <span className="hidden sm:inline">Table</span>
              </button>
              <button type="button" aria-pressed={layout === 'cards'} onClick={() => setLayout('cards')} title="Cards">
                <LayoutGrid /> <span className="hidden sm:inline">Cards</span>
              </button>
            </div>
          )}
          {isAdmin && !notFilled && (
            <label className="flex cursor-pointer items-center gap-2 rounded-xl border border-slate-200 bg-surface px-3.5 py-2.5 text-sm font-medium text-slate-700 shadow-xs">
              <input
                type="checkbox"
                checked={showDeleted}
                onChange={(e) => {
                  setShowDeleted(e.target.checked);
                  setPage(1);
                }}
              />
              Show deleted entries
            </label>
          )}
          {isAdmin && notFilled && (
            <button className="btn-secondary" onClick={onExportNotFilled} disabled={exporting || needActivity}>
              <FileSpreadsheet /> {exporting ? 'Exporting…' : 'Export to Excel'}
            </button>
          )}
          {isAdmin && !showDeleted && !notFilled && (
            <button className="btn-secondary" onClick={() => setExportOpen(true)} disabled={exporting}>
              <FileSpreadsheet /> {exporting ? 'Exporting…' : 'Export to Excel'}
            </button>
          )}
          {canBulk && (
            <Link to={kind === 'report' ? '/report/bulk' : '/follow-up/bulk'} className="btn-secondary">
              <Layers /> Bulk
            </Link>
          )}
          {canCreate && (
            <button className="btn-primary" onClick={() => setEditing('new')}>
              <Plus /> Add {cfg.title}
            </button>
          )}
      </PageHeader>

      <div className={`card mb-5 grid gap-3 p-4 sm:grid-cols-2 ${isAdmin ? 'lg:grid-cols-8' : 'lg:grid-cols-7'}`}>
        <div className={`relative sm:col-span-2 ${isAdmin ? 'lg:col-span-8' : 'lg:col-span-7'}`}>
          <Search className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-slate-400" aria-hidden="true" />
          <input
            type="search"
            className="input pl-10"
            placeholder="Search Jamaat by name"
            aria-label="Search Jamaat by name"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        {isAdmin && (
          <select
            className="input"
            value={filters.user}
            onChange={setFilter('user')}
            title={notFilled ? 'Only Jamaats of the Jamiats assigned to this user' : 'Entries created or edited by this user'}
          >
            <option value="">All Users</option>
            {jcUsers.map((u) => (
              <option key={u._id} value={u._id}>
                {u.name} ({u.mobile}){u.isActive ? '' : ' (inactive)'}
              </option>
            ))}
          </select>
        )}
        <select className="input" value={filters.jamiat} onChange={setFilter('jamiat')} disabled={!!singleJamiat}>
          {!singleJamiat && <option value="">All Jamiats</option>}
          {jamiats.map((j) => (
            <option key={j._id} value={j._id}>{j.name}</option>
          ))}
        </select>
        <select className="input" value={filters.jamaat} onChange={setFilter('jamaat')} disabled={!filters.jamiat}>
          <option value="">All Jamaats</option>
          {jamaats.map((j) => (
            <option key={j._id} value={j._id}>{j.name}</option>
          ))}
        </select>
        <select className="input" value={filters.category} onChange={setFilter('category')}>
          <option value="">All Categories</option>
          {CATEGORIES.map((c) => (
            <option key={c} value={c}>{c}</option>
          ))}
        </select>
        <select
          className={`input ${needActivity ? 'border-amber-400 ring-1 ring-amber-300' : ''}`}
          value={filters.activity}
          onChange={setFilter('activity')}
        >
          <option value="">{notFilled ? 'Select an activity' : 'All Activities'}</option>
          {activityGroups.map((g) => (
            <optgroup key={g.category} label={g.category}>
              {g.items.map((a) => (
                <option key={a._id} value={a._id}>{a.name}</option>
              ))}
            </optgroup>
          ))}
        </select>
        <input type="date" className="input" title="From date" value={filters.from} onChange={setFilter('from')} />
        <input type="date" className="input" title="To date" value={filters.to} onChange={setFilter('to')} />
        <button
          className="btn-secondary"
          onClick={() => {
            setFilters({ ...emptyFilters, jamiat: singleJamiat?._id || '' });
            setSearch('');
            setSort({key: '', dir: 'asc'});
            setPage(1);
          }}
        >
          <RotateCcw /> Reset
        </button>
      </div>

      <Alert>{error}</Alert>

      {notFilled ? (
        <NotFilledTable
          data={data}
          loading={loading}
          needActivity={needActivity}
          filters={filters}
          canAdd={(jamiatId) => {
            // JC only, and only where they may add this activity (moved activities come from "Ready for Report").
            const act = activities.find((a) => a._id === filters.activity);
            return (
              !isAdmin &&
              Boolean(act) &&
              act.isActive !== false &&
              !isMovedActivity(act) &&
              jamiatIdsFor(user, cfg.activityType, 'create').has(String(jamiatId)) &&
              activityAllowed(allowedInJamiat(user, cfg.activityType, 'create', jamiatId), act)
            );
          }}
          onAdd={(j) => setEditing({ prefill: { jamiat: j.jamiat._id, jamaat: j._id, activity: filters.activity } })}
          title={cfg.title}
        />
      ) : (
      <>
        {!showDeleted && <SummaryTiles summary={summary} title={cfg.title} />}
        <EntryList
          items={data.items}
          loading={loading}
          cfg={cfg}
          kind={kind}
          layout={layout}
          isAdmin={isAdmin}
          showDeleted={showDeleted}
          sort={sort}
          toggleSort={toggleSort}
          onEdit={setEditing}
          onDelete={onDelete}
          onRestore={onRestore}
        />
      </>
      )}

      <div className="mt-4 flex flex-wrap items-center justify-between gap-3 text-sm text-slate-600">
        <span className="stat-pill">
          {notFilled
            ? needActivity
              ? ''
              : `${data.total} of ${data.jamaats ?? 0} Jamaat${data.jamaats === 1 ? '' : 's'} not filled`
            : `${data.total} entr${data.total === 1 ? 'y' : 'ies'}`}
        </span>
        <div className="flex items-center gap-2">
          <button className="btn-secondary px-3" disabled={page <= 1} onClick={() => setPage((p) => p - 1)} aria-label="Previous page"><ChevronLeft /><span className="hidden sm:inline">Prev</span></button>
          <span className="font-medium">Page {data.page || page} of {data.pages}</span>
          <button className="btn-secondary px-3" disabled={page >= data.pages} onClick={() => setPage((p) => p + 1)} aria-label="Next page"><span className="hidden sm:inline">Next</span><ChevronRight /></button>
        </div>
      </div>

      {exportOpen && (
        <Modal title="Export to Excel" onClose={() => setExportOpen(false)}>
          <div className="space-y-3 text-sm">
            <p className="text-slate-600">How should the data be arranged? The current filters apply.</p>
            {EXPORT_LAYOUTS.map((o) => (
              <label key={o.value} className="flex items-start gap-2">
                <input
                  type="radio"
                  className="mt-1"
                  name="export-layout"
                  checked={exportLayout === o.value}
                  onChange={() => setExportLayout(o.value)}
                />
                <span>
                  <b>{o.label}</b>
                  <span className="block text-xs text-slate-500">{o.hint}</span>
                </span>
              </label>
            ))}
            <div className="flex justify-end gap-2 border-t border-slate-200 pt-3">
              <button type="button" className="btn-secondary" onClick={() => setExportOpen(false)}>
                Cancel
              </button>
              <button type="button" className="btn-primary" onClick={onExport}>
                Download
              </button>
            </div>
          </div>
        </Modal>
      )}
      {editing && (
        <Modal title={`${editing === 'new' || editing.prefill ? 'Add' : 'Edit'} ${cfg.title}`} onClose={() => setEditing(null)} wide>
          <EntryForm
            kind={kind}
            initial={editing === 'new' || editing.prefill ? null : editing}
            prefill={editing.prefill}
            onSaved={onSaved}
            onCancel={() => setEditing(null)}
          />
        </Modal>
      )}
    </div>
  );
}
