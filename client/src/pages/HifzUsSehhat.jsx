import { Banknote, Check, CheckCircle2, ChevronLeft, ChevronRight, CloudUpload, FileSpreadsheet, HeartPulse, History, Info, MapPin, MessageSquareText, Pencil, ShieldAlert, TriangleAlert, Undo2 } from 'lucide-react';
import RichTable, { StatTiles, TitleCell } from '../components/RichTable';
import PageHeader from '../components/PageHeader';
import { EmptyState } from '../components/NotAvailable';
import { useCallback, useEffect, useState } from 'react';
import { api, download, qs } from '../api';
import { useAuth } from '../auth/AuthContext';
import { useHifzAccess, useJamaats, useJamiats } from '../hooks';
import { useLive } from '../live';
import Alert from '../components/Alert';
import Modal from '../components/Modal';
import { confirmDialog } from '../components/Confirm';
import BulkUpload from '../components/BulkUpload';
import { HistoryModal, fmtDateTime } from '../components/EditHistory';

const emptyFilters = { jamiat: '', jamaat: '', uploaded: '', disbursed: '', repaid: '', q: '' };

const EXPORT_LAYOUTS = [
  { value: 'all', label: 'All Jamiats and Jamaats, separate sheets', hint: 'One sheet per Jamiat on the Hifz Us Sehhat list, every listed Jamaat (also those without a case).' },
  { value: 'filled-sheets', label: 'Only Jamaats with cases, separate sheets', hint: 'One sheet per Jamiat that has cases, listing only Jamaats that have a case.' },
  { value: 'filled-single', label: 'Only Jamaats with cases, single sheet', hint: 'All cases in one sheet with a Jamiat column, grouped Jamiat-wise.' },
  // Cases not linked to a Jamaat always come in a "Not linked" sheet (or rows).
];

// ---------- Explanation ("What is Hifz Us Sehhat") ----------

function Intro({ isAdmin }) {
  const [text, setText] = useState('');
  const [editing, setEditing] = useState(false);
  const load = useCallback(() => api.get('/hifz/intro').then((d) => setText(d.text)).catch(() => {}), []);
  useEffect(() => {
    load();
  }, [load]);
  useLive(['hifz'], load);

  if (!text && !isAdmin) return null;
  return (
    <div className="card relative mb-5 overflow-hidden border-brand-200/70 bg-gradient-to-br from-brand-50 via-surface to-accent-50 p-5">
      <div className="mb-2 flex items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 font-bold text-brand-800">
          <Info className="h-[18px] w-[18px] text-brand-600" /> What is Hifz Us Sehhat?
        </h2>
        {isAdmin && (
          <button className="link-action" onClick={() => setEditing(true)}>
            <Pencil className="h-3.5 w-3.5" /> Edit text
          </button>
        )}
      </div>
      {text ? (
        <p className="whitespace-pre-wrap text-sm text-slate-700">{text}</p>
      ) : (
        <p className="text-sm text-slate-400">No explanation yet. Click “Edit text” to write the explanation JCs will see here.</p>
      )}
      {editing && <IntroEditor initial={text} onClose={() => setEditing(false)} onSaved={(t) => (setText(t), setEditing(false))} />}
    </div>
  );
}

function IntroEditor({ initial, onClose, onSaved }) {
  const [text, setText] = useState(initial);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const save = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const d = await api.put('/hifz/intro', { text });
      onSaved(d.text);
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };
  return (
    <Modal title="What is Hifz Us Sehhat? (shown to JCs)" onClose={onClose} wide>
      <form onSubmit={save} className="space-y-4">
        <Alert>{error}</Alert>
        <textarea className="input min-h-60" value={text} onChange={(e) => setText(e.target.value)} maxLength={10000} autoFocus />
        <p className="text-xs text-slate-500">Line breaks are kept as typed.</p>
        <div className="flex justify-end gap-2 border-t border-slate-200 pt-4">
          <button type="button" className="btn-secondary" onClick={onClose}>Cancel</button>
          <button className="btn-primary" disabled={busy}>{busy ? 'Saving…' : 'Save'}</button>
        </div>
      </form>
    </Modal>
  );
}

