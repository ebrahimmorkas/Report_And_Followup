import { useCallback, useEffect, useState } from 'react';
import { api, download, fmtDate, qs } from '../api';
import { useAuth } from '../auth/AuthContext';
import { useHifzAccess, useJamaats, useJamiats } from '../hooks';
import { useLive } from '../live';
import Alert from '../components/Alert';
import Modal from '../components/Modal';
import BulkUpload from '../components/BulkUpload';
import { EditedByCell } from '../components/EditHistory';

const emptyFilters = { jamiat: '', jamaat: '', caseRaised: '', uploadedOnUmoor: '', q: '' };

const EXPORT_LAYOUTS = [
  { value: 'all', label: 'All Jamiats and Jamaats, separate sheets', hint: 'One sheet per Jamiat on the Hifz Us Sehhat list, every listed Jamaat (also those without a case).' },
  { value: 'filled-sheets', label: 'Only Jamaats with cases, separate sheets', hint: 'One sheet per Jamiat that has cases, listing only Jamaats that have a case.' },
  { value: 'filled-single', label: 'Only Jamaats with cases, single sheet', hint: 'All cases in one sheet with a Jamiat column, grouped Jamiat-wise.' },
];
const dash = <span className="text-slate-400">—</span>;
const YesNo = ({ value }) =>
  value ? <span className={`badge ${value === 'Yes' ? 'bg-green-100 text-green-700' : 'bg-slate-100 text-slate-600'}`}>{value}</span> : dash;

/** Yes / No radio buttons; nothing is required, so "Clear" unselects. */
function YesNoRadio({ name, value, onChange }) {
  return (
    <div className="flex flex-wrap items-center gap-5 text-sm">
      {['Yes', 'No'].map((opt) => (
        <label key={opt} className="flex cursor-pointer items-center gap-2">
          <input type="radio" name={name} value={opt} checked={value === opt} onChange={() => onChange(opt)} />
          {opt}
        </label>
      ))}
      {value && (
        <button type="button" className="text-xs text-slate-500 hover:underline" onClick={() => onChange('')}>
          Clear
        </button>
      )}
    </div>
  );
}

// ---------- Explanation ("What is Hifz Us Sehhat") ----------

function Intro({ isAdmin }) {
  const [text, setText] = useState('');
  const [editing, setEditing] = useState(false);
  const load = useCallback(() => api.get('/hifz/intro').then((d) => setText(d.text)).catch(() => {}), []);
  useEffect(() => {
    load();
  }, [load]);
  useLive(['hifz'], load);

  if (!text && !isAdmin) return null;
  return (
    <div className="card mb-4 p-4">
      <div className="mb-1 flex items-center justify-between gap-2">
        <h2 className="font-semibold text-indigo-700">What is Hifz Us Sehhat?</h2>
        {isAdmin && (
          <button className="text-sm text-indigo-600 hover:underline" onClick={() => setEditing(true)}>
            Edit text
          </button>
        )}
      </div>
      {text ? (
        <p className="whitespace-pre-wrap text-sm text-slate-700">{text}</p>
      ) : (
        <p className="text-sm text-slate-400">No explanation yet. Click “Edit text” to write the explanation JCs will see here.</p>
      )}
      {editing && <IntroEditor initial={text} onClose={() => setEditing(false)} onSaved={(t) => (setText(t), setEditing(false))} />}
    </div>
  );
}

function IntroEditor({ initial, onClose, onSaved }) {
  const [text, setText] = useState(initial);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const save = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const d = await api.put('/hifz/intro', { text });
      onSaved(d.text);
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };
  return (
    <Modal title="What is Hifz Us Sehhat? (shown to JCs)" onClose={onClose} wide>
      <form onSubmit={save} className="space-y-4">
        <Alert>{error}</Alert>
        <textarea className="input min-h-60" value={text} onChange={(e) => setText(e.target.value)} maxLength={10000} autoFocus />
        <p className="text-xs text-slate-500">Line breaks are kept as typed.</p>
        <div className="flex justify-end gap-2 border-t border-slate-200 pt-4">
          <button type="button" className="btn-secondary" onClick={onClose}>Cancel</button>
          <button className="btn-primary" disabled={busy}>{busy ? 'Saving…' : 'Save'}</button>
        </div>
      </form>
    </Modal>
  );
}

// ---------- Add / edit case ----------

