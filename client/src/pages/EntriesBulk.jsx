import { AlertCircle, ArrowLeft, Building2, CalendarClock, CheckCircle2, CircleDashed, FileText, PencilLine, Save, Search, Undo2 } from 'lucide-react';
import { Avatar, StatTiles } from '../components/RichTable';
import PageHeader from '../components/PageHeader';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { createPortal } from 'react-dom';
import { confirmDialog } from '../components/Confirm';
import { api, qs, toInputDate, todayInput } from '../api';
import { useAuth } from '../auth/AuthContext';
import { useActivities, useJamiats, usePortal } from '../hooks';
import NotAvailable from '../components/NotAvailable';
import Alert from '../components/Alert';
import { groupByCategory, isMovedActivity } from '../categories';
import { activityAllowed, allowedInJamiat, jamiatIdsFor } from '../access';
import { activityAnswerModes, activityRules, AnswerDetailsInput, breaksRules, pickAnswer, toDetailBody, toDetailState } from '../components/SubActivities';
import { textMode } from '../fieldRules';

/**
 * Report / Follow-up Bulk: pick a Jamiat and an activity, then fill or edit every Jamaat in one table and save
 * all changed rows at once. Only the activity's own answers (one, plus combinable ones), date, text fields
 * (Follow-up: description, issues; Report: notes), the remarks of the activity and extra activities (Report: with dates) are edited here;
 * a legacy "Other" and sub activity answers and remarks already on an entry are kept by the server.
 */

const BULK = {
  followup: {
    title: 'Follow-up',
    path: '/follow-up',
    endpoint: '/followups',
    module: 'followup',
    dateField: 'plannedDate',
    dateLabel: 'Planned date',
    texts: [
      { key: 'description', label: 'Description' },
      { key: 'issues', label: 'Issues' },
    ],
    extraDates: false,
    noFuture: false,
    answerDetails: true, // date / description per ticked answer (as the Super Admin set for each answer)
    otherDateLabel: 'Planned date', // date of an other answer row (in place of another answer)
  },
  report: {
    title: 'Report',
    path: '/report',
    endpoint: '/reports',
    module: 'report',
    dateField: 'conductedDate',
    dateLabel: 'Conducted date',
    texts: [{ key: 'remarks', label: 'Notes' }],
    extraDates: true, // every extra activity needs a name and a date
    noFuture: true, // "report = event completed"
    otherDateLabel: 'Date',
  },
};

/** Draft of one row from the server's row (new rows get the activity's default date). */
function toDraft(cfg, row, defaultDate) {
  const e = row.entry;
  return {
    date: e ? toInputDate(e[cfg.dateField]) : toInputDate(defaultDate),
    answers: e?.activityAnswers?.answers || [],
    details: toDetailState(e?.activityAnswers?.details),
    remarks: e?.activityRemarks?.answers || [],
    remarkDetails: toDetailState(e?.activityRemarks?.details),
    ...Object.fromEntries(cfg.texts.map((t) => [t.key, e?.[t.key] || ''])),
    extras: (e?.extraActivities || []).map((x) => ({ name: x.name, date: toInputDate(x.date) })),
  };
}

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const cleanExtras = (list) => list.map((x) => ({ name: x.name.trim(), date: x.date || '' })).filter((x) => x.name || x.date);
/** Details of the ticked answers that have something filled in (for change detection). */
const filledDetails = (answers, details) =>
  toDetailBody(answers, details)
    .filter((x) => x.date || x.description.trim() || x.others.length)
    .map((x) => ({ ...x, description: x.description.trim() }));

const comparable = (cfg, d) => ({
  ...d,
  // Only the ticked answers' details count (unticked answers' boxes are not saved).
  details: filledDetails(d.answers, d.details),
  remarkDetails: filledDetails(d.remarks, d.remarkDetails),
  ...Object.fromEntries(cfg.texts.map((t) => [t.key, d[t.key].trim()])),
  extras: cleanExtras(d.extras),
});

