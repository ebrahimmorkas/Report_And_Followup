import { createPortal } from 'react-dom';
import { useEffect, useRef, useState } from 'react';
import { AlertTriangle, HelpCircle, Trash2 } from 'lucide-react';

/**
 * In-app replacement for window.confirm. Mount <ConfirmHost /> once; then anywhere:
 *   if (!(await confirmDialog({ title, message, confirmText, tone: 'danger' }))) return;
 * Resolves true (confirmed) or false (cancelled, Escape, click outside).
 */
let open = null;

export function confirmDialog(opts) {
  const o = typeof opts === 'string' ? { message: opts } : opts;
  if (!open) return Promise.resolve(window.confirm(o.message)); // host not mounted (should not happen)
  return new Promise((resolve) => open({ ...o, resolve }));
}

const TONES = {
  danger: { icon: Trash2, tile: 'bg-rose-100 text-rose-600 dark:bg-rose-500/15 dark:text-[#fda4af]', btn: 'btn-danger' },
  warning: { icon: AlertTriangle, tile: 'bg-amber-100 text-amber-600 dark:bg-amber-500/15 dark:text-[#fcd34d]', btn: 'btn-primary' },
  default: { icon: HelpCircle, tile: 'bg-accent-100 text-accent-600 dark:bg-cyan-500/15 dark:text-[#67e8f9]', btn: 'btn-primary' },
};

export function ConfirmHost() {
  const [req, setReq] = useState(null);
  const okRef = useRef(null);

  useEffect(() => {
    open = (r) => setReq(r);
    return () => {
      open = null;
    };
  }, []);

  const close = (value) => {
    req?.resolve(value);
    setReq(null);
  };

  useEffect(() => {
    if (!req) return;
    okRef.current?.focus();
    const onKey = (e) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        close(false);
      }
    };
    window.addEventListener('keydown', onKey, true); // before any Modal's Escape handler
    return () => window.removeEventListener('keydown', onKey, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [req]);

  if (!req) return null;
  const tone = TONES[req.tone] || TONES.default;
  const Icon = tone.icon;

  // Rendered on <body>: inside a glass card (backdrop-filter) a fixed popup would be trapped in the card.
  return createPortal(
    <div
      className="fixed inset-0 z-[110] flex items-end justify-center bg-slate-950/55 p-0 isolate sm:items-center sm:p-4 dark:bg-black/60"
      onMouseDown={(e) => e.target === e.currentTarget && close(false)}
    >
      <div role="alertdialog" aria-modal="true" className="card modal-panel w-full animate-pop rounded-b-none p-6 pb-[max(1.5rem,env(safe-area-inset-bottom))] shadow-lift sm:max-w-md sm:rounded-2xl">
        <div className="flex items-start gap-4">
          <div className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl ${tone.tile}`}>
            <Icon className="h-5 w-5" />
          </div>
          <div className="min-w-0 flex-1">
            <h2 className="text-base font-bold text-slate-900">{req.title || 'Are you sure?'}</h2>
            {req.message && <div className="mt-1.5 text-sm leading-relaxed whitespace-pre-line text-slate-600">{req.message}</div>}
          </div>
        </div>
        <div className="mt-6 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <button type="button" className="btn-secondary" onClick={() => close(false)}>
            {req.cancelText || 'Cancel'}
          </button>
          <button type="button" ref={okRef} className={tone.btn} onClick={() => close(true)}>
            {req.confirmText || 'OK'}
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}
