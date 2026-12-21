import { useCallback, useEffect, useRef, useState } from 'react';
import { useParams } from 'react-router-dom';
import { api, download, fmtDate, qs } from '../api';
import Modal from '../components/Modal';
import { DarkGlow } from '../components/Layout';
import { Avatar } from '../components/RichTable';
import { useResponsiveTables } from '../responsiveTables';
import { EXPORT_LAYOUTS } from './entryKinds';
import {
  DASHBOARDS,
  DashboardHeader,
  DashboardPlaceholder,
  DownloadIcon,
  Icon,
  JamiatPicker,
  Meter,
  OTHER_COLOR,
  REFRESH_MS,
  SlashIcon,
  UsersIcon,
  pct,
  seriesColor,
} from './dashboardShared';

const OTHER = '__other__';
// Remarks use the same download / count endpoints as answers, with this prefix on the value.
const REMARK = '__remark__:';

// "Other" is no longer offered to JCs; it is shown only while some entries still have it from before.
const hasOther = (section) => section.other > 0;
const EyeIcon = (p) => <Icon {...p} d={['M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z', 'M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z']} />;
const PhoneIcon = (p) => (
  <Icon {...p} d={['M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1 1 .4 1.9.7 2.8a2 2 0 0 1-.5 2.1L8 9.9a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.8.7a2 2 0 0 1 1.7 2z']} />
);

/** Small pill button used on the cards. */
const Action = ({ onClick, icon: I, children, title }) => (
  <button
    type="button"
    title={title}
    onClick={onClick}
    className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-surface px-3 py-1 text-xs font-medium text-slate-700 shadow-sm transition hover:border-brand-300 hover:bg-brand-50 hover:text-brand-700"
  >
    <I className="h-3.5 w-3.5" />
    {children}
  </button>
);

/** Completion ring for the header. */
function Ring({ value, total }) {
  const p = pct(value, total);
  const r = 34;
  const c = 2 * Math.PI * r;
  return (
    <div className="relative h-24 w-24 shrink-0" title={`${value} of ${total} Jamaats filled`}>
      <svg viewBox="0 0 80 80" className="h-24 w-24 -rotate-90">
        <circle cx="40" cy="40" r={r} fill="none" stroke="rgba(255,255,255,0.18)" strokeWidth="8" />
        <circle
          cx="40"
          cy="40"
          r={r}
          fill="none"
          stroke="#ffffff"
          strokeWidth="8"
          strokeLinecap="round"
          strokeDasharray={`${(p / 100) * c} ${c}`}
          className="transition-all duration-700"
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center text-white">
        <span className="text-xl font-bold leading-none">{p}%</span>
        <span className="mt-0.5 text-[10px] uppercase tracking-wide text-white/70">filled</span>
      </div>
    </div>
  );
}

/** Choose one of the 3 layouts, then download the entries that ticked an answer. */
function ExportModal({ target, onClose, onDownload }) {
  const [layout, setLayout] = useState('all');
  return (
    <Modal title={`Download “${target.label}” – ${target.section}`} onClose={onClose}>
      <div className="space-y-2 text-sm">
        <p className="mb-3 text-slate-600">How should the data be arranged?</p>
        {EXPORT_LAYOUTS.map((o) => (
          <label
            key={o.value}
            className={`flex cursor-pointer items-start gap-3 rounded-lg border p-3 transition ${
              layout === o.value ? 'border-brand-400 bg-brand-50' : 'border-slate-200 hover:border-slate-300'
            }`}
          >
            <input type="radio" className="mt-1" name="dash-layout" checked={layout === o.value} onChange={() => setLayout(o.value)} />
            <span>
              <b className="text-slate-800">{o.label}</b>
              <span className="block text-xs text-slate-500">{o.hint}</span>
            </span>
          </label>
        ))}
        <div className="flex justify-end gap-2 border-t border-slate-200 pt-3">
          <button type="button" className="btn-secondary" onClick={onClose}>Cancel</button>
          <button type="button" className="btn-primary inline-flex items-center gap-1.5" onClick={() => onDownload(layout)}>
            <DownloadIcon /> Download
          </button>
        </div>
      </div>
    </Modal>
  );
}