function CaseForm({ initial, jamiats, onSaved, onCancel }) {
  const usable = jamiats.map((j) => ({ ...j, jamaats: j.jamaats.filter((m) => m.isActive && !m.removed) })).filter((j) => j.isActive && j.jamaats.length);
  const [form, setForm] = useState({
    jamiat: initial?.jamiat?._id || (usable.length === 1 ? usable[0]._id : ''),
    jamaat: initial?.jamaat?._id || '',
    caseRaised: initial?.caseRaised || '',
    caseNumber: initial?.caseNumber || '',
    uploadedOnUmoor: initial?.uploadedOnUmoor || '',
    description: initial?.description || '',
  });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value, ...(k === 'jamiat' ? { jamaat: '' } : {}) }));
  const setValue = (k) => (v) => setForm((f) => ({ ...f, [k]: v }));
  const jamaats = usable.find((j) => j._id === form.jamiat)?.jamaats || [];
  const raised = form.caseRaised === 'Yes';

  const submit = async (e) => {
    e.preventDefault();
    if (!form.jamaat) return setError('Select a Jamaat');
    setBusy(true);
    setError('');
    const body = { ...form, ...(raised ? {} : { caseNumber: '', uploadedOnUmoor: '' }) };
    try {
      if (initial) await api.put(`/hifz/cases/${initial._id}`, body);
      else await api.post('/hifz/cases', body);
      onSaved();
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} className="space-y-4">
      <Alert>{error}</Alert>
      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label className="label">Jamiat *</label>
          <select className="input" value={form.jamiat} onChange={set('jamiat')} disabled={usable.length === 1}>
            <option value="">Select Jamiat</option>
            {usable.map((j) => (
              <option key={j._id} value={j._id}>{j.name}</option>
            ))}
          </select>
        </div>
        <div>
          <label className="label">Jamaat *</label>
          <select className="input" value={form.jamaat} onChange={set('jamaat')} disabled={!form.jamiat}>
            <option value="">Select Jamaat</option>
            {jamaats.map((m) => (
              <option key={m._id} value={m._id}>{m.name}</option>
            ))}
          </select>
        </div>
      </div>

      <div>
        <label className="label">1. Case raised</label>
        <YesNoRadio name="caseRaised" value={form.caseRaised} onChange={setValue('caseRaised')} />
      </div>

      {raised && (
        <div className="grid gap-4 rounded-md border-l-2 border-indigo-200 pl-3 sm:grid-cols-2">
          <div>
            <label className="label">2. Case number</label>
            <input className="input" value={form.caseNumber} onChange={set('caseNumber')} maxLength={100} />
          </div>
          <div>
            <label className="label">3. Case uploaded on Umoor Iqtesadiyah</label>
            <YesNoRadio name="uploadedOnUmoor" value={form.uploadedOnUmoor} onChange={setValue('uploadedOnUmoor')} />
          </div>
        </div>
      )}

      <div>
        <label className="label">{raised ? '4.' : '2.'} Description</label>
        <textarea className="input min-h-28" value={form.description} onChange={set('description')} maxLength={5000} />
      </div>

      <div className="flex justify-end gap-2 border-t border-slate-200 pt-4">
        <button type="button" className="btn-secondary" onClick={onCancel}>Cancel</button>
        <button className="btn-primary" disabled={busy}>{busy ? 'Saving…' : initial ? 'Update case' : 'Add case'}</button>
      </div>
    </form>
  );
}

// ---------- Cases table ----------

