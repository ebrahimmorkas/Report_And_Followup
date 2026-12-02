import { useState } from 'react';
import { todayInput } from '../api';
import { CATEGORIES, CATEGORY_STYLE, groupByCategory } from '../categories';
import { MODULES, PERMS } from '../access';

/** Empty limited grant for a Jamiat. */
export const newGrant = (jamiat) => ({
  jamiat: jamiat._id,
  jamiatName: jamiat.name,
  activities: [],
  categories: [],
  // Nothing pre-ticked: the Super Admin chooses explicitly.
  modules: [],
  perms: { create: false, read: false, update: false, delete: false },
  endDate: '',
});

/** Grant from the API (populated) to the editable shape. */
export const grantFromApi = (g) => ({
  jamiat: g.jamiat?._id ?? g.jamiat,
  jamiatName: g.jamiat?.name ?? '',
  activities: (g.activities || []).map((a) => a._id ?? a),
  categories: g.categories || [],
  modules: g.modules || [],
  perms: { create: false, read: false, update: false, delete: false, ...g.perms },
  endDate: g.endDate ? String(g.endDate).slice(0, 10) : '',
  active: g.active ?? true,
});

/** Request body shape. */
export const grantToApi = (g) => ({
  jamiat: g.jamiat,
  activities: g.activities,
  categories: g.categories,
  modules: g.modules,
  perms: g.perms,
  endDate: g.endDate || null,
});

/** Problem with a grant before sending, or ''. */
export function grantProblem(g) {
  if (!g.activities.length && !g.categories.length) return `${g.jamiatName}: select at least one activity or category`;
  if (!g.modules.length) return `${g.jamiatName}: select Report and/or Follow-up`;
  if (!PERMS.some((p) => g.perms[p.key])) return `${g.jamiatName}: select at least one permission`;
  return '';
}

/** One-line description of a grant. */
export function grantSummary(g, activities) {
  const names = new Map(activities.map((a) => [a._id, a.name]));
  const what = [...g.categories.map((c) => `all ${c}`), ...g.activities.map((id) => names.get(id) || 'activity')];
  return [
    what.join(', ') || '—',
    MODULES.filter((m) => g.modules.includes(m.key)).map((m) => m.label).join(' + '),
    PERMS.filter((p) => g.perms[p.key]).map((p) => p.label).join(', '),
    g.endDate ? `until ${g.endDate.split('-').reverse().join('-')}` : 'no end date',
  ].join(' · ');
}

const toggle = (list, value) => (list.includes(value) ? list.filter((v) => v !== value) : [...list, value]);

/**
 * Edits one limited grant: activities and/or categories, Report / Follow-up, permissions, end date.
 * @param {{ value: object, onChange: (g:object)=>void, activities: object[] }} props
 */
export default function LimitedAccessEditor({ value: g, onChange, activities }) {
  const [search, setSearch] = useState('');
  const set = (patch) => onChange({ ...g, ...patch });
  const visible = activities.filter((a) => a.name.toLowerCase().includes(search.toLowerCase()));
  const groups = groupByCategory(visible);

  return (
    <div className="space-y-3 rounded-md border border-indigo-200 bg-indigo-50/40 p-3 text-sm">
      <div>
        <div className="mb-1 font-medium text-slate-700">Whole categories</div>
        <div className="flex flex-wrap gap-3">
          {CATEGORIES.map((c) => (
            <label key={c} className="flex items-center gap-1.5">
              <input type="checkbox" checked={g.categories.includes(c)} onChange={() => set({ categories: toggle(g.categories, c) })} />
              <span className={`badge ${CATEGORY_STYLE[c] || ''}`}>{c}</span>
            </label>
          ))}
        </div>
        <p className="mt-1 text-xs text-slate-500">A category covers all its activities, including ones added later.</p>
      </div>

      <div>
        <div className="mb-1 flex items-center justify-between gap-2">
          <span className="font-medium text-slate-700">
            Specific activities <span className="font-normal text-slate-500">({g.activities.length} selected)</span>
          </span>
          <input className="input max-w-48 py-1" placeholder="Search…" value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
        <div className="max-h-48 space-y-2 overflow-y-auto rounded-md border border-slate-200 bg-white p-2">
          {groups.map((grp) => {
            const wholeCategory = g.categories.includes(grp.category);
            return (
              <div key={grp.category}>
                <div className="text-xs font-semibold uppercase text-slate-400">{grp.category}</div>
                <div className="grid gap-x-3 sm:grid-cols-2">
                  {grp.items.map((a) => (
                    <label key={a._id} className={`flex items-center gap-2 py-0.5 ${wholeCategory ? 'text-slate-400' : ''}`}>
                      <input
                        type="checkbox"
                        checked={wholeCategory || g.activities.includes(a._id)}
                        disabled={wholeCategory}
                        onChange={() => set({ activities: toggle(g.activities, a._id) })}
                      />
                      {a.name}
                    </label>
                  ))}
                </div>
              </div>
            );
          })}
          {groups.length === 0 && <div className="py-2 text-center text-xs text-slate-400">No activities</div>}
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-3">
        <div>
          <div className="mb-1 font-medium text-slate-700">Applies to</div>
          {MODULES.map((m) => (
            <label key={m.key} className="flex items-center gap-2">
              <input type="checkbox" checked={g.modules.includes(m.key)} onChange={() => set({ modules: toggle(g.modules, m.key) })} />
              {m.label}
            </label>
          ))}
        </div>
        <div>
          <div className="mb-1 font-medium text-slate-700">Permissions</div>
          {PERMS.map((p) => (
            <label key={p.key} className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={Boolean(g.perms[p.key])}
                onChange={(e) => set({ perms: { ...g.perms, [p.key]: e.target.checked } })}
              />
              {p.label}
            </label>
          ))}
        </div>
        <div>
          <label className="mb-1 block font-medium text-slate-700">End date (optional)</label>
          <input type="date" className="input" min={todayInput()} value={g.endDate} onChange={(e) => set({ endDate: e.target.value })} />
          <p className="mt-1 text-xs text-slate-500">Access works until the end of this day. Empty = until removed.</p>
        </div>
      </div>
      {(g.perms.update || g.perms.delete) && !g.perms.read && (
        <p className="text-xs text-amber-700">
          Without Read the JC cannot see the entries, so Update / Delete cannot be used from the screen.
        </p>
      )}
      <p className="text-xs text-slate-500">
        Update and Delete apply to every entry of these activities in this Jamiat, including entries made by other JCs.
      </p>
    </div>
  );
}
