import { useState } from 'react';
import Modal from './Modal';
import { fmtDate, toInputDate } from '../api';

/**
 * Legacy answer: no longer offered. Old entries that have it keep it (with its Description and Issues)
 * and may untick it.
 */
export const OTHER_ANSWER = 'Other';

/**
 * Answer rules of one list: which answers are combinable, and which answers each combinable one goes with.
 * `withMap`: combinable answer -> list of answers it goes with (missing = goes with every answer).
 * Two answers can be ticked together only when at least one is combinable and neither forbids the other.
 */
export function makeRules(combinable = [], withMap = {}) {
  const comb = new Set(combinable);
  const lists = new Map(Object.entries(withMap).map(([a, list]) => [a, new Set(list)]));
  const allows = (x, y) => !comb.has(x) || !lists.has(x) || lists.get(x).has(y);
  return {
    size: comb.size,
    /** Is `a` combinable? */
    has: (a) => comb.has(a),
    /** The answers `a` goes with, or null for all. */
    withList: (a) => (lists.has(a) ? [...lists.get(a)] : null),
    compatible: (x, y) => x !== y && (comb.has(x) || comb.has(y)) && allows(x, y) && allows(y, x),
  };
}

/** Rules of a sub activity (from the activity's sub activity definition). */
const subRules = (s) => makeRules(s.combinable || [], Object.fromEntries((s.combineRules || []).map((r) => [r.answer, r.with || []])));

/** Rules of the activity's own answers. */
export const activityRules = (answers = []) =>
  makeRules(
    answers.filter((a) => a.combinable).map((a) => a.text),
    Object.fromEntries(answers.filter((a) => a.combinable && a.combinesWithAll === false).map((a) => [a.text, a.combinesWith || []]))
  );

const HIDDEN = 'hidden';

/** Follow-up: answer -> { dateMode, descriptionMode } (answers not in the map get no date / description box). */
const modesOf = (list = [], key = 'answer') =>
  new Map(list.map((m) => [m[key], { dateMode: m.dateMode || HIDDEN, descriptionMode: m.descriptionMode || HIDDEN }]));

/**
 * Sub activities to show on an entry form: the activity's current ones, plus sub activities / answers the
 * Super Admin removed later but this entry already has saved (marked "removed", still kept on save).
 */
function definitions(subActivities = [], saved = []) {
  const defs = subActivities.map((s) => ({
    id: String(s._id),
    name: s.name,
    answers: [...s.answers],
    rules: subRules(s),
    modes: modesOf(s.answerModes),
    removed: new Set(),
    other: false,
  }));
  for (const p of saved) {
    let def = defs.find((d) => d.id === String(p.subActivity));
    if (!def) {
      def = { id: String(p.subActivity), name: p.name, answers: [], rules: makeRules(), modes: new Map(), removed: new Set(), gone: true, other: false };
      defs.push(def);
    }
    if (p.other) def.other = true;
    for (const a of p.answers) {
      if (!def.answers.includes(a)) {
        def.answers.push(a);
        def.removed.add(a);
      }
    }
  }
  return defs;
}

const empty = { answers: [], other: false, otherDescription: '', otherIssues: '', details: {} };
/** Saved details [{ answer, date, description }] -> { [answer]: { date: 'YYYY-MM-DD', description } }. */
export const toDetailState = (list = []) =>
  Object.fromEntries((list || []).map((d) => [d.answer, { date: toInputDate(d.date), description: d.description || '' }]));
/** Detail state of the ticked answers -> request body. */
export const toDetailBody = (answers, details = {}) =>
  answers.map((answer) => ({ answer, date: details[answer]?.date || '', description: details[answer]?.description || '' }));
const toOne = (s) => ({
  answers: [...(s.answers || [])],
  other: Boolean(s.other),
  otherDescription: s.otherDescription || '',
  otherIssues: s.otherIssues || '',
  details: toDetailState(s.details),
});
const hasAny = (v) => v && (v.answers.length || v.other);
const oneBody = (v) => ({
  answers: v.answers,
  other: v.other,
  otherDescription: v.other ? v.otherDescription : '',
  otherIssues: v.other ? v.otherIssues : '',
  details: toDetailBody(v.answers, v.details),
});

/** Saved sub activity answers -> form state keyed by sub activity id. */
export function toAnswerState(saved = []) {
  return Object.fromEntries((saved || []).map((s) => [String(s.subActivity), toOne(s)]));
}

