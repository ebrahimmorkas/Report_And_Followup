import { createPortal } from 'react-dom';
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

  // The panel has a fixed height limit and its body scrolls (header stays on top), so long
  // forms scroll on every screen, also on phones where the panel sits at the bottom.
  // Rendered on <body>: inside a glass card (backdrop-filter) a fixed popup would be trapped in the card.
  return createPortal(
    <div
      className="fixed inset-0 z-[100] flex items-end justify-center bg-slate-950/55 isolate sm:items-center sm:p-6 dark:bg-black/60">
      <div
        className={`card modal-panel flex max-h-[92dvh] w-full animate-pop flex-col overflow-hidden rounded-b-none sm:max-h-[calc(100dvh-4rem)] sm:rounded-2xl ${wide ? 'sm:max-w-2xl' : 'sm:max-w-md'} shadow-lift`}
        role="dialog"
        aria-modal="true"
      >
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-slate-200/80 px-5 py-4">
          <h2 className="flex min-w-0 items-center gap-2.5 text-base font-bold text-slate-900">
            <span className="h-5 w-1 shrink-0 rounded-full bg-gradient-to-b from-brand-500 to-accent-500" />
            <span className="truncate">{title}</span>
          </h2>
          <button
            className="inline-flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-lg text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"
            onClick={onClose}
            aria-label="Close"
          >
            <X className="h-[18px] w-[18px]" />
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))]">{children}</div>
      </div>
    </div>,
    document.body
  );
}