/**
 * Answer dropdown (answers of the main activity): normal answers are radio buttons (one only, click again to
 * clear), combinable answers are tick boxes that can go with the answers their combine list allows.
 */
function AnswerSelect({ options, rules, value, onChange, disabled, placeholder = 'Select answers' }) {
  const [pos, setPos] = useState(null); // fixed position of the open list (it floats over the scrolling table)
  const open = Boolean(pos);
  const boxRef = useRef(null);
  const listRef = useRef(null);
  const close = () => setPos(null);
  const openList = () => {
    const r = boxRef.current.getBoundingClientRect();
    const below = window.innerHeight - r.bottom;
    const width = Math.max(r.width, 220);
    setPos(below < 270 && r.top > below ? { left: r.left, width, bottom: window.innerHeight - r.top + 4 } : { left: r.left, width, top: r.bottom + 4 });
  };
  useEffect(() => {
    if (!open) return;
    const onDown = (e) => !boxRef.current?.contains(e.target) && !listRef.current?.contains(e.target) && close();
    const onKey = (e) => e.key === 'Escape' && close();
    const onScroll = (e) => !listRef.current?.contains(e.target) && close();
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', close);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', close);
    };
  }, [open]);
  // Answers saved earlier but since removed by the Super Admin stay shown (and can be unticked).
  const all = [...options, ...value.filter((v) => !options.includes(v))];
  const toggle = (text) => {
    const next = pickAnswer(value, text, rules);
    onChange(all.filter((o) => next.includes(o)));
  };
  const tooMany = breaksRules(value, rules);

  return (
    <div ref={boxRef}>
      <button
        type="button"
        disabled={disabled}
        onClick={() => (open ? close() : openList())}
        className={`flex min-h-[38px] w-full items-center justify-between gap-2 rounded-md border bg-surface px-2 py-1.5 text-left text-sm shadow-sm focus:border-brand-500 focus:outline-none focus:ring-1 focus:ring-brand-500 disabled:bg-slate-100 ${tooMany ? 'border-amber-400' : 'border-slate-300'}`}
        title={tooMany ? 'Answers from before that cannot be picked together now: pick again' : undefined}
        aria-haspopup="listbox"
        aria-expanded={open}
      >
        <span className="flex flex-wrap gap-1">
          {value.length ? (
            value.map((v) => (
              <span key={v} className="rounded bg-brand-50 px-1.5 py-0.5 text-xs font-medium text-brand-700">
                {v}
              </span>
            ))
          ) : (
            <span className="text-slate-400">{placeholder}</span>
          )}
        </span>
        <span className="text-xs text-slate-400">▾</span>
      </button>
      {/* Rendered on <body>: a transformed / blurred page container would otherwise shift a fixed list. */}
      {open &&
        createPortal(
        <ul
          ref={listRef}
          role="listbox"
          aria-multiselectable={rules.size > 0}
          style={pos}
          className="fixed z-40 max-h-64 overflow-auto rounded-md border border-slate-200 bg-surface py-1 text-sm shadow-lg"
        >
          {all.map((o) => (
            <li key={o}>
              <label className="flex cursor-pointer items-center gap-2 px-3 py-1.5 hover:bg-slate-50">
                {rules.has(o) ? (
                  <input type="checkbox" checked={value.includes(o)} onChange={() => toggle(o)} />
                ) : (
                  <input type="radio" checked={value.includes(o)} onChange={() => {}} onClick={() => toggle(o)} />
                )}
                <span>{o}</span>
                {!options.includes(o) && <span className="text-xs text-slate-400">(removed)</span>}
              </label>
            </li>
          ))}
          {!all.length && <li className="px-3 py-2 text-slate-400">Nothing to pick</li>}
        </ul>,
          document.body
        )}
    </div>
  );
}

