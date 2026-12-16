import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowRight, BarChart3, CalendarClock, FileText, Phone, ShieldCheck } from 'lucide-react';
import { useAuth } from '../auth/AuthContext';
import Alert from '../components/Alert';
import PasswordInput from '../components/PasswordInput';
import { DarkGlow, ThemeToggle } from '../components/Layout';

const FEATURES = [
  { icon: FileText, title: 'Reports', text: 'Record every activity conducted in each Jamaat.' },
  { icon: CalendarClock, title: 'Follow-ups', text: 'Plan what comes next and never lose track.' },
  { icon: BarChart3, title: 'Live dashboards', text: 'See progress across Jamiats as it happens.' },
];

export default function Login() {
  const { login } = useAuth();
  const navigate = useNavigate();
  const [mobile, setMobile] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const onSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      await login(mobile, password);
      navigate('/', { replace: true });
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex min-h-screen flex-col lg:flex-row">
      {/* Brand panel (always green, top banner on phones) */}
      <section className="bg-hero relative overflow-hidden text-white lg:flex lg:w-[46%] lg:flex-col lg:justify-between xl:w-1/2">
        <div className="pointer-events-none absolute -top-32 -right-32 h-96 w-96 rounded-full bg-white/20 blur-3xl dark:bg-emerald-400/20" />
        <div className="pointer-events-none absolute -bottom-40 -left-24 h-[28rem] w-[28rem] rounded-full bg-white/10 blur-3xl dark:bg-indigo-500/20" />
        <div
          className="pointer-events-none absolute inset-0 opacity-[0.06]"
          style={{ backgroundImage: 'radial-gradient(circle at 1px 1px, #fff 1px, transparent 0)', backgroundSize: '22px 22px' }}
        />
        {/* decorative rings */}
        <svg className="pointer-events-none absolute top-1/2 -right-40 hidden h-[34rem] w-[34rem] -translate-y-1/2 text-white/15 lg:block" viewBox="0 0 200 200" fill="none" stroke="currentColor">
          <circle cx="100" cy="100" r="98" strokeWidth="0.6" />
          <circle cx="100" cy="100" r="78" strokeWidth="0.6" />
          <circle cx="100" cy="100" r="58" strokeWidth="0.6" />
        </svg>

        <div className="relative flex items-center gap-4 px-6 pt-8 pb-6 sm:px-10 lg:pt-12">
          <div className="flex h-16 w-16 items-center justify-center rounded-2xl bg-white p-2 shadow-xl shadow-black/30 ring-4 ring-white/30 dark:ring-2 dark:ring-emerald-400/40 dark:shadow-[0_0_40px_rgba(16,185,129,.35)] lg:h-20 lg:w-20">
            <img src="/logo-mark.png" alt="Umoor Sehhat" className="h-full w-full object-contain" />
          </div>
          <div>
            <div className="text-xl font-extrabold tracking-tight lg:text-2xl">Umoor Sehhat</div>
            <div className="text-[11px] font-semibold tracking-[0.22em] text-white/80 uppercase dark:text-[#6ee7b7]">Report & Follow-up Portal</div>
          </div>
        </div>

        <div className="relative hidden px-10 lg:block xl:px-14">
          <h2 className="max-w-md text-4xl leading-[1.15] font-extrabold tracking-tight xl:text-5xl">
            Caring for health,
            <span className="block text-white/90 dark:bg-gradient-to-r dark:from-[#6ee7b7] dark:to-[#67e8f9] dark:bg-clip-text dark:text-transparent">
              one Jamaat at a time.
            </span>
          </h2>
          <p className="mt-4 max-w-md text-[15px] leading-relaxed text-white/85 dark:text-[#cbd5e1]">
            One place to report activities, plan follow-ups and watch progress across every Jamiat.
          </p>
          <ul className="mt-10 grid max-w-lg gap-3">
            {FEATURES.map((f) => (
              <li key={f.title} className="flex items-start gap-4 rounded-2xl bg-white/15 p-4 ring-1 ring-white/25 backdrop-blur-sm dark:bg-white/[0.04] dark:ring-white/10">
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-white text-sky-600 shadow-lg dark:bg-gradient-to-br dark:from-emerald-400 dark:to-cyan-400 dark:text-[#0f172a]">
                  <f.icon className="h-5 w-5" />
                </span>
                <span>
                  <span className="block text-sm font-bold">{f.title}</span>
                  <span className="block text-sm text-white/80 dark:text-[#94a3b8]">{f.text}</span>
                </span>
              </li>
            ))}
          </ul>
        </div>

        <div className="relative hidden px-10 pt-10 pb-8 text-xs text-white/70 dark:text-slate-500 lg:block xl:px-14">
          © {new Date().getFullYear()} Umoor Sehhat · All rights reserved
        </div>
      </section>

      {/* Sign-in form */}
      <section className="relative isolate flex flex-1 items-start justify-center px-5 py-10 sm:items-center sm:px-10">
        <DarkGlow />
        <ThemeToggle className="absolute top-4 right-4" />
        <form onSubmit={onSubmit} className="w-full max-w-md animate-fade-up">
          <div className="mb-8">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-accent-50 px-3 py-1 text-xs font-semibold text-accent-700 ring-1 ring-accent-200">
              <ShieldCheck className="h-3.5 w-3.5" /> Secure sign in
            </span>
            <h1 className="mt-4 text-3xl font-extrabold tracking-tight text-slate-900">Welcome back</h1>
            <p className="mt-1.5 text-sm text-slate-500">Sign in with your registered mobile number to continue.</p>
          </div>
          <Alert>{error}</Alert>
          <div className="mb-5">
            <label className="label" htmlFor="mobile">Mobile number</label>
            <div className="relative">
              <Phone className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                id="mobile"
                className="input h-12 pl-10 text-[15px]"
                inputMode="tel"
                autoComplete="username"
                placeholder="10-digit mobile"
                value={mobile}
                onChange={(e) => setMobile(e.target.value)}
                required
              />
            </div>
          </div>
          <div className="mb-7">
            <label className="label" htmlFor="password">Password</label>
            <PasswordInput
              id="password"
              className="h-12 text-[15px]"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
            />
          </div>
          <button className="btn-primary h-12 w-full text-[15px]" disabled={busy}>
            {busy ? (
              <>
                <span className="h-4 w-4 animate-spin rounded-full border-2 border-white/40 border-t-white" /> Signing in…
              </>
            ) : (
              <>
                Sign in <ArrowRight />
              </>
            )}
          </button>
          <p className="mt-8 text-center text-xs text-slate-400">Forgot your password? Please contact the Super Admin.</p>
        </form>
      </section>
    </div>
  );
}
