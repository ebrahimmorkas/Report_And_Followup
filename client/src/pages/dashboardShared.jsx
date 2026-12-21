import { Activity } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { ThemeToggle } from '../components/Layout';

/** Parts shared by the two public dashboards of an activity (total count and JC work). */
export const REFRESH_MS = 20000;

/** The two dashboards of a link; the header shows both so the visitor can switch. */
export const DASHBOARDS = {
  total: { title: 'Dashboard for total count', path: (token) => `/dashboard/${token}` },
  jcWork: { title: 'Dashboard for JC Work', path: (token) => `/dashboard/${token}/jc-work` },
};

/**
 * One fixed color per answer, in the activity's answer order (an answer keeps its color everywhere,
 * also when a Jamiat filter is applied). Validated colorblind-safe categorical order; past 8 answers the
 * colors repeat, so every answer is always named next to its color (identity never relies on color alone).
 */
const SERIES = ['#257de0', '#f47230', '#00b894', '#f2a600', '#ee7fac', '#008a17', '#6a4ce2', '#ec4647'];
export const OTHER_COLOR = '#64748b'; // slate: "Other" is not a predefined answer
export const seriesColor = (i) => SERIES[i % SERIES.length];

export const pct = (n, total) => (total ? Math.round((n / total) * 100) : 0);

// ---------- small icons ----------
export const Icon = ({ d, className = 'h-4 w-4' }) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
    {d.map((p) => (
      <path key={p} d={p} />
    ))}
  </svg>
);
export const DownloadIcon = (p) => <Icon {...p} d={['M12 3v12', 'M7 10l5 5 5-5', 'M5 21h14']} />;
export const SlashIcon = (p) => <Icon {...p} d={['M4 4l16 16', 'M9 4h10v10', 'M15 20H5V10']} />;
export const UsersIcon = (p) => (
  <Icon {...p} d={['M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2', 'M9 3a4 4 0 1 0 0 8 4 4 0 0 0 0-8z', 'M22 21v-2a4 4 0 0 0-3-3.9', 'M16 3.1a4 4 0 0 1 0 7.8']} />
);

/** Thin horizontal meter: value / total, in the given color. */
export function Meter({ value, total, color, className = 'h-2' }) {
  const w = Math.min(100, pct(value, total));
  return (
    <div className={`w-full overflow-hidden rounded-full bg-slate-100 ${className}`} title={`${value} of ${total} (${w}%)`}>
      <div className="h-full rounded-full transition-all duration-700" style={{ width: `${w}%`, background: color }} />
    </div>
  );
}

/**
 * Jamiat filter with a search box: type to narrow the list, Enter picks the first match,
 * arrow keys move, Escape closes.
 */
export function JamiatPicker({ jamiats, value, onChange }) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [active, setActive] = useState(0);
  const boxRef = useRef(null);
  const inputRef = useRef(null);

  useEffect(() => {
    if (!open) return;
    inputRef.current?.focus();
    const onDown = (e) => !boxRef.current?.contains(e.target) && setOpen(false);
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open]);

  const term = search.trim().toLowerCase();
  const options = [{ _id: '', name: 'All Jamiats' }, ...jamiats].filter((j) => !term || (j._id && j.name.toLowerCase().includes(term)));
  const selected = jamiats.find((j) => j._id === value);
  const pick = (id) => {
    onChange(id);
    setOpen(false);
    setSearch('');
  };
  const onKey = (e) => {
    if (e.key === 'Escape') setOpen(false);
    else if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActive((i) => Math.min(i + 1, options.length - 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((i) => Math.max(i - 1, 0));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (options[active]) pick(options[active]._id);
    }
  };

  return (
    <div ref={boxRef} className="relative w-64">
      <button
        type="button"
        className="flex w-full cursor-pointer items-center justify-between gap-2 rounded-xl bg-surface px-3.5 py-2.5 text-left text-sm font-medium text-slate-800 shadow-lg shadow-black/20 focus:outline-none focus:ring-2 focus:ring-white"
        onClick={() => {
          setOpen((o) => !o);
          setActive(0);
        }}
        aria-haspopup="listbox"
        aria-expanded={open}
      >
        <span className="truncate">{selected ? selected.name : 'All Jamiats'}</span>
        <Icon d={['M6 9l6 6 6-6']} className="h-4 w-4 shrink-0 text-slate-500" />
      </button>
      {open && (
        <div className="absolute right-0 z-30 mt-1 w-full overflow-hidden rounded-lg border border-slate-200 bg-surface shadow-xl">
          <div className="border-b border-slate-100 p-2">
            <input
              ref={inputRef}
              type="search"
              className="w-full rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-sm text-slate-800 placeholder:text-slate-400 focus:border-brand-400 focus:bg-surface focus:outline-none"
              placeholder="Search Jamiat"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setActive(0);
              }}
              onKeyDown={onKey}
              aria-label="Search Jamiat"
            />
          </div>
          <ul role="listbox" className="max-h-72 overflow-auto py-1 text-sm">
            {options.map((j, i) => (
              <li key={j._id || 'all'}>
                <button
                  type="button"
                  role="option"
                  aria-selected={j._id === value}
                  className={`flex w-full items-center justify-between px-3 py-2 text-left ${
                    i === active ? 'bg-brand-50 text-brand-800' : 'text-slate-700'
                  } ${j._id === value ? 'font-semibold' : ''}`}
                  onMouseEnter={() => setActive(i)}
                  onClick={() => pick(j._id)}
                >
                  {j.name}
                  {j._id === value && <Icon d={['M5 12l5 5 9-11']} className="h-4 w-4 text-brand-600" />}
                </button>
              </li>
            ))}
            {options.length === 0 && <li className="px-3 py-3 text-center text-slate-400">No Jamiat matches</li>}
          </ul>
        </div>
      )}
    </div>
  );
}

