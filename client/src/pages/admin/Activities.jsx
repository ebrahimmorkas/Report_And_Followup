import { useEffect, useState } from 'react';
import { api, download } from '../../api';
import Alert from '../../components/Alert';
import Modal from '../../components/Modal';
import BulkUpload from '../../components/BulkUpload';
import { CATEGORIES, CATEGORY_STYLE } from '../../categories';
import { useLive } from '../../live';

let nextKey = 1;
const newSub = (s = {}) => ({ key: nextKey++, _id: s._id, name: s.name || '', answers: [...(s.answers || [])], draft: '' });

/** Optional sub activities, each with its own answers. "Other" is always added for the JC automatically. */
function SubActivityEditor({ list, onChange }) {
  const update = (key, patch) => onChange(list.map((s) => (s.key === key ? { ...s, ...patch } : s)));
  const addAnswer = (s) => {
    const a = s.draft.trim().replace(/\s+/g, ' ');
    if (!a) return;
    const dup = a.toLowerCase() === 'other' || s.answers.some((x) => x.toLowerCase() === a.toLowerCase());
    update(s.key, { answers: dup ? s.answers : [...s.answers, a], draft: '' });
  };

  return (
    <div>
      <div className="mb-2 flex items-center justify-between">
        <div>
          <div className="text-sm font-medium text-slate-700">Sub activities (optional)</div>
          <div className="text-xs text-slate-500">JCs tick one or more answers. “Other” is always offered and lets them write a description and issues.</div>
        </div>
        <button type="button" className="btn-secondary whitespace-nowrap" onClick={() => onChange([...list, newSub()])}>
          + Add sub activity
        </button>
      </div>
      {list.length === 0 && <div className="rounded-md border border-dashed border-slate-300 p-3 text-center text-xs text-slate-400">None added</div>}
      <div className="space-y-3">
        {list.map((s) => (
          <div key={s.key} className="rounded-md border border-slate-200 p-3">
            <div className="flex gap-2">
              <input
                className="input"
                placeholder="Sub activity name, e.g. Eye test"
                maxLength={100}
                value={s.name}
                onChange={(e) => update(s.key, { name: e.target.value })}
                required
              />
              <button
                type="button"
                className="btn-secondary text-red-600"
                aria-label="Remove sub activity"
                title="Remove (entries that already used it keep their answers)"
                onClick={() => onChange(list.filter((x) => x.key !== s.key))}
              >
                ✕
              </button>
            </div>
            <div className="mt-2 flex flex-wrap items-center gap-1">
              {s.answers.map((a) => (
                <span key={a} className="badge flex items-center gap-1 bg-indigo-50 text-indigo-700">
                  {a}
                  <button
                    type="button"
                    className="text-indigo-400 hover:text-red-600"
                    aria-label={`Remove ${a}`}
                    onClick={() => update(s.key, { answers: s.answers.filter((x) => x !== a) })}
                  >
                    ✕
                  </button>
                </span>
              ))}
              <span className="badge bg-slate-100 text-slate-500" title="Always offered">Other</span>
            </div>
            <div className="mt-2 flex gap-2">
              <input
                className="input"
                placeholder="Type an answer and press Enter"
                maxLength={100}
                value={s.draft}
                onChange={(e) => update(s.key, { draft: e.target.value })}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    addAnswer(s);
                  }
                }}
              />
              <button type="button" className="btn-secondary whitespace-nowrap" onClick={() => addAnswer(s)}>
                Add answer
              </button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function ActivityForm({ initial, onSaved, onCancel }) {
  const [form, setForm] = useState({
    name: initial?.name || '',
    category: initial?.category || '',
    showInReport: initial?.showInReport ?? false,
    showInFollowUp: initial?.showInFollowUp ?? false,
    isActive: initial?.isActive ?? true,
  });
  const [subs, setSubs] = useState(() => (initial?.subActivities || []).map(newSub));
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value }));

  const onSubmit = async (e) => {
    e.preventDefault();
    setError('');
    if (!form.category) return setError('Select a category');
    if (!form.showInReport && !form.showInFollowUp) return setError('Select Report, Follow-up, or both');
    // An answer typed but not yet added is included too.
    const subActivities = subs.map((s) => {
      const draft = s.draft.trim();
      const extra = draft && draft.toLowerCase() !== 'other' && !s.answers.some((x) => x.toLowerCase() === draft.toLowerCase());
      return { _id: s._id, name: s.name, answers: extra ? [...s.answers, draft] : s.answers };
    });
    setBusy(true);
    try {
      const body = { ...form, subActivities };
      const d = initial ? await api.put(`/activities/${initial._id}`, body) : await api.post('/activities', body);
      onSaved(d.activity);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={onSubmit} className="space-y-4">
      <Alert>{error}</Alert>
      <div>
        <label className="label">Activity name *</label>
        <input className="input" value={form.name} onChange={set('name')} required />
      </div>
      <div>
        <label className="label">Category *</label>
        <select className="input" value={form.category} onChange={set('category')} required>
          <option value="">Select category</option>
          {CATEGORIES.map((c) => (
            <option key={c} value={c}>{c}</option>
          ))}
        </select>
      </div>
      <div>
        <div className="label">Show in *</div>
        <div className="flex gap-6 text-sm">
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={form.showInReport} onChange={set('showInReport')} /> Report
          </label>
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={form.showInFollowUp} onChange={set('showInFollowUp')} /> Follow-up
          </label>
        </div>
      </div>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={form.isActive} onChange={set('isActive')} /> Active
      </label>
      <SubActivityEditor list={subs} onChange={setSubs} />
      <div className="flex justify-end gap-2 border-t border-slate-200 pt-4">
        <button type="button" className="btn-secondary" onClick={onCancel}>Cancel</button>
        <button className="btn-primary" disabled={busy}>{busy ? 'Saving…' : initial ? 'Update' : 'Create'}</button>
      </div>
    </form>
  );
}

