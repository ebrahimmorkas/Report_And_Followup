import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  Activity as ActivityIcon,
  ArrowRight,
  CalendarClock,
  CalendarDays,
  ClipboardCheck,
  Dumbbell,
  FileText,
  Layers,
  MapPin,
  Plus,
  Rocket,
  Sparkles,
  Stethoscope,
  TrendingUp,
} from 'lucide-react';
import { api, fmtDate, qs } from '../api';
import { useAuth } from '../auth/AuthContext';
import { useActivities, usePortal } from '../hooks';
import { useLive } from '../live';
import { hasAccess, jamiatIdsFor } from '../access';
import { CATEGORIES, entryCategory, groupByCategory, isMovedActivity } from '../categories';
import { initials } from '../components/Layout';

export const CATEGORY_ICON = { Tibb: Stethoscope, Riyadah: Dumbbell, Nazafat: Sparkles, Project: Rocket };
// Fixed colour per category (bars, icons) – readable in both light and dark.
export const CATEGORY_COLOR = { Tibb: '#f43f5e', Riyadah: '#0ea5e9', Nazafat: '#14b8a6', Project: '#8b5cf6' };
// Rotating soft colours for Jamaat initials.
export const AVATAR_TONES = [
  'bg-teal-100 text-teal-700',
  'bg-sky-100 text-sky-700',
  'bg-amber-100 text-amber-700',
  'bg-rose-100 text-rose-700',
  'bg-indigo-100 text-indigo-700',
  'bg-emerald-100 text-emerald-700',
];
export const avatarTone = (text = '') => AVATAR_TONES[[...text].reduce((n, c) => n + c.charCodeAt(0), 0) % AVATAR_TONES.length];

const greeting = () => {
  const h = new Date().getHours();
  return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
};