/** Tick the answers to count, then download each JC's work (all records, credited to the last saver). */
function JcWorkModal({ section, jamiatName, onClose, onDownload }) {
  const options = [
    ...section.answers.map((a, i) => ({ value: a.text, label: a.text, color: seriesColor(i) })),
    ...(hasOther(section) ? [{ value: OTHER, label: 'Other', color: OTHER_COLOR }] : []),
    ...(section.remarks || []).map((a, i) => ({ value: REMARK + a.text, label: `Remark: ${a.text}`, color: seriesColor(section.answers.length + i) })),
  ];
  const [picked, setPicked] = useState(() => new Set(options.map((o) => o.value)));
  const toggle = (v) =>
    setPicked((cur) => {
      const next = new Set(cur);
      if (next.has(v)) next.delete(v);
      else next.add(v);
      return next;
    });
  const all = picked.size === options.length;
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const badRange = from && to && from > to;
  return (
    <Modal title={`Download JC Work – ${section.title}`} onClose={onClose}>
      <div className="space-y-3 text-sm">
        <p className="text-slate-600">
          One row per JC with the Jamiats they updated{jamiatName ? ` (only ${jamiatName})` : ''}, <b>Calls done per Jamiat</b>, and how many
          records ticked each answer or remark you choose. Every record is credited to whoever saved it last; records last saved by a Super Admin are
          left out. <b>Total</b> adds up the chosen answer columns.
        </p>
        <div>
          <span className="font-medium text-slate-800">Last edited between</span>
          <span className="ml-1 text-xs text-slate-500">(optional, both dates included)</span>
          <div className="mt-1.5 grid gap-2 sm:grid-cols-2">
            <label className="block text-xs text-slate-600">
              Start date
              <input type="date" className="input mt-0.5 w-full" value={from} max={to || undefined} onChange={(e) => setFrom(e.target.value)} />
            </label>
            <label className="block text-xs text-slate-600">
              End date
              <input type="date" className="input mt-0.5 w-full" value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} />
            </label>
          </div>
          <p className="mt-1 text-xs text-slate-500">
            {from && to ? 'Only records last edited in this range.' : from ? 'From the start date till now.' : to ? 'Everything up to the end date.' : 'No dates: all records.'}
          </p>
        </div>
        <div className="flex items-center justify-between">
          <span className="font-medium text-slate-800">Answers and remarks to include</span>
          <button
            type="button"
            className="text-xs font-medium text-brand-600 hover:underline"
            onClick={() => setPicked(all ? new Set() : new Set(options.map((o) => o.value)))}
          >
            {all ? 'Clear all' : 'Select all'}
          </button>
        </div>
        <div className="grid gap-2 sm:grid-cols-2">
          {options.map((o) => (
            <label
              key={o.value}
              className={`flex cursor-pointer items-center gap-2.5 rounded-lg border p-2.5 transition ${
                picked.has(o.value) ? 'border-brand-400 bg-brand-50' : 'border-slate-200 hover:border-slate-300'
              }`}
            >
              <input type="checkbox" checked={picked.has(o.value)} onChange={() => toggle(o.value)} />
              <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: o.color }} />
              <span className="text-slate-800">{o.label}</span>
            </label>
          ))}
        </div>
        <div className="flex items-center justify-end gap-2 border-t border-slate-200 pt-3">
          {!picked.size && <span className="mr-auto text-xs text-red-600">Tick at least one answer</span>}
          {picked.size > 0 && badRange && <span className="mr-auto text-xs text-red-600">Start date must be on or before End date</span>}
          <button type="button" className="btn-secondary" onClick={onClose}>Cancel</button>
          <button
            type="button"
            className="btn-primary inline-flex items-center gap-1.5"
            disabled={!picked.size || badRange}
            onClick={() => onDownload(options.filter((o) => picked.has(o.value)).map((o) => o.value), from, to)}
          >
            <DownloadIcon /> Download
          </button>
        </div>
      </div>
    </Modal>
  );
}

