import { useCallback, useEffect, useRef, useState } from 'react';
import { useParams } from 'react-router-dom';
import { api, download, fmtDate, qs } from '../api';
import Modal from '../components/Modal';
import { DarkGlow } from '../components/Layout';
import { Avatar } from '../components/RichTable';
import {
  DASHBOARDS,
  DashboardHeader,
  DashboardPlaceholder,
  DownloadIcon,
  JamiatPicker,
  Meter,
  OTHER_COLOR,
  REFRESH_MS,
  seriesColor,
} from './dashboardShared';

/** Which days to count. Today is worked out by the server (app timezone), so it also moves on at midnight. */
const PERIODS = [
  { key: 'today', label: 'Today' },
  { key: 'date', label: 'Particular date' },
  { key: 'range', label: 'Date range' },
  { key: 'all', label: 'All days' },
];

/** One JC's count per answer, with the remarks of those same records inside each answer (so nothing is counted twice). */
function JcModal({ jc, sections, onClose }) {
  return (
    <Modal title={`${jc.name} – ${jc.count} in total`} onClose={onClose} wide>
      <div className="space-y-6">
        {sections.map((s) => {
          const m = jc.modules[s.module];
          return (
            <section key={s.module}>
              <h3 className="flex items-baseline justify-between border-b border-slate-200 pb-2 font-bold text-slate-900">
                {s.title}
                <span className="text-lg tabular-nums">{m.count}</span>
              </h3>
              {!m.groups.length && <p className="mt-3 text-sm text-slate-500">No work yet.</p>}
              <ul className="mt-3 space-y-4">
                {m.groups.map((g) => {
                  const i = s.answers.findIndex((a) => a.text === g.answer);
                  const color = i < 0 ? OTHER_COLOR : seriesColor(i);
                  return (
                    <li key={g.label}>
                      <div className="mb-1 flex items-start justify-between gap-3 text-sm">
                        <span className="flex min-w-0 items-start gap-2 font-medium text-slate-800">
                          <span className="mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: color }} />
                          <span className="break-words">{g.label}</span>
                        </span>
                        <b className="tabular-nums text-slate-900">{g.count}</b>
                      </div>
                      <Meter value={g.count} total={m.count} color={color} className="h-1.5" />
                      {g.remarks.length > 0 && (
                        <ul className="mt-1.5 ml-[18px] space-y-0.5 text-xs text-slate-500">
                          {g.remarks.map((r) => (
                            <li key={r.label} className="break-words">
                              {r.label === 'No remark' ? 'No remark' : `with remark “${r.label}”`}: {r.count}
                            </li>
                          ))}
                        </ul>
                      )}
                    </li>
                  );
                })}
              </ul>
            </section>
          );
        })}
        <p className="border-t border-slate-200 pt-3 text-xs text-slate-500">
          An answer and its remark on the same record count once, so the answers add up to the total. Based on what each record has now.
        </p>
      </div>
    </Modal>
  );
}

