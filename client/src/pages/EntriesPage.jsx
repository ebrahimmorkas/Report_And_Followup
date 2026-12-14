import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, download, fmtDate, qs } from '../api';
import { useAuth } from '../auth/AuthContext';
import { useActivities, useJamaats, useJamiats, usePortal } from '../hooks';
import NotAvailable from '../components/NotAvailable';
import Alert from '../components/Alert';
import Modal from '../components/Modal';
import { SubAnswersLink } from '../components/SubActivities';
import EntryForm from './EntryForm';
import { EditedByCell } from '../components/EditHistory';
import { EXPORT_LAYOUTS, KINDS } from './entryKinds';
import { CATEGORIES, CATEGORY_STYLE, entryCategory, groupByCategory, isMovedActivity } from '../categories';
import { activityAllowed, allowedInJamiat, hasAccess, jamiatIdsFor } from '../access';
import { useLive } from '../live';

const emptyFilters = { q: '', user: '', jamiat: '', jamaat: '', category: '', activity: '', from: '', to: '' };

function SortHeader({ label, sortKey, sort, onSort }) {
  const active = sort.key === sortKey;
  return (
    <th className="th" aria-sort={active ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'}>
      <button
        type="button"
        onClick={() => onSort(sortKey)}
        title={`Sort by ${label}`}
        className={`group inline-flex items-center gap-1 [text-transform:inherit] hover:text-indigo-600 ${
          active ? 'text-indigo-600' : ''
        }`}
      >
        {label}
        <span className={active ? '' : 'text-slate-300 group-hover:text-indigo-400'}>
          {active ? (sort.dir === 'asc' ? '▲' : '▼') : '↕'}
        </span>
      </button>
    </th>
  );
}

/** Jamaats with no entry for the selected activity (the "Not filled" view). */
function NotFilledTable({ data, loading, needActivity, filters, canAdd, onAdd, title }) {
  const anyAdd = data.items.some((j) => canAdd(j.jamiat._id));
  const colCount = anyAdd ? 3 : 2;
  const range = [filters.from && `from ${fmtDate(filters.from)}`, filters.to && `to ${fmtDate(filters.to)}`].filter(Boolean).join(' ');
  return (
    <div className="card overflow-x-auto">
      {!needActivity && data.activity && (
        <div className="border-b border-slate-200 bg-amber-50 px-4 py-2 text-sm text-amber-800">
          Jamaats with no {title} entry for <b>{data.activity.name}</b>
          {range && <> dated {range}</>}
        </div>
      )}
      <table className="min-w-full divide-y divide-slate-200">
        <thead className="bg-slate-50">
          <tr>
            <th className="th">Jamiat</th>
            <th className="th">Jamaat</th>
            {anyAdd && <th className="th text-right">Actions</th>}
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {needActivity && (
            <tr><td className="td py-8 text-center text-slate-500" colSpan={colCount}>Select an activity above to see which Jamaats have not filled it.</td></tr>
          )}
          {!needActivity && loading && (
            <tr><td className="td py-8 text-center text-slate-400" colSpan={colCount}>Loading…</td></tr>
          )}
          {!needActivity && !loading && data.items.length === 0 && (
            <tr><td className="td py-8 text-center text-emerald-600" colSpan={colCount}>Every Jamaat has filled this activity</td></tr>
          )}
          {!needActivity &&
            !loading &&
            data.items.map((j) => (
              <tr key={j._id} className="hover:bg-slate-50">
                <td className="td">{j.jamiat?.name}</td>
                <td className="td font-medium">{j.name}</td>
                {anyAdd && (
                  <td className="td whitespace-nowrap text-right">
                    {canAdd(j.jamiat._id) && (
                      <button className="text-indigo-600 hover:underline" onClick={() => onAdd(j)}>+ Add</button>
                    )}
                  </td>
                )}
              </tr>
            ))}
        </tbody>
      </table>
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
  // 'filled': entries (default). 'notFilled': Jamaats with no entry for the selected activity.
  const [view, setView] = useState('filled');
  const notFilled = view === 'notFilled';
  const needActivity = notFilled && !filters.activity;

  const hasActions = !isAdmin || showDeleted;
  const colCount = 7 + cfg.textFields.length + (showDeleted ? 1 : 0) + (hasActions ? 1 : 0);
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
        setData(await api.get(`${cfg.endpoint}${qs({ ...filters, page, limit: 20, deleted: showDeleted ? 'true' : '', sortBy: sort.key, sortDir: sort.dir })}`));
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
    if (!window.confirm(`Delete this ${cfg.title.toLowerCase()} entry for ${item.jamaat?.name}? The Super Admin can restore it.`)) return;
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
    return (
      <div className="card mx-auto mt-10 max-w-lg p-8 text-center">
        <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-amber-100 text-2xl font-bold text-amber-600">!</div>
        <h1 className="text-lg font-semibold">No access</h1>
        <p className="mt-2 text-sm text-slate-600">
          No Jamiat has been assigned to you for {cfg.title} (or your limited access has ended), so you cannot view or enter{' '}
          {cfg.title} data. Please contact the Super Admin.
        </p>
        <p className="mt-2 text-xs text-slate-400">Once a Jamiat is assigned, reload this page.</p>
      </div>
    );
  }

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold">{cfg.title}</h1>
          <p className="text-sm text-slate-500">{cfg.subtitle}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex overflow-hidden rounded-md border border-slate-300 bg-white text-sm" role="group" aria-label="Show">
            {[
              ['filled', 'Filled'],
              ['notFilled', 'Not filled'],
            ].map(([v, label]) => (
              <button
                key={v}
                type="button"
                aria-pressed={view === v}
                onClick={() => switchView(v)}
                className={`px-3 py-2 ${view === v ? 'bg-indigo-600 text-white' : 'text-slate-700 hover:bg-slate-50'}`}
              >
                {label}
              </button>
            ))}
          </div>
          {isAdmin && !notFilled && (
            <label className="flex items-center gap-2 rounded-md border border-slate-300 bg-white px-3 py-2 text-sm">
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
              {exporting ? 'Exporting…' : 'Export to Excel'}
            </button>
          )}
          {isAdmin && !showDeleted && !notFilled && (
            <button className="btn-secondary" onClick={() => setExportOpen(true)} disabled={exporting}>
              {exporting ? 'Exporting…' : 'Export to Excel'}
            </button>
          )}
          {canBulk && (
            <Link to={kind === 'report' ? '/report/bulk' : '/follow-up/bulk'} className="btn-secondary">
              Bulk
            </Link>
          )}
          {canCreate && (
            <button className="btn-primary" onClick={() => setEditing('new')}>
              + Add {cfg.title}
            </button>
          )}
        </div>
      </div>

      <div className={`card mb-4 grid gap-3 p-4 sm:grid-cols-2 ${isAdmin ? 'lg:grid-cols-8' : 'lg:grid-cols-7'}`}>
        <div className={`relative sm:col-span-2 ${isAdmin ? 'lg:col-span-8' : 'lg:col-span-7'}`}>
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" aria-hidden="true">
            <circle cx="11" cy="11" r="7" />
            <path d="M20 20l-3.5-3.5" />
          </svg>
          <input
            type="search"
            className="input pl-9"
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
          Reset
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
      <div className="card overflow-x-auto">
        <table className="min-w-full divide-y divide-slate-200">
          <thead className="bg-slate-50">
            <tr>
              <SortHeader label="Jamiat" sortKey="jamiat" sort={sort} onSort={toggleSort} />
              <SortHeader label="Jamaat" sortKey="jamaat" sort={sort} onSort={toggleSort} />
              <th className="th">Activity</th>
              <SortHeader label={kind === 'report' ? 'Conducted' : 'Planned'} sortKey="date" sort={sort} onSort={toggleSort} />
              <th className="th">Extra activities</th>
              {cfg.textFields.map((f) => (
                <th key={f.key} className="th">{f.label}</th>
              ))}
              <th className="th">Created by</th>
              <th className="th">Edited by</th>
              {showDeleted && <th className="th">Deleted by</th>}
              {hasActions && <th className="th text-right">Actions</th>}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {loading && (
              <tr><td className="td py-8 text-center text-slate-400" colSpan={colCount}>Loading…</td></tr>
            )}
            {!loading && data.items.length === 0 && (
              <tr><td className="td py-8 text-center text-slate-400" colSpan={colCount}>No entries found</td></tr>
            )}
            {!loading &&
              data.items.map((item) => (
                <tr key={item._id} className="hover:bg-slate-50">
                  <td className="td">{item.jamiat?.name}</td>
                  <td className="td font-medium">{item.jamaat?.name}</td>
                  <td className="td">
                    {item.customActivity ? (
                      <>
                        {item.customActivity}
                        <span className="badge ml-1 bg-indigo-50 text-indigo-600">new</span>
                        {item.inPlaceOf && <div className="text-xs text-slate-500">in place of {item.inPlaceOf.name}</div>}
                      </>
                    ) : (
                      item.activity?.name
                    )}
                    {entryCategory(item) && (
                      <div className="mt-1">
                        <span className={`badge ${CATEGORY_STYLE[entryCategory(item)] || ''}`}>{entryCategory(item)}</span>
                      </div>
                    )}
                    <SubAnswersLink item={item} />
                  </td>
                  <td className="td whitespace-nowrap">{fmtDate(item[cfg.dateField])}</td>
                  <td className="td">
                    {item.extraActivities.length === 0 ? (
                      <span className="text-slate-400">—</span>
                    ) : (
                      <ul className="space-y-0.5">
                        {item.extraActivities.map((e, i) => (
                          <li key={i}>
                            {e.name}
                            {e.date && <span className="text-xs text-slate-500"> ({fmtDate(e.date)})</span>}
                          </li>
                        ))}
                      </ul>
                    )}
                  </td>
                  {cfg.textFields.map((f) => (
                    <td key={f.key} className="td max-w-xs whitespace-pre-wrap break-words">
                      {item[f.key] || <span className="text-slate-400">—</span>}
                    </td>
                  ))}
                  <td className="td text-xs text-slate-500">
                    {item.createdBy?.name}
                    <div>{fmtDate(item.createdAt)}</div>
                  </td>
                  <EditedByCell item={item} historyUrl={`${cfg.endpoint}/${item._id}/history`} />
                  {showDeleted && (
                    <td className="td text-xs text-slate-500">
                      <span className="text-red-600">{item.deletedBy?.name}</span>
                      <div>{fmtDate(item.deletedAt)}</div>
                    </td>
                  )}
                  {isAdmin && showDeleted && (
                    <td className="td whitespace-nowrap text-right">
                      <button className="text-indigo-600 hover:underline" onClick={() => onRestore(item)}>Restore</button>
                    </td>
                  )}
                  {!isAdmin && (
                    <td className="td whitespace-nowrap text-right">
                      {item.can?.update && (
                        <button className="mr-3 text-indigo-600 hover:underline" onClick={() => setEditing(item)}>Edit</button>
                      )}
                      {item.can?.delete && (
                        <button className="text-red-600 hover:underline" onClick={() => onDelete(item)}>Delete</button>
                      )}
                      {!item.can?.update && !item.can?.delete && <span className="text-xs text-slate-400">View only</span>}
                    </td>
                  )}
                </tr>
              ))}
          </tbody>
        </table>
      </div>
      )}

      <div className="mt-3 flex items-center justify-between text-sm text-slate-600">
        <span>
          {notFilled
            ? needActivity
              ? ''
              : `${data.total} of ${data.jamaats ?? 0} Jamaat${data.jamaats === 1 ? '' : 's'} not filled`
            : `${data.total} entr${data.total === 1 ? 'y' : 'ies'}`}
        </span>
        <div className="flex items-center gap-2">
          <button className="btn-secondary" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>Prev</button>
          <span>Page {data.page || page} of {data.pages}</span>
          <button className="btn-secondary" disabled={page >= data.pages} onClick={() => setPage((p) => p + 1)}>Next</button>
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