/** Sub activity form state -> request body (only sub activities with something ticked). */
export function toAnswerBody(state) {
  return Object.entries(state)
    .filter(([, v]) => hasAny(v))
    .map(([subActivity, v]) => ({ subActivity, ...oneBody(v) }));
}

/** Saved activity answers -> form state. */
export const toActivityAnswerState = (saved) => (saved ? toOne(saved) : { ...empty });

/** Activity answers form state -> request body (null when nothing ticked). */
export const toActivityAnswerBody = (v) => (hasAny(v) ? oneBody(v) : null);

/**
 * The one-answer rule on a list of answers: clicking a ticked answer unticks it; ticking an answer unticks
 * every ticked answer that cannot go with it (another normal answer, or one a combine list forbids).
 * Returns the new answer list.
 */
export function pickAnswer(current, answer, rules) {
  if (current.includes(answer)) return current.filter((x) => x !== answer);
  return [...current.filter((x) => rules.compatible(x, answer)), answer];
}

/** True when the ticked answers break the rules (old entries saved before them). */
export const breaksRules = (answers, rules) => answers.some((x, i) => answers.slice(i + 1).some((y) => !rules.compatible(x, y)));

/** Tooltip of a combinable answer: "Can go with: Done, Video". */
const withTitle = (a, answers, rules) => {
  const list = rules.withList(a);
  if (!list) return 'Can be picked together with any answer';
  const shown = answers.filter((x) => list.includes(x));
  return shown.length ? `Can be picked together with: ${shown.join(', ')}` : 'Cannot be picked together with other answers';
};

/**
 * One list of answers: normal answers are radio buttons (pick one; click again to clear), combinable answers
 * are tick boxes that can go with any answer. A legacy "Other" (with Description + Issues) is shown only when
 * this entry already had it.
 */
function AnswerCard({ title, badge, answers, rules = makeRules(), modes = new Map(), removed = new Set(), showOther = false, value, onChange, maxDate }) {
  const v = { ...empty, ...value };
  const update = (patch) => onChange({ ...v, ...patch });
  const normal = answers.filter((a) => !rules.has(a));
  const extra = answers.filter((a) => rules.has(a));
  const tooMany = breaksRules(v.answers, rules);
  const pick = (a) => update({ answers: pickAnswer(v.answers, a, rules) });
  const note = (a) => removed.has(a) && <span className="text-xs text-slate-400">(removed)</span>;
  return (
    <div className="rounded-md border border-slate-200 p-3">
      {title && (
        <div className="mb-2 text-sm font-medium">
          {title}
          {badge && <span className="badge ml-2 bg-slate-100 text-slate-500">{badge}</span>}
        </div>
      )}
      {normal.length > 0 && (
        <div className="flex flex-wrap gap-x-5 gap-y-2 text-sm">
          {normal.map((a) => (
            <label key={a} className="flex cursor-pointer items-center gap-2">
              {/* Radio look, but clicking a picked answer clears it (no name: each is controlled on its own). */}
              <input type="radio" checked={v.answers.includes(a)} onChange={() => {}} onClick={() => pick(a)} />
              {a}
              {note(a)}
            </label>
          ))}
        </div>
      )}
      {extra.length > 0 && (
        <div className={`flex flex-wrap gap-x-5 gap-y-2 text-sm ${normal.length ? 'mt-2 border-t border-slate-100 pt-2' : ''}`}>
          {normal.length > 0 && <span className="text-xs text-slate-500">Also (optional):</span>}
          {extra.map((a) => (
            <label key={a} className="flex items-center gap-2" title={withTitle(a, answers, rules)}>
              <input type="checkbox" checked={v.answers.includes(a)} onChange={() => pick(a)} />
              {a}
              {note(a)}
            </label>
          ))}
        </div>
      )}
      {showOther && (
        <div className="mt-2 flex flex-wrap gap-x-5 gap-y-2 text-sm">
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={v.other} onChange={(e) => update({ other: e.target.checked })} />
            {OTHER_ANSWER}
            <span className="text-xs text-slate-400">(no longer offered)</span>
          </label>
        </div>
      )}
      <AnswerDetailsInput answers={v.answers} modes={modes} value={v.details || {}} onChange={(details) => update({ details })} maxDate={maxDate} />
      {tooMany && (
        <p className="mt-2 text-xs text-amber-700">
          This entry has answers ticked from before that cannot be picked together now. Click an answer to keep it and drop
          the ones that do not go with it.
        </p>
      )}
      {v.other && (
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <div>
            <label className="label">Description</label>
            <textarea className="input" rows={2} maxLength={2000} value={v.otherDescription} onChange={(e) => update({ otherDescription: e.target.value })} />
          </div>
          <div>
            <label className="label">Issues</label>
            <textarea className="input" rows={2} maxLength={2000} value={v.otherIssues} onChange={(e) => update({ otherIssues: e.target.value })} />
          </div>
        </div>
      )}
    </div>
  );
}

