import { BarChart3, CheckCircle2, ClipboardCheck, FileDown, FileText, Layers, ListChecks, MessageSquareText, Pencil, Plus, Upload } from 'lucide-react';
import RichTable, { StatTiles, TitleCell } from '../../components/RichTable';
import { CATEGORY_ICON } from '../Home';
import PageHeader from '../../components/PageHeader';
import { useEffect, useRef, useState } from 'react';
import { api, download, fmtDate, toInputDate, todayInput } from '../../api';
import Alert from '../../components/Alert';
import Modal from '../../components/Modal';
import BulkUpload from '../../components/BulkUpload';
import { CATEGORIES, CATEGORY_STYLE } from '../../categories';
import { useLive } from '../../live';
import { moveItem, ReorderButtons, useDragSort } from '../../components/Reorder';

let nextKey = 1;

/** Editor state of one answer list of a sub activity (its answers, or its remarks). */
const newGroup = (g = {}) => ({
  answers: [...(g.answers || [])],
  combinable: [...(g.combinable || [])],
  // Combinable answer -> answers it goes with (missing = goes with all, also answers added later).
  combineRules: Object.fromEntries((g.combineRules || []).map((r) => [r.answer, [...(r.with || [])]])),
  // answer -> { dateMode, descriptionMode, otherMode } (missing = all hidden).
  answerModes: Object.fromEntries(
    (g.answerModes || []).map((m) => [m.answer, { dateMode: m.dateMode, descriptionMode: m.descriptionMode, otherMode: m.otherMode || 'hidden' }])
  ),
  draft: '',
  draftCombinable: false,
});

/** Group editor state -> request body (an answer typed but not yet added is included too). */
function groupBody(g) {
  const draft = g.draft.trim().replace(/\s+/g, ' ');
  const extra = draft && !g.answers.some((x) => x.toLowerCase() === draft.toLowerCase());
  return {
    answers: extra ? [...g.answers, draft] : g.answers,
    combinable: extra && g.draftCombinable ? [...g.combinable, draft] : g.combinable,
    combineRules: Object.entries(g.combineRules).map(([answer, w]) => ({ answer, with: w })),
    answerModes: Object.entries(g.answerModes).map(([answer, m]) => ({ answer, ...m })),
  };
}

const newSub = (s = {}) => ({
  key: nextKey++,
  _id: s._id,
  name: s.name || '',
  ...newGroup(s),
  remarks: newGroup(s.remarks),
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
 * One answer list of a sub activity (its answers or its remarks): badges that can be reordered, marked
 * combinable or removed, "can be picked with" limits, and a box to add more.
 * `group` = newGroup() state; `onPatch(patch)` changes it.
 */
function SubGroupEditor({ group: g, onPatch, noun }) {
  const add = () => {
    const a = g.draft.trim().replace(/\s+/g, ' ');
    if (!a) return;
    const dup = g.answers.some((x) => x.toLowerCase() === a.toLowerCase());
    onPatch({
      answers: dup ? g.answers : [...g.answers, a],
      combinable: !dup && g.draftCombinable ? [...g.combinable, a] : g.combinable,
      draft: '',
      draftCombinable: false,
    });
  };
  const toggleCombinable = (a) => {
    const on = !g.combinable.includes(a);
    const { [a]: _, ...rules } = g.combineRules;
    onPatch({ combinable: on ? [...g.combinable, a] : g.combinable.filter((x) => x !== a), combineRules: rules });
  };
  const remove = (a) => {
    const { [a]: _, ...rules } = g.combineRules;
    for (const k of Object.keys(rules)) rules[k] = rules[k].filter((x) => x !== a);
    const { [a]: __, ...modes } = g.answerModes;
    onPatch({ answers: g.answers.filter((x) => x !== a), combinable: g.combinable.filter((x) => x !== a), combineRules: rules, answerModes: modes });
  };
  const setRule = (a, list) => {
    const { [a]: _, ...rules } = g.combineRules;
    onPatch({ combineRules: list === null ? rules : { ...rules, [a]: list } });
  };
  return (
    <>
      <SubAnswerBadges
        answers={g.answers}
        onReorder={(answers) => onPatch({ answers })}
        render={(a, i, handle) => {
          const comb = g.combinable.includes(a);
          return (
            <span className={`badge flex items-center gap-1.5 ${comb ? 'bg-emerald-50 text-emerald-700' : noun === 'remark' ? 'bg-amber-50 text-amber-800' : 'bg-brand-50 text-brand-700'}`}>
              {handle}
              {a}
              <label className="flex cursor-pointer items-center gap-1 border-l border-slate-300 pl-1.5 font-normal opacity-80" title={COMBINABLE_HINT}>
                <input type="checkbox" className="h-3 w-3" checked={comb} onChange={() => toggleCombinable(a)} />
                Combinable
              </label>
              <button type="button" className="opacity-60 hover:text-red-600 hover:opacity-100" aria-label={`Remove ${a}`} onClick={() => remove(a)}>
                ✕
              </button>
            </span>
          );
        }}
      />
      {g.combinable.length > 0 && (
        <div className="mt-2 space-y-1">
          {g.answers
            .filter((a) => g.combinable.includes(a))
            .map((a) => (
              <CombineWith
                key={a}
                label={a}
                others={g.answers.filter((x) => x !== a).map((x) => ({ id: x, label: x }))}
                value={g.combineRules[a] ?? null}
                onChange={(v) => setRule(a, v)}
              />
            ))}
        </div>
      )}
      <div className="mt-2 flex gap-2">
        <input
          className="input"
          placeholder={`Type a ${noun} and press Enter`}
          maxLength={100}
          value={g.draft}
          onChange={(e) => onPatch({ draft: e.target.value })}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              add();
            }
          }}
        />
        <label className="flex items-center gap-1.5 whitespace-nowrap text-sm text-slate-600" title={COMBINABLE_HINT}>
          <input type="checkbox" checked={g.draftCombinable} onChange={(e) => onPatch({ draftCombinable: e.target.checked })} />
          Combinable
        </label>
        <button type="button" className="btn-secondary whitespace-nowrap" onClick={add}>
          Add {noun}
        </button>
      </div>
    </>
  );
}

