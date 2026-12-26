import { useEffect, useRef, useState } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import {
  CalendarClock,
  ChevronDown,
  ClipboardCheck,
  Download,
  FileText,
  HeartPulse,
  KeyRound,
  Landmark,
  LayoutDashboard,
  ListChecks,
  LogOut,
  Menu,
  Moon,
  Plus,
  ScrollText,
  Settings,
  Star,
  Sun,
  Users,
  X,
} from 'lucide-react';
import { useAuth } from '../auth/AuthContext';
import { api } from '../api';
import { fullJamiatIds, hasAccess, jamiatIdsFor } from '../access';
import { useLive } from '../live';
import { useHifzAccess, usePortal } from '../hooks';
import { useTheme } from '../theme';
import { useResponsiveTables } from '../responsiveTables';

export const initials = (name = '') =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0].toUpperCase())
    .join('') || '?';

const linkClass = ({ isActive }) =>
  `group relative flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition-all duration-150 ${
    isActive
      ? 'bg-grad text-on-grad shadow-glow dark:bg-none dark:bg-gradient-to-r dark:from-emerald-400/20 dark:to-transparent dark:text-white dark:ring-1 dark:ring-emerald-400/30 dark:shadow-[inset_3px_0_0_#34d399]'
      : 'text-slate-500 hover:bg-slate-100 hover:text-slate-900 dark:hover:bg-white/5'
  }`;

export function ThemeToggle({ className = '', onDark = false }) {
  const { theme, toggle } = useTheme();
  const dark = theme === 'dark';
  const look = onDark
    ? 'border-white/20 bg-white/10 text-white hover:bg-white/20'
    : 'border-slate-200 bg-surface text-slate-600 shadow-xs hover:border-accent-300 hover:text-accent-600 dark:border-white/10 dark:bg-white/5';
  return (
    <button
      type="button"
      onClick={toggle}
      className={`inline-flex h-10 w-10 shrink-0 cursor-pointer items-center justify-center rounded-xl border transition ${look} ${className}`}
      aria-label={dark ? 'Switch to light mode' : 'Switch to dark mode'}
      title={dark ? 'Light mode' : 'Dark mode'}
    >
      {dark ? <Sun className="h-[18px] w-[18px]" /> : <Moon className="h-[18px] w-[18px]" />}
    </button>
  );
}

/** Soft colour glows behind the page in dark mode ("Midnight Glass"). */
export function DarkGlow() {
  return (
    <div className="pointer-events-none fixed inset-0 -z-10 hidden overflow-hidden dark:block" aria-hidden="true">
      <div className="absolute -top-40 left-1/3 h-[34rem] w-[34rem] rounded-full bg-[#10b981]/15 blur-[130px]" />
      <div className="absolute top-1/2 -right-24 h-[30rem] w-[30rem] rounded-full bg-[#6366f1]/15 blur-[130px]" />
      <div className="absolute bottom-0 left-10 h-80 w-80 rounded-full bg-[#fbbf24]/[0.07] blur-[110px]" />
    </div>
  );
}