/** Shown until the first data arrives, or when the link does not work. */
export function DashboardPlaceholder({ error }) {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center gap-6 bg-gradient-to-br from-canvas to-brand-50 p-6">
      <img src="/logo-mark.png" alt="Umoor Sehhat" className="h-16 w-16 object-contain" />
      <div className="w-full max-w-md rounded-2xl bg-surface p-8 text-center shadow-lg">
        {error ? (
          <>
            <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-slate-100 text-slate-500">
              <SlashIcon className="h-6 w-6" />
            </div>
            <h1 className="text-lg font-semibold text-slate-800">Dashboard not available</h1>
            <p className="mt-2 text-sm text-slate-600">{error}</p>
          </>
        ) : (
          <div className="flex items-center justify-center gap-3 text-slate-500">
            <span className="h-5 w-5 animate-spin rounded-full border-2 border-brand-200 border-t-brand-600" />
            Loading dashboard…
          </div>
        )}
      </div>
    </div>
  );
}

/** Header band: logo, dashboard switch, title, activity. `children` = the Jamiat filter. */
export function DashboardHeader({ token, current, activity, updatedAt, children }) {
  return (
    <header className="bg-hero relative overflow-hidden text-white">
      <div className="pointer-events-none absolute -top-32 -right-24 h-96 w-96 rounded-full bg-white/20 blur-3xl dark:bg-emerald-400/20" />
      <div className="pointer-events-none absolute -bottom-40 -left-24 h-96 w-96 rounded-full bg-white/10 blur-3xl dark:bg-indigo-500/20" />
      <div
        className="pointer-events-none absolute inset-0 opacity-[0.06]"
        style={{ backgroundImage: 'radial-gradient(circle at 1px 1px, #fff 1px, transparent 0)', backgroundSize: '20px 20px' }}
      />
      <div className="relative mx-auto max-w-7xl px-4 pb-24 pt-6 sm:px-6">
        <div className="mb-6 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-white p-1 shadow-lg shadow-black/25 ring-2 ring-white/40">
              <img src="/logo-mark.png" alt="Umoor Sehhat" className="h-full w-full object-contain" />
            </div>
            <div>
              <div className="text-sm font-extrabold leading-tight">Umoor Sehhat</div>
              <div className="text-[10px] font-semibold uppercase tracking-[0.18em] text-white/80 dark:text-[#6ee7b7]">Report & Follow-up</div>
            </div>
          </div>
          <ThemeToggle onDark />
        </div>
        <nav aria-label="Dashboards" className="mb-6 inline-flex flex-wrap gap-1 rounded-xl bg-black/15 p-1">
          {Object.entries(DASHBOARDS).map(([key, d]) => (
            <Link
              key={key}
              to={d.path(token)}
              aria-current={key === current ? 'page' : undefined}
              className={`rounded-lg px-3.5 py-2 text-sm font-semibold transition ${
                key === current ? 'bg-surface text-brand-700 shadow' : 'text-white/90 hover:bg-white/15'
              }`}
            >
              {d.title}
            </Link>
          ))}
        </nav>
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <div className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-[0.15em] text-white/80 dark:text-[#6ee7b7]"><Activity className="h-3.5 w-3.5" /> Activity dashboard</div>
            <h1 className="mt-1 text-3xl font-extrabold tracking-tight sm:text-4xl">{DASHBOARDS[current].title}</h1>
            <p className="mt-1 text-lg font-semibold text-white/95">{activity.name}</p>
            <div className="mt-2 flex flex-wrap items-center gap-3 text-sm text-white/85">
              {activity.category && <span className="rounded-full bg-white/15 px-2.5 py-0.5 text-xs font-medium">{activity.category}</span>}
              <span className="inline-flex items-center gap-1.5">
                <span className="relative flex h-2 w-2">
                  <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-300 opacity-75" />
                  <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-300" />
                </span>
                Live · updated {new Date(updatedAt).toLocaleTimeString()}
              </span>
            </div>
          </div>
          <div>
            <span className="mb-1 block text-xs font-medium text-white/85">Jamiat</span>
            {children}
          </div>
        </div>
      </div>
    </header>
  );
}