/**
 * Optional sub activities, each with its own answers and its own remarks. The JC picks one of each list;
 * ones marked "combinable" can also be ticked alongside it.
 */
function SubActivityEditor({ list, onChange }) {
  const drag = useDragSort(list, onChange);
  const moveSub = (from, to) => onChange(moveItem(list, from, to));
  const update = (key, patch) => onChange(list.map((s) => (s.key === key ? { ...s, ...patch } : s)));

  return (
    <div>
      <div className="mb-2 flex items-center justify-between">
        <div>
          <div className="text-sm font-medium text-slate-700">Sub activities (optional)</div>
          <div className="text-xs text-slate-500">
            Each sub activity has its own answers and remarks; JCs pick one of each. Tick “Combinable” on one that can be
            picked together with others. Drag the grip or use the arrows to change the order; JCs see this order.
          </div>
        </div>
        <button type="button" className="btn-secondary whitespace-nowrap" onClick={() => onChange([...list, newSub()])}>
          + Add sub activity
        </button>
      </div>
      {list.length === 0 && <div className="rounded-md border border-dashed border-slate-300 p-3 text-center text-xs text-slate-400">None added</div>}
      <div className="space-y-3">
        {list.map((s, i) => (
          <div key={s.key} className={`rounded-md border border-slate-200 p-3 ${drag.rowClass(i)}`} {...drag.rowProps(i)}>
            <div className="flex items-center gap-2">
              <ReorderButtons index={i} count={list.length} onMove={moveSub} handleProps={drag.handleProps(i)} label="sub activity" />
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
                title="Remove (entries that already used it keep their answers and remarks)"
                onClick={() => onChange(list.filter((x) => x.key !== s.key))}
              >
                ✕
              </button>
            </div>
            <div className="mt-3 text-xs font-semibold uppercase tracking-wide text-slate-500">Answers</div>
            <SubGroupEditor group={s} noun="answer" onPatch={(patch) => update(s.key, patch)} />
            <div className="mt-3 border-t border-slate-100 pt-3 text-xs font-semibold uppercase tracking-wide text-slate-500">Remarks</div>
            <SubGroupEditor group={s.remarks} noun="remark" onPatch={(patch) => update(s.key, { remarks: { ...s.remarks, ...patch } })} />
          </div>
        ))}
      </div>
    </div>
  );
}