const optional = <span className="font-normal text-slate-400">(optional)</span>;

/**
 * Follow-up: a date and / or description box for each ticked answer whose settings show them
 * (set by the Super Admin per answer: required / optional / hidden).
 */
export function AnswerDetailsInput({ answers, modes, value, onChange, compact = false, disabled = false, maxDate }) {
  const shown = answers
    .map((a) => ({ answer: a, ...(modes.get(a) || {}) }))
    .filter((m) => (m.dateMode && m.dateMode !== HIDDEN) || (m.descriptionMode && m.descriptionMode !== HIDDEN));
  if (!shown.length) return null;
  const set = (answer, patch) => onChange({ ...value, [answer]: { date: '', description: '', ...value[answer], ...patch } });
  return (
    <fieldset disabled={disabled} className={compact ? 'mt-1 space-y-1' : 'mt-3 space-y-2 border-t border-slate-100 pt-2'}>
      {shown.map((m) => {
        const d = value[m.answer] || {};
        const hasDate = m.dateMode && m.dateMode !== HIDDEN;
        const hasDesc = m.descriptionMode && m.descriptionMode !== HIDDEN;
        if (compact) {
          return (
            <div key={m.answer} className="rounded border border-slate-200 p-1">
              <div className="truncate text-xs font-medium text-slate-600" title={m.answer}>{m.answer}</div>
              {hasDate && (
                <input
                  type="date"
                  max={maxDate}
                  className="input mt-1 !py-1 text-xs"
                  title={`Date for ${m.answer}${m.dateMode === 'required' ? ' (required)' : ''}`}
                  value={d.date || ''}
                  required={m.dateMode === 'required'}
                  onChange={(e) => set(m.answer, { date: e.target.value })}
                />
              )}
              {hasDesc && (
                <textarea
                  className="input mt-1 !py-1 text-xs"
                  rows={1}
                  maxLength={2000}
                  placeholder={`Description${m.descriptionMode === 'required' ? ' *' : ''}`}
                  value={d.description || ''}
                  required={m.descriptionMode === 'required'}
                  onChange={(e) => set(m.answer, { description: e.target.value })}
                />
              )}
            </div>
          );
        }
        return (
          <div key={m.answer} className="grid gap-2 sm:grid-cols-[10rem_11rem_1fr] sm:items-start">
            <div className="pt-1 text-sm font-medium text-slate-700">{m.answer}</div>
            {hasDate ? (
              <div>
                <label className="text-xs text-slate-500">Date {m.dateMode === 'required' ? '*' : optional}</label>
                <input
                  type="date"
                  max={maxDate}
                  className="input"
                  value={d.date || ''}
                  required={m.dateMode === 'required'}
                  onChange={(e) => set(m.answer, { date: e.target.value })}
                />
              </div>
            ) : (
              <div className="hidden sm:block" />
            )}
            {hasDesc && (
              <div>
                <label className="text-xs text-slate-500">Description {m.descriptionMode === 'required' ? '*' : optional}</label>
                <textarea
                  className="input"
                  rows={2}
                  maxLength={2000}
                  value={d.description || ''}
                  required={m.descriptionMode === 'required'}
                  onChange={(e) => set(m.answer, { description: e.target.value })}
                />
              </div>
            )}
          </div>
        );
      })}
    </fieldset>
  );
}

/** Date / description modes of the activity's own answers (Follow-up). */
export const activityAnswerModes = (activity) => modesOf(activity?.answers || [], 'text');

/** The activity's own answers as { answers, rules, removed } for an answer list. */
export function activityAnswerDefs(activity, saved = null) {
  const current = (activity?.answers || []).map((a) => a.text);
  const removed = new Set((saved?.answers || []).filter((a) => !current.includes(a)));
  return { answers: [...current, ...removed], rules: activityRules(activity?.answers || []), removed };
}

/**
 * JC input for the activity's own answers (pick one, plus any combinable ones; optional). Shown only when the
 * activity has predefined answers, or this entry already has some saved. JCs never see the answer descriptions.
 * @param {{ activity: any, saved?: any, value: object, onChange: (v: object) => void }} props
 */
