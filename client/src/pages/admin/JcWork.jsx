import { Download, FileSpreadsheet } from 'lucide-react';
import PageHeader from '../../components/PageHeader';
import { useEffect, useMemo, useState } from 'react';
import { api, download, qs } from '../../api';
import Alert from '../../components/Alert';

/** Searchable checkbox list with Select all / Clear (acts on the visible items). */
function PickList({ title, items, selected, setSelected, render, empty }) {
  const [q, setQ] = useState('');
  const shown = useMemo(() => {
    const t = q.trim().toLowerCase();
    return t ? items.filter((i) => i.search.toLowerCase().includes(t)) : items;
  }, [items, q]);
  const toggle = (id) =>
    setSelected((s) => {
      const n = new Set(s);
      n.has(id) ? n.delete(id) : n.add(id);
      return n;
    });
  const setShown = (on) =>
    setSelected((s) => {
      const n = new Set(s);
      shown.forEach((i) => (on ? n.add(i.id) : n.delete(i.id)));
      return n;
    });

  return (
    <div className="card flex flex-col">
      <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3">
        <span className="text-sm font-semibold text-slate-700">
          {title} <span className="font-normal text-slate-500">({selected.size} of {items.length} selected)</span>
        </span>
        <span className="flex gap-3 text-xs">
          <button type="button" className="text-blue-700 hover:underline" onClick={() => setShown(true)}>
            Select all
          </button>
          <button type="button" className="text-blue-700 hover:underline" onClick={() => setShown(false)}>
            Clear
          </button>
        </span>
      </div>
      <div className="px-4 pt-3">
        <input className="input w-full" placeholder="Search…" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      <div className="max-h-96 overflow-y-auto px-4 py-2">
        {!shown.length && <p className="py-2 text-sm text-slate-500">{empty}</p>}
        {shown.map((i) => (
          <label key={i.id} className="flex cursor-pointer items-start gap-2 py-1 text-sm">
            <input type="checkbox" className="mt-1" checked={selected.has(i.id)} onChange={() => toggle(i.id)} />
            <span>{render(i)}</span>
          </label>
        ))}
      </div>
    </div>
  );
}

/** Super Admin: per-JC Excel of the Jamiats/Jamaats each JC worked on for the chosen activities. */
export default function JcWork() {
  const [activities, setActivities] = useState(null);
  const [jcs, setJcs] = useState(null);
  const [actSel, setActSel] = useState(new Set());
  const [jcSel, setJcSel] = useState(new Set());
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api
      .get('/activities')
      .then((d) => setActivities(d.activities.map((a) => ({ id: a._id, name: a.name, category: a.category, isActive: a.isActive, search: a.name }))))
      .catch((e) => setError(e.message));
    api
      .get('/jc-work/options')
      .then((d) => {
        setJcs(d.jcs.map((u) => ({ id: u._id, name: u.name, mobile: u.mobile, isActive: u.isActive, search: `${u.name} ${u.mobile}` })));
        setJcSel(new Set(d.jcs.map((u) => u._id)));
      })
      .catch((e) => setError(e.message));
  }, []);

  const onDownload = async () => {
    setError('');
    if (!actSel.size) return setError('Choose at least one activity.');
    if (!jcSel.size) return setError('Choose at least one JC.');
    if (from && to && from > to) return setError('Start date must be on or before End date.');
    setBusy(true);
    try {
      await download(
        `/jc-work/download${qs({ activities: [...actSel].join(','), jcs: [...jcSel].join(','), from, to })}`,
        'JC Work.xlsx'
      );
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  const tag = (text) => <span className="ml-1 rounded bg-slate-100 px-1.5 py-0.5 text-xs text-slate-500">{text}</span>;

  return (
    <div className="max-w-5xl">
      <PageHeader icon={Download} title="Download JC Work" />
      <p className="-mt-3 mb-5 text-sm leading-relaxed text-slate-500">
        Excel with one sheet per JC and one section per activity: Jamiat, No. of Jamaats and the Jamaat names. A record counts for every
        JC who created it or edited it later (Report and Follow-up together, including “Other” entries done in place of the activity).
        Records saved by a Super Admin and deleted records are left out. Only JCs who worked on at least one chosen activity get a sheet.
      </p>
      <Alert>{error}</Alert>
      {!activities || !jcs ? (
        <p className="card p-6 text-sm text-slate-500">Loading…</p>
      ) : (
        <>
          <div className="grid gap-4 md:grid-cols-2">
            <PickList
              title="Activities"
              items={activities}
              selected={actSel}
              setSelected={setActSel}
              empty="No activities found."
              render={(a) => (
                <>
                  {a.name}
                  {tag(a.category)}
                  {!a.isActive && tag('inactive')}
                </>
              )}
            />
            <PickList
              title="JCs"
              items={jcs}
              selected={jcSel}
              setSelected={setJcSel}
              empty="No JCs found."
              render={(u) => (
                <>
                  {u.name} <span className="text-slate-500">({u.mobile})</span>
                  {!u.isActive && tag('inactive')}
                </>
              )}
            />
          </div>
          <div className="card mt-4 flex flex-wrap items-end gap-4 p-4">
            <label className="block text-xs text-slate-600">
              Start date
              <input type="date" className="input mt-0.5 w-full" value={from} max={to || undefined} onChange={(e) => setFrom(e.target.value)} />
            </label>
            <label className="block text-xs text-slate-600">
              End date
              <input type="date" className="input mt-0.5 w-full" value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} />
            </label>
            {(from || to) && (
              <button type="button" className="btn-secondary" onClick={() => (setFrom(''), setTo(''))}>
                Clear dates
              </button>
            )}
            <p className="flex-1 text-xs text-slate-500">
              {from && to
                ? 'Only work (created or edited) between these dates, both days included.'
                : from
                  ? 'Work from the start date till now.'
                  : to
                    ? 'Work up to the end date.'
                    : 'No dates: all time.'}
            </p>
            <button type="button" className="btn-primary" disabled={busy} onClick={onDownload}>
              <FileSpreadsheet /> {busy ? 'Preparing…' : 'Download Excel'}
            </button>
          </div>
        </>
      )}
    </div>
  );
}