/** Jamaats that ticked "Other", with their Description and Issues. */
function OtherModal({ token, section, jamiat, jamiatName, onClose, onDownload }) {
  const [items, setItems] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    api
      .get(`/public/dashboard/${token}/other${qs({ module: section.module, jamiat })}`)
      .then((d) => setItems(d.items))
      .catch((e) => setError(e.message));
  }, [token, section.module, jamiat]);

  return (
    <Modal title={`Other – ${section.title}${jamiatName ? ` · ${jamiatName}` : ''}`} onClose={onClose} wide>
      {error && <div className="mb-3 rounded-md bg-red-50 p-3 text-sm text-red-700">{error}</div>}
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <span className="text-sm text-slate-500">{items ? `${items.length} Jamaat${items.length === 1 ? '' : 's'}` : ''}</span>
        <div className="flex gap-2">
          <Action icon={DownloadIcon} onClick={() => onDownload('export')}>Download</Action>
          <Action icon={SlashIcon} onClick={() => onDownload('not')} title="Jamaats that did not tick Other">Not ticked</Action>
        </div>
      </div>
      {!items && !error && <p className="py-8 text-center text-slate-400">Loading…</p>}
      {items?.length === 0 && <p className="py-8 text-center text-slate-400">Nobody ticked Other</p>}
      <div className="max-h-[60vh] space-y-3 overflow-auto pr-1">
        {items?.map((it, i) => (
          <div key={i} className="rounded-lg border border-slate-200 p-4">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <div>
                <span className="font-semibold text-slate-800">{it.jamaat}</span>
                <span className="ml-2 text-xs text-slate-500">{it.jamiat}</span>
              </div>
              <span className="text-xs text-slate-500">{fmtDate(it.date)}</span>
            </div>
            <div className="mt-3 grid gap-3 text-sm sm:grid-cols-2">
              <div>
                <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Description</div>
                <div className="mt-0.5 whitespace-pre-wrap break-words text-slate-700">{it.description || <span className="text-slate-400">—</span>}</div>
              </div>
              <div>
                <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Issues</div>
                <div className="mt-0.5 whitespace-pre-wrap break-words text-slate-700">{it.issues || <span className="text-slate-400">—</span>}</div>
              </div>
            </div>
          </div>
        ))}
      </div>
    </Modal>
  );
}

/** One answer (or Other): color key, name, description, count, meter and actions. */
function AnswerCard({ color, label, description, removed, value, total, children }) {
  return (
    <div className="group relative flex flex-col overflow-hidden rounded-2xl border border-slate-200/80 bg-surface p-5 shadow-soft transition duration-200 hover:-translate-y-0.5 hover:shadow-lift">
      <div className="absolute inset-x-0 top-0 h-1" style={{ background: color }} />
      <div className="flex items-start gap-2">
        <span className="mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: color }} />
        <div className="min-w-0">
          <div className="font-semibold text-slate-800">
            {label}
            {removed && <span className="ml-2 text-xs font-normal text-slate-400">(removed)</span>}
          </div>
          <div className="mt-0.5 min-h-[1.25rem] whitespace-pre-wrap text-xs leading-relaxed text-slate-500">{description}</div>
        </div>
      </div>
      <div className="mt-auto flex items-baseline gap-2 pt-4">
        <span className="text-4xl font-bold tabular-nums tracking-tight text-slate-900">{value}</span>
        <span className="text-sm text-slate-500">
          {pct(value, total)}% <span className="text-slate-400">of {total}</span>
        </span>
      </div>
      <Meter value={value} total={total} color={color} className="mt-3 h-2" />
      <div className="mt-4 flex flex-wrap gap-2">{children}</div>
    </div>
  );
}

/** Search input with a magnifier icon. */
function SearchBox({ value, onChange, placeholder }) {
  return (
    <div className="relative">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" aria-hidden="true">
        <circle cx="11" cy="11" r="7" />
        <path d="M20 20l-3.5-3.5" />
      </svg>
      <input
        type="search"
        className="w-56 rounded-lg border border-slate-200 bg-slate-50 py-1.5 pl-8 pr-3 text-sm text-slate-800 placeholder:text-slate-400 focus:border-brand-400 focus:bg-surface focus:outline-none focus:ring-2 focus:ring-brand-100"
        placeholder={placeholder}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        aria-label={placeholder}
      />
    </div>
  );
}

/** Colored dot + name, used in legends and column headers. */
const Key = ({ color, children }) => (
  <span className="inline-flex items-center gap-1.5">
    <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: color }} />
    {children}
  </span>
);

const linkClass = 'font-medium text-brand-600 underline decoration-brand-200 underline-offset-4 hover:text-brand-800 hover:decoration-brand-500';

