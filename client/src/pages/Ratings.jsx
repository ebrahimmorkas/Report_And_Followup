import { useCallback, useEffect, useRef, useState } from 'react';
import { Star, Trash2 } from 'lucide-react';
import { api, fmtDate, qs, todayInput } from '../api';
import { useAuth } from '../auth/AuthContext';
import Alert from '../components/Alert';
import { confirmDialog } from '../components/Confirm';
import PageHeader from '../components/PageHeader';
import { useLive } from '../live';

const marks = (v) => v ?? '–';

/** JC: own rating and the calls it is made of. */
function MyRating({ r }) {
  return (
    <div className="grid gap-4 md:grid-cols-3">
      <div className="card p-6">
        <div className="text-sm font-medium text-slate-500">Rating</div>
        <div className="mt-1 text-5xl font-bold tabular-nums text-slate-900">
          {marks(r.rating)}
          <span className="text-xl text-slate-400"> / {r.outOf}</span>
        </div>
        <div className="mt-3 h-2 overflow-hidden rounded-full bg-slate-100">
          <div className="h-full rounded-full bg-brand-500" style={{ width: `${((r.rating || 0) / r.outOf) * 100}%` }} />
        </div>
        <div className="mt-2 text-xs text-slate-500">
          {r.calls} call{r.calls === 1 ? '' : 's'} of {r.target} expected
        </div>
      </div>
      {[['Follow-up calls', r.followUpCalls], ['Report calls', r.reportCalls]].map(([title, n]) => (
        <div key={title} className="card p-6">
          <div className="text-sm font-medium text-slate-500">{title}</div>
          <div className="mt-1 text-3xl font-bold tabular-nums text-slate-900">{n}</div>
        </div>
      ))}
    </div>
  );
}

