import { useEffect, useRef } from 'react';

// Open modals, innermost last: Escape closes only the top one (a popup can open over a form).
const stack = [];

export default function Modal({ title, onClose, children, wide }) {
  const id = useRef({});
  useEffect(() => {
    const me = id.current;
    stack.push(me);
    return () => stack.splice(stack.indexOf(me), 1);
  }, []);
  useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && stack[stack.length - 1] === id.current && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/40 p-4">
      <div className={`card my-8 w-full ${wide ? 'max-w-2xl' : 'max-w-md'}`}>
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3">
          <h2 className="text-base font-semibold">{title}</h2>
          <button className="text-xl leading-none text-slate-400 hover:text-slate-600" onClick={onClose} aria-label="Close">
            ×
          </button>
        </div>
        <div className="p-5">{children}</div>
      </div>
    </div>
  );
}