/** Table level 1: one row per Jamiat. Clicking a Jamiat opens its Jamaats. */
function JamiatRows({ rows, answers, showOther, search, onOpen, onOther }) {
  return (
    <table className="rich min-w-full text-sm">
      <thead className="sticky top-0 z-10 bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
        <tr>
          <th className="px-5 py-3 text-left font-semibold">Jamiat</th>
          <th className="px-3 py-3 text-right font-semibold">Total</th>
          <th className="min-w-[11rem] px-3 py-3 text-left font-semibold">Filled</th>
          <th className="px-3 py-3 text-right font-semibold">Not filled</th>
          {answers.map((a) => (
            <th key={a.value} className="px-3 py-3 text-right font-semibold"><Key color={a.color}>{a.label}</Key></th>
          ))}
          {showOther && <th className="px-5 py-3 text-right font-semibold"><Key color={OTHER_COLOR}>Other</Key></th>}
        </tr>
      </thead>
      <tbody className="divide-y divide-slate-100">
        {rows.map((r, i) => (
          <tr key={r._id} className={`data-row transition ${i % 2 ? 'zebra' : ''}`}>
            <td className="px-5 py-3">
              <span className="flex items-center gap-3">
                <Avatar name={r.name} className="!h-9 !w-9 !rounded-lg text-[10px]" />
                <button type="button" className={`${linkClass} text-left text-slate-800`} title={`See the Jamaats of ${r.name}`} onClick={() => onOpen(r)}>
                  {r.name}
                </button>
              </span>
            </td>
            <td className="px-3 py-3 text-right tabular-nums text-slate-600">{r.total}</td>
            <td className="px-3 py-3">
              <div className="flex items-center gap-2">
                <div className="w-24">
                  <Meter value={r.filled} total={r.total} color="linear-gradient(90deg,var(--color-grad-from),var(--color-grad-to))" className="h-1.5" />
                </div>
                <span className="tabular-nums text-slate-700">{r.filled}</span>
                <span className="text-xs text-slate-400">{pct(r.filled, r.total)}%</span>
              </div>
            </td>
            <td className={`px-3 py-3 text-right tabular-nums ${r.notFilled ? 'text-slate-700' : 'text-slate-300'}`}>{r.notFilled}</td>
            {answers.map((a) => {
              const n = (a.remark ? r.remarkCounts : r.answerCounts)?.[a.text] ?? 0;
              return (
                <td key={a.value} className={`px-3 py-3 text-right tabular-nums ${n ? 'font-medium text-slate-800' : 'text-slate-300'}`}>{n}</td>
              );
            })}
            {showOther && (
              <td className="px-5 py-3 text-right tabular-nums">
                {r.other ? (
                  <button type="button" className={linkClass} title={`See Other of ${r.name}`} onClick={() => onOther(r)}>{r.other}</button>
                ) : (
                  <span className="text-slate-300">0</span>
                )}
              </td>
            )}
          </tr>
        ))}
        {rows.length === 0 && (
          <tr>
            <td className="py-8 text-center text-slate-400" colSpan={5 + answers.length}>
              {search ? `No Jamiat matches “${search}”` : 'No Jamiats'}
            </td>
          </tr>
        )}
      </tbody>
    </table>
  );
}