// ---------- Cases from the Hifz-us-Sehhat app ----------

const CHECKS = [
  ['uploaded', 'Uploaded'],
  ['disbursed', 'Disbursed'],
  ['repaid', 'Repaid'],
];

const daysSince = (from, to = new Date()) => Math.floor((new Date(to) - new Date(from)) / 86400000);

/** How sending one tick to the app went. */
function SyncStatus({ sync, isAdmin, onResend }) {
  if (!sync) return null;
  if (sync.status === 'sent') return <div className="text-[11px] text-emerald-600">Sent to app</div>;
  if (sync.status === 'pending')
    return (
      <div className="text-[11px] text-amber-600" title={sync.lastError || ''}>
        Waiting to send{sync.attempts > 0 ? ` (tried ${sync.attempts}×)` : ''}
      </div>
    );
  return (
    <div className="text-[11px] text-red-600" title={sync.lastError}>
      Not sent: {sync.lastError}
      {isAdmin && (
        <button type="button" className="ml-1 text-brand-600 hover:underline" onClick={onResend}>
          Send again
        </button>
      )}
    </div>
  );
}

const CHECK_ICON = { uploaded: CloudUpload, disbursed: Banknote, repaid: Undo2 };

/** Full details of one check: ticked (date, who, days, send status) or not yet. */
function CheckInfo({ c, check, label, isAdmin, targetDays, onTick, onResend }) {
  const done = c.checks?.[check];
  const Icon = CHECK_ICON[check];
  return (
    <div className={`rounded-xl border p-3 text-xs ${done ? 'border-emerald-200 bg-emerald-50/60 dark:border-emerald-400/20 dark:bg-emerald-400/5' : 'border-slate-200 bg-surface'}`}>
      <div className="mb-1.5 flex items-center gap-1.5 text-sm font-bold text-slate-800">
        <Icon className={`h-4 w-4 ${done ? 'text-emerald-600' : 'text-slate-400'}`} /> {label}
      </div>
      {done ? (
        <>
          <div className="text-slate-600">{fmtDateTime(done.at)}</div>
          <div className="text-slate-500">by {done.byName}</div>
          {check === 'uploaded' && c.submittedAt && (
            <div className={`text-[11px] ${daysSince(c.submittedAt, done.at) > targetDays ? 'text-red-600' : 'text-slate-500'}`}>
              {daysSince(c.submittedAt, done.at)} day(s) after submission
            </div>
          )}
          <SyncStatus sync={c.sync?.[check]} isAdmin={isAdmin} onResend={() => onResend(c.sync[check])} />
        </>
      ) : isAdmin ? (
        <span className="text-slate-400">Not yet</span>
      ) : (
        <button type="button" className="btn-secondary px-2.5 py-1 text-xs" onClick={() => onTick(c, check, label)}>
          <Check /> Tick {label}
        </button>
      )}
    </div>
  );
}

/** Compact cell: green chip with the date when ticked; JC: Tick button; Super Admin: "Not yet". */
function CheckChip({ c, check, label, isAdmin, onTick }) {
  const done = c.checks?.[check];
  const sync = c.sync?.[check];
  if (done)
    return (
      <span className="inline-flex flex-col items-end gap-0.5 md:items-start" title={`${label} by ${done.byName}, ${fmtDateTime(done.at)}`}>
        <span className="badge bg-emerald-50 text-emerald-700">
          <CheckCircle2 className="h-3 w-3" /> {fmtDateTime(done.at).split(',')[0]}
        </span>
        {sync && sync.status !== 'sent' && (
          <span className={`text-[10px] font-semibold ${sync.status === 'pending' ? 'text-amber-600' : 'text-red-600'}`}>
            {sync.status === 'pending' ? 'Waiting to send' : 'Not sent'}
          </span>
        )}
      </span>
    );
  if (isAdmin) return <span className="badge bg-slate-100 text-slate-400">Not yet</span>;
  return (
    <button type="button" className="btn-secondary px-2.5 py-1 text-xs" onClick={() => onTick(c, check, label)}>
      <Check /> Tick
    </button>
  );
}

