import { AlertTriangle, ArrowRightLeft, Calendar, CalendarClock, CheckCircle2, ClipboardCheck, FileText, Layers, ListChecks, MapPin, ShieldAlert } from 'lucide-react';
import RichTable, { StatTiles, TitleCell } from '../components/RichTable';
import { CATEGORY_ICON } from './Home';
import PageHeader from '../components/PageHeader';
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
import NotAvailable, { EmptyState } from '../components/NotAvailable';
import { ActivityAnswersInput, SubAnswersInput, SubAnswersLink, toActivityAnswerBody, toActivityAnswerState, toAnswerBody, answersSummaryText, RemarksInput, toRemarkBody, toRemarkState } from '../components/SubActivities';

/** Tells the sidebar to refresh its "Ready for Report" count. */
export const notifyReadyChanged = () => window.dispatchEvent(new Event('ready:changed'));

function ActivityCell({ item }) {
  const cat = entryCategory(item);
  const Icon = CATEGORY_ICON[cat];
  return (
    <div className="min-w-0">
      <div className="font-semibold text-slate-800">
        {item.customActivity || item.activity?.name}
        {item.customActivity && <span className="badge ml-1.5 bg-accent-50 text-accent-700">new</span>}
      </div>
      {item.inPlaceOf && <div className="text-xs text-slate-500">in place of {item.inPlaceOf.name}</div>}
      {cat && (
        <span className={`badge mt-1.5 ${CATEGORY_STYLE[cat] || ''}`}>
          {Icon && <Icon className="h-3 w-3" />}
          {cat}
        </span>
      )}
    </div>
  );
}