/** Extra activities of one row: one input per activity (Report: plus its date), + Add, ×. */
function ExtrasInput({ value, onChange, disabled, withDate }) {
  const setAt = (i, key, v) => onChange(value.map((x, j) => (j === i ? { ...x, [key]: v } : x)));
  return (
    <div className="space-y-1">
      {value.map((x, i) => (
        <div key={i} className="flex gap-1">
          <input className="input !py-1" value={x.name} disabled={disabled} placeholder="Activity name" onChange={(e) => setAt(i, 'name', e.target.value)} />
          {withDate && (
            <input type="date" className="input !w-36 !py-1" value={x.date} max={todayInput()} disabled={disabled} title="Date" onChange={(e) => setAt(i, 'date', e.target.value)} />
          )}
          {!disabled && (
            <button type="button" className="px-1 text-lg leading-none text-slate-400 hover:text-red-600" title="Remove" onClick={() => onChange(value.filter((_, j) => j !== i))}>
              ×
            </button>
          )}
        </div>
      ))}
      {!disabled && (
        <button type="button" className="text-xs font-medium text-brand-600 hover:underline" onClick={() => onChange([...value, { name: '', date: '' }])}>
          + Add extra activity
        </button>
      )}
    </div>
  );
}

export default function EntriesBulk({ kind }) {
  const cfg = BULK[kind];
  const { user } = useAuth();
  const navigate = useNavigate();
  const portal = usePortal();
  const usable = useMemo(() => {
    const ids = new Set([...jamiatIdsFor(user, cfg.module, 'create'), ...jamiatIdsFor(user, cfg.module, 'update')]);
    return ids;
  }, [user, cfg.module]);
  const jamiats = useJamiats({ activeOnly: true }).filter((j) => usable.has(String(j._id)));
  const allActivities = useActivities(cfg.module, { activeOnly: true });

  const [jamiat, setJamiat] = useState('');
  const [activity, setActivity] = useState('');
  const [data, setData] = useState(null); // { jamiat, activity, rows }
  const [drafts, setDrafts] = useState({}); // jamaatId -> draft
  const [errors, setErrors] = useState({}); // jamaatId -> message
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  useEffect(() => {
    if (!jamiat && jamiats.length === 1) setJamiat(jamiats[0]._id);
  }, [jamiats, jamiat]);

  // Activities usable in the Jamiat (create or update), not moved to Report
  // (Follow-up: those follow-ups are in Ready for Report; Report: those reports come only from Ready for Report).
  const activities = useMemo(() => {
    const create = allowedInJamiat(user, cfg.module, 'create', jamiat);
    const update = allowedInJamiat(user, cfg.module, 'update', jamiat);
    return allActivities.filter((a) => !isMovedActivity(a) && (activityAllowed(create, a) || activityAllowed(update, a)));
  }, [allActivities, user, jamiat, cfg.module]);

  const original = useMemo(() => {
    if (!data) return {};
    return Object.fromEntries(data.rows.map((r) => [r.jamaat._id, toDraft(cfg, r, data.activity.defaultDate)]));
  }, [data, cfg]);
  const changedIds = useMemo(
    () =>
      data
        ? data.rows
            .filter((r) => r.canSave && drafts[r.jamaat._id] && !same(comparable(cfg, drafts[r.jamaat._id]), comparable(cfg, original[r.jamaat._id])))
            .map((r) => r.jamaat._id)
        : [],
    [data, drafts, original, cfg]
  );
  const dirty = changedIds.length > 0;

  // Warn before leaving the page with unsaved rows.
  useEffect(() => {
    if (!dirty) return;
    const onBefore = (e) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onBefore);
    return () => window.removeEventListener('beforeunload', onBefore);
  }, [dirty]);

  /** Loads the table. keep = { jamaatId: draft } of rows whose edits should stay (failed saves). */
  const load = useCallback(async (jamiatId, activityId, keep = {}) => {
    if (!jamiatId || !activityId) {
      setData(null);
      return;
    }
    setLoading(true);
    setError('');
    try {
      const d = await api.get(`${cfg.endpoint}/bulk${qs({ jamiat: jamiatId, activity: activityId })}`);
      setData(d);
      setDrafts(Object.fromEntries(d.rows.map((r) => [r.jamaat._id, keep[r.jamaat._id] || toDraft(cfg, r, d.activity.defaultDate)])));
    } catch (e) {
      setData(null);
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }, [cfg]);

  const confirmDiscard = async () =>
    !dirty || confirmDialog({ title: 'Discard unsaved changes?', message: 'You have unsaved changes in the table. They will be lost.', confirmText: 'Discard', tone: 'danger' });
  const pick = async (nextJamiat, nextActivity) => {
    if (!(await confirmDiscard())) return;
    setJamiat(nextJamiat);
    setActivity(nextActivity);
    setErrors({});
    setNotice('');
    setSearch('');
    load(nextJamiat, nextActivity);
  };

  const setField = (id, key, value) => {
    setDrafts((d) => ({ ...d, [id]: { ...d[id], [key]: value } }));
    setNotice('');
  };

  const onSave = async () => {
    setError('');
    setNotice('');
    setSaving(true);
    const rows = changedIds.map((id) => {
      const row = data.rows.find((r) => r.jamaat._id === id);
      const d = drafts[id];
      return {
        jamaat: id,
        entry: row.entry?._id || null,
        [cfg.dateField]: d.date,
        answers: d.answers,
        // Follow-up: date / description of the ticked answers; both tabs: their other answer rows.
        answerDetails: toDetailBody(d.answers, d.details),
        // Remarks of the activity (with their dates / descriptions, in both tabs).
        remarks: d.remarks,
        remarkDetails: toDetailBody(d.remarks, d.remarkDetails),
        ...Object.fromEntries(cfg.texts.map((t) => [t.key, d[t.key]])),
        extraActivities: cleanExtras(d.extras).map((x) => (cfg.extraDates ? x : { name: x.name })),
      };
    });
    try {
      const res = await api.post(`${cfg.endpoint}/bulk`, { jamiat, activity, rows });
      const failed = res.results.filter((r) => !r.ok);
      const errs = Object.fromEntries(failed.map((r) => [String(r.jamaat), r.error]));
      setErrors(errs);
      await load(jamiat, activity, Object.fromEntries(failed.map((r) => [String(r.jamaat), drafts[String(r.jamaat)]])));
      if (failed.length) setError(`${res.saved} row(s) saved. ${failed.length} row(s) could not be saved; see the messages in red.`);
      else setNotice(`${res.saved} row(s) saved.`);
    } catch (e) {
      setError(e.message);
    } finally {
      setSaving(false);
    }
  };

  if (portal.loaded && !(kind === 'report' ? portal.showReport : portal.showFollowUp)) return <NotAvailable title={cfg.title} />;

  const term = search.trim().toLowerCase();
  const rows = data ? data.rows.filter((r) => !term || r.jamaat.name.toLowerCase().includes(term)) : [];
  const answerOptions = data ? data.activity.answers.map((a) => a.text) : [];
  const answerRules = activityRules(data ? data.activity.answers : []);
  // Report answers: only the other answer rows (no date / description per answer).
  const answerModes = activityAnswerModes(data?.activity, Boolean(cfg.answerDetails));
  // Remarks column: only when the activity has remarks (or an entry already has some).
  const remarkOptions = data ? (data.activity.remarks || []).map((a) => a.text) : [];
  const remarkRules = activityRules(data ? data.activity.remarks || [] : []);
  const remarkModes = activityAnswerModes({ answers: data?.activity.remarks || [] });
  const showRemarks = Boolean(data) && (remarkOptions.length > 0 || data.rows.some((r) => r.entry?.activityRemarks?.answers?.length));
  // Date setting of the activity: required (default), optional or hidden (no date column).
  const dateMode = data?.activity.dateMode || 'required';
  const showDate = dateMode !== 'hidden';
  // Text box columns: left out only when the box is hidden for every answer. Each row follows its own answers.
  const textRule = (key) => data?.activity.textFieldRules?.[key];
  const textCols = cfg.texts.filter((t) => {
    const r = textRule(t.key);
    return (r?.mode || 'optional') !== 'hidden' || (r?.byAnswer || []).some((x) => x.mode !== 'hidden');
  });
  const filledCount = data ? data.rows.filter((r) => r.entry).length : 0;

  return (
    <div className="pb-24">
      <PageHeader
        icon={kind === 'report' ? FileText : CalendarClock}
        title={`${cfg.title} – Bulk`}
        subtitle="Fill or edit every Jamaat of a Jamiat for one activity, then save all changes at once."
      >
        <Link
          to={cfg.path}
          className="btn-secondary"
          onClick={async (e) => {
            if (!dirty) return;
            e.preventDefault();
            if (await confirmDiscard()) navigate(cfg.path);
          }}
        >
          <ArrowLeft /> Back to {cfg.title}
        </Link>
      </PageHeader>

      <div className="card mb-4 grid gap-4 p-4 sm:grid-cols-2">
        <div>
          <label className="label" htmlFor="bulk-jamiat">Jamiat *</label>
          <select id="bulk-jamiat" className="input" value={jamiat} onChange={(e) => pick(e.target.value, activity)}>
            <option value="">Select Jamiat</option>
            {jamiats.map((j) => (
              <option key={j._id} value={j._id}>{j.name}</option>
            ))}
          </select>
        </div>
        <div>
          <label className="label" htmlFor="bulk-activity">Activity *</label>
          <select id="bulk-activity" className="input" value={activity} onChange={(e) => pick(jamiat, e.target.value)} disabled={!jamiat}>
            <option value="">Select Activity</option>
            {groupByCategory(activities).map((g) => (
              <optgroup key={g.category} label={g.category}>
                {g.items.map((a) => (
                  <option key={a._id} value={a._id}>{a.name}</option>
                ))}
              </optgroup>
            ))}
          </select>
        </div>
      </div>

      <Alert>{error}</Alert>
      {notice && <div className="mb-3 rounded-md bg-emerald-50 p-3 text-sm text-emerald-700">{notice}</div>}

      {!data && !loading && !error && (
        <p className="card p-8 text-center text-sm text-slate-500">Select a Jamiat and an activity to see its Jamaats.</p>
      )}
      {loading && <p className="card p-8 text-center text-sm text-slate-500">Loading…</p>}

      {data && !loading && (
        <>
          <StatTiles
            tiles={[
              { icon: Building2, label: 'Jamaats', value: data.rows.length, tone: 'teal' },
              { icon: CheckCircle2, label: 'Already filled', value: filledCount, tone: 'violet' },
              { icon: CircleDashed, label: 'Not filled yet', value: data.rows.length - filledCount, tone: 'sky' },
              { icon: PencilLine, label: 'Changed, not saved', value: changedIds.length, tone: 'amber' },
            ]}
          />
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm text-slate-600">
              <b>{data.activity.name}</b> in <b>{data.jamiat.name}</b>: {data.rows.length} Jamaats, {filledCount} already filled.
              {showDate && data.activity.defaultDate && <> New rows start with the date {toInputDate(data.activity.defaultDate).split('-').reverse().join('-')}.</>}
            </p>
            <div className="relative w-full sm:max-w-xs">
              <Search className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input type="search" className="input pl-10" placeholder="Search Jamaat" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search Jamaat" />
            </div>
          </div>
          <div className="card overflow-x-auto">
            <table className="rich min-w-full">
              <thead>
                <tr>
                  <th className="th w-10">#</th>
                  <th className="th min-w-[150px]">Jamaat</th>
                  {showDate && <th className="th min-w-[150px]">{cfg.dateLabel}{dateMode === 'required' ? ' *' : ' (optional)'}</th>}
                  <th className="th min-w-[200px]">Answers</th>
                  {showRemarks && <th className="th min-w-[200px]">Remarks</th>}
                  {textCols.map((t) => (
                    <th key={t.key} className="th min-w-[180px]">{t.label}</th>
                  ))}
                  <th className={`th ${cfg.extraDates ? 'min-w-[320px]' : 'min-w-[190px]'}`}>Extra activities{cfg.extraDates && ' (name + date)'}</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r, i) => {
                  const id = r.jamaat._id;
                  const d = drafts[id];
                  if (!d) return null;
                  const changed = changedIds.includes(id);
                  const err = errors[id];
                  const locked = !r.canSave;
                  const aa = r.entry?.activityAnswers;
                  return (
                    <tr
                      key={id}
                      className={`data-row align-top ${i % 2 ? 'zebra' : ''} ${
                        err ? '!bg-rose-50/70 shadow-[inset_4px_0_0_#f43f5e] dark:!bg-rose-500/10' : changed ? '!bg-amber-50/70 shadow-[inset_4px_0_0_#f59e0b] dark:!bg-amber-500/10' : ''
                      } ${locked ? 'opacity-70' : ''}`}
                    >
                      <td className="td">
                        <span className="inline-flex h-6 min-w-6 items-center justify-center rounded-md bg-slate-100 px-1 text-[11px] font-bold text-slate-500 tabular-nums dark:bg-white/5">{i + 1}</span>
                      </td>
                      <td className="td">
                        <div className="flex items-start gap-2.5">
                          <Avatar name={r.jamaat.name} className="!h-9 !w-9 !rounded-lg text-[10px]" />
                          <div className="min-w-0">
                            <div className="font-semibold text-slate-900">{r.jamaat.name}</div>
                            <div className="mt-1 flex flex-wrap gap-1">
                              {r.entry ? (
                                <span className="badge bg-emerald-50 text-emerald-700">
                                  <CheckCircle2 className="h-3 w-3" /> Filled
                                </span>
                              ) : (
                                <span className="badge bg-slate-100 text-slate-500">
                                  <CircleDashed className="h-3 w-3" /> Not filled
                                </span>
                              )}
                              {changed && (
                                <span className="badge bg-amber-50 text-amber-700">
                                  <PencilLine className="h-3 w-3" /> Changed
                                </span>
                              )}
                            </div>
                          </div>
                        </div>
                        {r.entry?.customActivity && (
                          <p className="mt-1 text-xs text-slate-500">Done as new activity “{r.entry.customActivity}”. Edit it from the {cfg.title} list.</p>
                        )}
                        {locked && !r.entry?.customActivity && <p className="mt-1 text-xs text-slate-500">Your access does not allow saving here.</p>}
                        {aa?.other && (
                          <p className="mt-1 text-xs text-slate-500" title={[aa.otherDescription, aa.otherIssues].filter(Boolean).join(' | ')}>
                            Has “Other” answer (kept as it is)
                          </p>
                        )}
                        {r.entry?.hasSubAnswers && <p className="mt-1 text-xs text-slate-500">Sub activity answers kept as they are</p>}
                        {r.entry?.hasSubRemarks && <p className="mt-1 text-xs text-slate-500">Sub activity remarks kept as they are</p>}
                        {err && (
                          <p className="mt-1.5 flex items-start gap-1 text-xs font-semibold text-rose-700">
                            <AlertCircle className="mt-px h-3.5 w-3.5 shrink-0" /> {err}
                          </p>
                        )}
                      </td>
                      {showDate && (
                        <td className="td">
                          <input
                            type="date"
                            className="input !py-1"
                            value={d.date}
                            max={cfg.noFuture ? todayInput() : undefined}
                            disabled={locked}
                            onChange={(e) => setField(id, 'date', e.target.value)}
                          />
                        </td>
                      )}
                      <td className="td">
                        <AnswerSelect options={answerOptions} rules={answerRules} value={d.answers} disabled={locked} onChange={(v) => setField(id, 'answers', v)} />
                        <AnswerDetailsInput
                          compact
                          disabled={locked}
                          answers={d.answers}
                          choices={answerOptions}
                          modes={answerModes}
                          value={d.details || {}}
                          maxDate={cfg.noFuture ? todayInput() : undefined}
                          otherDateLabel={cfg.otherDateLabel}
                          onChange={(v) => setField(id, 'details', v)}
                        />
                      </td>
                      {showRemarks && (
                        <td className="td">
                          <AnswerSelect
                            options={remarkOptions}
                            rules={remarkRules}
                            value={d.remarks}
                            disabled={locked}
                            onChange={(v) => setField(id, 'remarks', v)}
                            placeholder="Select remarks"
                          />
                          <AnswerDetailsInput
                            compact
                            disabled={locked}
                            answers={d.remarks}
                            choices={remarkOptions}
                            modes={remarkModes}
                            otherDateLabel={cfg.otherDateLabel}
                            value={d.remarkDetails || {}}
                            maxDate={cfg.noFuture ? todayInput() : undefined}
                            onChange={(v) => setField(id, 'remarkDetails', v)}
                          />
                        </td>
                      )}
                      {textCols.map((t) => {
                        const mode = textMode(data.activity, t.key, d.answers);
                        return (
                          <td key={t.key} className="td">
                            {mode === 'hidden' ? (
                              <span className="text-xs text-slate-400" title="Not needed for the picked answer">—</span>
                            ) : (
                              <textarea
                                className="input !py-1"
                                rows={2}
                                value={d[t.key]}
                                disabled={locked}
                                placeholder={mode === 'required' ? 'Required' : 'Optional'}
                                onChange={(e) => setField(id, t.key, e.target.value)}
                              />
                            )}
                          </td>
                        );
                      })}
                      <td className="td">
                        <ExtrasInput value={d.extras} withDate={cfg.extraDates} disabled={locked} onChange={(v) => setField(id, 'extras', v)} />
                      </td>
                    </tr>
                  );
                })}
                {!rows.length && (
                  <tr>
                    <td colSpan={(showDate ? 5 : 4) + (showRemarks ? 1 : 0) + textCols.length} className="td py-8 text-center text-slate-400">{data.rows.length ? 'No Jamaat matches the search' : 'This Jamiat has no active Jamaats'}</td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          {/* Save bar */}
          <div className="fixed inset-x-0 bottom-[calc(4.25rem+env(safe-area-inset-bottom))] z-20 border-t border-slate-200 bg-surface/90 lg:bottom-0 shadow-[0_-8px_30px_-12px_rgba(16,40,28,0.25)] backdrop-blur-xl lg:left-72">
            <div className="mx-auto flex max-w-[1600px] flex-wrap items-center justify-end gap-3 px-4 py-3 lg:px-8">
              <span className="mr-auto basis-full text-sm font-medium text-slate-700 sm:basis-auto">
                {dirty ? `${changedIds.length} row(s) changed` : 'No changes'}
                <span className="ml-2 text-xs text-slate-400">Only changed rows are saved.{dateMode === 'required' && <> A row needs a {cfg.dateLabel}{cfg.noFuture && ' (not in the future)'}.</>}{cfg.extraDates && ' Each extra activity needs a name and a date.'}</span>
              </span>
              <button
                type="button"
                className="btn-secondary"
                disabled={!dirty || saving}
                onClick={async () => {
                  if (!(await confirmDialog({ title: 'Discard all unsaved changes?', message: 'Every changed row goes back to its saved value.', confirmText: 'Discard', tone: 'danger' }))) return;
                  setDrafts(original);
                  setErrors({});
                }}
              >
                <Undo2 /> Discard changes
              </button>
              <button type="button" className="btn-primary" disabled={!dirty || saving} onClick={onSave}>
                <Save /> {saving ? 'Saving…' : `Save${dirty ? ` (${changedIds.length})` : ''}`}
              </button>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
