import { BarChart3, CheckCircle2, ClipboardCheck, FileDown, FileText, Layers, ListChecks, MessageSquareText, Pencil, Plus, Upload } from 'lucide-react';
import RichTable, { StatTiles, StatusChip, TitleCell } from '../../components/RichTable';
import { CATEGORY_ICON } from '../Home';
import PageHeader from '../../components/PageHeader';
import { useEffect, useRef, useState } from 'react';
import { api, download, fmtDate, toInputDate, todayInput } from '../../api';
import Alert from '../../components/Alert';
import Modal from '../../components/Modal';
import BulkUpload from '../../components/BulkUpload';
import { CATEGORIES, CATEGORY_STYLE } from '../../categories';
import { useLive } from '../../live';

let nextKey = 1;
const newSub = (s = {}) => ({
  key: nextKey++,
  _id: s._id,
  name: s.name || '',
  answers: [...(s.answers || [])],
  combinable: [...(s.combinable || [])],
  // Combinable answer -> answers it goes with (missing = goes with all, also answers added later).
  combineRules: Object.fromEntries((s.combineRules || []).map((r) => [r.answer, [...(r.with || [])]])),
  // Follow-up: answer -> { dateMode, descriptionMode } (missing = both hidden).
  answerModes: Object.fromEntries((s.answerModes || []).map((m) => [m.answer, { dateMode: m.dateMode, descriptionMode: m.descriptionMode }])),
  draft: '',
  draftCombinable: false,
});

const COMBINABLE_HINT = 'Can be picked together with other answers';

/**
 * "Can be picked with" tick boxes of one combinable answer. `value` = ids of the answers it goes with, or null
 * for all of them (then answers added later are included too).
 * @param {{ label: string, others: {id: any, label: string}[], value: any[]|null, onChange: (v: any[]|null) => void }} props
 */
function CombineWith({ label, others, value, onChange }) {
  const ids = others.map((o) => o.id);
  const checked = (id) => value === null || value.includes(id);
  const toggle = (id) => {
    const cur = value === null ? ids : value.filter((x) => ids.includes(x));
    const next = cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id];
    onChange(ids.every((x) => next.includes(x)) ? null : next);
  };
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded bg-emerald-50/60 px-2 py-1 text-xs text-slate-600">
      <span>
        <b className="font-medium text-emerald-700">{label || 'This answer'}</b> can be picked with:
      </span>
      {others.length === 0 && <span className="text-slate-400">no other answers yet</span>}
      {others.map((o) => (
        <label key={o.id} className="flex items-center gap-1">
          <input type="checkbox" className="h-3 w-3" checked={checked(o.id)} onChange={() => toggle(o.id)} />
          {o.label || <span className="text-slate-400">(empty)</span>}
        </label>
      ))}
      {value === null && others.length > 0 && <span className="text-slate-400">(all, also answers added later)</span>}
    </div>
  );
}

/**
 * Optional sub activities, each with its own answers. The JC picks one answer; answers marked "combinable"
 * can also be ticked alongside it.
 */