/** Three dots showing how far the case has got. */
function Progress({ c }) {
  const n = CHECKS.filter(([key]) => c.checks?.[key]).length;
  return (
    <div className="flex items-center gap-1" title={`${n} of 3 done`}>
      {CHECKS.map(([key]) => (
        <span key={key} className={`h-1.5 w-5 rounded-full ${c.checks?.[key] ? 'bg-emerald-500' : 'bg-slate-200 dark:bg-white/10'}`} />
      ))}
    </div>
  );
}

/** Remarks of one case, oldest first; JCs can add (never edit or delete). */
function RemarksModal({ c, isAdmin, onClose, onAdded }) {
  const [remarks, setRemarks] = useState(null);
  const [text, setText] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const load = useCallback(
    () =>
      api
        .get(`/hifz/cases/${c._id}/remarks`)
        .then((d) => setRemarks(d.remarks))
        .catch((e) => setError(e.message)),
    [c._id]
  );
  useEffect(() => {
    load();
  }, [load]);
  useLive(['hifz'], load);

  const add = async (e) => {
    e.preventDefault();
    if (!text.trim()) return setError('Write the remark');
    if (!(await confirmDialog({ title: 'Add this remark?', message: 'Remarks cannot be edited or deleted later, and they are sent to the Hifz-us-Sehhat app.', confirmText: 'Add remark', tone: 'warning' }))) return;
    setBusy(true);
    setError('');
    try {
      await api.post(`/hifz/cases/${c._id}/remarks`, { text });
      setText('');
      await load();
      onAdded();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal title={`Remarks: ${c.caseNumber}`} onClose={onClose} wide>
      <div className="space-y-4">
        <Alert>{error}</Alert>
        {!remarks && !error && <p className="text-sm text-slate-400">Loading…</p>}
        {remarks && remarks.length === 0 && <p className="text-sm text-slate-500">No remarks yet.</p>}
        {remarks && remarks.length > 0 && (
          <ol className="max-h-80 space-y-2 overflow-y-auto">
            {remarks.map((r) => (
              <li key={r._id} className="rounded-md border border-slate-200 p-3 text-sm">
                <div className="mb-1 text-xs text-slate-500">
                  <b className="text-slate-700">{r.writtenByName}</b> · {fmtDateTime(r.createdAt)}
                </div>
                <p className="whitespace-pre-wrap break-words">{r.text}</p>
              </li>
            ))}
          </ol>
        )}
        {!isAdmin && (
          <form onSubmit={add} className="space-y-2 border-t border-slate-200 pt-4">
            <label className="label">New remark</label>
            <textarea className="input min-h-24" value={text} onChange={(e) => setText(e.target.value)} maxLength={2000} />
            <p className="text-xs text-slate-500">Remarks cannot be edited or deleted after saving. The Hifz-us-Sehhat office admins see them.</p>
            <div className="flex justify-end gap-2">
              <button type="button" className="btn-secondary" onClick={onClose}>Close</button>
              <button className="btn-primary" disabled={busy}>{busy ? 'Saving…' : 'Add remark'}</button>
            </div>
          </form>
        )}
      </div>
    </Modal>
  );
}

function Cases({ isAdmin, jamiats }) {
  const [filters, setFilters] = useState(emptyFilters);
  const [page, setPage] = useState(1);
  const [data, setData] = useState({ items: [], total: 0, pages: 1, unlinked: 0, outboundConfigured: true, targetDays: 7 });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [remarksOf, setRemarksOf] = useState(null);
  const [historyOf, setHistoryOf] = useState(null);
  const [exporting, setExporting] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [exportLayout, setExportLayout] = useState('all');
  // Case number search: typed text, applied to the filters after a short pause.
  const [search, setSearch] = useState('');
  useEffect(() => {
    const t = setTimeout(() => {
      setFilters((f) => (f.q === search.trim() ? f : { ...f, q: search.trim() }));
      setPage(1);
    }, 350);
    return () => clearTimeout(t);
  }, [search]);

  // Filters list only Hifz Us Sehhat Jamiats / Jamaats. For the Super Admin, ones removed from the list
  // that still have cases are shown separately, marked "removed".
  const jamaatOptions = jamiats.find((j) => j._id === filters.jamiat)?.jamaats || [];
  const options = (items) => {
    const opt = (x) => <option key={x._id} value={x._id}>{x.name}{x.removed ? ' (removed)' : ''}</option>;
    const removed = items.filter((x) => x.removed);
    return (
      <>
        {items.filter((x) => !x.removed).map(opt)}
        {removed.length > 0 && <optgroup label="Removed from Hifz Us Sehhat list">{removed.map(opt)}</optgroup>}
      </>
    );
  };

  const load = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true);
      setError('');
      try {
        setData(await api.get(`/hifz/cases${qs({ ...filters, page, limit: 20 })}`));
      } catch (err) {
        setError(err.message);
      } finally {
        setLoading(false);
      }
    },
    [filters, page]
  );
  useEffect(() => {
    load();
  }, [load]);
  useLive(['hifz', 'masters', 'me'], () => load(true));

  const setFilter = (key) => (e) => {
    setPage(1);
    setFilters((f) => ({ ...f, [key]: e.target.value, ...(key === 'jamiat' ? { jamaat: '' } : {}) }));
  };

  const onTick = async (c, check, label) => {
    if (!(await confirmDialog({ title: `Tick ${label} for case ${c.caseNumber}?`, message: 'This is final: it cannot be unticked, and it is sent to the Hifz-us-Sehhat app. A wrong tick can only be corrected by their super admin.', confirmText: `Tick ${label}`, tone: 'warning' }))) return;
    try {
      await api.post(`/hifz/cases/${c._id}/checks/${check}`);
      load(true);
    } catch (err) {
      setError(err.message);
      load(true);
    }
  };
  const onResend = async (sync) => {
    try {
      await api.post(`/hifz/outbox/${sync._id}/resend`);
      load(true);
    } catch (err) {
      setError(err.message);
    }
  };
  const onExport = async () => {
    setExporting(true);
    setExportOpen(false);
    try {
      await download(`/hifz/cases/export${qs({ ...filters, layout: exportLayout })}`, 'Hifz_Us_Sehhat.xlsx');
    } catch (err) {
      setError(err.message);
    } finally {
      setExporting(false);
    }
  };

  return (
    <div>
      {isAdmin && data.unlinked > 0 && (
        <div className="mb-3 flex items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50 p-3.5 text-sm text-amber-800">
          <TriangleAlert className="mt-px h-[18px] w-[18px] shrink-0" />
          <div>
          {data.unlinked} case{data.unlinked === 1 ? ' is' : 's are'} not linked to a Jamaat, because no Jamaat has their location code yet.
          Set the code on the Jamaat in <b>Jamiat / Jamaat</b> (“Set code”); the cases then move there by themselves.{' '}
          <button
            className="link-action"
            onClick={() => {
              setPage(1);
              setFilters({ ...emptyFilters, jamiat: 'none' });
            }}
          >
            Show them
          </button>
          </div>
        </div>
      )}
      {isAdmin && !data.outboundConfigured && (
        <div className="mb-3 flex items-start gap-2.5 rounded-xl border border-slate-200 bg-slate-50 p-3.5 text-sm text-slate-600">
          <Info className="mt-px h-[18px] w-[18px] shrink-0" />
          Sending ticks to the Hifz-us-Sehhat app is not switched on yet. Ticks are kept and will be sent once it is.
        </div>
      )}

      <StatTiles
        tiles={[
          { icon: HeartPulse, label: 'Cases', value: loading && !data.items.length ? undefined : data.total, tone: 'teal' },
          { icon: CloudUpload, label: 'Uploaded', value: data.counts?.uploaded, tone: 'sky' },
          { icon: Banknote, label: 'Disbursed', value: data.counts?.disbursed, tone: 'amber' },
          { icon: Undo2, label: 'Repaid', value: data.counts?.repaid, tone: 'violet' },
        ]}
      />

      <div className="mb-3 flex flex-wrap items-center justify-end gap-2">
        {isAdmin && (
          <button className="btn-secondary" onClick={() => setExportOpen(true)} disabled={exporting}>
            <FileSpreadsheet /> {exporting ? 'Exporting…' : 'Export to Excel'}
          </button>
        )}
      </div>

      <div className="card mb-4 grid gap-3 p-4 sm:grid-cols-2 lg:grid-cols-7">
        <input type="search" className="input" placeholder="Search case number…" value={search} onChange={(e) => setSearch(e.target.value)} />
        <select className="input" value={filters.jamiat} onChange={setFilter('jamiat')}>
          <option value="">All Jamiats</option>
          {isAdmin && <option value="none">Not linked to a Jamaat</option>}
          {options(jamiats)}
        </select>
        <select className="input" value={filters.jamaat} onChange={setFilter('jamaat')} disabled={!filters.jamiat || filters.jamiat === 'none'}>
          <option value="">All Jamaats</option>
          {options(jamaatOptions)}
        </select>
        {CHECKS.map(([key, label]) => (
            <select key={key} className="input" value={filters[key]} onChange={setFilter(key)}>
              <option value="">{label}: any</option>
              <option value="yes">{label}: ticked</option>
              <option value="no">{label}: not ticked</option>
            </select>
          ))}
        <button
          className="btn-secondary"
          onClick={() => {
            setFilters(emptyFilters);
            setSearch('');
            setPage(1);
          }}
        >
          Reset
        </button>
      </div>

      <Alert>{error}</Alert>

      <RichTable
        rows={data.items}
        loading={loading}
        empty={{ icon: HeartPulse, title: 'No cases found', text: 'Try another filter, or wait for new cases from the Hifz-us-Sehhat app.' }}
        columns={[
          {
            key: 'case',
            label: 'Case',
            primary: true,
            render: (c) => {
              const late = !c.checks?.uploaded && c.submittedAt && daysSince(c.submittedAt) > data.targetDays;
              return (
                <div className="flex items-center gap-3">
                  <TitleCell
                    icon={HeartPulse}
                    tone={late ? 'bg-rose-100 text-rose-600' : 'bg-teal-100 text-teal-700'}
                    title={<span className="font-mono">{c.caseNumber}</span>}
                    subtitle={
                      <>
                        Submitted {c.submittedAt ? fmtDateTime(c.submittedAt).split(',')[0] : '—'}
                        {!c.checks?.uploaded && c.submittedAt && (
                          <span className={`ml-1.5 font-semibold ${late ? 'text-red-600' : 'text-slate-500'}`}>· {daysSince(c.submittedAt)}d waiting</span>
                        )}
                      </>
                    }
                  />
                  <span className="ml-auto md:hidden">
                    <Progress c={c} />
                  </span>
                </div>
              );
            },
          },
          {
            key: 'jamaat',
            label: 'Jamaat',
            render: (c) => (
              <div>
                {c.jamaat ? <div className="font-semibold text-slate-800">{c.jamaat.name}</div> : <span className="badge bg-amber-50 text-amber-700">Not linked</span>}
                <div className="flex items-center justify-end gap-1 text-xs text-slate-500 md:justify-start">
                  <MapPin className="h-3 w-3" /> {c.jamiat?.name || <span className="font-mono">{c.locationCode}</span>}
                </div>
              </div>
            ),
          },
          ...CHECKS.map(([key, label]) => ({
            key,
            label,
            render: (c) => <CheckChip c={c} check={key} label={label} isAdmin={isAdmin} onTick={onTick} />,
          })),
          {
            key: 'remarks',
            label: 'Remarks',
            card: false,
            render: (c) => (
              <button type="button" className="badge cursor-pointer bg-sky-50 text-sky-700 hover:bg-sky-100" onClick={() => setRemarksOf(c)}>
                <MessageSquareText className="h-3 w-3" />
                {c.remarkCount ? c.remarkCount : isAdmin ? 0 : 'Add'}
              </button>
            ),
          },
        ]}
        details={(c) => (
          <div className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-3">
              {CHECKS.map(([key, label]) => (
                <CheckInfo key={key} c={c} check={key} label={label} isAdmin={isAdmin} targetDays={data.targetDays} onTick={onTick} onResend={onResend} />
              ))}
            </div>
            <div className="flex flex-wrap gap-x-6 gap-y-1 text-xs text-slate-500">
              <span>
                Location: <span className="font-mono text-slate-700">{c.locationCode}</span>
                {c.locationName ? ` · ${c.locationName}` : ''}
              </span>
              {c.submittedAt && <span>Submitted {fmtDateTime(c.submittedAt)}</span>}
            </div>
          </div>
        )}
        actions={(c) => (
          <>
            <button type="button" className="icon-btn relative" onClick={() => setRemarksOf(c)} title="Remarks" aria-label={`Remarks of ${c.caseNumber}`}>
              <MessageSquareText />
              {c.remarkCount > 0 && (
                <span className="absolute -top-0.5 -right-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-accent-500 px-1 text-[9px] font-bold text-white">{c.remarkCount}</span>
              )}
            </button>
            <button type="button" className="icon-btn" onClick={() => setHistoryOf(c)} title="History" aria-label={`History of ${c.caseNumber}`}>
              <History />
            </button>
          </>
        )}
      />

      <div className="mt-3 flex items-center justify-between text-sm text-slate-600">
        <span>{data.total} case{data.total === 1 ? '' : 's'}</span>
        <div className="flex items-center gap-2">
          <button className="btn-secondary px-3" disabled={page <= 1} onClick={() => setPage((p) => p - 1)} aria-label="Previous page"><ChevronLeft /><span className="hidden sm:inline">Prev</span></button>
          <span>Page {data.page || page} of {data.pages}</span>
          <button className="btn-secondary px-3" disabled={page >= data.pages} onClick={() => setPage((p) => p + 1)} aria-label="Next page"><span className="hidden sm:inline">Next</span><ChevronRight /></button>
        </div>
      </div>

      {exportOpen && (
        <Modal title="Export to Excel" onClose={() => setExportOpen(false)}>
          <div className="space-y-3 text-sm">
            <p className="text-slate-600">How should the data be arranged? The current filters and search apply.</p>
            {EXPORT_LAYOUTS.map((o) => (
              <label key={o.value} className="flex items-start gap-2">
                <input type="radio" className="mt-1" name="hifz-export-layout" checked={exportLayout === o.value} onChange={() => setExportLayout(o.value)} />
                <span>
                  <b>{o.label}</b>
                  <span className="block text-xs text-slate-500">{o.hint}</span>
                </span>
              </label>
            ))}
            <div className="flex justify-end gap-2 border-t border-slate-200 pt-3">
              <button type="button" className="btn-secondary" onClick={() => setExportOpen(false)}>Cancel</button>
              <button type="button" className="btn-primary" onClick={onExport}>Download</button>
            </div>
          </div>
        </Modal>
      )}
      {remarksOf && <RemarksModal c={remarksOf} isAdmin={isAdmin} onClose={() => setRemarksOf(null)} onAdded={() => load(true)} />}
      {historyOf && <HistoryModal url={`/hifz/cases/${historyOf._id}/history`} title={`History: ${historyOf.caseNumber}`} onClose={() => setHistoryOf(null)} />}
    </div>
  );
}

