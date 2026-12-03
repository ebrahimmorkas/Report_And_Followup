import { useEffect, useState } from 'react';
import { api } from '../api';

/**
 * Extra Hifz Us Sehhat access in the user form.
 * value: { [jamiatId]: { mode: 'all' | 'some', jamaats: string[] } }
 *  - all:  every Jamaat of the Jamiat on the Hifz list (also ones added to the list later)
 *  - some: only the ticked Jamaats
 * Full-access Jamiats get Hifz Us Sehhat automatically, so they are shown as included.
 */

/** From the API user to the editor value. */
export function hifzFromUser(user) {
  const value = {};
  for (const j of user?.hifzJamiats || []) value[j._id] = { mode: 'all', jamaats: [] };
  for (const m of user?.hifzJamaats || []) {
    const id = String(m.jamiat);
    if (value[id]?.mode === 'all') continue;
    (value[id] ||= { mode: 'some', jamaats: [] }).jamaats.push(m._id);
  }
  return value;
}

/** From the editor value to the API fields, or { error }. Full-access Jamiats are left out. */
export function hifzToApi(value, fullIds, names) {
  const hifzJamiats = [];
  const hifzJamaats = [];
  for (const [id, v] of Object.entries(value)) {
    if (fullIds.has(id)) continue;
    if (v.mode === 'all') hifzJamiats.push(id);
    else if (!v.jamaats.length) return { error: `Hifz Us Sehhat: tick at least one Jamaat of ${names[id] || 'the Jamiat'}, or untick it` };
    else hifzJamaats.push(...v.jamaats);
  }
  return { hifzJamiats, hifzJamaats };
}

export default function HifzAccessEditor({ value, onChange, fullIds, initialUser }) {
  const [list, setList] = useState(null);
  useEffect(() => {
    api.get('/hifz/list').then((d) => setList(d.jamiats)).catch(() => setList([]));
  }, []);
  if (!list) return <p className="text-sm text-slate-400">Loading…</p>;

  // Access saved earlier to Jamiats / Jamaats no longer on the list stays visible so it can be removed.
  const rows = list.map((j) => ({ ...j, jamaats: [...j.jamaats] }));
  for (const j of initialUser?.hifzJamiats || []) {
    if (!rows.some((r) => r._id === j._id)) rows.push({ _id: j._id, name: j.name, jamaats: [], notListed: true });
  }
  for (const m of initialUser?.hifzJamaats || []) {
    let row = rows.find((r) => r._id === String(m.jamiat));
    if (!row) rows.push((row = { _id: String(m.jamiat), name: '(Jamiat not on the list)', jamaats: [], notListed: true }));
    if (!row.jamaats.some((x) => x._id === m._id)) row.jamaats.push({ _id: m._id, name: m.name, notListed: true });
  }
  rows.sort((a, b) => a.name.localeCompare(b.name));

  if (!rows.length) return <p className="text-sm text-slate-400">No Jamaats are on the Hifz Us Sehhat list yet.</p>;

  const set = (id, v) => {
    const next = { ...value };
    if (v) next[id] = v;
    else delete next[id];
    onChange(next);
  };
  const toggleJamaat = (id, jamaatId) => {
    const cur = value[id].jamaats;
    set(id, { mode: 'some', jamaats: cur.includes(jamaatId) ? cur.filter((x) => x !== jamaatId) : [...cur, jamaatId] });
  };

  return (
    <div className="max-h-80 space-y-1 overflow-y-auto rounded-md border border-slate-200 p-2">
      {rows.map((j) => {
        const viaFull = fullIds.has(j._id);
        const v = value[j._id];
        return (
          <div key={j._id} className="rounded px-2 py-1 text-sm hover:bg-slate-50">
            <label className="flex items-start gap-2">
              <input
                type="checkbox"
                className="mt-1"
                checked={viaFull || Boolean(v)}
                disabled={viaFull}
                onChange={() => set(j._id, v ? null : { mode: 'all', jamaats: [] })}
              />
              <span>
                {j.name}
                <span className="block text-xs text-slate-500">
                  {viaFull
                    ? 'Included: full access to this Jamiat'
                    : j.notListed
                      ? 'Not on the Hifz Us Sehhat list now'
                      : `${j.jamaats.length} Jamaat${j.jamaats.length === 1 ? '' : 's'} on the list`}
                </span>
              </span>
            </label>

            {v && !viaFull && (
              <div className="ml-6 mt-1 space-y-1 border-l-2 border-teal-200 pl-3">
                <label className="flex items-center gap-2">
                  <input type="radio" name={`hifz-${j._id}`} checked={v.mode === 'all'} onChange={() => set(j._id, { mode: 'all', jamaats: [] })} />
                  All listed Jamaats <span className="text-xs text-slate-500">(also ones added to the list later)</span>
                </label>
                <label className="flex items-center gap-2">
                  <input type="radio" name={`hifz-${j._id}`} checked={v.mode === 'some'} onChange={() => set(j._id, { mode: 'some', jamaats: v.jamaats })} />
                  Particular Jamaats only
                </label>
                {v.mode === 'some' && (
                  <div className="grid gap-1 pt-1 sm:grid-cols-2">
                    {j.jamaats.map((m) => (
                      <label key={m._id} className="flex items-center gap-2">
                        <input type="checkbox" checked={v.jamaats.includes(m._id)} onChange={() => toggleJamaat(j._id, m._id)} />
                        <span className={m.notListed ? 'text-slate-400' : ''}>
                          {m.name}
                          {m.notListed && ' (not on the list)'}
                        </span>
                      </label>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