function Cases({ isAdmin, jamiats }) {
  const [filters, setFilters] = useState(emptyFilters);
  const [page, setPage] = useState(1);
  const [data, setData] = useState({ items: [], total: 0, pages: 1 });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [editing, setEditing] = useState(null); // null | 'new' | case
  const [showDeleted, setShowDeleted] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [exportLayout, setExportLayout] = useState('all');
  // Case number search: typed text, applied to the filters after a short pause.
  const [search, setSearch] = useState('');
  useEffect(() => {
    const t = setTimeout(() => {
      setFilters((f) => (f.q === search.trim() ? f : { ...f, q: search.trim() }));
      setPage(1);
    }, 350);
    return () => clearTimeout(t);
  }, [search]);

  // Filters list only Hifz Us Sehhat Jamiats / Jamaats. For the Super Admin, ones removed from the list
  // that still have cases are shown separately, marked "removed".
  const jamaatOptions = jamiats.find((j) => j._id === filters.jamiat)?.jamaats || [];
  const options = (items) => {
    const opt = (x) => <option key={x._id} value={x._id}>{x.name}{x.removed ? ' (removed)' : ''}</option>;
    const removed = items.filter((x) => x.removed);
    return (
      <>
        {items.filter((x) => !x.removed).map(opt)}
        {removed.length > 0 && <optgroup label="Removed from Hifz Us Sehhat list">{removed.map(opt)}</optgroup>}
      </>
    );
  };

  const load = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true);
      setError('');
      try {
        setData(await api.get(`/hifz/cases${qs({ ...filters, page, limit: 20, deleted: showDeleted ? 'true' : '' })}`));
      } catch (err) {
        setError(err.message);
      } finally {
        setLoading(false);
      }
    },
    [filters, page, showDeleted]
  );
  useEffect(() => {
    load();
  }, [load]);
  useLive(['hifz', 'masters', 'me'], () => load(true));

  const setFilter = (key) => (e) => {
    setPage(1);
    setFilters((f) => ({ ...f, [key]: e.target.value, ...(key === 'jamiat' ? { jamaat: '' } : {}) }));
  };

  const onDelete = async (c) => {
    if (!window.confirm(`Delete this case for ${c.jamaat?.name}? The Super Admin can restore it.`)) return;
    try {
      await api.del(`/hifz/cases/${c._id}`);
      load();
    } catch (err) {
      setError(err.message);
    }
  };
  const onRestore = async (c) => {
    try {
      await api.post(`/hifz/cases/${c._id}/restore`);
      load();
    } catch (err) {
      setError(err.message);
    }
  };
  const onExport = async () => {
    setExporting(true);
    setExportOpen(false);
    try {
      await download(`/hifz/cases/export${qs({ ...filters, layout: exportLayout })}`, 'Hifz_Us_Sehhat.xlsx');
    } catch (err) {
      setError(err.message);
    } finally {
      setExporting(false);
    }
  };

  const hasActions = !isAdmin || showDeleted;
  const colCount = 8 + (showDeleted ? 1 : 0) + (hasActions ? 1 : 0);

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center justify-end gap-2">
        {isAdmin && (
          <label className="flex items-center gap-2 rounded-md border border-slate-300 bg-white px-3 py-2 text-sm">
            <input
              type="checkbox"
              checked={showDeleted}
              onChange={(e) => {
                setShowDeleted(e.target.checked);
                setPage(1);
              }}
            />
            Show deleted cases
          </label>
        )}
        {isAdmin && !showDeleted && (
          <button className="btn-secondary" onClick={() => setExportOpen(true)} disabled={exporting}>
            {exporting ? 'Exporting…' : 'Export to Excel'}
          </button>
        )}
        {!isAdmin && (
          <button className="btn-primary" onClick={() => setEditing('new')}>
            + Add case
          </button>
        )}
      </div>

      <div className="card mb-4 grid gap-3 p-4 sm:grid-cols-2 lg:grid-cols-6">
        <input
          type="search"
          className="input"
          placeholder="Search case number…"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <select className="input" value={filters.jamiat} onChange={setFilter('jamiat')}>
          <option value="">All Jamiats</option>
          {options(jamiats)}
        </select>
        <select className="input" value={filters.jamaat} onChange={setFilter('jamaat')} disabled={!filters.jamiat}>
          <option value="">All Jamaats</option>
          {options(jamaatOptions)}
        </select>
        <select className="input" value={filters.caseRaised} onChange={setFilter('caseRaised')}>
          <option value="">Case raised: any</option>
          <option value="Yes">Case raised: Yes</option>
          <option value="No">Case raised: No</option>
          <option value="blank">Case raised: not answered</option>
        </select>
        <select className="input" value={filters.uploadedOnUmoor} onChange={setFilter('uploadedOnUmoor')}>
          <option value="">Uploaded on Umoor Iqtesadiyah: any</option>
          <option value="Yes">Uploaded: Yes</option>
          <option value="No">Uploaded: No</option>
          <option value="blank">Uploaded: not answered</option>
        </select>
        <button
          className="btn-secondary"
          onClick={() => {
            setFilters(emptyFilters);
            setSearch('');
            setPage(1);
          }}
        >
          Reset
        </button>
      </div>

      <Alert>{error}</Alert>

      <div className="card overflow-x-auto">
        <table className="min-w-full divide-y divide-slate-200">
          <thead className="bg-slate-50">
            <tr>
              <th className="th">Jamiat</th>
              <th className="th">Jamaat</th>
              <th className="th">Case raised</th>
              <th className="th">Case number</th>
              <th className="th">Uploaded on Umoor Iqtesadiyah</th>
              <th className="th">Description</th>
              <th className="th">Created by</th>
              <th className="th">Edited by</th>
              {showDeleted && <th className="th">Deleted by</th>}
              {hasActions && <th className="th text-right">Actions</th>}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {loading && (
              <tr><td className="td py-8 text-center text-slate-400" colSpan={colCount}>Loading…</td></tr>
            )}
            {!loading && data.items.length === 0 && (
              <tr><td className="td py-8 text-center text-slate-400" colSpan={colCount}>No cases found</td></tr>
            )}
            {!loading &&
              data.items.map((c) => (
                <tr key={c._id} className="hover:bg-slate-50">
                  <td className="td">{c.jamiat?.name}</td>
                  <td className="td font-medium">{c.jamaat?.name}</td>
                  <td className="td"><YesNo value={c.caseRaised} /></td>
                  <td className="td">{c.caseNumber || dash}</td>
                  <td className="td"><YesNo value={c.uploadedOnUmoor} /></td>
                  <td className="td max-w-xs whitespace-pre-wrap break-words">{c.description || dash}</td>
                  <td className="td text-xs text-slate-500">
                    {c.createdBy?.name}
                    <div>{fmtDate(c.createdAt)}</div>
                  </td>
                  <EditedByCell item={c} historyUrl={`/hifz/cases/${c._id}/history`} />
                  {showDeleted && (
                    <td className="td text-xs text-slate-500">
                      <span className="text-red-600">{c.deletedBy?.name}</span>
                      <div>{fmtDate(c.deletedAt)}</div>
                    </td>
                  )}
                  {isAdmin && showDeleted && (
                    <td className="td whitespace-nowrap text-right">
                      <button className="text-indigo-600 hover:underline" onClick={() => onRestore(c)}>Restore</button>
                    </td>
                  )}
                  {!isAdmin && (
                    <td className="td whitespace-nowrap text-right">
                      <button className="mr-3 text-indigo-600 hover:underline" onClick={() => setEditing(c)}>Edit</button>
                      <button className="text-red-600 hover:underline" onClick={() => onDelete(c)}>Delete</button>
                    </td>
                  )}
                </tr>
              ))}
          </tbody>
        </table>
      </div>

      <div className="mt-3 flex items-center justify-between text-sm text-slate-600">
        <span>{data.total} case{data.total === 1 ? '' : 's'}</span>
        <div className="flex items-center gap-2">
          <button className="btn-secondary" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>Prev</button>
          <span>Page {data.page || page} of {data.pages}</span>
          <button className="btn-secondary" disabled={page >= data.pages} onClick={() => setPage((p) => p + 1)}>Next</button>
        </div>
      </div>

      {exportOpen && (
        <Modal title="Export to Excel" onClose={() => setExportOpen(false)}>
          <div className="space-y-3 text-sm">
            <p className="text-slate-600">How should the data be arranged? The current filters and search apply.</p>
            {EXPORT_LAYOUTS.map((o) => (
              <label key={o.value} className="flex items-start gap-2">
                <input type="radio" className="mt-1" name="hifz-export-layout" checked={exportLayout === o.value} onChange={() => setExportLayout(o.value)} />
                <span>
                  <b>{o.label}</b>
                  <span className="block text-xs text-slate-500">{o.hint}</span>
                </span>
              </label>
            ))}
            <div className="flex justify-end gap-2 border-t border-slate-200 pt-3">
              <button type="button" className="btn-secondary" onClick={() => setExportOpen(false)}>Cancel</button>
              <button type="button" className="btn-primary" onClick={onExport}>Download</button>
            </div>
          </div>
        </Modal>
      )}
      {editing && (
        <Modal title={editing === 'new' ? 'Add case' : 'Edit case'} onClose={() => setEditing(null)} wide>
          <CaseForm
            initial={editing === 'new' ? null : editing}
            jamiats={jamiats}
            onCancel={() => setEditing(null)}
            onSaved={() => {
              setEditing(null);
              load();
            }}
          />
        </Modal>
      )}
    </div>
  );
}