const Tick = ({ on }) => (on ? <span className="font-bold text-green-600">✓</span> : <span className="text-slate-300">—</span>);

export default function Activities() {
  const [activities, setActivities] = useState([]);
  const [error, setError] = useState('');
  const [editing, setEditing] = useState(null);
  const [category, setCategory] = useState('');
  const order = (a) => (CATEGORIES.includes(a.category) ? CATEGORIES.indexOf(a.category) : 99);
  const shown = activities
    .filter((a) => !category || a.category === category)
    .sort((a, b) => order(a) - order(b) || a.name.localeCompare(b.name));

  const load = () =>
    api
      .get('/activities')
      .then((d) => setActivities(d.activities))
      .catch((e) => setError(e.message));

  useEffect(() => {
    load();
  }, []);

  useLive(['activities'], () => load());

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold">Activities</h1>
          <p className="text-sm text-slate-500">Each activity has a category (Tibb, Riyadah, Nazafat, Project) and appears in Report, Follow-up, or both</p>
        </div>
        <div className="flex gap-2">
          <select className="input w-44" value={category} onChange={(e) => setCategory(e.target.value)}>
            <option value="">All categories</option>
            {CATEGORIES.map((c) => (
              <option key={c} value={c}>{c}</option>
            ))}
          </select>
          <button
            className="btn-secondary whitespace-nowrap"
            title="Blank Excel format with an example sheet"
            onClick={() => download('/activities/bulk/template', 'Activities_upload_format.xlsx').catch((e) => setError(e.message))}
          >
            Download format
          </button>
          <button className="btn-secondary whitespace-nowrap" onClick={() => setEditing('bulk')}>Bulk upload</button>
          <button className="btn-primary whitespace-nowrap" onClick={() => setEditing('new')}>+ Add Activity</button>
        </div>
      </div>
      <Alert>{error}</Alert>
      <div className="card overflow-x-auto">
        <table className="min-w-full divide-y divide-slate-200">
          <thead className="bg-slate-50">
            <tr>
              <th className="th">Activity</th>
              <th className="th">Category</th>
              <th className="th text-center">Report</th>
              <th className="th text-center">Follow-up</th>
              <th className="th">Sub activities</th>
              <th className="th">Status</th>
              <th className="th text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {shown.map((a) => (
              <tr key={a._id} className="hover:bg-slate-50">
                <td className="td font-medium">{a.name}</td>
                <td className="td">
                  {a.category ? (
                    <span className={`badge ${CATEGORY_STYLE[a.category]}`}>{a.category}</span>
                  ) : (
                    <span className="text-xs text-amber-600">Not set</span>
                  )}
                </td>
                <td className="td text-center"><Tick on={a.showInReport} /></td>
                <td className="td text-center"><Tick on={a.showInFollowUp} /></td>
                <td className="td text-sm">
                  {a.subActivities?.length ? (
                    <span title={a.subActivities.map((s) => `${s.name}: ${[...s.answers, 'Other'].join(', ')}`).join('\n')}>
                      {a.subActivities.map((s) => s.name).join(', ')}
                    </span>
                  ) : (
                    <span className="text-slate-300">—</span>
                  )}
                </td>
                <td className="td">
                  <span className={`badge ${a.isActive ? 'bg-green-100 text-green-700' : 'bg-slate-100 text-slate-500'}`}>
                    {a.isActive ? 'Active' : 'Inactive'}
                  </span>
                </td>
                <td className="td text-right">
                  <button className="text-indigo-600 hover:underline" onClick={() => setEditing(a)}>Edit</button>
                </td>
              </tr>
            ))}
            {shown.length === 0 && (
              <tr><td className="td py-8 text-center text-slate-400" colSpan={7}>No activities</td></tr>
            )}
          </tbody>
        </table>
      </div>
      {editing === 'bulk' && (
        <Modal title="Bulk upload activities (Excel)" onClose={() => setEditing(null)} wide>
          <BulkUpload
            endpoint="/activities"
            templateName="Activities_upload_format.xlsx"
            columnsHint="Name | Category | Report | Follow-up | Sub activity | Answers (comma-separated)"
            notes={[
              'Category: Tibb, Riyadah, Nazafat or Project.',
              'Report and Follow-up: Yes or No (at least one must be Yes).',
              'Sub activity and Answers are optional. “Other” is always offered, do not add it.',
              'More sub activities: add more rows with the same Name (Category, Report, Follow-up only on its first row).',
              'Existing activity: its new sub activities / answers are added; without a sub activity the row is listed at the end.',
            ]}
            failedColumns={[
              { key: 'name', label: 'Name' },
              { key: 'category', label: 'Category' },
              { key: 'report', label: 'Report' },
              { key: 'followUp', label: 'Follow-up' },
              { key: 'subActivity', label: 'Sub activity' },
              { key: 'answers', label: 'Answers' },
            ]}
            onDone={load}
          />
        </Modal>
      )}

      {editing && editing !== 'bulk' && (
        <Modal title={editing === 'new' ? 'Add Activity' : 'Edit Activity'} onClose={() => setEditing(null)} wide>
          <ActivityForm
            initial={editing === 'new' ? null : editing}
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