/** Table level 2: the Jamaats of one Jamiat, with what each answered. */
function JamaatRows({ rows, loading, answers, showOther, search, onOther }) {
  return (
    <table className="rich min-w-full text-sm">
      <thead className="sticky top-0 z-10 bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
        <tr>
          <th className="px-5 py-3 text-left font-semibold">Jamaat</th>
          <th className="px-3 py-3 text-left font-semibold">Status</th>
          {answers.map((a) => (
            <th key={a.value} className="px-3 py-3 text-center font-semibold"><Key color={a.color}>{a.label}</Key></th>
          ))}
          {showOther && <th className="px-5 py-3 text-center font-semibold"><Key color={OTHER_COLOR}>Other</Key></th>}
        </tr>
      </thead>
      <tbody className="divide-y divide-slate-100">
        {loading && (
          <tr><td className="py-8 text-center text-slate-400" colSpan={3 + answers.length}>Loading…</td></tr>
        )}
        {!loading &&
          rows.map((j, i) => (
            <tr key={j._id} className={`data-row transition ${i % 2 ? 'zebra' : ''}`}>
              <td className="px-5 py-3 font-semibold text-slate-800">
                <span className="flex items-center gap-3">
                  <Avatar name={j.name} className="!h-9 !w-9 !rounded-lg text-[10px]" />
                  {j.name}
                </span>
              </td>
              <td className="px-3 py-3 whitespace-nowrap">
                {j.filled ? (
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-brand-50 px-2.5 py-0.5 text-xs font-medium text-brand-700">
                    Filled{j.date ? ` · ${fmtDate(j.date)}` : ''}
                  </span>
                ) : (
                  <span className="inline-flex rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-500">Not filled</span>
                )}
              </td>
              {answers.map((a) => (
                <td key={a.value} className="px-3 py-3 text-center">
                  {(a.remark ? j.remarks || [] : j.answers).includes(a.text) ? (
                    <span className="inline-flex h-6 w-6 items-center justify-center rounded-full text-white" style={{ background: a.color }} title={`${j.name}: ${a.label}`}>
                      <Icon d={['M5 12l5 5 9-11']} className="h-3.5 w-3.5" />
                    </span>
                  ) : (
                    <span className="text-slate-300">—</span>
                  )}
                </td>
              ))}
              {showOther && (
                <td className="px-5 py-3 text-center">
                  {j.other ? (
                    <button type="button" className={linkClass} onClick={() => onOther(j)}>View</button>
                  ) : (
                    <span className="text-slate-300">—</span>
                  )}
                </td>
              )}
            </tr>
          ))}
        {!loading && rows.length === 0 && (
          <tr>
            <td className="py-8 text-center text-slate-400" colSpan={3 + answers.length}>
              {search ? `No Jamaat matches “${search}”` : 'No Jamaats'}
            </td>
          </tr>
        )}
      </tbody>
    </table>
  );
}

/** "Other" of one Jamaat (from the Jamaat table). */
function JamaatOtherModal({ jamaat, jamiatName, onClose }) {
  return (
    <Modal title={`Other – ${jamaat.name}`} onClose={onClose}>
      <div className="space-y-4 text-sm">
        <div className="text-xs text-slate-500">
          {jamiatName}
          {jamaat.date ? ` · ${fmtDate(jamaat.date)}` : ''}
        </div>
        <div>
          <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Description</div>
          <div className="mt-0.5 whitespace-pre-wrap break-words text-slate-700">{jamaat.otherDescription || <span className="text-slate-400">—</span>}</div>
        </div>
        <div>
          <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Issues</div>
          <div className="mt-0.5 whitespace-pre-wrap break-words text-slate-700">{jamaat.otherIssues || <span className="text-slate-400">—</span>}</div>
        </div>
      </div>
    </Modal>
  );
}

