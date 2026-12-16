import { useEffect, useRef } from 'react';
import { X } from 'lucide-react';

// Open modals, innermost last: Escape closes only the top one (a popup can open over a form).
const stack = [];

export default function Modal({ title, onClose, children, wide }) {
  const id = useRef({});
  useEffect(() => {
    const me = id.current;
    stack.push(me);
    document.body.style.overflow = 'hidden';
    return () => {
      stack.splice(stack.indexOf(me), 1);
      if (!stack.length) document.body.style.overflow = '';
    };
  }, []);
  useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && stack[stack.length - 1] === id.current && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center overflow-y-auto bg-slate-950/50 backdrop-blur-[3px] sm:items-start sm:p-4 dark:bg-black/60">
      <div
        className={`card modal-panel w-full animate-pop rounded-b-none sm:my-10 sm:rounded-2xl ${wide ? 'sm:max-w-2xl' : 'sm:max-w-md'} shadow-lift`}
        role="dialog"
        aria-modal="true"
      >
        <div className="sticky top-0 z-10 flex items-center justify-between gap-3 rounded-t-2xl border-b border-slate-200/80 bg-surface/95 px-5 py-4 backdrop-blur">
          <h2 className="flex items-center gap-2.5 text-base font-bold text-slate-900">
            <span className="h-5 w-1 rounded-full bg-gradient-to-b from-brand-500 to-accent-500" />
            {title}
          </h2>
          <button
            className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"
            onClick={onClose}
            aria-label="Close"
          >
            <X className="h-[18px] w-[18px]" />
          </button>
        </div>
        <div className="p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))]">{children}</div>
      </div>
    </div>
  );
}
