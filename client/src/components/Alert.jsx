import { CircleAlert, CircleCheck } from 'lucide-react';

export default function Alert({ type = 'error', children }) {
  if (!children) return null;
  const error = type === 'error';
  const cls = error ? 'border-red-200 bg-red-50 text-red-700' : 'border-green-200 bg-green-50 text-green-700';
  const Icon = error ? CircleAlert : CircleCheck;
  return (
    <div className={`mb-4 flex animate-pop items-start gap-2.5 rounded-xl border px-3.5 py-3 text-sm font-medium ${cls}`} role={error ? 'alert' : 'status'}>
      <Icon className="mt-px h-[18px] w-[18px] shrink-0" />
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}
