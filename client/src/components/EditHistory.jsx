import { useEffect, useState } from 'react';
import { api, fmtDate } from '../api';
import Modal from './Modal';

const ACTION = {
  CREATE: { label: 'Created', style: 'bg-emerald-50 text-emerald-700' },
  UPDATE: { label: 'Edited', style: 'bg-indigo-50 text-indigo-700' },
  DELETE: { label: 'Deleted', style: 'bg-red-50 text-red-700' },
  RESTORE: { label: 'Restored', style: 'bg-amber-50 text-amber-700' },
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
        <ol className="space-y-3">
          {history.map((h) => {
            const a = ACTION[h.action] || { label: h.action, style: 'bg-slate-100 text-slate-700' };
            return (
              <li key={h._id} className="rounded-md border border-slate-200 p-3">
                <div className="flex flex-wrap items-center gap-2 text-sm">
                  <span className={`badge ${a.style}`}>{a.label}</span>
                  <b>{h.actorName || 'Unknown'}</b>
                  <span className="text-slate-500">{fmtDateTime(h.at)}</span>
                </div>
                {h.action === 'UPDATE' && h.changes?.length > 0 && (
                  <table className="mt-2 w-full text-xs">
                    <tbody className="divide-y divide-slate-100">
                      {h.changes.map((c) => (
                        <tr key={c.field} className="align-top">
                          <td className="w-1/4 py-1 pr-2 font-medium text-slate-600">{c.field}</td>
                          <td className="w-[37%] whitespace-pre-wrap break-words py-1 pr-2 text-red-700 line-through decoration-red-300">{show(c.from)}</td>
                          <td className="whitespace-pre-wrap break-words py-1 text-emerald-700">{show(c.to)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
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
      <button type="button" className="text-left text-indigo-600 hover:underline" onClick={() => setOpen(true)} title="Show edit history">
        {item.updatedBy.name}
      </button>
      <div>{fmtDate(item.editedAt || item.updatedAt)}</div>
      {open && <HistoryModal url={historyUrl} title="Edit history" onClose={() => setOpen(false)} />}
    </td>
  );
}