/** Jamiat-wise table; clicking a Jamiat shows its Jamaats, with a Back button. */
function DrillTable({ token, section, answers, updatedAt, onOther }) {
  const [open, setOpen] = useState(null); // { _id, name } of the Jamiat being viewed
  const [jamiatSearch, setJamiatSearch] = useState('');
  const [jamaatSearch, setJamaatSearch] = useState('');
  const [jamaats, setJamaats] = useState(null);
  const [error, setError] = useState('');
  const [jamaatOther, setJamaatOther] = useState(null);

  // The Jamiat is no longer listed (the filter at the top changed): back to all Jamiats.
  const openId = open?._id;
  useEffect(() => {
    if (openId && !section.jamiatRows.some((r) => r._id === openId)) setOpen(null);
  }, [openId, section.jamiatRows]);

  // Load (and keep refreshing with the dashboard) the Jamaats of the open Jamiat.
  useEffect(() => {
    if (!openId) return;
    let cancelled = false;
    api
      .get(`/public/dashboard/${token}/jamaats${qs({ module: section.module, jamiat: openId })}`)
      .then((d) => {
        if (cancelled) return;
        setJamaats(d.items);
        setError('');
      })
      .catch((e) => !cancelled && setError(e.message));
    return () => {
      cancelled = true;
    };
  }, [token, section.module, openId, updatedAt]);

  const openJamiat = (r) => {
    setJamaats(null);
    setJamaatSearch('');
    setOpen({ _id: r._id, name: r.name });
  };

  const jt = jamiatSearch.trim().toLowerCase();
  const jamiatRows = jt ? section.jamiatRows.filter((r) => r.name.toLowerCase().includes(jt)) : section.jamiatRows;
  const mt = jamaatSearch.trim().toLowerCase();
  const jamaatRows = (jamaats || []).filter((j) => !mt || j.name.toLowerCase().includes(mt));
  const openRow = open && section.jamiatRows.find((r) => r._id === open._id);

  return (
    <div className="mt-6 overflow-hidden rounded-2xl border border-slate-200/80 bg-surface shadow-soft">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 px-5 py-3">
        <div className="flex flex-wrap items-center gap-3">
          {open ? (
            <>
              <button
                type="button"
                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-sm font-medium text-slate-700 hover:border-brand-300 hover:bg-brand-50 hover:text-brand-700"
                onClick={() => setOpen(null)}
              >
                <Icon d={['M15 18l-6-6 6-6']} className="h-4 w-4" /> All Jamiats
              </button>
              <h3 className="font-semibold text-slate-800">
                {open.name}
                {openRow && (
                  <span className="ml-2 text-sm font-normal text-slate-500">
                    {openRow.filled} of {openRow.total} filled
                  </span>
                )}
              </h3>
              <SearchBox value={jamaatSearch} onChange={setJamaatSearch} placeholder="Search Jamaat" />
            </>
          ) : (
            <>
              <h3 className="font-semibold text-slate-800">Jamiat-wise</h3>
              <SearchBox value={jamiatSearch} onChange={setJamiatSearch} placeholder="Search Jamiat" />
              <span className="text-xs text-slate-400">Click a Jamiat to see its Jamaats</span>
            </>
          )}
        </div>
        {/* Legend: identity of the answer columns. */}
        <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-600">
          {answers.map((a) => (
            <Key key={a.value} color={a.color}>{a.label}</Key>
          ))}
          {hasOther(section) && <Key color={OTHER_COLOR}>Other</Key>}
        </div>
      </div>
      {error && open && <div className="bg-red-50 px-5 py-2 text-sm text-red-700">{error}</div>}
      <div className="max-h-[32rem] overflow-auto">
        {open ? (
          <JamaatRows rows={jamaatRows} loading={!jamaats} answers={answers} showOther={hasOther(section)} search={jamaatSearch.trim()} onOther={setJamaatOther} />
        ) : (
          <JamiatRows rows={jamiatRows} answers={answers} showOther={hasOther(section)} search={jamiatSearch.trim()} onOpen={openJamiat} onOther={onOther} />
        )}
      </div>
      {jamaatOther && <JamaatOtherModal jamaat={jamaatOther} jamiatName={open?.name} onClose={() => setJamaatOther(null)} />}
    </div>
  );
}