/** A sub activity's answers as badges that can be dragged (or moved with ◀ ▶) into a new order. */
function SubAnswerBadges({ answers, onReorder, render }) {
  const drag = useDragSort(answers, onReorder);
  const move = (from, to) => onReorder(moveItem(answers, from, to));
  return (
    <div className="mt-2 flex flex-wrap items-center gap-1">
      {answers.map((a, i) => (
        <span key={a} className={drag.rowClass(i)} {...drag.rowProps(i)}>
          {render(a, i, answers.length > 1 && <ReorderButtons horizontal index={i} count={answers.length} onMove={move} handleProps={drag.handleProps(i)} label={a} />)}
        </span>
      ))}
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
  // Report and Follow-up: other answer rows (in place of another answer) when this answer is ticked.
  otherMode: a.otherMode || 'hidden',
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
  rows.map(({ _id, text, description, combinable, combinesWith, dateMode, descriptionMode, otherMode }) => ({
    _id,
    text,
    description,
    combinable,
    dateMode,
    descriptionMode,
    otherMode,
    combinesWith: combinable && combinesWith ? rows.filter((r) => combinesWith.includes(r.key)).map((r) => r.text.trim()) : null,
  }));

/** Optional answers of the activity itself. Descriptions are seen only by the Super Admin, never by JCs. */
function AnswerEditor({ list, onChange, noun = 'answer', title = 'Answers (optional)', placeholder = 'Answer, e.g. Conducted' }) {
  const drag = useDragSort(list, onChange);
  const move = (from, to) => onChange(moveItem(list, from, to));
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
          <div className="text-sm font-medium text-slate-700">{title}</div>
          <div className="text-xs text-slate-500">
            JCs pick one {noun} and see them in this order (drag the grip or use the arrows to change it).
            Tick “Combinable” on one that can be picked together with others. The description is only for you; JCs do
            not see it.
            {noun === 'remark' && ' Remarks are separate from the answers.'}
          </div>
        </div>
        <button type="button" className="btn-secondary whitespace-nowrap" onClick={() => addAfter(null)}>
          + Add {noun}
        </button>
      </div>
      {list.length === 0 && <div className="rounded-md border border-dashed border-slate-300 p-3 text-center text-xs text-slate-400">None added</div>}
      <div className="space-y-2">
        {list.map((a, i) => (
          <div key={a.key} className={`space-y-1 ${drag.rowClass(i)}`} {...drag.rowProps(i)}>
            <div className="flex items-start gap-2">
              <span className="mt-2">
                <ReorderButtons index={i} count={list.length} onMove={move} handleProps={drag.handleProps(i)} label={noun} />
              </span>
              <input
                ref={(el) => {
                  if (el) inputs.current[a.key] = el;
                  else delete inputs.current[a.key];
                }}
                className="input sm:max-w-xs"
                placeholder={placeholder}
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
                aria-label={`Remove ${noun}`}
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
  { key: 'remarks', label: 'Notes', tab: 'showInReport' },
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

const HIDDEN_MODES = { dateMode: 'hidden', descriptionMode: 'hidden', otherMode: 'hidden' };
const DETAIL_FIELDS = [
  ['dateMode', 'Date'],
  ['descriptionMode', 'Description'],
];
/** Other answer rows: text + "In place of" (another answer of the same list) + optional date, with "Add more". */
const OTHER_FIELD = ['otherMode', 'Other answer']; // label: "Other remark" for remarks
const OTHER_HINT =
  'Other answer: when the JC ticks it, they type other answers, each "in place of" another answer of this list (required), with an optional date, and can add more. Shown with its In place of answer, never counted as it.';

/** Required / Optional / Hidden selects (date, description, other answer: as `fields` lists) for one answer. */
function AnswerModeRow({ label, value, onChange, fields }) {
  const v = { ...HIDDEN_MODES, ...value };
  const on = fields.some(([key]) => v[key] !== 'hidden');
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
      <span className={`min-w-0 flex-1 truncate ${on ? 'font-medium text-slate-800' : 'text-slate-600'}`} title={label}>{label}</span>
      {fields.map(([key, text]) => (
        <label key={key} className="flex items-center gap-1.5 text-xs text-slate-500">
          {text}
          <select
            className={`input !w-32 !py-1 ${v[key] !== 'hidden' ? 'border-brand-400' : ''}`}
            value={v[key]}
            title={key === 'otherMode' ? OTHER_HINT : undefined}
            onChange={(e) => onChange({ ...v, [key]: e.target.value })}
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
 * For each answer (or remark: group 'remarks') of the activity and its sub activities, whether the JC gets
 * a date box, a description box and other answer rows for it when it is ticked. Hidden by default.
 * Answers: date / description in Follow-up only (`dateDesc`), other answers in both. Remarks: all, both tabs.
 */
function AnswerDetailRules({ answers, subs, onAnswers, onSubs, group = null, title, noun = 'answer', dateDesc = true }) {
  const other = [OTHER_FIELD[0], `Other ${noun}`];
  const fields = dateDesc ? [...DETAIL_FIELDS, other] : [other];
  const named = answers.filter((a) => a.text.trim());
  const g = (s) => (group ? s[group] : s);
  const setModes = (s, a, v) => {
    const cur = g(s);
    const next = { ...cur, answerModes: { ...cur.answerModes, [a]: v } };
    return group ? { ...s, [group]: next } : { ...s, ...next };
  };
  const subList = subs.filter((s) => g(s).answers.length);
  if (!named.length && !subList.length) return null;
  return (
    <div>
      <div className="mb-2">
        <div className="text-sm font-medium text-slate-700">{title}</div>
        <div className="text-xs text-slate-500">
          When the JC ticks a{noun === 'answer' ? 'n' : ''} {noun}, they can get {dateDesc ? 'its own date box and description box, and ' : ''}
          “Other {noun}” rows: a typed {noun} “in place of” another {noun} of the same list (required), an optional date, and “Add
          more”. Use it e.g. on a{noun === 'answer' ? 'n' : ''} “Any other {noun}” {noun}. Hidden = nothing for that {noun} (anything already
          saved for it is kept).
          {!dateDesc && ' Date and description per answer are available when the activity is on Follow-up.'}
        </div>
      </div>
      <div className="space-y-3">
        {named.length > 0 && (
          <div className="space-y-1.5 rounded-md border border-slate-200 p-3">
            <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">Activity {noun}s</div>
            {named.map((a) => (
              <AnswerModeRow
                key={a.key}
                label={a.text.trim()}
                fields={fields}
                value={{ dateMode: a.dateMode, descriptionMode: a.descriptionMode, otherMode: a.otherMode }}
                onChange={(v) => onAnswers(answers.map((x) => (x.key === a.key ? { ...x, ...v } : x)))}
              />
            ))}
          </div>
        )}
        {subList.map((s) => (
          <div key={s.key} className="space-y-1.5 rounded-md border border-slate-200 p-3">
            <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">{s.name.trim() || 'Sub activity'}</div>
            {g(s).answers.map((a) => (
              <AnswerModeRow
                key={a}
                label={a}
                fields={fields}
                value={g(s).answerModes[a]}
                onChange={(v) => onSubs(subs.map((x) => (x.key === s.key ? setModes(x, a, v) : x)))}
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
  // Predefined remarks of the activity (same editor as answers; not linked to them).
  const [remarks, setRemarks] = useState(() => answerRows(initial?.remarks || []));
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
    const subActivities = subs.map((s) => ({ _id: s._id, name: s.name, ...groupBody(s), remarks: groupBody(s.remarks) }));
    setBusy(true);
    try {
      const body = {
        ...form,
        followUpDate: form.showInFollowUp && form.followUpDateMode !== 'hidden' ? form.followUpDate : '',
        reportDate: form.showInReport && form.reportDateMode !== 'hidden' ? form.reportDate : '',
        answers: answerBody(answers),
        remarks: answerBody(remarks),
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
      <AnswerDetailRules
        answers={answers}
        subs={subs}
        onAnswers={setAnswers}
        onSubs={setSubs}
        dateDesc={form.showInFollowUp}
        title={form.showInFollowUp ? 'Date, description (Follow-up) and other answer (Report and Follow-up) for each answer' : 'Other answer for each answer'}
      />
      <AnswerEditor list={remarks} onChange={setRemarks} noun="remark" title="Remarks (optional)" placeholder="Remark, e.g. Venue booked" />
      <AnswerDetailRules
        answers={remarks}
        subs={subs}
        onAnswers={setRemarks}
        onSubs={setSubs}
        group="remarks"
        noun="remark"
        title="Date, description and other remark for each remark (Report and Follow-up)"
      />
      <div className="flex justify-end gap-2 border-t border-slate-200 pt-4">
        <button type="button" className="btn-secondary" onClick={onCancel}>Cancel</button>
        <button className="btn-primary" disabled={busy}>{busy ? 'Saving…' : initial ? 'Update' : 'Create'}</button>
      </div>
    </form>
  );
}

/** On / off switch for an activity's Active setting (no confirmation). */
function ActiveSwitch({ activity, onChange }) {
  const on = Boolean(activity.isActive);
  return (
    <label className="inline-flex cursor-pointer items-center gap-2" title={on ? 'Active: click to deactivate' : 'Inactive: click to activate'}>
      <button
        type="button"
        role="switch"
        aria-checked={on}
        aria-label={`${on ? 'Deactivate' : 'Activate'} ${activity.name}`}
        onClick={(e) => {
          e.stopPropagation();
          onChange(activity, !on);
        }}
        className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-400 ${
          on ? 'bg-emerald-500' : 'bg-slate-300 dark:bg-slate-600'
        }`}
      >
        <span className={`inline-block h-4 w-4 rounded-full bg-white shadow transition-transform ${on ? 'translate-x-4' : 'translate-x-0.5'}`} />
      </button>
      <span className={`text-xs font-medium ${on ? 'text-emerald-700' : 'text-slate-500'}`}>{on ? 'Active' : 'Inactive'}</span>
    </label>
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
        Excel downloads) and its JC work dashboard (JC names with their counts) without logging in. Answer descriptions are shown there.
      </p>
      {!a.isActive && (
        <p className="text-amber-700">This activity is inactive, so its link does not open until you activate it again.</p>
      )}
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

  /** Turns an activity on / off straight from the table (shown at once; put back if the save fails). */
  const setActive = async (a, isActive) => {
    setError('');
    const put = (v) => setActivities((list) => list.map((x) => (x._id === a._id ? { ...x, isActive: v } : x)));
    put(isActive);
    try {
      await api.post(`/activities/${a._id}/active`, { isActive });
    } catch (e) {
      put(!isActive);
      setError(e.message);
    }
  };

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
    { key: 'status', label: 'Status', render: (a) => <ActiveSwitch activity={a} onChange={setActive} /> },
  ];

  const details = (a) => {
    if (!a.answers?.length && !a.remarks?.length && !a.subActivities?.length) return null;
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
          {a.remarks?.length > 0 && (
            <>
              <div className="mt-4 mb-2 flex items-center gap-1.5 text-[11px] font-bold tracking-wider text-slate-500 uppercase">
                <MessageSquareText className="h-3.5 w-3.5" /> Remarks ({a.remarks.length})
              </div>
              <ul className="space-y-1.5">
                {a.remarks.map((x) => (
                  <li key={x.text} className="text-sm">
                    <span className="font-semibold text-slate-800">{x.text}</span>
                    {x.combinable && <span className="badge ml-1.5 bg-accent-50 text-accent-700">combinable</span>}
                    {x.description && <div className="text-xs text-slate-500">{x.description}</div>}
                  </li>
                ))}
              </ul>
            </>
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
                  {sub.remarks?.answers?.length > 0 && (
                    <div className="mt-1 flex flex-wrap items-center gap-1">
                      <span className="text-xs text-slate-500">Remarks:</span>
                      {sub.remarks.answers.map((x) => (
                        <span key={x} className="badge bg-amber-50 text-amber-800">
                          {x}
                          {(sub.remarks.combinable || []).includes(x) ? ' · combinable' : ''}
                        </span>
                      ))}
                    </div>
                  )}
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
            columnsHint="Name | Category | Report | Follow-up | Activity answer | Answer description | Answer combinable | Sub activity | Answers (comma-separated) | Combinable answers (comma-separated) | Activity remark | Remark description | Remark combinable | Sub activity remarks (comma-separated) | Combinable remarks (comma-separated)"
            notes={[
              'Category: Tibb, Riyadah, Nazafat or Project.',
              'Report and Follow-up: Yes or No (at least one must be Yes).',
              'Activity answer: one answer of the activity per row; Answer description is only for the Super Admin. Both optional.',
              'Answer combinable: Yes = the JC can pick it together with other answers (optional, default No).',
              'Sub activity and Answers (comma-separated) are optional. Combinable answers: those of its Answers that can be picked together with others.',
              'Activity remark: one remark of the activity per row, with Remark description (only for the Super Admin) and Remark combinable (Yes / No). All optional.',
              'Sub activity remarks (comma-separated): remarks of that row\'s Sub activity. Combinable remarks: those of them that can be picked together with others.',
              'More answers / remarks / sub activities: add more rows with the same Name (Category, Report, Follow-up only on its first row).',
              'Existing activity: its new answers / remarks / sub activities are added; a row with nothing new is listed at the end.',
            ]}
            failedColumns={[
              { key: 'name', label: 'Name' },
              { key: 'category', label: 'Category' },
              { key: 'report', label: 'Report' },
              { key: 'followUp', label: 'Follow-up' },
              { key: 'activityAnswer', label: 'Activity answer' },
              { key: 'subActivity', label: 'Sub activity' },
              { key: 'answers', label: 'Answers' },
              { key: 'activityRemark', label: 'Activity remark' },
              { key: 'subRemarks', label: 'Sub activity remarks' },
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