export const timeAgo = (v) => {
  if (!v) return '';
  const s = Math.max(0, (Date.now() - new Date(v).getTime()) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  if (s < 86400 * 7) return `${Math.floor(s / 86400)} day${s < 86400 * 2 ? '' : 's'} ago`;
  return fmtDate(v);
};

const nf = new Intl.NumberFormat('en-IN');

/** Big gradient tile with an icon, number and a short line below. */
function StatTile({ icon: Icon, label, value, sub, tone, to }) {
  const body = (
    <div className="card group relative h-full overflow-hidden p-5 transition duration-200 hover:-translate-y-0.5 hover:shadow-lift">
      <div className={`pointer-events-none absolute -top-8 -right-8 h-28 w-28 rounded-full opacity-[0.12] blur-xl ${tone.glow}`} />
      <div className="flex items-start justify-between">
        <div className={`flex h-12 w-12 items-center justify-center rounded-2xl bg-gradient-to-br text-white shadow-lg ${tone.icon}`}>
          <Icon className="h-6 w-6" />
        </div>
        {to && <ArrowRight className="h-4 w-4 text-slate-300 transition group-hover:translate-x-0.5 group-hover:text-accent-500" />}
      </div>
      <div className="mt-4 text-3xl font-extrabold tracking-tight text-slate-900 tabular-nums">{value ?? '–'}</div>
      <div className="text-sm font-semibold text-slate-500">{label}</div>
      {sub && <div className="mt-1 text-xs text-slate-400">{sub}</div>}
    </div>
  );
  return to ? (
    <Link to={to} className="block">
      {body}
    </Link>
  ) : (
    body
  );
}

const TONES = [
  { icon: 'from-teal-400 to-teal-600 shadow-teal-500/30 dark:from-emerald-400 dark:to-emerald-600', glow: 'bg-teal-400' },
  { icon: 'from-sky-400 to-sky-600 shadow-sky-500/30 dark:from-cyan-400 dark:to-cyan-600', glow: 'bg-sky-400' },
  { icon: 'from-amber-300 to-orange-500 shadow-orange-500/30', glow: 'bg-amber-400' },
  { icon: 'from-rose-400 to-pink-600 shadow-pink-500/30 dark:from-fuchsia-400 dark:to-fuchsia-600', glow: 'bg-rose-400' },
];

/** Filled vs not filled ring for one activity (Jamaats the user can see). */
function FillRing({ showReport, showFollowUp }) {
  const modules = [...(showReport ? [['report', 'Report', '/reports']] : []), ...(showFollowUp ? [['followup', 'Follow-up', '/followups']] : [])];
  const [module, setModule] = useState(modules[0]?.[0] || 'report');
  const cfg = modules.find((m) => m[0] === module) || modules[0];
  const activities = useActivities(module === 'report' ? 'report' : 'followup', { activeOnly: true });
  const [activity, setActivity] = useState('');
  const [data, setData] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    // Also when the chosen activity is no longer listed (e.g. it was just made inactive).
    if (activities.length && !activities.some((a) => a._id === activity)) setActivity(activities[0]._id);
  }, [activities, activity]);

  const load = useCallback(() => {
    if (!cfg || !activity) return;
    setError('');
    api
      .get(`${cfg[2]}/not-filled${qs({ activity, limit: 1 })}`)
      .then(setData)
      .catch((e) => (setData(null), setError(e.message)));
  }, [cfg, activity]);
  useEffect(load, [load]);
  useLive(['entries', 'activities', 'masters'], load);

  if (!cfg) return null;
  const checked = data?.jamaats || 0;
  const notFilled = data?.total || 0;
  const filled = Math.max(checked - notFilled, 0);
  const pct = checked ? Math.round((filled / checked) * 100) : 0;
  const r = 52;
  const c = 2 * Math.PI * r;

  return (
    <div className="card flex h-full flex-col p-5">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <div className="font-bold text-slate-900">Filled vs not filled</div>
        {modules.length > 1 && (
          <div className="chip-group">
            {modules.map(([k, label]) => (
              <button
                key={k}
                type="button"
                aria-pressed={module === k}
                onClick={() => {
                  setModule(k);
                  setActivity('');
                  setData(null);
                }}
              >
                {label}
              </button>
            ))}
          </div>
        )}
      </div>
      <select className="input mb-5" value={activity} onChange={(e) => setActivity(e.target.value)}>
        {groupByCategory(activities.filter((a) => !(module === 'followup' && isMovedActivity(a)))).map((g) => (
          <optgroup key={g.category} label={g.category}>
            {g.items.map((a) => (
              <option key={a._id} value={a._id}>
                {a.name}
              </option>
            ))}
          </optgroup>
        ))}
      </select>
      {error ? (
        <p className="text-sm text-rose-600">{error}</p>
      ) : (
        <div className="flex flex-1 items-center gap-6">
          <div className="relative h-36 w-36 shrink-0">
            <svg viewBox="0 0 120 120" className="h-36 w-36 -rotate-90">
              <defs>
                <linearGradient id="ring-grad" x1="0" y1="0" x2="1" y2="1">
                  <stop offset="0" stopColor="var(--color-grad-from)" />
                  <stop offset="1" stopColor="var(--color-grad-to)" />
                </linearGradient>
              </defs>
              <circle cx="60" cy="60" r={r} fill="none" stroke="var(--color-slate-100)" strokeWidth="13" />
              <circle
                cx="60"
                cy="60"
                r={r}
                fill="none"
                stroke="url(#ring-grad)"
                strokeWidth="13"
                strokeLinecap="round"
                strokeDasharray={`${(pct / 100) * c} ${c}`}
                className="transition-all duration-700"
              />
            </svg>
            <div className="absolute inset-0 flex flex-col items-center justify-center">
              <span className="text-3xl font-extrabold text-slate-900">{pct}%</span>
              <span className="text-[11px] font-semibold tracking-wide text-slate-400 uppercase">filled</span>
            </div>
          </div>
          <div className="space-y-3 text-sm">
            <div>
              <div className="flex items-center gap-2 text-slate-500">
                <span className="h-2.5 w-2.5 rounded-full bg-grad" /> Filled
              </div>
              <div className="text-xl font-extrabold text-slate-900">{nf.format(filled)}</div>
            </div>
            <div>
              <div className="flex items-center gap-2 text-slate-500">
                <span className="h-2.5 w-2.5 rounded-full bg-slate-300" /> Not filled
              </div>
              <div className="text-xl font-extrabold text-slate-900">{nf.format(notFilled)}</div>
            </div>
            <div className="text-xs text-slate-400">of {nf.format(checked)} Jamaats</div>
          </div>
        </div>
      )}
    </div>
  );
}

