import { useState } from 'react';
import Modal from './Modal';

/** Always offered as an extra answer; ticking it shows Description and Issues boxes. */
export const OTHER_ANSWER = 'Other';

/**
 * Sub activities to show on an entry form: the activity's current ones, plus sub activities / answers the
 * Super Admin removed later but this entry already has saved (marked "removed", still kept on save).
 */
function definitions(subActivities = [], saved = []) {
  const defs = subActivities.map((s) => ({ id: String(s._id), name: s.name, answers: [...s.answers], removed: new Set() }));
  for (const p of saved) {
    let def = defs.find((d) => d.id === String(p.subActivity));
    if (!def) {
      def = { id: String(p.subActivity), name: p.name, answers: [], removed: new Set(), gone: true };
      defs.push(def);
    }
    for (const a of p.answers) {
      if (!def.answers.includes(a)) {
        def.answers.push(a);
        def.removed.add(a);
      }
    }
  }
  return defs;
}

const empty = { answers: [], other: false, otherDescription: '', otherIssues: '' };
const toOne = (s) => ({ answers: [...(s.answers || [])], other: Boolean(s.other), otherDescription: s.otherDescription || '', otherIssues: s.otherIssues || '' });
const hasAny = (v) => v && (v.answers.length || v.other);
const oneBody = (v) => ({
  answers: v.answers,
  other: v.other,
  otherDescription: v.other ? v.otherDescription : '',
  otherIssues: v.other ? v.otherIssues : '',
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

/** Tick boxes for one list of answers plus "Other" (with Description + Issues boxes). */
function AnswerCard({ title, badge, answers, removed = new Set(), value, onChange }) {
  const v = { ...empty, ...value };
  const update = (patch) => onChange({ ...v, ...patch });
  const toggle = (a) => update({ answers: v.answers.includes(a) ? v.answers.filter((x) => x !== a) : [...v.answers, a] });
  return (
    <div className="rounded-md border border-slate-200 p-3">
      {title && (
        <div className="mb-2 text-sm font-medium">
          {title}
          {badge && <span className="badge ml-2 bg-slate-100 text-slate-500">{badge}</span>}
        </div>
      )}
      <div className="flex flex-wrap gap-x-5 gap-y-2 text-sm">
        {answers.map((a) => (
          <label key={a} className="flex items-center gap-2">
            <input type="checkbox" checked={v.answers.includes(a)} onChange={() => toggle(a)} />
            {a}
            {removed.has(a) && <span className="text-xs text-slate-400">(removed)</span>}
          </label>
        ))}
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={v.other} onChange={(e) => update({ other: e.target.checked })} />
          {OTHER_ANSWER}
        </label>
      </div>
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

/**
 * JC input for the activity's own answers (tick one or more, optional). Shown only when the activity has
 * predefined answers, or this entry already has some saved. JCs never see the answer descriptions.
 * @param {{ activity: any, saved?: any, value: object, onChange: (v: object) => void }} props
 */
export function ActivityAnswersInput({ activity, saved = null, value, onChange }) {
  const current = (activity?.answers || []).map((a) => a.text);
  const removed = new Set((saved?.answers || []).filter((a) => !current.includes(a)));
  const answers = [...current, ...removed];
  if (!answers.length && !saved?.other) return null;
  return (
    <div>
      <div className="mb-2">
        <div className="text-sm font-medium text-slate-700">Answers</div>
        <div className="text-xs text-slate-500">Optional. Tick one or more; “Other” lets you describe it.</div>
      </div>
      <AnswerCard answers={answers} removed={removed} value={value} onChange={onChange} />
    </div>
  );
}

/**
 * JC input: for each sub activity, tick one or more answers (all optional). "Other" shows a Description
 * and an Issues box for that sub activity.
 * @param {{ subActivities: any[], saved?: any[], value: object, onChange: (v: object) => void }} props
 */
export function SubAnswersInput({ subActivities, saved = [], value, onChange }) {
  const defs = definitions(subActivities, saved);
  if (!defs.length) return null;
  return (
    <div>
      <div className="mb-2">
        <div className="text-sm font-medium text-slate-700">Sub activities</div>
        <div className="text-xs text-slate-500">Optional. Tick one or more answers for each; “Other” lets you describe it.</div>
      </div>
      <div className="space-y-3">
        {defs.map((d) => (
          <AnswerCard
            key={d.id}
            title={d.name}
            badge={d.gone ? 'removed from list' : ''}
            answers={d.answers}
            removed={d.removed}
            value={value[d.id]}
            onChange={(v) => onChange({ ...value, [d.id]: v })}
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
          <span key={x} className="badge bg-indigo-50 text-indigo-700">{x}</span>
        ))}
        {a.other && <span className="badge bg-amber-50 text-amber-700">{OTHER_ANSWER}</span>}
      </div>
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

/** Read-only view of an entry's activity answers and sub activity answers. */
export function SubAnswersView({ item }) {
  const main = hasAny(item.activityAnswers) ? item.activityAnswers : null;
  const list = item.subAnswers || [];
  if (!main && !list.length) return <p className="text-sm text-slate-500">Nothing answered.</p>;
  return (
    <div className="space-y-4">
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
  if (!hasAny(item.activityAnswers) && !(item.subAnswers || []).length) return null;
  return (
    <>
      <button type="button" className="mt-1 block text-xs text-indigo-600 hover:underline" onClick={() => setOpen(true)}>
        View answers
      </button>
      {open && (
        <Modal title={`Answers: ${item.customActivity || item.activity?.name || ''} – ${item.jamaat?.name || ''}`} onClose={() => setOpen(false)} wide>
          <SubAnswersView item={item} />
        </Modal>
      )}
    </>
  );
}
