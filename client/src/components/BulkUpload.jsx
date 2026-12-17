import { useState } from 'react';
import { CheckCircle2, FileDown, FileSpreadsheet, Rows3, UploadCloud, XCircle } from 'lucide-react';
import { StatTiles } from './RichTable';
import { api, download } from '../api';
import Alert from './Alert';

/** Saves a base64 .xlsx returned by the server. */
function saveBase64(base64, filename) {
  const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
  const blob = new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(link.href);
}

/**
 * Excel bulk upload: pick a file, upload, then see what was added and which rows failed (with reasons).
 * @param {{ endpoint: string, templateName: string, columnsHint: string, failedColumns: {key:string,label:string}[], onDone: ()=>void }} props
 */
export default function BulkUpload({ endpoint, templateName, columnsHint, notes, failedColumns, onDone, addedLabel = 'Added' }) {
  const [file, setFile] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState(null);

  const onUpload = async (e) => {
    e.preventDefault();
    if (!file) return setError('Choose an Excel file');
    setError('');
    setBusy(true);
    try {
      const data = await api.upload(`${endpoint}/bulk`, file);
      setResult(data);
      if (data.created.length) onDone();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const onTemplate = async () => {
    try {
      await download(`${endpoint}/bulk/template`, templateName);
    } catch (err) {
      setError(err.message);
    }
  };

  if (result) {
    return (
      <div className="space-y-4">
        <StatTiles
          tiles={[
            { icon: Rows3, label: 'Rows in file', value: result.total, tone: 'sky' },
            { icon: CheckCircle2, label: addedLabel, value: result.created.length, tone: 'teal' },
            { icon: XCircle, label: 'Failed', value: result.failed.length, tone: result.failed.length ? 'rose' : 'violet' },
          ]}
        />

        {result.message && <div className="rounded-xl bg-slate-50 p-3.5 text-sm text-slate-700 dark:bg-white/[0.04]">{result.message}</div>}

        {result.failed.length > 0 && (
          <div>
            <div className="mb-2 flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-sm font-bold text-rose-700">
                <XCircle className="h-4 w-4" /> Failed rows (not saved)
              </div>
              <button
                type="button"
                className="btn-secondary"
                onClick={() => saveBase64(result.failedFile, `Failed_rows_${templateName}`)}
              >
                <FileDown /> Download failed rows
              </button>
            </div>
            <ul className="max-h-80 space-y-2 overflow-y-auto pr-1">
              {result.failed.map((f) => (
                <li key={f.row} className="flex items-start gap-3 rounded-xl border border-rose-200/70 bg-rose-50/50 p-3 dark:border-rose-400/20 dark:bg-rose-400/5">
                  <span className="flex h-9 w-9 shrink-0 flex-col items-center justify-center rounded-lg bg-rose-100 text-rose-700 dark:bg-rose-500/15">
                    <span className="text-[8px] leading-none font-bold uppercase">Row</span>
                    <span className="text-xs leading-tight font-extrabold">{f.row}</span>
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap gap-x-3 gap-y-0.5 text-xs">
                      {failedColumns.map((c) => (
                        <span key={c.key} className="text-slate-500">
                          {c.label}: <b className="font-semibold text-slate-800">{f[c.key] || '—'}</b>
                        </span>
                      ))}
                    </div>
                    <div className="mt-1 text-sm font-medium text-rose-700">{f.reason}</div>
                  </div>
                </li>
              ))}
            </ul>
            <p className="mt-2 text-xs text-slate-500">
              Fix these rows in the downloaded file (the Error column is ignored) and upload it again.
            </p>
          </div>
        )}

        <div className="flex justify-end gap-2 border-t border-slate-200 pt-4">
          <button
            type="button"
            className="btn-secondary"
            onClick={() => {
              setResult(null);
              setFile(null);
            }}
          >
            Upload another file
          </button>
        </div>
      </div>
    );
  }

  return (
    <form onSubmit={onUpload} className="space-y-4">
      <Alert>{error}</Alert>
      <div className="rounded-xl bg-slate-50 p-4 text-sm text-slate-600 dark:bg-white/[0.04]">
        <div className="text-[11px] font-bold tracking-wider text-slate-500 uppercase">Columns</div>
        <div className="mt-1 font-medium text-slate-800">{columnsHint}</div>
        {notes && <ul className="mt-2 list-disc space-y-0.5 pl-5 text-xs">{notes.map((n) => <li key={n}>{n}</li>)}</ul>}
        <button type="button" className="link-action mt-2 -ml-2" onClick={onTemplate}>
          <FileDown className="h-4 w-4" /> Download Excel format
        </button>
      </div>
      <label
        className={`flex cursor-pointer flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed p-8 text-center transition ${
          file ? 'border-emerald-300 bg-emerald-50/50 dark:border-emerald-400/30 dark:bg-emerald-400/5' : 'border-slate-300 hover:border-accent-400 hover:bg-accent-50/40 dark:border-white/15'
        }`}
      >
        <span className={`flex h-12 w-12 items-center justify-center rounded-2xl ${file ? 'bg-emerald-100 text-emerald-600 dark:bg-emerald-500/15' : 'bg-grad text-on-grad shadow-glow'}`}>
          {file ? <FileSpreadsheet className="h-6 w-6" /> : <UploadCloud className="h-6 w-6" />}
        </span>
        {file ? (
          <>
            <span className="text-sm font-bold text-slate-900">{file.name}</span>
            <span className="text-xs text-slate-500">{(file.size / 1024).toFixed(0)} KB · click to choose another file</span>
          </>
        ) : (
          <>
            <span className="text-sm font-bold text-slate-900">Choose an Excel file</span>
            <span className="text-xs text-slate-500">.xlsx, filled in the downloaded format</span>
          </>
        )}
        <input
          type="file"
          accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
          className="sr-only"
          onChange={(e) => setFile(e.target.files?.[0] || null)}
        />
      </label>
      <div className="flex justify-end gap-2 border-t border-slate-200 pt-4">
        <button className="btn-primary" disabled={busy || !file}><UploadCloud /> {busy ? 'Uploading…' : 'Upload'}</button>
      </div>
    </form>
  );
}