/** Super Admin: every JC, best first. */
function RatingsTable({ ratings }) {
  if (!ratings.length) return <p className="card p-6 text-sm text-slate-500">No JCs found.</p>;
  return (
    <div className="card overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b border-slate-200 text-left text-xs text-slate-500">
            {['JC', 'Follow-up calls', 'Report calls', 'Total calls', 'Expected calls', 'Rating'].map((h) => (
              <th key={h} className="px-4 py-3 font-semibold">{h}</th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100 text-slate-700 tabular-nums">
          {ratings.map((r) => (
            <tr key={r.id}>
              <td className="px-4 py-3 font-semibold text-slate-900">
                {r.name}
                {!r.isActive && <span className="ml-1.5 text-xs font-normal text-slate-500">(inactive)</span>}
              </td>
              <td className="px-4 py-3">{r.followUpCalls}</td>
              <td className="px-4 py-3">{r.reportCalls}</td>
              <td className="px-4 py-3">{r.calls}</td>
              <td className="px-4 py-3">{r.target}</td>
              <td className="px-4 py-3 text-base font-bold text-slate-900">{marks(r.rating)} / {r.outOf}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function TargetForm({ target, run, busy }) {
  const [value, setValue] = useState(target);
  useEffect(() => setValue(target), [target]);
  const onSubmit = (e) => {
    e.preventDefault();
    run(() => api.put('/ratings/target', { dailyTarget: Number(value) }), 'Expected calls saved.');
  };
  return (
    <form onSubmit={onSubmit} className="card p-5">
      <h2 className="text-sm font-bold text-slate-800">Expected calls per day</h2>
      <p className="mt-1 text-xs text-slate-500">
        Follow-up and Report together. Reaching this on every working day gives 100. A change applies to all months, also past ones.
      </p>
      <div className="mt-4 flex flex-wrap items-end gap-3">
        <label className="block text-xs text-slate-600">
          Calls per day
          <input type="number" min="1" max="1000" step="1" required className="input mt-0.5 w-28" value={value} onChange={(e) => setValue(e.target.value)} />
        </label>
        <button type="submit" className="btn-primary" disabled={Number(value) === target || busy}>Save</button>
      </div>
    </form>
  );
}

function DaysOff({ days, isAdmin, run, busy }) {
  const [date, setDate] = useState('');
  const [reason, setReason] = useState('');
  const onAdd = async (e) => {
    e.preventDefault();
    if (await run(() => api.post('/ratings/days-off', { date, reason }), `${fmtDate(date)} removed from the ratings.`)) {
      setDate('');
      setReason('');
    }
  };
  const onRestore = async (d) => {
    const ok = await confirmDialog({
      title: 'Count this day again?',
      message: `${fmtDate(d.date)} (${d.reason}) will be a working day again.`,
      confirmText: 'Count again',
    });
    if (ok) run(() => api.del(`/ratings/days-off/${d.date}`), `${fmtDate(d.date)} is counted again.`);
  };
  return (
    <section className="card p-5">
      <h2 className="text-sm font-bold text-slate-800">Removed days in this month</h2>
      <p className="mt-1 text-xs text-slate-500">These days and Sundays are not working days. Calls made on them still count.</p>
      {isAdmin && (
        <form onSubmit={onAdd} className="mt-4 flex flex-wrap items-end gap-3">
          <label className="block text-xs text-slate-600">
            Date
            <input type="date" required className="input mt-0.5 w-full" value={date} onChange={(e) => setDate(e.target.value)} />
          </label>
          <label className="block min-w-40 flex-1 text-xs text-slate-600">
            Reason
            <input required maxLength={200} className="input mt-0.5 w-full" value={reason} onChange={(e) => setReason(e.target.value)} />
          </label>
          <button type="submit" className="btn-primary" disabled={busy || !date || !reason.trim()}>Remove day</button>
        </form>
      )}
      {!days.length && <p className="mt-4 text-sm text-slate-500">None.</p>}
      <ul className="mt-3 divide-y divide-slate-100 text-sm">
        {days.map((d) => (
          <li key={d.date} className="flex items-center gap-3 py-2">
            <span className="font-semibold tabular-nums text-slate-800">{fmtDate(d.date)}</span>
            <span className="min-w-0 flex-1 break-words text-slate-600">{d.reason}</span>
            {isAdmin && (
              <button type="button" className="icon-btn danger" disabled={busy} onClick={() => onRestore(d)} title="Count this day again" aria-label={`Count ${fmtDate(d.date)} again`}>
                <Trash2 />
              </button>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Monthly ratings: a JC sees only their own, the Super Admin sees everyone's and sets the rules. */
export default function Ratings() {
  const { isAdmin } = useAuth();
  const [month, setMonth] = useState(todayInput().slice(0, 7));
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const latest = useRef(0);

  const load = useCallback(async () => {
    const id = ++latest.current; // an older, slower answer must not replace the one for the chosen month
    try {
      const d = await api.get(`/ratings${qs({ month })}`);
      if (id !== latest.current) return;
      setData(d);
      setError('');
    } catch (e) {
      if (id !== latest.current) return;
      setData(null);
      setError(e.message);
    }
  }, [month]);
  useEffect(() => {
    load();
  }, [load]);
  useLive(['entries', 'masters', 'users', 'settings', 'me'], load);

  /** Saves a change, then reloads. Resolves true when it worked. */
  const run = async (action, message) => {
    setError('');
    setNotice('');
    setBusy(true);
    try {
      await action();
      await load();
      setNotice(message);
      return true;
    } catch (e) {
      setError(e.message);
      return false;
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      <PageHeader
        icon={Star}
        title={isAdmin ? 'Ratings' : 'My Rating'}
        subtitle={data ? `${data.workingDays} working day${data.workingDays === 1 ? '' : 's'}${data.final ? '' : ' so far'}, Sundays left out` : 'Monthly rating out of 100'}
      >
        <label className="block text-xs text-slate-600">
          Month
          <input
            type="month" className="input mt-0.5 w-full" value={month} max={todayInput().slice(0, 7)}
            onChange={(e) => {
              setNotice('');
              if (e.target.value) setMonth(e.target.value);
            }}
          />
        </label>
      </PageHeader>
      <Alert>{error}</Alert>
      <Alert type="success">{notice}</Alert>
      {!data ? (
        !error && <p className="card p-6 text-sm text-slate-500">Loading…</p>
      ) : (
        <div className="space-y-5">
          {isAdmin ? <RatingsTable ratings={data.ratings} /> : data.ratings[0] && <MyRating r={data.ratings[0]} />}
          <p className="text-xs text-slate-500">
            Rating = 100 × calls ÷ (expected calls per day × working days), at most 100. Expected per day: {data.dailyTarget}, from Follow-up, Report
            or both. Each Jamaat updated counts as one call per day in Follow-up and one in Report.
          </p>
          <div className={isAdmin ? 'grid items-start gap-5 lg:grid-cols-2' : ''}>
            {isAdmin && <TargetForm target={data.dailyTarget} run={run} busy={busy} />}
            <DaysOff days={data.daysOff} isAdmin={isAdmin} run={run} busy={busy} />
          </div>
        </div>
      )}
    </div>
  );
}
