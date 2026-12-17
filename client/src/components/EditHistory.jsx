import { useEffect, useState } from 'react';
import { api, fmtDate } from '../api';
import Modal from './Modal';
import { ArchiveRestore, History, Pencil, Plus, Trash2 } from 'lucide-react';
import { Avatar } from './RichTable';

const ACTION = {
  CREATE: { label: 'Created', style: 'bg-emerald-50 text-emerald-700', dot: 'bg-emerald-500', icon: Plus },
  UPDATE: { label: 'Edited', style: 'bg-sky-50 text-sky-700', dot: 'bg-sky-500', icon: Pencil },
  DELETE: { label: 'Deleted', style: 'bg-rose-50 text-rose-700', dot: 'bg-rose-500', icon: Trash2 },
  RESTORE: { label: 'Restored', style: 'bg-amber-50 text-amber-700', dot: 'bg-amber-500', icon: ArchiveRestore },
};

export const fmtDateTime = (v) =>
  v ? new Date(v).toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '';

/** Readable text for a value stored in an audit snapshot. */
function show(v) {
  if (v === null || v === undefined || v === '' || (Array.isArray(v) && v.length === 0)) return <span className="italic text-slate-400">(empty)</span>;
  if (Array.isArray(v)) return v.map((x) => (typeof x === 'object' ? JSON.stringify(x) : String(x))).join(', ');
  if (typeof v === 'object') return JSON.stringify(v);
  return String(v);
}

/** Popup with the whole history of one record, oldest first. `url` = the API history endpoint. */
export function HistoryModal({ url, title, onClose }) {
  const [history, setHistory] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    api
      .get(url)
      .then((r) => setHistory(r.history))
      .catch((e) => setError(e.message));
  }, [url]);

  return (
    <Modal title={title} onClose={onClose} wide>
      {error && <p className="text-sm text-red-600">{error}</p>}
      {!error && !history && <p className="text-sm text-slate-400">Loading…</p>}
      {history && history.length === 0 && <p className="text-sm text-slate-500">No history recorded for this record.</p>}
      {history && history.length > 0 && (
        <ol className="relative space-y-4 pl-8 before:absolute before:top-2 before:bottom-2 before:left-[15px] before:w-0.5 before:bg-slate-200 dark:before:bg-white/10">
          {history.map((h) => {
            const a = ACTION[h.action] || { label: h.action, style: 'bg-slate-100 text-slate-700', dot: 'bg-slate-400', icon: History };
            const Icon = a.icon;
            return (
              <li key={h._id} className="relative">
                <span className={`absolute top-3 -left-8 flex h-[30px] w-[30px] items-center justify-center rounded-full text-white ring-4 ring-surface ${a.dot}`}>
                  <Icon className="h-3.5 w-3.5" />
                </span>
                <div className="rounded-xl border border-slate-200/80 bg-surface p-3.5 dark:border-white/10 dark:bg-white/[0.03]">
                  <div className="flex flex-wrap items-center gap-2 text-sm">
                    <Avatar name={h.actorName || '?'} className="!h-7 !w-7 !rounded-lg text-[10px]" />
                    <b className="text-slate-900">{h.actorName || 'Unknown'}</b>
                    <span className={`badge ${a.style}`}>{a.label}</span>
                    <span className="ml-auto text-xs text-slate-500">{fmtDateTime(h.at)}</span>
                  </div>
                  {h.action === 'UPDATE' && h.changes?.length > 0 && (
                    <div className="mt-3 space-y-1.5">
                      {h.changes.map((c) => (
                        <div key={c.field} className="grid gap-1.5 text-xs sm:grid-cols-[8rem_1fr_1fr]">
                          <div className="pt-1 font-bold text-slate-600">{c.field}</div>
                          <div className="rounded-md bg-rose-50 px-2 py-1 whitespace-pre-wrap break-words text-rose-700 line-through decoration-rose-300 dark:bg-rose-500/10">{show(c.from)}</div>
                          <div className="rounded-md bg-emerald-50 px-2 py-1 whitespace-pre-wrap break-words text-emerald-700 dark:bg-emerald-500/10">{show(c.to)}</div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </li>
            );
          })}
        </ol>
      )}
    </Modal>
  );
}

/**
 * "Edited by" table cell: name of the last person who edited the record (and when).
 * Clicking the name opens the whole edit history.
 */
export function EditedByCell({ item, historyUrl }) {
  const [open, setOpen] = useState(false);
  if (!item.updatedBy) return <td className="td text-xs text-slate-400">—</td>;
  return (
    <td className="td text-xs text-slate-500">
      <button type="button" className="text-left text-brand-600 hover:underline" onClick={() => setOpen(true)} title="Show edit history">
        {item.updatedBy.name}
      </button>
      <div>{fmtDate(item.editedAt || item.updatedAt)}</div>
      {open && <HistoryModal url={historyUrl} title="Edit history" onClose={() => setOpen(false)} />}
    </td>
  );
}