// ---------- Access list (Super Admin) ----------

/** Tick the Jamaats of one Jamiat that get Hifz Us Sehhat (without Excel). */
function ManageJamaats({ list, initialJamiat, onClose, onSaved }) {
  const allJamiats = useJamiats();
  const [jamiat, setJamiat] = useState(initialJamiat || '');
  const jamaats = useJamaats(jamiat);
  const [picked, setPicked] = useState(new Set());
  const [search, setSearch] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  // Start from the Jamaats already on the list for the chosen Jamiat.
  useEffect(() => {
    setPicked(new Set((list.find((j) => j._id === jamiat)?.jamaats || []).map((m) => m._id)));
  }, [jamiat, list]);

  const toggle = (id) =>
    setPicked((s) => {
      const next = new Set(s);
      next.has(id) ? next.delete(id) : next.add(id);
      return next;
    });
  const shown = jamaats.filter((m) => m.name.toLowerCase().includes(search.toLowerCase()));

  const save = async () => {
    if (!jamiat) return setError('Select a Jamiat');
    setBusy(true);
    setError('');
    try {
      await api.put(`/hifz/list/${jamiat}`, { jamaats: [...picked] });
      onSaved();
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };

  return (
    <Modal title="Give access to Jamaats" onClose={onClose} wide>
      <div className="space-y-4">
        <Alert>{error}</Alert>
        <div>
          <label className="label">Jamiat *</label>
          <select className="input" value={jamiat} onChange={(e) => setJamiat(e.target.value)}>
            <option value="">Select Jamiat</option>
            {allJamiats.map((j) => (
              <option key={j._id} value={j._id}>{j.name}</option>
            ))}
          </select>
        </div>
        {jamiat && (
          <div>
            <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
              <label className="label mb-0">
                Jamaats with access <span className="font-normal text-slate-500">({picked.size} of {jamaats.length})</span>
              </label>
              <div className="flex items-center gap-3 text-sm">
                <button type="button" className="link-action" onClick={() => setPicked(new Set(jamaats.map((m) => m._id)))}>
                  All
                </button>
                <button type="button" className="link-action" onClick={() => setPicked(new Set())}>
                  None
                </button>
                <input className="input max-w-40 py-1" placeholder="Search…" value={search} onChange={(e) => setSearch(e.target.value)} />
              </div>
            </div>
            <div className="grid max-h-72 gap-1 overflow-y-auto rounded-md border border-slate-200 p-2 sm:grid-cols-2">
              {shown.map((m) => (
                <label key={m._id} className="flex items-center gap-2 rounded px-2 py-1 text-sm hover:bg-slate-50">
                  <input type="checkbox" checked={picked.has(m._id)} onChange={() => toggle(m._id)} />
                  {m.name}
                  {!m.isActive && <span className="badge bg-slate-100 text-slate-500">inactive</span>}
                </label>
              ))}
              {shown.length === 0 && <div className="p-4 text-sm text-slate-400">No Jamaats</div>}
            </div>
            <p className="mt-1 text-xs text-slate-500">Unticked Jamaats lose access; their cases are kept.</p>
          </div>
        )}
        <div className="flex justify-end gap-2 border-t border-slate-200 pt-4">
          <button type="button" className="btn-secondary" onClick={onClose}>Cancel</button>
          <button type="button" className="btn-primary" onClick={save} disabled={busy || !jamiat}>{busy ? 'Saving…' : 'Save'}</button>
        </div>
      </div>
    </Modal>
  );
}

function AccessList() {
  const [list, setList] = useState({ jamiats: [], total: 0 });
  const [error, setError] = useState('');
  const [modal, setModal] = useState(null); // 'upload' | { manage: jamiatId }
  const [search, setSearch] = useState('');

  const [loaded, setLoaded] = useState(false);
  const load = useCallback(
    () =>
      api
        .get('/hifz/list')
        .then(setList)
        .catch((e) => setError(e.message))
        .finally(() => setLoaded(true)),
    []
  );
  useEffect(() => {
    load();
  }, [load]);
  useLive(['hifz', 'masters'], load);

  const q = search.toLowerCase();
  const shown = list.jamiats.filter((j) => j.name.toLowerCase().includes(q) || j.jamaats.some((m) => m.name.toLowerCase().includes(q)));

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-slate-600">
          {list.total} Jamaat{list.total === 1 ? '' : 's'} in {list.jamiats.length} Jamiat{list.jamiats.length === 1 ? '' : 's'}. JCs
          holding these Jamiats (full access) see the Hifz Us Sehhat tab for these Jamaats; others can be given access in Users.
        </p>
        <div className="flex flex-wrap gap-2">
          <input className="input w-48" placeholder="Search…" value={search} onChange={(e) => setSearch(e.target.value)} />
          <button
            className="btn-secondary whitespace-nowrap"
            title="Excel with the current list"
            onClick={() => download('/hifz/list/bulk/template', 'Hifz_Us_Sehhat_list_format.xlsx').catch((e) => setError(e.message))}
          >
            Download format
          </button>
          <button className="btn-secondary whitespace-nowrap" onClick={() => setModal('upload')}>Upload Excel</button>
          <button className="btn-primary whitespace-nowrap" onClick={() => setModal({ manage: '' })}>+ Give access</button>
        </div>
      </div>
      <Alert>{error}</Alert>

      <RichTable
        rows={shown}
        loading={!loaded}
        empty={{ icon: MapPin, title: 'No Jamaats have access yet', text: 'Upload the Excel or click “Give access”.' }}
        columns={[
          {
            key: 'jamiat',
            label: 'Jamiat',
            primary: true,
            render: (j) => <TitleCell name={j.name} title={j.name} subtitle={`${j.jamaats.length} Jamaat${j.jamaats.length === 1 ? '' : 's'}`} />,
          },
          {
            key: 'jamaats',
            label: 'Jamaats with access',
            card: false,
            render: (j) => (
              <div className="flex flex-wrap gap-1">
                {j.jamaats.slice(0, 6).map((m) => (
                  <span key={m._id} className="badge bg-teal-50 text-teal-700">{m.name}</span>
                ))}
                {j.jamaats.length > 6 && <span className="badge bg-slate-100 text-slate-500">+{j.jamaats.length - 6} more</span>}
              </div>
            ),
          },
        ]}
        details={(j) =>
          j.jamaats.length > 6 || window.matchMedia('(max-width: 767px)').matches ? (
            <div className="flex flex-wrap gap-1.5">
              {j.jamaats.map((m) => (
                <span key={m._id} className="badge bg-teal-50 text-teal-700">{m.name}</span>
              ))}
            </div>
          ) : null
        }
        actions={(j) => (
          <button type="button" className="icon-btn" onClick={() => setModal({ manage: j._id })} title="Edit" aria-label={`Edit ${j.name}`}>
            <Pencil />
          </button>
        )}
      />

      {modal === 'upload' && (
        <Modal title="Upload Hifz Us Sehhat list (Excel)" onClose={() => setModal(null)} wide>
          <BulkUpload
            endpoint="/hifz/list"
            templateName="Hifz_Us_Sehhat_list_format.xlsx"
            columnsHint="Jamiat | Jamaat"
            addedLabel="On the list"
            notes={[
              'The file REPLACES the whole list: Jamaats not in the file lose access (their cases are kept).',
              'Jamiat and Jamaat names must already be on the website; other rows are not added and are listed at the end.',
              'The downloaded format starts with the current list, so you can edit it and upload it again.',
            ]}
            failedColumns={[
              { key: 'jamiat', label: 'Jamiat' },
              { key: 'jamaat', label: 'Jamaat' },
            ]}
            onDone={load}
          />
        </Modal>
      )}
      {modal?.manage !== undefined && (
        <ManageJamaats
          list={list.jamiats}
          initialJamiat={modal.manage}
          onClose={() => setModal(null)}
          onSaved={() => {
            setModal(null);
            load();
          }}
        />
      )}
    </div>
  );
}

