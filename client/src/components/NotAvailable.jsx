import { EyeOff } from 'lucide-react';

/** Shown to a JC when the Super Admin has hidden this part of the portal (Settings). */
export default function NotAvailable({ title }) {
  return <EmptyState icon={EyeOff} title={`${title} is not available`} text={`The Super Admin has turned off ${title} for now. Please contact the Super Admin if you need it.`} />;
}

/** Centred card with an icon, used for "no access" / "not available" screens. */
export function EmptyState({ icon: Icon, title, text, note, tone = 'slate' }) {
  const ring = tone === 'amber' ? 'from-accent-100 to-accent-50 text-accent-600 ring-accent-200' : 'from-brand-100 to-brand-50 text-brand-600 ring-brand-200';
  return (
    <div className="card mx-auto mt-10 max-w-lg p-10 text-center">
      <div className={`mx-auto mb-5 flex h-16 w-16 items-center justify-center rounded-2xl bg-gradient-to-br ring-1 ${ring}`}>
        <Icon className="h-7 w-7" />
      </div>
      <h1 className="text-lg font-bold text-slate-900">{title}</h1>
      <p className="mt-2 text-sm leading-relaxed text-slate-600">{text}</p>
      {note && <p className="mt-3 text-xs text-slate-400">{note}</p>}
    </div>
  );
}