function Section({ token, updatedAt, section, total, onExport, onNotTicked, onOther, onJcWork }) {
  const answers = section.answers.map((a, i) => ({ ...a, value: a.text, label: a.text, color: seriesColor(i), count: section.answerCounts[a.text] ?? 0 }));
  // Remarks: colors continue after the answers; values carry the remark prefix.
  const remarks = (section.remarks || []).map((a, i) => ({
    ...a,
    value: REMARK + a.text,
    label: `Remark: ${a.text}`,
    remark: true,
    color: seriesColor(section.answers.length + i),
    count: section.remarkCounts?.[a.text] ?? 0,
  }));
  return (
    <section className="mt-10">
      <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2.5 text-xl font-extrabold tracking-tight text-slate-900"><span className="h-6 w-1.5 rounded-full bg-gradient-to-b from-brand-500 to-accent-400" />{section.title}</h2>
          <p className="text-sm text-slate-500">
            {section.filled} of {total} Jamaats filled · {section.notFilled} not filled
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={onJcWork}
            className="inline-flex items-center gap-1.5 rounded-lg border border-brand-200 bg-surface px-3 py-1.5 text-sm font-medium text-brand-700 shadow-sm transition hover:bg-brand-50"
          >
            <UsersIcon className="h-4 w-4" /> Download JC Work
          </button>
          <div className="w-48">
            <Meter value={section.filled} total={total} color="linear-gradient(90deg,var(--color-grad-from),var(--color-grad-to))" className="h-2.5" />
          </div>
          <span className="text-sm font-semibold tabular-nums text-slate-700">{pct(section.filled, total)}%</span>
        </div>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {answers.map((a) => (
          <AnswerCard key={a.text} color={a.color} label={a.text} description={a.description} removed={a.removed} value={a.count} total={total}>
            <Action icon={DownloadIcon} onClick={() => onExport(a.text, a.text)}>Download</Action>
            <Action icon={SlashIcon} onClick={() => onNotTicked(a.text)} title={`Jamaats that did not tick ${a.text}`}>Not ticked</Action>
          </AnswerCard>
        ))}
        {hasOther(section) && (
          <AnswerCard color={OTHER_COLOR} label="Other" description="From older entries (no longer offered), with their own description and issues" value={section.other} total={total}>
            <Action icon={EyeIcon} onClick={() => onOther()}>View details</Action>
            <Action icon={DownloadIcon} onClick={() => onExport(OTHER, 'Other')}>Download</Action>
            <Action icon={SlashIcon} onClick={() => onNotTicked(OTHER)} title="Jamaats that did not tick Other">Not ticked</Action>
          </AnswerCard>
        )}
        <AnswerCard color="#cbd5e1" label="Not filled" description="Jamaats with no entry yet" value={section.notFilled} total={total}>
          <Action icon={DownloadIcon} onClick={() => onNotTicked('')}>Download list</Action>
        </AnswerCard>
      </div>

      {remarks.length > 0 && (
        <>
          <h3 className="mt-6 mb-3 text-sm font-bold tracking-wider text-slate-500 uppercase">Remarks</h3>
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {remarks.map((a) => (
              <AnswerCard key={a.value} color={a.color} label={a.text} description={a.description} removed={a.removed} value={a.count} total={total}>
                <Action icon={DownloadIcon} onClick={() => onExport(a.value, a.label)}>Download</Action>
                <Action icon={SlashIcon} onClick={() => onNotTicked(a.value)} title={`Jamaats that did not tick remark ${a.text}`}>Not ticked</Action>
              </AnswerCard>
            ))}
          </div>
        </>
      )}

      <DrillTable token={token} section={section} answers={[...answers, ...remarks]} updatedAt={updatedAt} onOther={onOther} />
    </section>
  );
}