/** Horizontal bars: entries per category (Report and Follow-up). */
function CategoryBars({ report, followup }) {
  const rows = CATEGORIES.map((c) => {
    const r = report?.byCategory.find((x) => x.category === c)?.count || 0;
    const f = followup?.byCategory.find((x) => x.category === c)?.count || 0;
    return { c, r, f, total: r + f };
  });
  const max = Math.max(1, ...rows.map((x) => x.total));
  return (
    <div className="card h-full p-5">
      <div className="mb-5 flex flex-wrap items-center justify-between gap-2">
        <div className="font-bold text-slate-900">Entries by category</div>
        <div className="flex items-center gap-3 text-xs text-slate-500">
          {report && (
            <span className="flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-sm bg-slate-700" /> Report
            </span>
          )}
          {followup && (
            <span className="flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-sm bg-slate-300" /> Follow-up
            </span>
          )}
        </div>
      </div>
      <div className="space-y-5">
        {rows.map(({ c, r, f, total }) => {
          const Icon = CATEGORY_ICON[c];
          const color = CATEGORY_COLOR[c];
          return (
            <div key={c}>
              <div className="mb-1.5 flex items-center justify-between text-sm">
                <span className="flex items-center gap-2 font-semibold text-slate-800">
                  <span className="flex h-7 w-7 items-center justify-center rounded-lg" style={{ background: `${color}1f`, color }}>
                    <Icon className="h-4 w-4" />
                  </span>
                  {c}
                </span>
                <span className="text-xs text-slate-500">
                  {report && <b className="text-slate-900">{nf.format(r)}</b>}
                  {report && followup && ' · '}
                  {followup && <span>{nf.format(f)}</span>}
                </span>
              </div>
              <div className="flex h-3 overflow-hidden rounded-full bg-slate-100">
                <div className="h-full transition-all duration-700" style={{ width: `${(r / max) * 100}%`, background: color }} title={`Report: ${r}`} />
                <div className="h-full transition-all duration-700" style={{ width: `${(f / max) * 100}%`, background: `${color}66` }} title={`Follow-up: ${f}`} />
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export default function Home() {
  const { user, isAdmin } = useAuth();
  const navigate = useNavigate();
  const portal = usePortal();
  const showReport = isAdmin || (portal.loaded && portal.showReport && hasAccess(user, 'report'));
  const showFollowUp = isAdmin || (portal.loaded && portal.showFollowUp && hasAccess(user, 'followup'));
  const showReady = !isAdmin && portal.showReport && portal.showFollowUp && hasAccess(user, 'followup') && hasAccess(user, 'report');
  const canAddReport = !isAdmin && showReport && jamiatIdsFor(user, 'report', 'create').size > 0;
  const canAddFollowUp = !isAdmin && showFollowUp && jamiatIdsFor(user, 'followup', 'create').size > 0;

  const [report, setReport] = useState(null);
  const [followup, setFollowup] = useState(null);
  const [ready, setReady] = useState(null);

  const load = useCallback(() => {
    if (showReport) api.get('/reports/summary').then(setReport).catch(() => setReport(null));
    if (showFollowUp) api.get('/followups/summary').then(setFollowup).catch(() => setFollowup(null));
    if (showReady) api.get('/ready-for-report').then((d) => setReady(d.total)).catch(() => {});
  }, [showReport, showFollowUp, showReady]);
  useEffect(load, [load]);
  useLive(['entries', 'activities', 'masters', 'me'], load);

  const recent = useMemo(
    () =>
      [
        ...(report?.recent || []).map((e) => ({ ...e, kind: 'report' })),
        ...(followup?.recent || []).map((e) => ({ ...e, kind: 'followup' })),
      ]
        .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))
        .slice(0, 8),
    [report, followup]
  );

  const jamiatCount = (user.jamiats?.length || 0) + (user.limitedAccess || []).filter((g) => g.active).length;
  const today = new Date().toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });

  const tiles = [
    showReport && { icon: FileText, label: 'Reports', value: report && nf.format(report.total), sub: report && `+${nf.format(report.thisMonth)} this month`, to: '/report' },
    showFollowUp && { icon: CalendarClock, label: 'Follow-ups', value: followup && nf.format(followup.total), sub: followup && `+${nf.format(followup.thisMonth)} this month`, to: '/follow-up' },
    showReport && { icon: MapPin, label: 'Jamaats reported', value: report && nf.format(report.jamaats), sub: 'Jamaats with at least one report' },
    showReady
      ? { icon: ClipboardCheck, label: 'Ready for Report', value: ready ?? '–', sub: 'Follow-ups waiting to move', to: '/ready-for-report' }
      : { icon: TrendingUp, label: 'Last 7 days', value: nf.format((report?.last7 || 0) + (followup?.last7 || 0)), sub: 'Entries saved this week' },
  ].filter(Boolean);

  if (!isAdmin && !portal.loaded) return null;

  return (
    <div className="space-y-6">
      {/* Hero */}
      <section className="bg-hero relative overflow-hidden rounded-3xl p-6 text-white shadow-lift sm:p-8">
        <div className="pointer-events-none absolute -top-16 -right-10 h-56 w-56 rounded-full bg-white/15 blur-2xl dark:bg-emerald-400/20" />
        <div className="pointer-events-none absolute -bottom-20 left-1/3 h-48 w-48 rounded-full bg-white/10 blur-2xl dark:bg-cyan-400/10" />
        <svg className="pointer-events-none absolute -right-16 -bottom-24 h-80 w-80 text-white/10" viewBox="0 0 200 200" fill="none" stroke="currentColor">
          <circle cx="100" cy="100" r="98" strokeWidth="1" />
          <circle cx="100" cy="100" r="74" strokeWidth="1" />
          <circle cx="100" cy="100" r="50" strokeWidth="1" />
        </svg>
        <div className="relative flex flex-wrap items-center justify-between gap-6">
          <div className="max-w-2xl">
            <div className="text-sm font-semibold text-white/80 dark:text-[#6ee7b7]">{today}</div>
            <h1 className="mt-1 text-2xl font-extrabold tracking-tight sm:text-3xl">
              {greeting()}, {user.name.split(' ')[0]} 👋
            </h1>
            <p className="mt-2 text-sm text-white/85 dark:text-[#cbd5e1]">
              {isAdmin
                ? 'Here is how Report and Follow-up are going across every Jamiat.'
                : `Here is the work of your ${jamiatCount} Jamiat${jamiatCount === 1 ? '' : 's'}.`}
              {showReady && ready > 0 && (
                <>
                  {' '}
                  <b>
                    {ready} follow-up{ready === 1 ? ' is' : 's are'} ready to move to Report.
                  </b>
                </>
              )}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {canAddReport && (
              <button
                className="inline-flex cursor-pointer items-center gap-2 rounded-xl bg-white px-4 py-2.5 text-sm font-semibold text-slate-900 shadow-lg transition hover:-translate-y-0.5 dark:bg-grad dark:text-on-grad"
                onClick={() => navigate('/report?add=1')}
              >
                <Plus className="h-4 w-4" /> Add Report
              </button>
            )}
            {canAddFollowUp && (
              <button
                className="inline-flex cursor-pointer items-center gap-2 rounded-xl bg-white/15 px-4 py-2.5 text-sm font-semibold text-white ring-1 ring-white/30 transition hover:bg-white/25 dark:bg-white/5 dark:ring-white/10"
                onClick={() => navigate('/follow-up?add=1')}
              >
                <Plus className="h-4 w-4" /> Add Follow-up
              </button>
            )}
            {(canAddReport || canAddFollowUp) && (
              <Link
                to={canAddReport ? '/report/bulk' : '/follow-up/bulk'}
                className="inline-flex items-center gap-2 rounded-xl bg-white/15 px-4 py-2.5 text-sm font-semibold text-white ring-1 ring-white/30 transition hover:bg-white/25 dark:bg-white/5 dark:ring-white/10"
              >
                <Layers className="h-4 w-4" /> Bulk entry
              </Link>
            )}
            {isAdmin && (
              <Link
                to="/report"
                className="inline-flex items-center gap-2 rounded-xl bg-white px-4 py-2.5 text-sm font-semibold text-slate-900 shadow-lg transition hover:-translate-y-0.5 dark:bg-grad dark:text-on-grad"
              >
                <FileText className="h-4 w-4" /> Open Report
              </Link>
            )}
          </div>
        </div>
      </section>

      {/* Tiles */}
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {tiles.map((t, i) => (
          <StatTile key={t.label} {...t} tone={TONES[i % TONES.length]} />
        ))}
      </div>

      {/* Charts */}
      {(showReport || showFollowUp) && (
        <div className="grid gap-4 lg:grid-cols-5">
          <div className="lg:col-span-2">
            <FillRing showReport={showReport} showFollowUp={showFollowUp} />
          </div>
          <div className="lg:col-span-3">
            <CategoryBars report={showReport ? report : null} followup={showFollowUp ? followup : null} />
          </div>
        </div>
      )}

      {/* Recent */}
      {(showReport || showFollowUp) && (
        <div className="card overflow-hidden">
          <div className="flex items-center justify-between gap-3 p-5 pb-3">
            <div>
              <div className="text-lg font-extrabold text-slate-900">Recent entries</div>
              <div className="text-xs text-slate-400">The latest Reports and Follow-ups saved</div>
            </div>
            <ActivityIcon className="h-5 w-5 text-accent-500" />
          </div>
          {recent.length === 0 ? (
            <p className="px-5 pb-6 text-sm text-slate-400">Nothing saved yet.</p>
          ) : (
            <ul className="divide-y divide-slate-100 dark:divide-white/5">
              {recent.map((e) => {
                const cat = entryCategory(e);
                const Icon = CATEGORY_ICON[cat] || FileText;
                const path = e.kind === 'report' ? '/report' : '/follow-up';
                return (
                  <li key={`${e.kind}-${e._id}`}>
                    <Link
                      to={`${path}?q=${encodeURIComponent(e.jamaat?.name || '')}`}
                      className="flex items-center gap-4 px-5 py-3.5 transition hover:bg-accent-50/60 dark:hover:bg-white/[0.03]"
                    >
                      <span className={`avatar ${avatarTone(e.jamaat?.name)}`}>{initials(e.jamaat?.name)}</span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-semibold text-slate-900">{e.jamaat?.name}</span>
                        <span className="flex items-center gap-1.5 truncate text-xs text-slate-500">
                          <Icon className="h-3.5 w-3.5 shrink-0" style={{ color: CATEGORY_COLOR[cat] }} />
                          {e.customActivity || e.activity?.name}
                          <span className="text-slate-300">·</span>
                          {e.jamiat?.name}
                        </span>
                      </span>
                      <span className="hidden text-right sm:block">
                        <span
                          className={`badge ${e.kind === 'report' ? 'bg-teal-50 text-teal-700' : 'bg-sky-50 text-sky-700'}`}
                        >
                          {e.kind === 'report' ? <FileText className="h-3 w-3" /> : <CalendarDays className="h-3 w-3" />}
                          {e.kind === 'report' ? 'Report' : 'Follow-up'}
                        </span>
                        <span className="mt-1 block text-[11px] text-slate-400">
                          {e.createdBy?.name} · {timeAgo(e.createdAt)}
                        </span>
                      </span>
                      <ArrowRight className="h-4 w-4 shrink-0 text-slate-300" />
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