export function ActivityAnswersInput({ activity, saved = null, value, onChange, withDetails = false, title = 'Answers', noun = 'answer', maxDate }) {
  const { answers, rules, removed } = activityAnswerDefs(activity, saved);
  if (!answers.length && !saved?.other) return null;
  return (
    <div>
      <div className="mb-2">
        <div className="text-sm font-medium text-slate-700">{title}</div>
        <div className="text-xs text-slate-500">Optional. Pick one {noun}{rules.size ? '; the tick boxes can be added to it' : ''}.</div>
      </div>
      <AnswerCard
        answers={answers}
        rules={rules}
        modes={withDetails ? activityAnswerModes(activity) : undefined}
        removed={removed}
        showOther={Boolean(saved?.other)}
        value={value}
        onChange={onChange}
        maxDate={maxDate}
      />
    </div>
  );
}

/**
 * JC input: for each sub activity, pick one answer plus any combinable ones (all optional).
 * @param {{ subActivities: any[], saved?: any[], value: object, onChange: (v: object) => void }} props
 */
export function SubAnswersInput({ subActivities, saved = [], value, onChange, withDetails = false, title = 'Sub activities', noun = 'answer', maxDate }) {
  // Sub activities without any answer (e.g. remarks only on some) are left out, unless this entry has saved ones.
  const defs = definitions(subActivities, saved).filter((d) => d.answers.length || d.other);
  if (!defs.length) return null;
  return (
    <div>
      <div className="mb-2">
        <div className="text-sm font-medium text-slate-700">{title}</div>
        <div className="text-xs text-slate-500">Optional. Pick one {noun} for each; tick boxes can be added to it.</div>
      </div>
      <div className="space-y-3">
        {defs.map((d) => (
          <AnswerCard
            key={d.id}
            title={d.name}
            badge={d.gone ? 'removed from list' : ''}
            answers={d.answers}
            rules={d.rules}
            modes={withDetails ? d.modes : undefined}
            removed={d.removed}
            showOther={d.other}
            value={value[d.id]}
            onChange={(v) => onChange({ ...value, [d.id]: v })}
            maxDate={maxDate}
          />
        ))}
      </div>
    </div>
  );
}

/** Read-only chosen answers (+ Other's Description / Issues). */
function AnswerView({ title, a }) {
  return (
    <div className="rounded-md border border-slate-200 p-3 text-sm">
      {title && <div className="font-medium">{title}</div>}
      <div className="mt-1 flex flex-wrap gap-1">
        {a.answers.map((x) => (
          <span key={x} className="badge bg-brand-50 text-brand-700">{x}</span>
        ))}
        {a.other && <span className="badge bg-amber-50 text-amber-700">{OTHER_ANSWER}</span>}
      </div>
      {(a.details || []).length > 0 && (
        <div className="mt-2 space-y-1">
          {a.details.map((d) => (
            <div key={d.answer} className="rounded bg-slate-50 px-2 py-1">
              <span className="font-medium">{d.answer}</span>
              {d.date && <span className="ml-2 text-slate-500">{fmtDate(d.date)}</span>}
              {d.description && <div className="whitespace-pre-wrap break-words text-slate-600">{d.description}</div>}
            </div>
          ))}
        </div>
      )}
      {a.other && (a.otherDescription || a.otherIssues) && (
        <div className="mt-2 grid gap-2 sm:grid-cols-2">
          <div>
            <div className="text-xs text-slate-500">Description</div>
            <div className="whitespace-pre-wrap break-words">{a.otherDescription || <span className="text-slate-400">—</span>}</div>
          </div>
          <div>
            <div className="text-xs text-slate-500">Issues</div>
            <div className="whitespace-pre-wrap break-words">{a.otherIssues || <span className="text-slate-400">—</span>}</div>
          </div>
        </div>
      )}
    </div>
  );
}