// ---------- Page ----------

export default function HifzUsSehhat() {
  const { isAdmin } = useAuth();
  const access = useHifzAccess();
  const [tab, setTab] = useState('cases');

  if (!access.loaded) return <div className="p-10 text-center text-slate-500">Loading…</div>;

  if (!access.hasAccess) {
    return <EmptyState icon={ShieldAlert} tone="amber" title="No access" text="Hifz Us Sehhat is not open for your Jamiats. Please contact the Super Admin." />;
  }

  return (
    <div>
      <PageHeader icon={HeartPulse} title="Hifz Us Sehhat" subtitle="Cases from the Saifee Hifz-us-Sehhat app, Jamaat by Jamaat" />
      <Intro isAdmin={isAdmin} />

      {isAdmin && (
        <div className="mb-5 flex gap-1 overflow-x-auto border-b border-slate-200">
          {[
            ['cases', 'Cases'],
            ['access', 'Jamaats with access'],
          ].map(([key, label]) => (
            <button
              key={key}
              className={`-mb-px cursor-pointer border-b-2 px-4 py-2.5 text-sm font-semibold whitespace-nowrap transition ${
                tab === key ? 'border-brand-600 text-brand-700' : 'border-transparent text-slate-500 hover:text-slate-700'
              }`}
              onClick={() => setTab(key)}
            >
              {label}
            </button>
          ))}
        </div>
      )}

      {isAdmin && tab === 'access' ? <AccessList /> : <Cases isAdmin={isAdmin} jamiats={access.jamiats} />}
    </div>
  );
}
