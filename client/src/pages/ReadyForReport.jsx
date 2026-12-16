import { useCallback, useEffect, useState } from 'react';
import { Navigate } from 'react-router-dom';
import { api, fmtDate, toInputDate, todayInput } from '../api';
import { modeSuffix, textMode } from '../fieldRules';
import { useAuth } from '../auth/AuthContext';
import Alert from '../components/Alert';
import Modal from '../components/Modal';
import { CATEGORY_STYLE, entryCategory } from '../categories';
import { hasAccess } from '../access';
import { useLive } from '../live';
import { usePortal } from '../hooks';
import NotAvailable from '../components/NotAvailable';
import { ActivityAnswersInput, SubAnswersInput, SubAnswersLink, toActivityAnswerBody, toActivityAnswerState, toAnswerBody } from '../components/SubActivities';

/** Tells the sidebar to refresh its "Ready for Report" count. */
export const notifyReadyChanged = () => window.dispatchEvent(new Event('ready:changed'));

function ActivityCell({ item }) {
  const cat = entryCategory(item);
  return (
    <>
      {item.customActivity ? (
        <>
          {item.customActivity}
          <span className="badge ml-1 bg-indigo-50 text-indigo-600">new</span>
          {item.inPlaceOf && <div className="text-xs text-slate-500">in place of {item.inPlaceOf.name}</div>}
        </>
      ) : (
        item.activity?.name
      )}
      {cat && (
        <div className="mt-1">
          <span className={`badge ${CATEGORY_STYLE[cat] || ''}`}>{cat}</span>
        </div>
      )}
    </>
  );
}