// ---------- Access list (Super Admin) ----------

/** Tick the Jamaats of one Jamiat that get Hifz Us Sehhat (without Excel). */
function ManageJamaats({ list, initialJamiat, onClose, onSaved }) {
  const allJamiats = useJamiats();
  const [jamiat, setJamiat] = useState(initialJamiat || '');
  const jamaats = useJamaats(jamiat);
  const [picked, setPicked] = useState(new Set());
  const [search, setSearch] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  // Start from the Jamaats already on the list for the chosen Jamiat.
  useEffect(() => {
    setPicked(new Set((list.find((j) => j._id === jamiat)?.jamaats || []).map((m) => m._id)));
  }, [jamiat, list]);

  const toggle = (id) =>
    setPicked((s) => {
      const next = new Set(s);
      next.has(id) ? next.delete(id) : next.add(id);
      return next;
    });
  const shown = jamaats.filter((m) => m.name.toLowerCase().includes(search.toLowerCase()));

  const save = async () => {
    if (!jamiat) return setError('Select a Jamiat');
    setBusy(true);
    setError('');
    try {
      await api.put(`/hifz/list/${jamiat}`, { jamaats: [...picked] });
      onSaved();
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };

  return (
    <Modal title="Give access to Jamaats" onClose={onClose} wide>
      <div className="space-y-4">
        <Alert>{error}</Alert>
        <div>
          <label className="label">Jamiat *</label>
          <select className="input" value={jamiat} onChange={(e) => setJamiat(e.target.value)}>
            <option value="">Select Jamiat</option>
            {allJamiats.map((j) => (
              <option key={j._id} value={j._id}>{j.name}</option>
            ))}
          </select>
        </div>
        {jamiat && (
          <div>
            <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
              <label className="label mb-0">
                Jamaats with access <span className="font-normal text-slate-500">({picked.size} of {jamaats.length})</span>
              </label>
              <div className="flex items-center gap-3 text-sm">
                <button type="button" className="text-indigo-600 hover:underline" onClick={() => setPicked(new Set(jamaats.map((m) => m._id)))}>
                  All
                </button>
                <button type="button" className="text-indigo-600 hover:underline" onClick={() => setPicked(new Set())}>
                  None
                </button>
                <input className="input max-w-40 py-1" placeholder="Search…" value={search} onChange={(e) => setSearch(e.target.value)} />
              </div>
            </div>
            <div className="grid max-h-72 gap-1 overflow-y-auto rounded-md border border-slate-200 p-2 sm:grid-cols-2">
              {shown.map((m) => (
                <label key={m._id} className="flex items-center gap-2 rounded px-2 py-1 text-sm hover:bg-slate-50">
                  <input type="checkbox" checked={picked.has(m._id)} onChange={() => toggle(m._id)} />
                  {m.name}
                  {!m.isActive && <span className="badge bg-slate-100 text-slate-500">inactive</span>}
                </label>
              ))}
              {shown.length === 0 && <div className="p-4 text-sm text-slate-400">No Jamaats</div>}
            </div>
            <p className="mt-1 text-xs text-slate-500">Unticked Jamaats lose access; their cases are kept.</p>
          </div>
        )}
        <div className="flex justify-end gap-2 border-t border-slate-200 pt-4">
          <button type="button" className="btn-secondary" onClick={onClose}>Cancel</button>
          <button type="button" className="btn-primary" onClick={save} disabled={busy || !jamiat}>{busy ? 'Saving…' : 'Save'}</button>
        </div>
      </div>
    </Modal>
  );
}

function AccessList() {
  const [list, setList] = useState({ jamiats: [], total: 0 });
  const [error, setError] = useState('');
  const [modal, setModal] = useState(null); // 'upload' | { manage: jamiatId }
  const [search, setSearch] = useState('');

  const load = useCallback(() => api.get('/hifz/list').then(setList).catch((e) => setError(e.message)), []);
  useEffect(() => {
    load();
  }, [load]);
  useLive(['hifz', 'masters'], load);

  const q = search.toLowerCase();
  const shown = list.jamiats.filter((j) => j.name.toLowerCase().includes(q) || j.jamaats.some((m) => m.name.toLowerCase().includes(q)));

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-slate-600">
          {list.total} Jamaat{list.total === 1 ? '' : 's'} in {list.jamiats.length} Jamiat{list.jamiats.length === 1 ? '' : 's'}. JCs
          holding these Jamiats (full access) see the Hifz Us Sehhat tab for these Jamaats; others can be given access in Users.
        </p>
        <div className="flex flex-wrap gap-2">
          <input className="input w-48" placeholder="Search…" value={search} onChange={(e) => setSearch(e.target.value)} />
          <button
            className="btn-secondary whitespace-nowrap"
            title="Excel with the current list"
            onClick={() => download('/hifz/list/bulk/template', 'Hifz_Us_Sehhat_list_format.xlsx').catch((e) => setError(e.message))}
          >
            Download format
          </button>
          <button className="btn-secondary whitespace-nowrap" onClick={() => setModal('upload')}>Upload Excel</button>
          <button className="btn-primary whitespace-nowrap" onClick={() => setModal({ manage: '' })}>+ Give access</button>
        </div>
      </div>
      <Alert>{error}</Alert>

      <div className="card overflow-x-auto">
        <table className="min-w-full divide-y divide-slate-200">
          <thead className="bg-slate-50">
            <tr>
              <th className="th">Jamiat</th>
              <th className="th">Jamaats with access</th>
              <th className="th text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {shown.map((j) => (
              <tr key={j._id} className="align-top hover:bg-slate-50">
                <td className="td whitespace-nowrap font-medium">
                  {j.name}
                  <div className="text-xs font-normal text-slate-500">{j.jamaats.length} Jamaat{j.jamaats.length === 1 ? '' : 's'}</div>
                </td>
                <td className="td">{j.jamaats.map((m) => m.name).join(', ')}</td>
                <td className="td whitespace-nowrap text-right">
                  <button className="text-indigo-600 hover:underline" onClick={() => setModal({ manage: j._id })}>Edit</button>
                </td>
              </tr>
            ))}
            {shown.length === 0 && (
              <tr><td className="td py-8 text-center text-slate-400" colSpan={3}>No Jamaats have access yet. Upload the Excel or click “Give access”.</td></tr>
            )}
          </tbody>
        </table>
      </div>

      {modal === 'upload' && (
        <Modal title="Upload Hifz Us Sehhat list (Excel)" onClose={() => setModal(null)} wide>
          <BulkUpload
            endpoint="/hifz/list"
            templateName="Hifz_Us_Sehhat_list_format.xlsx"
            columnsHint="Jamiat | Jamaat"
            addedLabel="On the list"
            notes={[
              'The file REPLACES the whole list: Jamaats not in the file lose access (their cases are kept).',
              'Jamiat and Jamaat names must already be on the website; other rows are not added and are listed at the end.',
              'The downloaded format starts with the current list, so you can edit it and upload it again.',
            ]}
            failedColumns={[
              { key: 'jamiat', label: 'Jamiat' },
              { key: 'jamaat', label: 'Jamaat' },
            ]}
            onDone={load}
          />
        </Modal>
      )}
      {modal?.manage !== undefined && (
        <ManageJamaats
          list={list.jamiats}
          initialJamiat={modal.manage}
          onClose={() => setModal(null)}
          onSaved={() => {
            setModal(null);
            load();
          }}
        />
      )}
    </div>
  );
}