/** Public (no login) dashboard of one activity, opened from the link the Super Admin shares. */
export default function PublicDashboard() {
  const { token } = useParams();
  const [jamiat, setJamiat] = useState('');
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [exporting, setExporting] = useState(null); // { section, module, answer, label }
  const [other, setOther] = useState(null); // { section, jamiatId?, jamiatName? }
  const [jcWork, setJcWork] = useState(null); // section
  const base = `/public/dashboard/${token}`;
  const mainRef = useRef(null);
  useResponsiveTables(mainRef);

  const load = useCallback(async () => {
    try {
      const d = await api.get(`${base}${qs({ jamiat })}`);
      setData(d);
      setError('');
    } catch (e) {
      setError(e.message);
      if (e.status === 404) setData(null);
    }
  }, [base, jamiat]);

  // Live refresh: every 20 seconds while the page is open, and when the tab is opened again.
  useEffect(() => {
    load();
    const timer = setInterval(() => document.visibilityState === 'visible' && load(), REFRESH_MS);
    const onVisible = () => document.visibilityState === 'visible' && load();
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [load]);

  useEffect(() => {
    if (data?.activity?.name) document.title = `${data.activity.name} – ${DASHBOARDS.total.title}`;
  }, [data?.activity?.name]);

  const fail = (e) => setError(e.message);
  // `only` = one Jamiat (Other opened from a table row); otherwise the Jamiat filter at the top applies.
  const exportAnswer = (section, answer, label, only = '') =>
    setExporting({ section: section.title, module: section.module, answer, label, jamiat: only || jamiat });
  const notTicked = (section, answer, only = '') =>
    download(`${base}/not-ticked${qs({ module: section.module, answer, jamiat: only || jamiat })}`, 'Not_ticked.xlsx').catch(fail);

  if (!data) return <DashboardPlaceholder error={error} />;

  const total = data.totalJamaats;
  const jamiatName = data.jamiats.find((j) => j._id === jamiat)?.name;
  // Header ring: the first section (Follow-up when the activity is only there).
  const main = data.sections[0];

  return (
    <div className="relative isolate min-h-screen bg-canvas">
      <DarkGlow />
      <DashboardHeader token={token} current="total" activity={data.activity} updatedAt={data.updatedAt}>
        <JamiatPicker jamiats={data.jamiats} value={jamiat} onChange={setJamiat} />
      </DashboardHeader>

      <main ref={mainRef} className="relative mx-auto -mt-16 max-w-7xl px-4 pb-16 sm:px-6">
        {error && <div className="relative mb-4 rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-700 shadow-sm">{error}</div>}

        {/* Headline */}
        <div className={`grid gap-4 ${data.sections.length > 1 ? 'lg:grid-cols-3' : 'md:grid-cols-2'}`}>
          <div className="flex items-center gap-5 rounded-2xl border border-slate-200/80 bg-surface p-6 shadow-lift">
            <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-brand-500 to-brand-700 text-white shadow-lg shadow-brand-700/25">
              <PhoneIcon className="h-7 w-7" />
            </div>
            <div>
              <div className="text-sm font-medium text-slate-500">Total calls to be done</div>
              <div className="text-4xl font-bold tabular-nums tracking-tight text-slate-900">{total}</div>
              <div className="text-xs text-slate-500">Jamaats{jamiatName ? ` in ${jamiatName}` : ' in all Jamiats'}</div>
            </div>
          </div>
          {data.sections.map((s) => (
            <div key={s.module} className="relative flex items-center gap-5 overflow-hidden rounded-2xl bg-gradient-to-br from-teal-500 to-sky-600 p-6 text-white shadow-lift ring-1 ring-white/5 dark:from-[#0f2a2a] dark:to-[#0a1020] dark:ring-emerald-400/20">
              <div className="pointer-events-none absolute -top-10 -right-10 h-32 w-32 rounded-full bg-white/20 blur-2xl dark:bg-emerald-400/20" />
              <Ring value={s.filled} total={total} />
              <div>
                <div className="text-sm font-semibold text-white/90 dark:text-[#6ee7b7]">{s.title}</div>
                <div className="mt-1 text-3xl font-bold tabular-nums">
                  {s.filled}
                  <span className="text-lg font-medium text-white/70"> / {total}</span>
                </div>
                <div className="text-xs text-white/75">{s.notFilled} still to be filled</div>
              </div>
            </div>
          ))}
        </div>

        {!main && (
          <p className="mt-10 rounded-xl bg-surface p-8 text-center text-slate-500 shadow-sm">This activity is not in Report or Follow-up.</p>
        )}
        {data.sections.map((s) => (
          <Section
            key={s.module}
            token={token}
            updatedAt={data.updatedAt}
            section={s}
            total={total}
            onExport={(answer, label) => exportAnswer(s, answer, label)}
            onNotTicked={(answer) => notTicked(s, answer)}
            onOther={(row) => setOther({ section: s, jamiatId: row?._id || '', jamiatName: row?.name || '' })}
            onJcWork={() => setJcWork(s)}
          />
        ))}

        <footer className="mt-12 text-center text-xs text-slate-400">Counts are Jamaats. One Jamaat can tick more than one answer or remark.</footer>
      </main>

      {exporting && (
        <ExportModal
          target={exporting}
          onClose={() => setExporting(null)}
          onDownload={(layout) => {
            const t = exporting;
            setExporting(null);
            download(`${base}/export${qs({ module: t.module, answer: t.answer, layout, jamiat: t.jamiat })}`, 'Dashboard.xlsx').catch(fail);
          }}
        />
      )}
      {jcWork && (
        <JcWorkModal
          section={jcWork}
          jamiatName={jamiatName}
          onClose={() => setJcWork(null)}
          onDownload={(answers, from, to) => {
            const s = jcWork;
            setJcWork(null);
            download(`${base}/jc-work${qs({ module: s.module, answers: JSON.stringify(answers), jamiat, from, to })}`, 'JC_Work.xlsx').catch(fail);
          }}
        />
      )}
      {other && (
        <OtherModal
          token={token}
          section={other.section}
          jamiat={other.jamiatId || jamiat}
          jamiatName={other.jamiatName}
          onClose={() => setOther(null)}
          onDownload={(what) => {
            const o = other;
            setOther(null);
            if (what === 'export') exportAnswer(o.section, OTHER, 'Other', o.jamiatId);
            else notTicked(o.section, OTHER, o.jamiatId);
          }}
        />
      )}
    </div>
  );
}