function SubActivityEditor({ list, onChange }) {
  const update = (key, patch) => onChange(list.map((s) => (s.key === key ? { ...s, ...patch } : s)));
  const addAnswer = (s) => {
    const a = s.draft.trim().replace(/\s+/g, ' ');
    if (!a) return;
    const dup = s.answers.some((x) => x.toLowerCase() === a.toLowerCase());
    update(s.key, {
      answers: dup ? s.answers : [...s.answers, a],
      combinable: !dup && s.draftCombinable ? [...s.combinable, a] : s.combinable,
      draft: '',
      draftCombinable: false,
    });
  };
  const toggleCombinable = (s, a) => {
    const on = !s.combinable.includes(a);
    const { [a]: _, ...rules } = s.combineRules;
    update(s.key, { combinable: on ? [...s.combinable, a] : s.combinable.filter((x) => x !== a), combineRules: rules });
  };
  const removeAnswer = (s, a) => {
    const { [a]: _, ...rules } = s.combineRules;
    for (const k of Object.keys(rules)) rules[k] = rules[k].filter((x) => x !== a);
    const { [a]: __, ...modes } = s.answerModes;
    update(s.key, { answers: s.answers.filter((x) => x !== a), combinable: s.combinable.filter((x) => x !== a), combineRules: rules, answerModes: modes });
  };
  const setRule = (s, a, list) => {
    const { [a]: _, ...rules } = s.combineRules;
    update(s.key, { combineRules: list === null ? rules : { ...rules, [a]: list } });
  };

  return (
    <div>
      <div className="mb-2 flex items-center justify-between">
        <div>
          <div className="text-sm font-medium text-slate-700">Sub activities (optional)</div>
          <div className="text-xs text-slate-500">
            JCs pick one answer for each. Tick “Combinable” on an answer that can be picked together with other answers.
          </div>
        </div>
        <button type="button" className="btn-secondary whitespace-nowrap" onClick={() => onChange([...list, newSub()])}>
          + Add sub activity
        </button>
      </div>
      {list.length === 0 && <div className="rounded-md border border-dashed border-slate-300 p-3 text-center text-xs text-slate-400">None added</div>}
      <div className="space-y-3">
        {list.map((s) => (
          <div key={s.key} className="rounded-md border border-slate-200 p-3">
            <div className="flex gap-2">
              <input
                className="input"
                placeholder="Sub activity name, e.g. Eye test"
                maxLength={100}
                value={s.name}
                onChange={(e) => update(s.key, { name: e.target.value })}
                required
              />
              <button
                type="button"
                className="btn-secondary text-red-600"
                aria-label="Remove sub activity"
                title="Remove (entries that already used it keep their answers)"
                onClick={() => onChange(list.filter((x) => x.key !== s.key))}
              >
                ✕
              </button>
            </div>
            <div className="mt-2 flex flex-wrap items-center gap-1">
              {s.answers.map((a) => {
                const comb = s.combinable.includes(a);
                return (
                  <span key={a} className={`badge flex items-center gap-1.5 ${comb ? 'bg-emerald-50 text-emerald-700' : 'bg-brand-50 text-brand-700'}`}>
                    {a}
                    <label className="flex cursor-pointer items-center gap-1 border-l border-slate-300 pl-1.5 font-normal opacity-80" title={COMBINABLE_HINT}>
                      <input type="checkbox" className="h-3 w-3" checked={comb} onChange={() => toggleCombinable(s, a)} />
                      Combinable
                    </label>
                    <button
                      type="button"
                      className="opacity-60 hover:text-red-600 hover:opacity-100"
                      aria-label={`Remove ${a}`}
                      onClick={() => removeAnswer(s, a)}
                    >
                      ✕
                    </button>
                  </span>
                );
              })}
            </div>
            {s.combinable.length > 0 && (
              <div className="mt-2 space-y-1">
                {s.answers
                  .filter((a) => s.combinable.includes(a))
                  .map((a) => (
                    <CombineWith
                      key={a}
                      label={a}
                      others={s.answers.filter((x) => x !== a).map((x) => ({ id: x, label: x }))}
                      value={s.combineRules[a] ?? null}
                      onChange={(v) => setRule(s, a, v)}
                    />
                  ))}
              </div>
            )}
            <div className="mt-2 flex gap-2">
              <input
                className="input"
                placeholder="Type an answer and press Enter"
                maxLength={100}
                value={s.draft}
                onChange={(e) => update(s.key, { draft: e.target.value })}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    addAnswer(s);
                  }
                }}
              />
              <label className="flex items-center gap-1.5 whitespace-nowrap text-sm text-slate-600" title={COMBINABLE_HINT}>
                <input type="checkbox" checked={s.draftCombinable} onChange={(e) => update(s.key, { draftCombinable: e.target.checked })} />
                Combinable
              </label>
              <button type="button" className="btn-secondary whitespace-nowrap" onClick={() => addAnswer(s)}>
                Add answer
              </button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

const newAnswer = (a = {}) => ({
  key: nextKey++,
  _id: a._id,
  text: a.text || '',
  description: a.description || '',
  combinable: Boolean(a.combinable),
  // Keys of the answers it goes with, or null = all (filled in by answerRows from the saved texts).
  combinesWith: null,
  // Follow-up: the JC's own date / description box for this answer.
  dateMode: a.dateMode || 'hidden',
  descriptionMode: a.descriptionMode || 'hidden',
});

/** Saved activity answers -> editor rows; combine lists (saved as texts) point to the rows' keys. */
function answerRows(saved = []) {
  const rows = saved.map(newAnswer);
  saved.forEach((a, i) => {
    if (a.combinable && a.combinesWithAll === false) {
      rows[i].combinesWith = rows.filter((r) => (a.combinesWith || []).includes(r.text)).map((r) => r.key);
    }
  });
  return rows;
}

/** Editor rows -> request body (combine lists as answer texts; null = goes with all). */
const answerBody = (rows) =>
  rows.map(({ _id, text, description, combinable, combinesWith, dateMode, descriptionMode }) => ({
    _id,
    text,
    description,
    combinable,
    dateMode,
    descriptionMode,
    combinesWith: combinable && combinesWith ? rows.filter((r) => combinesWith.includes(r.key)).map((r) => r.text.trim()) : null,
  }));

/** Optional answers of the activity itself. Descriptions are seen only by the Super Admin, never by JCs. */
function AnswerEditor({ list, onChange }) {
  const update = (key, patch) => onChange(list.map((a) => (a.key === key ? { ...a, ...patch } : a)));
  // Answer row whose text box should get the cursor (after Enter or "+ Add answer").
  const [focusKey, setFocusKey] = useState(null);
  const inputs = useRef({});
  useEffect(() => {
    if (focusKey !== null && inputs.current[focusKey]) {
      inputs.current[focusKey].focus();
      setFocusKey(null);
    }
  }, [focusKey, list]);

  /** Adds an empty answer after `afterKey` (or at the end) and moves the cursor to it. */
  const addAfter = (afterKey) => {
    const i = list.findIndex((a) => a.key === afterKey);
    // Already an empty answer just below: go there instead of adding another one.
    const next = list[i + 1];
    if (i >= 0 && next && !next.text.trim()) return setFocusKey(next.key);
    const row = newAnswer();
    onChange(i < 0 ? [...list, row] : [...list.slice(0, i + 1), row, ...list.slice(i + 1)]);
    setFocusKey(row.key);
  };
  // Enter (in the answer or its description) opens the next answer instead of saving the form.
  // Shift+Enter still starts a new line in the description.
  const onEnter = (key) => (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      addAfter(key);
    }
  };
  return (
    <div>
      <div className="mb-2 flex items-center justify-between">
        <div>
          <div className="text-sm font-medium text-slate-700">Answers (optional)</div>
          <div className="text-xs text-slate-500">
            JCs pick one answer. Tick “Combinable” on an answer that can be picked together with other answers. The
            description is only for you; JCs do not see it.
          </div>
        </div>
        <button type="button" className="btn-secondary whitespace-nowrap" onClick={() => addAfter(null)}>
          + Add answer
        </button>
      </div>
      {list.length === 0 && <div className="rounded-md border border-dashed border-slate-300 p-3 text-center text-xs text-slate-400">None added</div>}
      <div className="space-y-2">
        {list.map((a) => (
          <div key={a.key} className="space-y-1">
            <div className="flex items-start gap-2">
              <input
                ref={(el) => {
                  if (el) inputs.current[a.key] = el;
                  else delete inputs.current[a.key];
                }}
                className="input sm:max-w-xs"
                placeholder="Answer, e.g. Conducted"
                maxLength={100}
                value={a.text}
                onChange={(e) => update(a.key, { text: e.target.value })}
                onKeyDown={onEnter(a.key)}
                required
              />
              <textarea
                className="input"
                rows={1}
                placeholder="Description (only for Super Admin)"
                maxLength={2000}
                value={a.description}
                onChange={(e) => update(a.key, { description: e.target.value })}
                onKeyDown={onEnter(a.key)}
                title="Enter: next answer · Shift+Enter: new line"
              />
              <label className="mt-2 flex items-center gap-1.5 whitespace-nowrap text-sm text-slate-600" title={COMBINABLE_HINT}>
                <input type="checkbox" checked={a.combinable} onChange={(e) => update(a.key, { combinable: e.target.checked, combinesWith: null })} />
                Combinable
              </label>
              <button
                type="button"
                className="btn-secondary text-red-600"
                aria-label="Remove answer"
                title="Remove (entries that already used it keep it)"
                onClick={() =>
                  onChange(
                    list
                      .filter((x) => x.key !== a.key)
                      .map((x) => (x.combinesWith ? { ...x, combinesWith: x.combinesWith.filter((k) => k !== a.key) } : x))
                  )
                }
              >
                ✕
              </button>
            </div>
            {a.combinable && (
              <CombineWith
                label={a.text.trim()}
                others={list.filter((x) => x.key !== a.key).map((x) => ({ id: x.key, label: x.text.trim() }))}
                value={a.combinesWith}
                onChange={(v) => update(a.key, { combinesWith: v })}
              />
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

const DATE_MODES = [
  { value: 'required', label: 'Required', hint: 'The JC must enter the date.' },
  { value: 'optional', label: 'Optional', hint: 'The JC may leave the date empty.' },
  { value: 'hidden', label: 'Hidden', hint: 'No date box for the JC. Dates already saved on entries are kept.' },
];

/** Required / Optional / Hidden for an entry date. */
function DateModeSelect({ id, value, onChange }) {
  return (
    <>
      <select id={id} className="input sm:w-56" value={value} onChange={onChange}>
        {DATE_MODES.map((m) => (
          <option key={m.value} value={m.value}>{m.label}</option>
        ))}
      </select>
      <p className="mt-1 text-xs text-slate-500">{DATE_MODES.find((m) => m.value === value)?.hint}</p>
    </>
  );
}

const TEXT_BOXES = [
  { key: 'description', label: 'Description', tab: 'showInFollowUp' },
  { key: 'issues', label: 'Issues', tab: 'showInFollowUp' },
  { key: 'remarks', label: 'Remarks', tab: 'showInReport' },
];
const MODE_LABEL = { required: 'Required', optional: 'Optional', hidden: 'Hidden' };

/** Saved text box rules -> editor state, with per-answer modes keyed by the answer rows' keys. */
function textRulesState(saved = {}, rows = []) {
  return Object.fromEntries(
    TEXT_BOXES.map(({ key }) => {
      const r = saved?.[key] || {};
      const byAnswer = {};
      for (const x of r.byAnswer || []) {
        const row = rows.find((a) => a.text === x.answer);
        if (row) byAnswer[row.key] = x.mode;
      }
      return [key, { mode: r.mode || 'optional', byAnswer }];
    })
  );
}

/** Editor state -> request body (per-answer modes as answer texts). */
const textRulesBody = (state, rows) =>
  Object.fromEntries(
    Object.entries(state).map(([key, r]) => [
      key,
      {
        mode: r.mode,
        byAnswer: rows.filter((a) => r.byAnswer[a.key] && a.text.trim()).map((a) => ({ answer: a.text.trim(), mode: r.byAnswer[a.key] })),
      },
    ])
  );

/**
 * Text boxes (Description, Issues for Follow-up; Remarks for Report): a default Required / Optional / Hidden,
 * and a different one for chosen answers. Picked answers with their own setting decide (Required beats
 * Optional beats Hidden).
 */
function TextBoxRules({ form, answers, value, onChange }) {
  const boxes = TEXT_BOXES.filter((b) => form[b.tab]);
  const named = answers.filter((a) => a.text.trim());
  if (!boxes.length) return null;
  const set = (key, patch) => onChange({ ...value, [key]: { ...value[key], ...patch } });
  return (
    <div>
      <div className="mb-2">
        <div className="text-sm font-medium text-slate-700">Text boxes</div>
        <div className="text-xs text-slate-500">
          Choose if the JC must fill each box, may fill it, or does not see it. You can set it differently for some
          answers: when the JC picks such an answer, that setting is used (Required beats Optional, Optional beats Hidden).
          Text in a box hidden because of the answer is removed on save.
        </div>
      </div>
      <div className="space-y-3">
        {boxes.map((b) => {
          const r = value[b.key];
          return (
            <div key={b.key} className="rounded-md border border-slate-200 p-3">
              <div className="flex flex-wrap items-center gap-3">
                <div className="w-28 text-sm font-medium">{b.label}</div>
                <label className="flex items-center gap-2 text-sm text-slate-600">
                  Default
                  <select className="input !w-36 !py-1" value={r.mode} onChange={(e) => set(b.key, { mode: e.target.value })}>
                    {Object.entries(MODE_LABEL).map(([m, l]) => (
                      <option key={m} value={m}>{l}</option>
                    ))}
                  </select>
                </label>
              </div>
              {named.length > 0 && (
                <div className="mt-2 grid gap-x-4 gap-y-1 sm:grid-cols-2">
                  {named.map((a) => (
                    <label key={a.key} className="flex items-center justify-between gap-2 text-sm">
                      <span className="truncate text-slate-600" title={a.text}>When “{a.text.trim()}”</span>
                      <select
                        className={`input !w-40 !py-1 ${r.byAnswer[a.key] ? 'border-brand-400' : ''}`}
                        value={r.byAnswer[a.key] || ''}
                        onChange={(e) => {
                          const { [a.key]: _, ...rest } = r.byAnswer;
                          set(b.key, { byAnswer: e.target.value ? { ...rest, [a.key]: e.target.value } : rest });
                        }}
                      >
                        <option value="">Same as default</option>
                        {Object.entries(MODE_LABEL).map(([m, l]) => (
                          <option key={m} value={m}>{l}</option>
                        ))}
                      </select>
                    </label>
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

const HIDDEN_PAIR = { dateMode: 'hidden', descriptionMode: 'hidden' };

/** Two Required / Optional / Hidden selects (date, description) for one answer. */
function AnswerModeRow({ label, value = HIDDEN_PAIR, onChange }) {
  const on = value.dateMode !== 'hidden' || value.descriptionMode !== 'hidden';
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
      <span className={`min-w-0 flex-1 truncate ${on ? 'font-medium text-slate-800' : 'text-slate-600'}`} title={label}>{label}</span>
      {[['dateMode', 'Date'], ['descriptionMode', 'Description']].map(([key, text]) => (
        <label key={key} className="flex items-center gap-1.5 text-xs text-slate-500">
          {text}
          <select
            className={`input !w-32 !py-1 ${value[key] !== 'hidden' ? 'border-brand-400' : ''}`}
            value={value[key]}
            onChange={(e) => onChange({ ...value, [key]: e.target.value })}
          >
            {Object.entries(MODE_LABEL).map(([m, l]) => (
              <option key={m} value={m}>{l}</option>
            ))}
          </select>
        </label>
      ))}
    </div>
  );
}

/**
 * Follow-up only: for each answer (the activity's and its sub activities'), whether the JC gets a date box
 * and a description box for it when the answer is ticked. Hidden by default.
 */
function AnswerDetailRules({ answers, subs, onAnswers, onSubs }) {
  const named = answers.filter((a) => a.text.trim());
  const subList = subs.filter((s) => s.answers.length);
  if (!named.length && !subList.length) return null;
  return (
    <div>
      <div className="mb-2">
        <div className="text-sm font-medium text-slate-700">Date and description for each answer (Follow-up)</div>
        <div className="text-xs text-slate-500">
          When the JC ticks an answer, they can get its own date box and description box. Hidden = no box for that answer
          (anything already saved for it is kept).
        </div>
      </div>
      <div className="space-y-3">
        {named.length > 0 && (
          <div className="space-y-1.5 rounded-md border border-slate-200 p-3">
            <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">Activity answers</div>
            {named.map((a) => (
              <AnswerModeRow
                key={a.key}
                label={a.text.trim()}
                value={{ dateMode: a.dateMode, descriptionMode: a.descriptionMode }}
                onChange={(v) => onAnswers(answers.map((x) => (x.key === a.key ? { ...x, ...v } : x)))}
              />
            ))}
          </div>
        )}
        {subList.map((s) => (
          <div key={s.key} className="space-y-1.5 rounded-md border border-slate-200 p-3">
            <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">{s.name.trim() || 'Sub activity'}</div>
            {s.answers.map((a) => (
              <AnswerModeRow
                key={a}
                label={a}
                value={s.answerModes[a]}
                onChange={(v) => onSubs(subs.map((x) => (x.key === s.key ? { ...x, answerModes: { ...x.answerModes, [a]: v } } : x)))}
              />
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}

function ActivityForm({ initial, onSaved, onCancel }) {
  const [form, setForm] = useState({
    name: initial?.name || '',
    category: initial?.category || '',
    showInReport: initial?.showInReport ?? false,
    showInFollowUp: initial?.showInFollowUp ?? false,
    isActive: initial?.isActive ?? true,
    followUpDate: toInputDate(initial?.followUpDate),
    reportDate: toInputDate(initial?.reportDate),
    reportDateMode: initial?.reportDateMode || 'required',
    followUpDateMode: initial?.followUpDateMode || 'required',
  });
  const [subs, setSubs] = useState(() => (initial?.subActivities || []).map(newSub));
  const [start] = useState(() => {
    const rows = answerRows(initial?.answers || []);
    return { rows, textRules: textRulesState(initial?.textFieldRules, rows) };
  });
  const [answers, setAnswers] = useState(start.rows);
  const [textRules, setTextRules] = useState(start.textRules);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value }));

  const onSubmit = async (e) => {
    e.preventDefault();
    setError('');
    if (!form.category) return setError('Select a category');
    if (!form.showInReport && !form.showInFollowUp) return setError('Select Report, Follow-up, or both');
    // An answer typed but not yet added is included too.
    const subActivities = subs.map((s) => {
      const draft = s.draft.trim();
      const extra = draft && !s.answers.some((x) => x.toLowerCase() === draft.toLowerCase());
      return {
        _id: s._id,
        name: s.name,
        answers: extra ? [...s.answers, draft] : s.answers,
        combinable: extra && s.draftCombinable ? [...s.combinable, draft] : s.combinable,
        combineRules: Object.entries(s.combineRules).map(([answer, w]) => ({ answer, with: w })),
        answerModes: Object.entries(s.answerModes).map(([answer, m]) => ({ answer, ...m })),
      };
    });
    setBusy(true);
    try {
      const body = {
        ...form,
        followUpDate: form.showInFollowUp && form.followUpDateMode !== 'hidden' ? form.followUpDate : '',
        reportDate: form.showInReport && form.reportDateMode !== 'hidden' ? form.reportDate : '',
        answers: answerBody(answers),
        textFieldRules: textRulesBody(textRules, answers),
        subActivities,
      };
      const d = initial ? await api.put(`/activities/${initial._id}`, body) : await api.post('/activities', body);
      onSaved(d.activity);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={onSubmit} className="space-y-4">
      <Alert>{error}</Alert>
      <div>
        <label className="label">Activity name *</label>
        <input className="input" value={form.name} onChange={set('name')} required />
      </div>
      <div>
        <label className="label">Category *</label>
        <select className="input" value={form.category} onChange={set('category')} required>
          <option value="">Select category</option>
          {CATEGORIES.map((c) => (
            <option key={c} value={c}>{c}</option>
          ))}
        </select>
      </div>
      <div>
        <div className="label">Show in *</div>
        <div className="flex gap-6 text-sm">
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={form.showInReport} onChange={set('showInReport')} /> Report
          </label>
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={form.showInFollowUp} onChange={set('showInFollowUp')} /> Follow-up
          </label>
        </div>
      </div>
      {form.showInReport && (
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label className="label" htmlFor="act-rep-mode">Conducted date on Report entries</label>
            <DateModeSelect id="act-rep-mode" value={form.reportDateMode} onChange={set('reportDateMode')} />
          </div>
          {form.reportDateMode !== 'hidden' && (
            <div>
              <label className="label" htmlFor="act-rep-date">Report date (optional)</label>
              <input
                id="act-rep-date"
                type="date"
                className="input sm:w-56"
                value={form.reportDate}
                max={todayInput()}
                onChange={set('reportDate')}
              />
              <p className="mt-1 text-xs text-slate-500">Pre-fills the Conducted date of new rows in Report Bulk. Cannot be in the future. Leave empty for no date.</p>
            </div>
          )}
        </div>
      )}
      {form.showInFollowUp && (
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label className="label" htmlFor="act-fu-mode">Planned date on Follow-up entries</label>
            <DateModeSelect id="act-fu-mode" value={form.followUpDateMode} onChange={set('followUpDateMode')} />
          </div>
          {form.followUpDateMode !== 'hidden' && (
            <div>
              <label className="label" htmlFor="act-fu-date">Follow-up date (optional)</label>
              <input id="act-fu-date" type="date" className="input sm:w-56" value={form.followUpDate} onChange={set('followUpDate')} />
              <p className="mt-1 text-xs text-slate-500">Pre-fills the Planned date of new rows in Follow-up Bulk. Leave empty for no date.</p>
            </div>
          )}
        </div>
      )}
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={form.isActive} onChange={set('isActive')} /> Active
      </label>
      <AnswerEditor list={answers} onChange={setAnswers} />
      <TextBoxRules form={form} answers={answers} value={textRules} onChange={setTextRules} />
      <SubActivityEditor list={subs} onChange={setSubs} />
      {form.showInFollowUp && <AnswerDetailRules answers={answers} subs={subs} onAnswers={setAnswers} onSubs={setSubs} />}
      <div className="flex justify-end gap-2 border-t border-slate-200 pt-4">
        <button type="button" className="btn-secondary" onClick={onCancel}>Cancel</button>
        <button className="btn-primary" disabled={busy}>{busy ? 'Saving…' : initial ? 'Update' : 'Create'}</button>
      </div>
    </form>
  );
}

/** Public dashboard link of one activity: copy / open, turn on or off, or make a new link. */
function DashboardLink({ activity, onChanged }) {
  const [a, setA] = useState(activity);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [confirmNew, setConfirmNew] = useState(false);
  const url = a.dashboardToken ? `${window.location.origin}/dashboard/${a.dashboardToken}` : '';

  const act = async (action) => {
    setError('');
    setBusy(true);
    try {
      const d = await api.post(`/activities/${a._id}/dashboard`, { action });
      setA(d.activity);
      setConfirmNew(false);
      setCopied(false);
      onChanged();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
    } catch {
      setError('Could not copy. Select the link and copy it.');
    }
  };

  return (
    <div className="space-y-4 text-sm">
      <Alert>{error}</Alert>
      <p className="text-slate-600">
        Anyone with this link can see the dashboard of <b>{a.name}</b> (counts of each answer, Jamiat-wise table and
        Excel downloads) without logging in. Answer descriptions are shown there.
      </p>
      {!a.dashboardToken ? (
        <button className="btn-primary" disabled={busy} onClick={() => act('new')}>Make dashboard link</button>
      ) : (
        <>
          <div className="flex gap-2">
            <input className="input font-mono text-xs" readOnly value={url} onFocus={(e) => e.target.select()} />
            <button className="btn-secondary whitespace-nowrap" onClick={copy}>{copied ? 'Copied' : 'Copy'}</button>
            <a className="btn-secondary whitespace-nowrap" href={url} target="_blank" rel="noreferrer">Open</a>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <span className={`badge ${a.dashboardEnabled ? 'bg-green-100 text-green-700' : 'bg-slate-100 text-slate-500'}`}>
              Link is {a.dashboardEnabled ? 'ON' : 'OFF'}
            </span>
            <button className="btn-secondary" disabled={busy} onClick={() => act(a.dashboardEnabled ? 'off' : 'on')}>
              Turn {a.dashboardEnabled ? 'OFF' : 'ON'}
            </button>
            {!confirmNew ? (
              <button className="btn-secondary" disabled={busy} onClick={() => setConfirmNew(true)}>Make new link</button>
            ) : (
              <span className="flex items-center gap-2">
                <span className="text-amber-700">The old link will stop working.</span>
                <button className="btn-primary" disabled={busy} onClick={() => act('new')}>Yes, make new link</button>
                <button className="btn-secondary" onClick={() => setConfirmNew(false)}>Cancel</button>
              </span>
            )}
          </div>
        </>
      )}
    </div>
  );
}

export default function Activities() {
  const [activities, setActivities] = useState([]);
  const [error, setError] = useState('');
  const [editing, setEditing] = useState(null);
  const [dashboardFor, setDashboardFor] = useState(null);
  const [category, setCategory] = useState('');
  const [loaded, setLoaded] = useState(false);
  const order = (a) => (CATEGORIES.includes(a.category) ? CATEGORIES.indexOf(a.category) : 99);
  const shown = activities
    .filter((a) => !category || a.category === category)
    .sort((a, b) => order(a) - order(b) || a.name.localeCompare(b.name));

  const load = () =>
    api
      .get('/activities')
      .then((d) => setActivities(d.activities))
      .catch((e) => setError(e.message))
      .finally(() => setLoaded(true));

  useEffect(() => {
    load();
  }, []);

  useLive(['activities'], () => load());

  const columns = [
    {
      key: 'activity',
      label: 'Activity',
      primary: true,
      render: (a) => (
        <TitleCell
          name={a.name}
          title={a.name}
          icon={CATEGORY_ICON[a.category] || ListChecks}
          tone={CATEGORY_STYLE[a.category] || 'bg-slate-100 text-slate-500'}
          subtitle={a.category ? a.category : <span className="text-amber-600">Category not set</span>}
          dim={!a.isActive}
        />
      ),
    },
    {
      key: 'shown',
      label: 'Shown in',
      render: (a) => (
        <div className="flex flex-wrap justify-end gap-1 md:justify-start">
          {a.showInReport && (
            <span className="badge bg-teal-50 text-teal-700" title="Report date">
              <FileText className="h-3 w-3" /> Report{a.reportDate ? ` · ${fmtDate(a.reportDate)}` : ''}
            </span>
          )}
          {a.showInFollowUp && (
            <span className="badge bg-sky-50 text-sky-700" title="Follow-up date">
              <ClipboardCheck className="h-3 w-3" /> Follow-up{a.followUpDate ? ` · ${fmtDate(a.followUpDate)}` : ''}
            </span>
          )}
          {!a.showInReport && !a.showInFollowUp && <span className="text-slate-300">—</span>}
        </div>
      ),
    },
    {
      key: 'answers',
      label: 'Answers',
      render: (a) =>
        a.answers?.length ? (
          <div className="flex flex-wrap justify-end gap-1 md:justify-start">
            {a.answers.slice(0, 3).map((x) => (
              <span key={x.text} className="badge bg-slate-100 text-slate-700">{x.text}</span>
            ))}
            {a.answers.length > 3 && <span className="badge bg-slate-100 text-slate-500">+{a.answers.length - 3}</span>}
          </div>
        ) : (
          <span className="text-slate-300">—</span>
        ),
    },
    {
      key: 'subs',
      label: 'Sub activities',
      render: (a) =>
        a.subActivities?.length ? (
          <span className="badge bg-indigo-50 text-indigo-700">
            <Layers className="h-3 w-3" /> {a.subActivities.length}
          </span>
        ) : (
          <span className="text-slate-300">—</span>
        ),
    },
    { key: 'status', label: 'Status', render: (a) => <StatusChip active={a.isActive} /> },
  ];

  const details = (a) => {
    if (!a.answers?.length && !a.subActivities?.length) return null;
    return (
      <div className="grid gap-5 lg:grid-cols-2">
        <div>
          <div className="mb-2 flex items-center gap-1.5 text-[11px] font-bold tracking-wider text-slate-500 uppercase">
            <MessageSquareText className="h-3.5 w-3.5" /> Answers ({a.answers?.length || 0})
          </div>
          {a.answers?.length ? (
            <ul className="space-y-1.5">
              {a.answers.map((x) => (
                <li key={x.text} className="text-sm">
                  <span className="font-semibold text-slate-800">{x.text}</span>
                  {x.combinable && <span className="badge ml-1.5 bg-accent-50 text-accent-700">combinable</span>}
                  {x.description && <div className="text-xs text-slate-500">{x.description}</div>}
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-slate-400">None</p>
          )}
        </div>
        <div>
          <div className="mb-2 flex items-center gap-1.5 text-[11px] font-bold tracking-wider text-slate-500 uppercase">
            <Layers className="h-3.5 w-3.5" /> Sub activities ({a.subActivities?.length || 0})
          </div>
          {a.subActivities?.length ? (
            <ul className="space-y-2">
              {a.subActivities.map((sub) => (
                <li key={sub._id || sub.name} className="text-sm">
                  <span className="font-semibold text-slate-800">{sub.name}</span>
                  <div className="mt-1 flex flex-wrap gap-1">
                    {sub.answers.length ? (
                      sub.answers.map((x) => (
                        <span key={x} className="badge bg-slate-100 text-slate-600">
                          {x}
                          {(sub.combinable || []).includes(x) ? ' · combinable' : ''}
                        </span>
                      ))
                    ) : (
                      <span className="text-xs text-slate-400">No answers</span>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-slate-400">None</p>
          )}
        </div>
      </div>
    );
  };

  return (
    <div>
      <PageHeader
        icon={ListChecks}
        title="Activities"
        subtitle="Each activity has a category (Tibb, Riyadah, Nazafat, Project) and appears in Report, Follow-up, or both"
      >
          <button
            className="btn-secondary whitespace-nowrap"
            title="Blank Excel format with an example sheet"
            onClick={() => download('/activities/bulk/template', 'Activities_upload_format.xlsx').catch((e) => setError(e.message))}
          >
            <FileDown /> Download format
          </button>
          <button className="btn-secondary whitespace-nowrap" onClick={() => setEditing('bulk')}><Upload /> Bulk upload</button>
          <button className="btn-primary whitespace-nowrap" onClick={() => setEditing('new')}><Plus /> Add Activity</button>
      </PageHeader>
      <Alert>{error}</Alert>

      <StatTiles
        tiles={[
          { icon: ListChecks, label: 'Total activities', value: loaded ? activities.length : undefined, tone: 'teal' },
          { icon: CheckCircle2, label: 'Active', value: loaded ? activities.filter((a) => a.isActive).length : undefined, tone: 'violet' },
          { icon: FileText, label: 'In Report', value: loaded ? activities.filter((a) => a.showInReport).length : undefined, tone: 'sky' },
          { icon: ClipboardCheck, label: 'In Follow-up', value: loaded ? activities.filter((a) => a.showInFollowUp).length : undefined, tone: 'amber' },
        ]}
      />

      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="chip-group max-w-full overflow-x-auto" role="group" aria-label="Category">
          {['', ...CATEGORIES].map((c) => {
            const Icon = CATEGORY_ICON[c];
            return (
              <button key={c || 'all'} type="button" aria-pressed={category === c} onClick={() => setCategory(c)}>
                {Icon && <Icon />} {c || 'All'}
              </button>
            );
          })}
        </div>
        <span className="text-sm text-slate-500">
          {shown.length} activit{shown.length === 1 ? 'y' : 'ies'}
        </span>
      </div>

      <RichTable
        rows={shown}
        loading={!loaded}
        columns={columns}
        details={details}
        empty={{ icon: ListChecks, title: 'No activities', text: 'Add an activity or upload them from Excel.' }}
        actions={(a) => (
          <>
            <button
              type="button"
              className="icon-btn relative"
              onClick={() => setDashboardFor(a)}
              title={a.dashboardToken && a.dashboardEnabled ? 'Public dashboard (link is ON)' : 'Public dashboard'}
              aria-label={`Dashboard link for ${a.name}`}
            >
              <BarChart3 />
              {a.dashboardToken && a.dashboardEnabled && <span className="absolute top-1 right-1 h-2 w-2 rounded-full bg-emerald-500 ring-2 ring-surface" />}
            </button>
            <button type="button" className="icon-btn" onClick={() => setEditing(a)} title="Edit activity" aria-label={`Edit ${a.name}`}>
              <Pencil />
            </button>
          </>
        )}
      />
      {dashboardFor && (
        <Modal title={`Dashboard link: ${dashboardFor.name}`} onClose={() => setDashboardFor(null)} wide>
          <DashboardLink activity={dashboardFor} onChanged={load} />
        </Modal>
      )}

      {editing === 'bulk' && (
        <Modal title="Bulk upload activities (Excel)" onClose={() => setEditing(null)} wide>
          <BulkUpload
            endpoint="/activities"
            templateName="Activities_upload_format.xlsx"
            columnsHint="Name | Category | Report | Follow-up | Activity answer | Answer description | Answer combinable | Sub activity | Answers (comma-separated) | Combinable answers (comma-separated)"
            notes={[
              'Category: Tibb, Riyadah, Nazafat or Project.',
              'Report and Follow-up: Yes or No (at least one must be Yes).',
              'Activity answer: one answer of the activity per row; Answer description is only for the Super Admin. Both optional.',
              'Answer combinable: Yes = the JC can pick it together with other answers (optional, default No).',
              'Sub activity and Answers (comma-separated) are optional. Combinable answers: those of its Answers that can be picked together with others.',
              'More answers / sub activities: add more rows with the same Name (Category, Report, Follow-up only on its first row).',
              'Existing activity: its new answers / sub activities are added; a row with nothing new is listed at the end.',
            ]}
            failedColumns={[
              { key: 'name', label: 'Name' },
              { key: 'category', label: 'Category' },
              { key: 'report', label: 'Report' },
              { key: 'followUp', label: 'Follow-up' },
              { key: 'activityAnswer', label: 'Activity answer' },
              { key: 'subActivity', label: 'Sub activity' },
              { key: 'answers', label: 'Answers' },
            ]}
            onDone={load}
          />
        </Modal>
      )}

      {editing && editing !== 'bulk' && (
        <Modal title={editing === 'new' ? 'Add Activity' : 'Edit Activity'} onClose={() => setEditing(null)} wide>
          <ActivityForm
            initial={editing === 'new' ? null : editing}
            onCancel={() => setEditing(null)}
            onSaved={() => {
              setEditing(null);
              load();
            }}
          />
        </Modal>
      )}
    </div>
  );
}