/** Read-only view of an entry's activity answers and sub activity answers (and its remarks). */
export function SubAnswersView({ item }) {
  const main = hasAny(item.activityAnswers) ? item.activityAnswers : null;
  const list = item.subAnswers || [];
  const remarks = hasAny(item.activityRemarks) ? item.activityRemarks : null;
  const subRemarks = item.subRemarks || [];
  if (!main && !list.length && !remarks && !subRemarks.length) return <p className="text-sm text-slate-500">Nothing answered.</p>;
  return (
    <div className="flex flex-col gap-4">
      {(remarks || subRemarks.length > 0) && (
        <div className="order-last">
          <div className="mb-1 text-sm font-semibold text-slate-700">Remarks</div>
          <div className="space-y-3">
            {remarks && <AnswerView a={remarks} />}
            {subRemarks.map((s) => (
              <AnswerView key={s.subActivity} title={s.name} a={s} />
            ))}
          </div>
        </div>
      )}
      {main && (
        <div>
          <div className="mb-1 text-sm font-semibold text-slate-700">Answers</div>
          <AnswerView a={main} />
        </div>
      )}
      {list.length > 0 && (
        <div>
          <div className="mb-1 text-sm font-semibold text-slate-700">Sub activities</div>
          <div className="space-y-3">
            {list.map((s) => (
              <AnswerView key={s.subActivity} title={s.name} a={s} />
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

/** Small "View answers" link for a table row; opens the answers in a popup. */
export function SubAnswersLink({ item }) {
  const [open, setOpen] = useState(false);
  const hasAnswers = hasAny(item.activityAnswers) || (item.subAnswers || []).length > 0;
  const hasRemarks = hasAny(item.activityRemarks) || (item.subRemarks || []).length > 0;
  if (!hasAnswers && !hasRemarks) return null;
  return (
    <>
      <button type="button" className="mt-1 block text-xs text-brand-600 hover:underline" onClick={() => setOpen(true)}>
        {hasAnswers ? (hasRemarks ? 'View answers & remarks' : 'View answers') : 'View remarks'}
      </button>
      {open && (
        <Modal title={`Answers: ${item.customActivity || item.activity?.name || ''} – ${item.jamaat?.name || ''}`} onClose={() => setOpen(false)} wide>
          <SubAnswersView item={item} />
        </Modal>
      )}
    </>
  );
}

/**
 * Follow-up answers as text (for the Remarks of a report made from "Ready for Report"): one line per
 * ticked answer with its date and description, e.g. "Screening (25-12-2026): called twice".
 */
export function answersSummaryText(item) {
  const line = (answer, details = []) => {
    const d = details.find((x) => x.answer === answer);
    return `${answer}${d?.date ? ` (${fmtDate(d.date)})` : ''}${d?.description ? `: ${d.description}` : ''}`;
  };
  const lines = (item?.activityAnswers?.answers || []).map((a) => line(a, item.activityAnswers.details));
  for (const s of item?.subAnswers || []) for (const a of s.answers || []) lines.push(`${s.name} - ${line(a, s.details)}`);
  // Remarks of the follow-up (the report's own remarks start empty).
  const remarks = (item?.activityRemarks?.answers || []).map((a) => `Remark: ${line(a, item.activityRemarks.details)}`);
  for (const s of item?.subRemarks || []) for (const a of s.answers || []) remarks.push(`Remark: ${s.name} - ${line(a, s.details)}`);
  return [...lines, ...remarks].join('\n');
}

/**
 * The activity seen through its remarks (answers = remarks), so the answer inputs can be reused for remarks.
 * Remarks always may have their own date / description.
 */
export function remarkView(activity) {
  if (!activity) return null;
  return {
    _id: activity._id,
    name: activity.name,
    answers: activity.remarks || [],
    subActivities: (activity.subActivities || []).map((s) => ({
      _id: s._id,
      name: s.name,
      answers: s.remarks?.answers || [],
      combinable: s.remarks?.combinable || [],
      combineRules: s.remarks?.combineRules || [],
      answerModes: s.remarks?.answerModes || [],
    })),
  };
}

/**
 * JC input for an entry's remarks: the activity's remarks and each sub activity's remarks.
 * `value` = { main, sub } form state (toActivityAnswerState / toAnswerState shapes).
 */
export function RemarksInput({ activity, saved = null, value, onChange, maxDate }) {
  const view = remarkView(activity);
  return (
    <>
      <ActivityAnswersInput
        activity={view}
        saved={saved?.activityRemarks || null}
        value={value.main}
        onChange={(main) => onChange({ ...value, main })}
        withDetails
        title="Remarks"
        noun="remark"
        maxDate={maxDate}
      />
      <SubAnswersInput
        subActivities={view.subActivities}
        saved={saved?.subRemarks || []}
        value={value.sub}
        onChange={(sub) => onChange({ ...value, sub })}
        withDetails
        title="Sub activity remarks"
        noun="remark"
        maxDate={maxDate}
      />
    </>
  );
}

/** Saved remarks of an entry -> RemarksInput state. */
export const toRemarkState = (entry) => ({ main: toActivityAnswerState(entry?.activityRemarks), sub: toAnswerState(entry?.subRemarks) });

/** RemarksInput state -> request body fields. */
export const toRemarkBody = (v) => ({ activityRemarks: toActivityAnswerBody(v.main), subRemarks: toAnswerBody(v.sub) });