// ---------- Page ----------

export default function HifzUsSehhat() {
  const { isAdmin } = useAuth();
  const access = useHifzAccess();
  const [tab, setTab] = useState('cases');

  if (!access.loaded) return <div className="p-10 text-center text-slate-500">Loading…</div>;

  if (!access.hasAccess) {
    return (
      <div className="card mx-auto mt-10 max-w-lg p-8 text-center">
        <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-amber-100 text-2xl font-bold text-amber-600">!</div>
        <h1 className="text-lg font-semibold">No access</h1>
        <p className="mt-2 text-sm text-slate-600">Hifz Us Sehhat is not open for your Jamiats. Please contact the Super Admin.</p>
      </div>
    );
  }

  return (
    <div>
      <div className="mb-4">
        <h1 className="text-xl font-semibold">Hifz Us Sehhat</h1>
      </div>
      <Intro isAdmin={isAdmin} />

      {isAdmin && (
        <div className="mb-4 flex gap-1 border-b border-slate-200">
          {[
            ['cases', 'Cases'],
            ['access', 'Jamaats with access'],
          ].map(([key, label]) => (
            <button
              key={key}
              className={`-mb-px border-b-2 px-4 py-2 text-sm font-medium ${
                tab === key ? 'border-indigo-600 text-indigo-700' : 'border-transparent text-slate-500 hover:text-slate-700'
              }`}
              onClick={() => setTab(key)}
            >
              {label}
            </button>
          ))}
        </div>
      )}

      {isAdmin && tab === 'access' ? <AccessList /> : <Cases isAdmin={isAdmin} jamiats={access.jamiats} />}
    </div>
  );
}