export default function Layout() {
  const { user, isAdmin, logout } = useAuth();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [jamiatsOpen, setJamiatsOpen] = useState(false);
  const location = useLocation();
  const mainRef = useRef(null);
  useResponsiveTables(mainRef);
  // JC: Report / Follow-up can be hidden by the Super Admin (Settings); Ready for Report needs both.
  const portal = usePortal();
  const showReport = isAdmin || portal.showReport;
  const showFollowUp = isAdmin || portal.showFollowUp;
  const showReady = !isAdmin && portal.showReport && portal.showFollowUp;
  const canEnter = showReady && (hasAccess(user, 'report') || hasAccess(user, 'followup'));
  const full = new Set(fullJamiatIds(user));
  const limited = (user.limitedAccess || []).filter((g) => g.active && g.jamiat && !full.has(String(g.jamiat._id)));
  const [readyCount, setReadyCount] = useState(0);
  // JC: the tab is shown only when a Jamaat of their Jamiats is on the Hifz Us Sehhat list.
  const hifz = useHifzAccess();

  useLive(['entries', 'activities', 'me'], () => canEnter && window.dispatchEvent(new Event('ready:changed')));

  // JC: number of follow-ups moved to Report, refreshed on navigation, after a move and on live updates.
  useEffect(() => {
    if (!canEnter) return;
    const refresh = () => api.get('/ready-for-report').then((d) => setReadyCount(d.total)).catch(() => {});
    refresh();
    window.addEventListener('ready:changed', refresh);
    return () => window.removeEventListener('ready:changed', refresh);
  }, [canEnter, location.pathname]);

  // Close the phone menu on navigation; lock page scroll while it is open.
  useEffect(() => setOpen(false), [location.pathname]);
  useEffect(() => {
    document.body.style.overflow = open ? 'hidden' : '';
    return () => {
      document.body.style.overflow = '';
    };
  }, [open]);

  const sections = [
    {
      title: 'Workspace',
      links: [
        { to: '/home', label: 'Home', icon: LayoutDashboard },
        ...(showReport ? [{ to: '/report', label: 'Report', icon: FileText }] : []),
        ...(showFollowUp ? [{ to: '/follow-up', label: 'Follow-up', icon: CalendarClock }] : []),
        ...(showReady ? [{ to: '/ready-for-report', label: 'Ready for Report', icon: ClipboardCheck, count: readyCount }] : []),
        ...(isAdmin || hifz.hasAccess ? [{ to: '/hifz-us-sehhat', label: 'Hifz Us Sehhat', icon: HeartPulse }] : []),
        { to: '/ratings', label: isAdmin ? 'Ratings' : 'My Rating', icon: Star },
      ],
    },
    ...(isAdmin
      ? [
          {
            title: 'Administration',
            links: [
              { to: '/admin/users', label: 'Users', icon: Users },
              { to: '/admin/activities', label: 'Activities', icon: ListChecks },
              { to: '/admin/masters', label: 'Jamiat / Jamaat', icon: Landmark },
              { to: '/admin/jc-work', label: 'Download JC Work', icon: Download },
              { to: '/admin/audit', label: 'Audit Log', icon: ScrollText },
              { to: '/admin/settings', label: 'Settings', icon: Settings },
            ],
          },
        ]
      : []),
    { title: 'Account', links: [{ to: '/change-password', label: 'Change Password', icon: KeyRound }] },
  ].filter((s) => s.links.length);

  const current = sections.flatMap((s) => s.links).find((l) => location.pathname.startsWith(l.to));
  const jamiatCount = (user.jamiats?.length || 0) + limited.length;

  // Phone: round "+" button adds an entry (JC only, where they may add).
  const addTarget = (() => {
    if (isAdmin) return null;
    const canAdd = (type) => jamiatIdsFor(user, type, 'create').size > 0;
    const onFollowUp = location.pathname.startsWith('/follow-up');
    if (onFollowUp && showFollowUp && canAdd('followup')) return '/follow-up';
    if (!onFollowUp && showReport && canAdd('report')) return '/report';
    if (showFollowUp && canAdd('followup')) return '/follow-up';
    return null;
  })();
  const showFab = addTarget && !location.pathname.includes('/bulk') && /^\/(home|report|follow-up)/.test(location.pathname);

  const onLogout = async () => {
    await logout();
    navigate('/login');
  };

  const sidebar = (
    <div className="relative flex h-full flex-col border-r border-slate-200/80 bg-surface dark:border-white/10 dark:bg-white/[0.03] dark:backdrop-blur-xl">
      <div className="flex items-center gap-3 px-5 pt-6 pb-5">
        <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-accent-50 to-brand-50 p-1 ring-1 ring-brand-100 dark:bg-white dark:from-white dark:to-white dark:shadow-[0_0_30px_rgba(16,185,129,.35)] dark:ring-2 dark:ring-emerald-400/40">
          <img src="/logo-mark.png" alt="Umoor Sehhat" className="h-full w-full object-contain" />
        </div>
        <div className="min-w-0">
          <div className="truncate text-[15px] leading-tight font-extrabold text-slate-900">Umoor Sehhat</div>
          <div className="text-[10px] font-bold tracking-[0.18em] text-brand-600 uppercase">Report & Follow-up</div>
        </div>
        <button
          className="ml-auto rounded-lg p-2 text-slate-400 hover:bg-slate-100 hover:text-slate-700 lg:hidden"
          onClick={() => setOpen(false)}
          aria-label="Close menu"
        >
          <X className="h-5 w-5" />
        </button>
      </div>

      <nav className="flex-1 space-y-6 overflow-y-auto px-3 py-3">
        {sections.map((s) => (
          <div key={s.title}>
            <div className="mb-2 px-3 text-[10px] font-bold tracking-[0.2em] text-slate-400 uppercase">{s.title}</div>
            <ul className="space-y-1">
              {s.links.map((l) => (
                <li key={l.to}>
                  <NavLink to={l.to} className={linkClass}>
                    {({ isActive }) => (
                      <>
                        <l.icon className={`h-[18px] w-[18px] shrink-0 ${isActive ? 'dark:text-[#6ee7b7]' : 'text-slate-400 group-hover:text-slate-700'}`} />
                        <span className="flex-1 truncate">{l.label}</span>
                        {l.count > 0 && (
                          <span className="min-w-6 rounded-full bg-amber-400 px-2 py-0.5 text-center text-[11px] font-bold text-amber-950 shadow">
                            {l.count}
                          </span>
                        )}
                      </>
                    )}
                  </NavLink>
                </li>
              ))}
            </ul>
          </div>
        ))}

        {!isAdmin && jamiatCount > 0 && (
          <div>
            <button
              className="mb-2 flex w-full cursor-pointer items-center justify-between px-3 text-[10px] font-bold tracking-[0.2em] text-slate-400 uppercase hover:text-slate-700"
              onClick={() => setJamiatsOpen((o) => !o)}
              aria-expanded={jamiatsOpen}
            >
              <span>
                My Jamiats <span className="ml-1 rounded-full bg-slate-100 px-1.5 py-px tracking-normal text-slate-600">{jamiatCount}</span>
              </span>
              <ChevronDown className={`h-3.5 w-3.5 transition ${jamiatsOpen ? 'rotate-180' : ''}`} />
            </button>
            {jamiatsOpen && (
              <ul className="space-y-1.5 px-3 text-[13px] text-slate-600">
                {user.jamiats.map((j) => (
                  <li key={j._id} className="flex items-center gap-2">
                    <span className="h-1.5 w-1.5 rounded-full bg-brand-500" />
                    {j.name}
                  </li>
                ))}
                {limited.map((g) => (
                  <li key={g.jamiat._id} className="flex items-center gap-2" title="Limited access: only some activities">
                    <span className="h-1.5 w-1.5 rounded-full bg-amber-400" />
                    {g.jamiat.name}
                    <span className="rounded bg-amber-50 px-1.5 text-[10px] font-semibold text-amber-700">limited</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </nav>

      <div className="m-3 flex items-center gap-3 rounded-2xl border border-slate-200 bg-slate-50 p-3 dark:border-white/10 dark:bg-white/[0.06]">
        <div className="avatar bg-grad text-on-grad">{initials(user.name)}</div>
        <div className="min-w-0 flex-1">
          <div className="truncate text-sm font-semibold text-slate-900">{user.name}</div>
          <div className="truncate text-xs text-slate-500">
            {isAdmin ? 'Super Admin' : 'JC'} · {user.mobile}
          </div>
        </div>
        <button className="icon-btn danger" onClick={onLogout} title="Logout" aria-label="Logout">
          <LogOut />
        </button>
      </div>
    </div>
  );

  const bottomItems = [
    { to: '/home', label: 'Home', icon: LayoutDashboard },
    ...(showReport ? [{ to: '/report', label: 'Report', icon: FileText }] : []),
    ...(showFollowUp ? [{ to: '/follow-up', label: 'Follow-up', icon: CalendarClock }] : []),
    ...(showReady ? [{ to: '/ready-for-report', label: 'Ready', icon: ClipboardCheck, count: readyCount }] : []),
  ];

  return (
    <div className="relative isolate min-h-screen">
      <DarkGlow />

      {/* Desktop sidebar */}
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-72 lg:block">{sidebar}</aside>

      {/* Phone / tablet: slide-in sidebar */}
      <div className={`fixed inset-0 z-50 lg:hidden ${open ? '' : 'pointer-events-none'}`} aria-hidden={!open}>
        <div
          className={`absolute inset-0 bg-slate-950/40 backdrop-blur-sm transition-opacity duration-300 ${open ? 'opacity-100' : 'opacity-0'}`}
          onClick={() => setOpen(false)}
        />
        <aside
          className={`absolute inset-y-0 left-0 w-[85%] max-w-xs bg-surface shadow-2xl transition-transform duration-300 ease-out dark:bg-[#0a1020] ${
            open ? 'translate-x-0' : '-translate-x-full'
          }`}
        >
          {sidebar}
        </aside>
      </div>

      <div className="lg:pl-72">
        <header className="sticky top-0 z-20 border-b border-slate-200/70 bg-surface/80 backdrop-blur-xl dark:border-white/10 dark:bg-[#070b16]/60">
          <div className="flex h-16 items-center gap-3 px-4 lg:px-8">
            <button
              className="-ml-1 inline-flex h-10 w-10 cursor-pointer items-center justify-center rounded-xl text-slate-600 hover:bg-slate-100 lg:hidden"
              onClick={() => setOpen(true)}
              aria-label="Open menu"
            >
              <Menu className="h-5 w-5" />
            </button>
            <img src="/logo-mark.png" alt="" className="h-9 w-9 rounded-lg object-contain lg:hidden dark:bg-white dark:p-0.5" />
            <div className="min-w-0">
              <div className="hidden text-[11px] font-semibold tracking-wider text-slate-400 uppercase sm:block">
                {isAdmin ? 'Super Admin' : 'JC'} portal
              </div>
              <div className="truncate text-[15px] font-bold text-slate-900">{current?.label || 'Report & Follow-up'}</div>
            </div>
            <div className="ml-auto flex items-center gap-2">
              <ThemeToggle />
              <div className="hidden items-center gap-2.5 rounded-xl border border-slate-200 bg-surface py-1 pr-3 pl-1 shadow-xs md:flex dark:border-white/10 dark:bg-white/5">
                <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-grad text-xs font-bold text-on-grad">{initials(user.name)}</div>
                <div className="text-xs leading-tight">
                  <div className="font-semibold text-slate-800">{user.name}</div>
                  <div className="text-slate-500">{isAdmin ? 'Super Admin' : 'JC'}</div>
                </div>
              </div>
              <button className="btn-secondary hidden h-10 px-3 sm:inline-flex" onClick={onLogout} title="Logout">
                <LogOut />
                <span className="hidden sm:inline">Logout</span>
              </button>
            </div>
          </div>
        </header>

        <main ref={mainRef} className="mx-auto max-w-[1600px] px-4 pt-6 pb-28 lg:px-8 lg:pt-8 lg:pb-10">
          <div key={location.pathname} className="animate-fade-up">
            <Outlet />
          </div>
        </main>
      </div>

      {/* Phone: floating add button + bottom menu bar */}
      {showFab && (
        <button
          className="fixed right-4 bottom-[calc(5.25rem+env(safe-area-inset-bottom))] z-30 flex h-14 w-14 cursor-pointer items-center justify-center rounded-2xl bg-grad text-on-grad shadow-glow transition active:scale-95 lg:hidden"
          onClick={() => navigate(`${addTarget}?add=1`)}
          aria-label="Add entry"
          title="Add entry"
        >
          <Plus className="h-6 w-6" />
        </button>
      )}
      <nav className="fixed inset-x-0 bottom-0 z-30 border-t border-slate-200 bg-surface/90 pb-[env(safe-area-inset-bottom)] backdrop-blur-xl lg:hidden dark:border-white/10 dark:bg-[#0a1020]/90">
        <ul className="flex justify-around">
          {bottomItems.map((l) => (
            <li key={l.to} className="flex-1">
              <NavLink
                to={l.to}
                className={({ isActive }) =>
                  `relative flex flex-col items-center gap-1 py-2.5 text-[11px] font-semibold ${isActive ? 'text-accent-600' : 'text-slate-400'}`
                }
              >
                {({ isActive }) => (
                  <>
                    {isActive && <span className="absolute top-0 h-0.5 w-8 rounded-full bg-grad" />}
                    <span className="relative">
                      <l.icon className="h-5 w-5" />
                      {l.count > 0 && (
                        <span className="absolute -top-1.5 -right-2.5 rounded-full bg-amber-400 px-1.5 text-[9px] font-bold text-amber-950">{l.count}</span>
                      )}
                    </span>
                    {l.label}
                  </>
                )}
              </NavLink>
            </li>
          ))}
          <li className="flex-1">
            <button className="flex w-full cursor-pointer flex-col items-center gap-1 py-2.5 text-[11px] font-semibold text-slate-400" onClick={() => setOpen(true)}>
              <Menu className="h-5 w-5" />
              Menu
            </button>
          </li>
        </ul>
      </nav>
    </div>
  );
}