/** Conducted date, answers, remarks, notes and extra activities for moving one follow-up into Report. */
function MoveForm({ item, onSaved, onCancel }) {
  const today = todayInput();
  const [date, setDate] = useState(toInputDate(item.plannedDate));
  // Notes start with the follow-up's answers and remarks with their dates / descriptions (the JC can change them).
  const [remarks, setRemarks] = useState(() => answersSummaryText(item).slice(0, 2000));
  // The report's own remarks start empty.
  const [remarkState, setRemarkState] = useState(() => toRemarkState(null));
  // Sub activity answers start empty: the JC answers them for the report.
  const [subState, setSubState] = useState({});
  const [mainState, setMainState] = useState(() => toActivityAnswerState(null));
  const [extras, setExtras] = useState(item.extraActivities.map((e) => ({ name: e.name, date: '' })));
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  // Report date setting of the activity (a new activity follows its "in place of" activity).
  const ruleActivity = item.customActivity ? item.inPlaceOf : item.activity;
  const dateMode = ruleActivity?.reportDateMode || 'required';
  // Notes box: the activity's setting and the picked answers (a new activity has no answers).
  const remarksMode = textMode(ruleActivity, 'remarks', item.customActivity ? [] : mainState.answers);
  const future = dateMode !== 'hidden' && date > today;
  const updateExtra = (i, key, value) => setExtras((list) => list.map((e, idx) => (idx === i ? { ...e, [key]: value } : e)));

  const onSubmit = async (e) => {
    e.preventDefault();
    if (future) return;
    setError('');
    setBusy(true);
    try {
      await api.post(`/ready-for-report/${item._id}`, { conductedDate: dateMode === 'hidden' ? '' : date, remarks, extraActivities: extras, activityAnswers: toActivityAnswerBody(mainState), subAnswers: toAnswerBody(subState), ...toRemarkBody(remarkState) });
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
        <ActivityAnswersInput activity={item.activity} value={mainState} onChange={setMainState} maxDate={today} otherDateLabel="Date" />
      )}

      {!item.customActivity && item.activity?.subActivities?.length > 0 && (
        <SubAnswersInput subActivities={item.activity.subActivities} value={subState} onChange={setSubState} maxDate={today} otherDateLabel="Date" />
      )}

      {!item.customActivity && item.activity && <RemarksInput activity={item.activity} value={remarkState} onChange={setRemarkState} maxDate={today} otherDateLabel="Date" />}

      {remarksMode !== 'hidden' && (
      <div>
        <label className="label">
          Notes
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
    return <EmptyState icon={ShieldAlert} tone="amber" title="No access" text="No Jamiat has been assigned to you yet. Please contact the Super Admin." />;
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
      <PageHeader
        icon={ClipboardCheck}
        title="Ready for Report"
        subtitle="Follow-ups whose activity has been moved to Report. Enter the conducted date to add them to Report."
      />

      <Alert type="success">{success}</Alert>
      <Alert>{error}</Alert>

      <StatTiles
        tiles={[
          { icon: ListChecks, label: 'Total', value: loading ? undefined : items.length, tone: 'teal' },
          { icon: ArrowRightLeft, label: 'Ready to move', value: loading ? undefined : items.filter((i) => !i.alreadyReported).length, tone: 'sky' },
          { icon: CalendarClock, label: 'Upcoming', value: loading ? undefined : items.filter((i) => toInputDate(i.plannedDate) > today).length, tone: 'amber' },
          { icon: CheckCircle2, label: 'Already in Report', value: loading ? undefined : items.filter((i) => i.alreadyReported).length, tone: 'violet' },
        ]}
      />

      <RichTable
        rows={items}
        loading={loading}
        empty={{ icon: ClipboardCheck, title: 'Nothing ready for report', text: 'Follow-ups appear here when the Super Admin moves their activity to Report.' }}
        columns={[
          {
            key: 'jamaat',
            label: 'Jamaat',
            primary: true,
            render: (item) => (
              <TitleCell
                name={item.jamaat?.name}
                title={item.jamaat?.name}
                subtitle={
                  <span className="inline-flex items-center gap-1">
                    <MapPin className="h-3 w-3" /> {item.jamiat?.name}
                  </span>
                }
              />
            ),
          },
          { key: 'activity', label: 'Activity', render: (item) => <ActivityCell item={item} /> },
          {
            key: 'planned',
            label: 'Planned',
            className: 'whitespace-nowrap',
            render: (item) => (
              <div className="inline-flex flex-col items-end gap-1 md:items-start">
                <span className="inline-flex items-center gap-1.5 text-slate-600">
                  <Calendar className="h-4 w-4 text-slate-400" />
                  {fmtDate(item.plannedDate) || '—'}
                </span>
                {toInputDate(item.plannedDate) > today && <span className="badge bg-amber-50 text-amber-700">upcoming</span>}
              </div>
            ),
          },
          {
            key: 'extras',
            label: 'Extra activities',
            render: (item) =>
              item.extraActivities.length ? (
                <span className="badge bg-indigo-50 text-indigo-700" title={item.extraActivities.map((e) => e.name).join(', ')}>
                  <Layers className="h-3 w-3" /> {item.extraActivities.length}
                </span>
              ) : (
                <span className="text-slate-300">—</span>
              ),
          },
          {
            key: 'status',
            label: 'Status',
            render: (item) =>
              item.alreadyReported ? (
                <span className="badge bg-violet-50 text-violet-700" title="Delete this follow-up from the Follow-up page if it is no longer needed.">
                  <CheckCircle2 className="h-3 w-3" /> In Report ({fmtDate(item.alreadyReported.conductedDate)})
                </span>
              ) : (
                <span className="badge bg-sky-50 text-sky-700">
                  <ArrowRightLeft className="h-3 w-3" /> Ready
                </span>
              ),
          },
        ]}
        details={(item) => {
          const parts = [
            ['Description', item.description, FileText],
            ['Issues', item.issues, AlertTriangle],
          ].filter(([, v]) => v);
          if (!parts.length && !item.extraActivities.length && !item.subAnswers?.length) return null;
          return (
            <div className="space-y-4">
              {parts.length > 0 && (
                <div className="grid gap-4 sm:grid-cols-2">
                  {parts.map(([label, value, Icon]) => (
                    <div key={label}>
                      <div className="mb-1 flex items-center gap-1.5 text-[11px] font-bold tracking-wider text-slate-500 uppercase">
                        <Icon className="h-3.5 w-3.5" /> {label}
                      </div>
                      <p className="text-sm whitespace-pre-wrap break-words text-slate-700">{value}</p>
                    </div>
                  ))}
                </div>
              )}
              {item.extraActivities.length > 0 && (
                <div>
                  <div className="mb-1.5 flex items-center gap-1.5 text-[11px] font-bold tracking-wider text-slate-500 uppercase">
                    <Layers className="h-3.5 w-3.5" /> Extra activities
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {item.extraActivities.map((e, i) => (
                      <span key={i} className="badge bg-indigo-50 text-indigo-700">{e.name}</span>
                    ))}
                  </div>
                </div>
              )}
              <SubAnswersLink item={item} />
            </div>
          );
        }}
        actions={(item) =>
          item.alreadyReported ? null : (
            <button
              className="btn-primary px-3 py-2"
              onClick={() => {
                setSuccess('');
                setMoving(item);
              }}
            >
              <ArrowRightLeft /> Move to Report
            </button>
          )
        }
      />

      {moving && (
        <Modal title="Move to Report" onClose={() => setMoving(null)} wide>
          <MoveForm item={moving} onSaved={onSaved} onCancel={() => setMoving(null)} />
        </Modal>
      )}
    </div>
  );
}
