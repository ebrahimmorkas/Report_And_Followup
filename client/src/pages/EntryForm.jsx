import { useEffect, useState } from 'react';
import { api, toInputDate, todayInput } from '../api';
import { useActivities, useJamaats, useJamiats } from '../hooks';
import Alert from '../components/Alert';
import { dateModeOf, KINDS } from './entryKinds';
import { modeSuffix, textMode } from '../fieldRules';
import { CATEGORIES, groupByCategory, isMovedActivity } from '../categories';
import { useAuth } from '../auth/AuthContext';
import { activityAllowed, allowedInJamiat, jamiatIdsFor } from '../access';
import {
  ActivityAnswersInput,
  RemarksInput,
  SubAnswersInput,
  toRemarkBody,
  toRemarkState,
  toActivityAnswerBody,
  toActivityAnswerState,
  toAnswerBody,
  toAnswerState,
} from '../components/SubActivities';

const emptyExtra = (withDate) => (withDate ? { name: '', date: '' } : { name: '' });
const OTHER = '__other__';

// prefill (new entry only): { jamiat, jamaat, activity } ids, e.g. from the "Not filled" list.
export default function EntryForm({ kind, initial, prefill, onSaved, onCancel }) {
  const cfg = KINDS[kind];
  const { user } = useAuth();
  // New entry needs Create, editing needs Update (limited access may allow only some).
  const perm = initial ? 'update' : 'create';
  const usable = jamiatIdsFor(user, cfg.activityType, perm);
  const jamiats = useJamiats({ activeOnly: true }).filter((j) => usable.has(String(j._id)));
  const allActivities = useActivities(cfg.activityType, { activeOnly: true });

  const [jamiat, setJamiat] = useState(initial?.jamiat?._id || prefill?.jamiat || '');
  const [jamaat, setJamaat] = useState(initial?.jamaat?._id || prefill?.jamaat || '');
  // activity = listed activity id, or OTHER for a new activity not in the system.
  const [activity, setActivity] = useState(initial?.customActivity ? OTHER : initial?.activity?._id || prefill?.activity || '');
  const [customActivity, setCustomActivity] = useState(initial?.customActivity || '');
  const [inPlaceOf, setInPlaceOf] = useState(initial?.inPlaceOf?._id || '');
  const [customCategory, setCustomCategory] = useState(initial?.customCategory || initial?.inPlaceOf?.category || '');
  const [date, setDate] = useState(toInputDate(initial?.[cfg.dateField]));
  const [texts, setTexts] = useState(Object.fromEntries(cfg.textFields.map((f) => [f.key, initial?.[f.key] || ''])));
  const isOther = activity === OTHER;
  // Sub activity answers (listed activities only). Saved answers apply only while the same activity is selected.
  const [subState, setSubState] = useState(() => toAnswerState(initial?.subAnswers));
  const [mainState, setMainState] = useState(() => toActivityAnswerState(initial?.activityAnswers));
  // Remarks picked from the activity's remark list (listed activities only; not linked to the answers).
  const [remarkState, setRemarkState] = useState(() => toRemarkState(initial));
  const sameAsSaved = Boolean(initial?.activity?._id) && activity === initial.activity._id;
  const selected = isOther ? null : allActivities.find((a) => a._id === activity);
  // Date setting: of the selected activity, or of the "in place of" activity of a new one.
  const ruleActivity = selected || (isOther && inPlaceOf ? allActivities.find((a) => a._id === inPlaceOf) : null);
  const dateMode = dateModeOf(cfg, ruleActivity);
  // Text boxes shown for the activity's settings and the picked answers (hidden ones are left out).
  const textBoxes = cfg.textFields
    .map((f) => ({ ...f, mode: textMode(ruleActivity, f.key, isOther ? [] : mainState.answers) }))
    .filter((f) => f.mode !== 'hidden');
  // Limited access to the selected Jamiat: only the granted activities / categories.
  const allowed = allowedInJamiat(user, cfg.activityType, perm, jamiat);
  // Moved activities are not offered (their entries come from "Ready for Report"), except the one already
  // on the entry being edited.
  const keep = new Set([initial?.activity?._id, initial?.inPlaceOf?._id].filter(Boolean));
  const activities = allActivities.filter((a) => activityAllowed(allowed, a) && (!isMovedActivity(a) || keep.has(a._id)));
  const categoryOptions = allowed
    ? CATEGORIES.filter((c) => allowed.categories.has(c) || activities.some((a) => a.category === c))
    : CATEGORIES;
  const groups = groupByCategory(activities);
  const options = groups.map((g) => (
    <optgroup key={g.category} label={g.category}>
      {g.items.map((a) => (
        <option key={a._id} value={a._id}>{a.name}</option>
      ))}
    </optgroup>
  ));
  // Picking "In place of" pre-fills the new activity's category (the JC can still change it).
  const onInPlaceOf = (id) => {
    setInPlaceOf(id);
    const cat = activities.find((a) => a._id === id)?.category;
    if (cat) setCustomCategory(cat);
  };
  const [extras, setExtras] = useState(
    (initial?.extraActivities || []).map((e) => (cfg.extrasHaveDate ? { name: e.name, date: toInputDate(e.date) } : { name: e.name }))
  );
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const jamaats = useJamaats(jamiat, { activeOnly: true });
  const maxDate = cfg.noFutureDate ? todayInput() : undefined;
  // Date of each other answer row (in place of another answer): Report = done on (no future), Follow-up = planned.
  const otherDateLabel = cfg.noFutureDate ? 'Date' : 'Planned date';

  // Auto-select when the JC has only one Jamiat.
  useEffect(() => {
    if (!jamiat && jamiats.length === 1) setJamiat(jamiats[0]._id);
  }, [jamiats, jamiat]);

  const updateExtra = (i, key, value) => setExtras((list) => list.map((e, idx) => (idx === i ? { ...e, [key]: value } : e)));
  const removeExtra = (i) => setExtras((list) => list.filter((_, idx) => idx !== i));

  const onSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setBusy(true);
    const body = {
      jamaat,
      ...(isOther ? { customActivity, customCategory, inPlaceOf: inPlaceOf || null } : { activity }),
      activityAnswers: isOther ? null : toActivityAnswerBody(mainState),
      subAnswers: isOther ? [] : toAnswerBody(subState),
      ...(isOther ? { activityRemarks: null, subRemarks: [] } : toRemarkBody(remarkState)),
      [cfg.dateField]: date,
      ...texts,
      extraActivities: extras,
    };
    try {
      const d = initial ? await api.put(`${cfg.endpoint}/${initial._id}`, body) : await api.post(cfg.endpoint, body);
      onSaved(d.item);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={onSubmit} className="space-y-4">
      <Alert>{error}</Alert>

      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label className="label">Jamiat *</label>
          <select
            className="input"
            value={jamiat}
            onChange={(e) => {
              setJamiat(e.target.value);
              setJamaat('');
            }}
            required
          >
            <option value="">Select Jamiat</option>
            {jamiats.map((j) => (
              <option key={j._id} value={j._id}>
                {j.name}
                {allowedInJamiat(user, cfg.activityType, perm, j._id) ? ' (limited access)' : ''}
              </option>
            ))}
          </select>
          {allowed && <p className="mt-1 text-xs text-amber-700">Limited access: only the activities given to you are listed.</p>}
        </div>
        <div>
          <label className="label">Jamaat *</label>
          <select className="input" value={jamaat} onChange={(e) => setJamaat(e.target.value)} disabled={!jamiat} required>
            <option value="">Select Jamaat</option>
            {jamaats.map((j) => (
              <option key={j._id} value={j._id}>{j.name}</option>
            ))}
          </select>
        </div>
        <div>
          <label className="label">Activity *</label>
          <select
            className="input"
            value={activity}
            onChange={(e) => {
              setActivity(e.target.value);
              // Answers belong to one activity; going back to the saved activity restores its saved answers.
              const back = initial?.activity?._id && e.target.value === initial.activity._id;
              setSubState(back ? toAnswerState(initial.subAnswers) : {});
              setMainState(toActivityAnswerState(back ? initial.activityAnswers : null));
              setRemarkState(toRemarkState(back ? initial : null));
            }}
            required
          >
            <option value="">Select Activity</option>
            {options}
            <option value={OTHER}>+ Other (not in list)</option>
          </select>
        </div>
        {dateMode !== 'hidden' && (
          <div>
            <label className="label">
              {cfg.dateLabel} {dateMode === 'required' ? '*' : <span className="font-normal text-slate-400">(optional)</span>}
            </label>
            <input type="date" className="input" value={date} max={maxDate} onChange={(e) => setDate(e.target.value)} required={dateMode === 'required'} />
          </div>
        )}
      </div>

      {isOther && (
        <div className="grid gap-4 rounded-md border border-brand-200 bg-brand-50/50 p-3 sm:grid-cols-3">
          <div>
            <label className="label">New activity name *</label>
            <input
              className="input"
              placeholder="e.g. Walkathon"
              maxLength={100}
              value={customActivity}
              onChange={(e) => setCustomActivity(e.target.value)}
              required
            />
          </div>
          <div>
            <label className="label">In place of (optional)</label>
            <select className="input" value={inPlaceOf} onChange={(e) => onInPlaceOf(e.target.value)}>
              <option value="">— Not in place of any activity —</option>
              {options}
            </select>
          </div>
          <div>
            <label className="label">Category *</label>
            <select className="input" value={customCategory} onChange={(e) => setCustomCategory(e.target.value)} required>
              <option value="">Select category</option>
              {categoryOptions.map((c) => (
                <option key={c} value={c}>{c}</option>
              ))}
            </select>
          </div>
          <p className="text-xs text-slate-500 sm:col-span-3">
            Saved on this entry only (not added to the activity list). Choose “In place of” if this was done instead of a
            listed activity, e.g. Walkathon instead of ITNC.
          </p>
        </div>
      )}

      {selected && (
        <ActivityAnswersInput
          activity={selected}
          saved={sameAsSaved ? initial.activityAnswers : null}
          value={mainState}
          onChange={setMainState}
          withDetails={Boolean(cfg.answerDetails)}
          maxDate={maxDate}
          otherDateLabel={otherDateLabel}
        />
      )}

      {selected && (
        <SubAnswersInput
          subActivities={selected.subActivities}
          saved={sameAsSaved ? initial.subAnswers || [] : []}
          value={subState}
          onChange={setSubState}
          withDetails={Boolean(cfg.answerDetails)}
          maxDate={maxDate}
          otherDateLabel={otherDateLabel}
        />
      )}

      {selected && <RemarksInput activity={selected} saved={sameAsSaved ? initial : null} value={remarkState} onChange={setRemarkState} maxDate={maxDate} otherDateLabel={otherDateLabel} />}

      {textBoxes.length > 0 && (
        <div className={`grid gap-4 ${textBoxes.length > 1 ? 'sm:grid-cols-2' : ''}`}>
          {textBoxes.map((f) => (
            <div key={f.key}>
              <label className="label">
                {f.label}
                {f.mode === 'required' ? ' *' : <span className="font-normal text-slate-400">{modeSuffix(f.mode)}</span>}
              </label>
              <textarea
                className="input"
                rows={3}
                maxLength={2000}
                value={texts[f.key]}
                required={f.mode === 'required'}
                onChange={(e) => setTexts((t) => ({ ...t, [f.key]: e.target.value }))}
              />
            </div>
          ))}
        </div>
      )}

      <div>
        <div className="mb-2 flex items-center justify-between">
          <div>
            <div className="text-sm font-medium text-slate-700">Extra activities</div>
            <div className="text-xs text-slate-500">{cfg.extrasHint}</div>
          </div>
          <button type="button" className="btn-secondary" onClick={() => setExtras((l) => [...l, emptyExtra(cfg.extrasHaveDate)])}>
            + Add
          </button>
        </div>
        {extras.length === 0 && <div className="rounded-md border border-dashed border-slate-300 p-3 text-center text-xs text-slate-400">None added</div>}
        <div className="space-y-2">
          {extras.map((ex, i) => (
            <div key={i} className="flex gap-2">
              <input
                className="input"
                placeholder="Activity name"
                value={ex.name}
                onChange={(e) => updateExtra(i, 'name', e.target.value)}
                required
              />
              {cfg.extrasHaveDate && (
                <input
                  type="date"
                  className="input max-w-44"
                  value={ex.date}
                  max={maxDate}
                  onChange={(e) => updateExtra(i, 'date', e.target.value)}
                  required
                />
              )}
              <button type="button" className="btn-secondary text-red-600" onClick={() => removeExtra(i)} aria-label="Remove">
                ✕
              </button>
            </div>
          ))}
        </div>
      </div>

      <div className="flex justify-end gap-2 border-t border-slate-200 pt-4">
        <button type="button" className="btn-secondary" onClick={onCancel}>Cancel</button>
        <button className="btn-primary" disabled={busy}>{busy ? 'Saving…' : initial ? 'Update' : 'Save'}</button>
      </div>
    </form>
  );
}