/** Public (no login) dashboard: how many records of the activity each JC created or edited. */
export default function JcWorkDashboard() {
  const { token } = useParams();
  const [jamiat, setJamiat] = useState('');
  const [period, setPeriod] = useState('today');
  const [day, setDay] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [openId, setOpenId] = useState('');
  const [busy, setBusy] = useState(false);
  const latest = useRef(0);
  const base = `/public/dashboard/${token}/jc-dashboard`;
  const dates = { today: { day: 'today' }, date: { day: day || 'today' }, range: { from, to }, all: {} }[period];
  const query = qs({ jamiat, ...dates });

  const load = useCallback(async () => {
    const id = ++latest.current; // an older, slower answer must not replace the one for the current filters
    try {
      const d = await api.get(`${base}${query}`);
      if (id !== latest.current) return;
      setData(d);
      setError('');
    } catch (e) {
      if (id !== latest.current) return;
      setError(e.message);
      if (e.status === 404) setData(null);
    }
  }, [base, query]);

  // Live refresh, same as the total count dashboard.
  useEffect(() => {
    load();
    const refresh = () => document.visibilityState === 'visible' && load();
    const timer = setInterval(refresh, REFRESH_MS);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [load]);

  useEffect(() => {
    if (data?.activity?.name) document.title = `${data.activity.name} – ${DASHBOARDS.jcWork.title}`;
  }, [data?.activity?.name]);

  if (!data) return <DashboardPlaceholder error={error} />;

  const open = data.jcs.find((j) => j._id === openId);
  const periodText =
    period === 'today' ? `Today, ${fmtDate(data.today)}`
    : period === 'date' ? fmtDate(day || data.today)
    : period === 'range' && from && to ? `${fmtDate(from)} to ${fmtDate(to)}`
    : period === 'range' && from ? `From ${fmtDate(from)}`
    : period === 'range' && to ? `Up to ${fmtDate(to)}`
    : 'All days';
  const onDownload = async () => {
    setBusy(true);
    try {
      await download(`${base}/export${query}`, 'Dashboard_for_JC_Work.xlsx');
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="relative isolate min-h-screen bg-canvas">
      <DarkGlow />
      <DashboardHeader token={token} current="jcWork" activity={data.activity} updatedAt={data.updatedAt}>
        <JamiatPicker jamiats={data.jamiats} value={jamiat} onChange={setJamiat} />
      </DashboardHeader>

      <main className="relative mx-auto -mt-16 max-w-7xl px-4 pb-16 sm:px-6">
        {error && <div className="relative mb-4 rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-700 shadow-sm">{error}</div>}

        <div className="flex flex-wrap items-end justify-between gap-5 rounded-2xl border border-slate-200/80 bg-surface p-6 shadow-lift">
          <div>
            <div className="text-sm font-medium text-slate-500">Records created or edited by all JCs</div>
            <div className="text-4xl font-bold tabular-nums tracking-tight text-slate-900">{data.total}</div>
            <div className="text-xs text-slate-500">{periodText}</div>
          </div>
          <div className="flex flex-wrap items-end gap-3">
            <div role="group" aria-label="Days to count" className="flex flex-wrap gap-1 rounded-xl bg-slate-100 p-1">
              {PERIODS.map((p) => (
                <button
                  key={p.key}
                  type="button"
                  aria-pressed={period === p.key}
                  onClick={() => setPeriod(p.key)}
                  className={`cursor-pointer rounded-lg px-3 py-2 text-sm font-medium transition ${
                    period === p.key ? 'bg-surface text-brand-700 shadow-sm' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {p.label}
                </button>
              ))}
            </div>
            {period === 'date' && (
              <label className="block text-xs text-slate-600">
                Date
                <input type="date" className="input mt-0.5 w-full" value={day || data.today} max={data.today} onChange={(e) => setDay(e.target.value)} />
              </label>
            )}
            {period === 'range' && (
              <>
                <label className="block text-xs text-slate-600">
                  Start date
                  <input type="date" className="input mt-0.5 w-full" value={from} max={to || data.today} onChange={(e) => setFrom(e.target.value)} />
                </label>
                <label className="block text-xs text-slate-600">
                  End date
                  <input type="date" className="input mt-0.5 w-full" value={to} min={from || undefined} max={data.today} onChange={(e) => setTo(e.target.value)} />
                </label>
              </>
            )}
            <button type="button" className="btn-primary inline-flex items-center gap-1.5" disabled={busy} onClick={onDownload}>
              <DownloadIcon /> {busy ? 'Preparing…' : 'Download Excel'}
            </button>
          </div>
        </div>

        {!data.jcs.length && <p className="mt-8 rounded-xl bg-surface p-8 text-center text-slate-500 shadow-sm">No JCs found.</p>}
        <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {data.jcs.map((j) => (
            <button
              key={j._id}
              type="button"
              onClick={() => setOpenId(j._id)}
              title="See the count of each answer and remark"
              className="flex cursor-pointer flex-col rounded-2xl border border-slate-200/80 bg-surface p-5 text-left shadow-soft transition duration-200 hover:-translate-y-0.5 hover:border-brand-300 hover:shadow-lift focus-visible:ring-2 focus-visible:ring-brand-400 focus-visible:outline-none"
            >
              <span className="flex w-full items-center gap-3">
                <Avatar name={j.name} />
                <span className="min-w-0 font-semibold break-words text-slate-800">
                  {j.name}
                  {!j.isActive && <span className="ml-1.5 text-xs font-normal text-slate-500">(inactive)</span>}
                </span>
              </span>
              <span className="mt-auto pt-4 text-4xl font-bold tabular-nums tracking-tight text-slate-900">{j.count}</span>
              <span className="mt-1 text-xs text-slate-500">
                {data.sections.map((s) => `${s.title}: ${j.modules[s.module].count}`).join(' · ')}
              </span>
              <span className="mt-3 text-xs font-medium text-brand-600">View answers and remarks</span>
            </button>
          ))}
        </div>

        <footer className="mt-12 text-center text-xs text-slate-500">
          A record counts once per JC per day: created and edited on the same day is 1, edited again on another day is 1 more. Deleted records and
          Super Admin changes are not counted.
        </footer>
      </main>

      {open && <JcModal jc={open} sections={data.sections} onClose={() => setOpenId('')} />}
    </div>
  );
}