/** Conducted date, remarks and extra activities for moving one follow-up into Report. */
function MoveForm({ item, onSaved, onCancel }) {
  const today = todayInput();
  const [date, setDate] = useState(toInputDate(item.plannedDate));
  const [remarks, setRemarks] = useState('');
  // Sub activity answers start empty: the JC answers them for the report.
  const [subState, setSubState] = useState({});
  const [mainState, setMainState] = useState(() => toActivityAnswerState(null));
  const [extras, setExtras] = useState(item.extraActivities.map((e) => ({ name: e.name, date: '' })));
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  // Report date setting of the activity (a new activity follows its "in place of" activity).
  const ruleActivity = item.customActivity ? item.inPlaceOf : item.activity;
  const dateMode = ruleActivity?.reportDateMode || 'required';
  // Remarks box: the activity's setting and the picked answers (a new activity has no answers).
  const remarksMode = textMode(ruleActivity, 'remarks', item.customActivity ? [] : mainState.answers);
  const future = dateMode !== 'hidden' && date > today;
  const updateExtra = (i, key, value) => setExtras((list) => list.map((e, idx) => (idx === i ? { ...e, [key]: value } : e)));

  const onSubmit = async (e) => {
    e.preventDefault();
    if (future) return;
    setError('');
    setBusy(true);
    try {
      await api.post(`/ready-for-report/${item._id}`, { conductedDate: dateMode === 'hidden' ? '' : date, remarks, extraActivities: extras, activityAnswers: toActivityAnswerBody(mainState), subAnswers: toAnswerBody(subState) });
      onSaved();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={onSubmit} className="space-y-4">
      <Alert>{error}</Alert>

      <div className="grid gap-x-4 gap-y-1 rounded-md bg-slate-50 p-3 text-sm sm:grid-cols-2">
        <div><span className="text-slate-500">Jamiat:</span> {item.jamiat?.name}</div>
        <div><span className="text-slate-500">Jamaat:</span> <span className="font-medium">{item.jamaat?.name}</span></div>
        <div><span className="text-slate-500">Activity:</span> {item.customActivity || item.activity?.name}</div>
        <div><span className="text-slate-500">Planned date:</span> {fmtDate(item.plannedDate) || '—'}</div>
      </div>

      {dateMode !== 'hidden' && (
        <div>
          <label className="label">
            Date conducted {dateMode === 'required' ? '*' : <span className="font-normal text-slate-400">(optional)</span>}
          </label>
          <input type="date" className="input sm:max-w-xs" value={date} onChange={(e) => setDate(e.target.value)} required={dateMode === 'required'} />
          {future && (
            <p className="mt-1 text-sm text-red-600">
              This date is in the future. Report only after the event is completed; enter the actual date it was conducted.
            </p>
          )}
        </div>
      )}

      {!item.customActivity && item.activity && (
        <ActivityAnswersInput activity={item.activity} value={mainState} onChange={setMainState} />
      )}

      {!item.customActivity && item.activity?.subActivities?.length > 0 && (
        <SubAnswersInput subActivities={item.activity.subActivities} value={subState} onChange={setSubState} />
      )}

      {remarksMode !== 'hidden' && (
      <div>
        <label className="label">
          Remarks
          {remarksMode === 'required' ? ' *' : <span className="font-normal text-slate-400">{modeSuffix(remarksMode)}</span>}
        </label>
        <textarea className="input" rows={3} maxLength={2000} value={remarks} required={remarksMode === 'required'} onChange={(e) => setRemarks(e.target.value)} />
      </div>
      )}

      <div>
        <div className="mb-2 flex items-center justify-between">
          <div>
            <div className="text-sm font-medium text-slate-700">Extra activities</div>
            <div className="text-xs text-slate-500">Other activities conducted along with this event (names copied from the follow-up; enter a date or remove)</div>
          </div>
          <button type="button" className="btn-secondary" onClick={() => setExtras((l) => [...l, { name: '', date: '' }])}>
            + Add
          </button>
        </div>
        {extras.length === 0 && <div className="rounded-md border border-dashed border-slate-300 p-3 text-center text-xs text-slate-400">None added</div>}
        <div className="space-y-2">
          {extras.map((ex, i) => (
            <div key={i} className="flex gap-2">
              <input className="input" placeholder="Activity name" value={ex.name} onChange={(e) => updateExtra(i, 'name', e.target.value)} required />
              <input type="date" className="input max-w-44" value={ex.date} max={today} onChange={(e) => updateExtra(i, 'date', e.target.value)} required />
              <button type="button" className="btn-secondary text-red-600" onClick={() => setExtras((l) => l.filter((_, idx) => idx !== i))} aria-label="Remove">
                ✕
              </button>
            </div>
          ))}
        </div>
      </div>

      <p className="text-xs text-slate-500">On submit this entry is added to Report and removed from Follow-up.</p>

      <div className="flex justify-end gap-2 border-t border-slate-200 pt-4">
        <button type="button" className="btn-secondary" onClick={onCancel}>Cancel</button>
        <button className="btn-primary" disabled={busy || future}>{busy ? 'Saving…' : 'Submit to Report'}</button>
      </div>
    </form>
  );
}

export default function ReadyForReport() {
  const { user, isAdmin } = useAuth();
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [moving, setMoving] = useState(null);
  const today = todayInput();
  const portal = usePortal();
  const shown = portal.showReport && portal.showFollowUp;

  const load = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    setError('');
    try {
      setItems((await api.get('/ready-for-report')).items);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!isAdmin && shown) load();
  }, [load, isAdmin, shown]);

  useLive(['entries', 'activities', 'me'], () => !isAdmin && shown && load(true));

  if (isAdmin) return <Navigate to="/" replace />;
  if (!shown) return <NotAvailable title="Ready for Report" />;

  if (!(hasAccess(user, 'followup') && hasAccess(user, 'report'))) {
    return (
      <div className="card mx-auto mt-10 max-w-lg p-8 text-center">
        <h1 className="text-lg font-semibold">No access</h1>
        <p className="mt-2 text-sm text-slate-600">No Jamiat has been assigned to you yet. Please contact the Super Admin.</p>
      </div>
    );
  }

  const onSaved = () => {
    const it = moving;
    setMoving(null);
    setSuccess(`${it.customActivity || it.activity?.name} for ${it.jamaat?.name} has been added to Report.`);
    notifyReadyChanged();
    load();
  };

  return (
    <div>
      <div className="mb-4">
        <h1 className="text-xl font-semibold">Ready for Report</h1>
        <p className="text-sm text-slate-500">Follow-ups whose activity has been moved to Report. Enter the conducted date to add them to Report.</p>
      </div>

      <Alert type="success">{success}</Alert>
      <Alert>{error}</Alert>

      <div className="card overflow-x-auto">
        <table className="min-w-full divide-y divide-slate-200">
          <thead className="bg-slate-50">
            <tr>
              <th className="th">Jamiat</th>
              <th className="th">Jamaat</th>
              <th className="th">Activity</th>
              <th className="th">Planned</th>
              <th className="th">Extra activities</th>
              <th className="th">Description</th>
              <th className="th">Issues</th>
              <th className="th text-right">Action</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {loading && <tr><td className="td py-8 text-center text-slate-400" colSpan={8}>Loading…</td></tr>}
            {!loading && items.length === 0 && (
              <tr><td className="td py-8 text-center text-slate-400" colSpan={8}>Nothing ready for report</td></tr>
            )}
            {!loading &&
              items.map((item) => {
                const upcoming = toInputDate(item.plannedDate) > today;
                return (
                  <tr key={item._id} className="hover:bg-slate-50">
                    <td className="td">{item.jamiat?.name}</td>
                    <td className="td font-medium">{item.jamaat?.name}</td>
                    <td className="td">
                      <ActivityCell item={item} />
                      <SubAnswersLink item={item} />
                    </td>
                    <td className="td whitespace-nowrap">
                      {fmtDate(item.plannedDate)}
                      {upcoming && <div className="text-xs text-amber-600">upcoming</div>}
                    </td>
                    <td className="td">
                      {item.extraActivities.length === 0 ? (
                        <span className="text-slate-400">—</span>
                      ) : (
                        <ul className="space-y-0.5">{item.extraActivities.map((e, i) => <li key={i}>{e.name}</li>)}</ul>
                      )}
                    </td>
                    <td className="td max-w-xs whitespace-pre-wrap break-words">{item.description || <span className="text-slate-400">—</span>}</td>
                    <td className="td max-w-xs whitespace-pre-wrap break-words">{item.issues || <span className="text-slate-400">—</span>}</td>
                    <td className="td whitespace-nowrap text-right">
                      {item.alreadyReported ? (
                        <span className="text-xs text-slate-500" title="Delete this follow-up from the Follow-up page if it is no longer needed.">
                          Already in Report ({fmtDate(item.alreadyReported.conductedDate)})
                        </span>
                      ) : (
                        <button className="btn-primary" onClick={() => { setSuccess(''); setMoving(item); }}>Move to Report</button>
                      )}
                    </td>
                  </tr>
                );
              })}
          </tbody>
        </table>
      </div>
      <div className="mt-3 text-sm text-slate-600">{items.length} entr{items.length === 1 ? 'y' : 'ies'}</div>

      {moving && (
        <Modal title="Move to Report" onClose={() => setMoving(null)} wide>
          <MoveForm item={moving} onSaved={onSaved} onCancel={() => setMoving(null)} />
        </Modal>
      )}
    </div>
  );
}
