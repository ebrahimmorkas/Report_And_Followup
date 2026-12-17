import { Fragment, useState } from 'react';
import { ChevronDown, ChevronRight, Inbox } from 'lucide-react';
import { initials } from './Layout';
import { avatarTone } from '../pages/Home';

/** Gradient colours for the summary tiles (light: Clinic Fresh, dark: Midnight Glass). */
export const TILE_TONES = {
  teal: 'from-teal-400 to-teal-600 shadow-teal-500/30 dark:from-emerald-400 dark:to-emerald-600',
  sky: 'from-sky-400 to-sky-600 shadow-sky-500/30 dark:from-cyan-400 dark:to-cyan-600',
  amber: 'from-amber-300 to-orange-500 shadow-orange-500/30',
  rose: 'from-rose-400 to-pink-600 shadow-pink-500/30 dark:from-fuchsia-400 dark:to-fuchsia-600',
  violet: 'from-violet-400 to-indigo-600 shadow-indigo-500/30',
};

/** Row of coloured summary tiles: [{ icon, label, value, tone }]. */
export function StatTiles({ tiles }) {
  return (
    <div className={`mb-5 grid grid-cols-2 gap-3 ${tiles.length > 3 ? 'xl:grid-cols-4' : 'lg:grid-cols-3'}`}>
      {tiles.map((t) => (
        <div key={t.label} className="card flex items-center gap-3 p-4">
          <div className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br text-white shadow-lg ${TILE_TONES[t.tone] || TILE_TONES.teal}`}>
            <t.icon className="h-5 w-5" />
          </div>
          <div className="min-w-0">
            <div className="text-2xl leading-tight font-extrabold text-slate-900 tabular-nums">
              {t.value === undefined || t.value === null ? '–' : typeof t.value === 'number' ? t.value.toLocaleString('en-IN') : t.value}
            </div>
            <div className="truncate text-xs font-semibold text-slate-500">{t.label}</div>
          </div>
        </div>
      ))}
    </div>
  );
}

/** Rounded initials tile (or an icon) in a colour picked from the name. */
export function Avatar({ name, icon: Icon, tone, className = '' }) {
  return (
    <span className={`avatar ${tone || avatarTone(name)} ${className}`}>
      {Icon ? <Icon className="h-[18px] w-[18px]" /> : initials(name)}
    </span>
  );
}

/** Avatar + bold title + small subtitle: the first cell of a rich row. */
export function TitleCell({ name, title, subtitle, icon, tone, dim }) {
  return (
    <div className={`flex items-center gap-3 ${dim ? 'opacity-60' : ''}`}>
      <Avatar name={name ?? String(title)} icon={icon} tone={tone} />
      <div className="min-w-0">
        <div className="font-semibold text-slate-900">{title}</div>
        {subtitle && <div className="text-xs text-slate-500">{subtitle}</div>}
      </div>
    </div>
  );
}

/** Green / grey Active chip. */
export function StatusChip({ active, on = 'Active', off = 'Inactive' }) {
  return (
    <span className={`badge ${active ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-500'}`}>
      <span className={`h-1.5 w-1.5 rounded-full ${active ? 'bg-emerald-500' : 'bg-slate-400'}`} />
      {active ? on : off}
    </span>
  );
}

const ignoreClick = (e) => e.target.closest('button, a, input, select, textarea, label');

/**
 * Rich list: on desktop a zebra table whose rows open a details panel; on phones a card per row.
 *   columns: [{ key, label, primary, render(row), className, card: false (hide on phone cards) }]
 *   details(row): content of the opened panel (omit for rows that cannot open)
 *   actions(row): icon buttons on the right / card footer
 */
export default function RichTable({ rows, rowKey = '_id', columns, details, actions, loading, empty, rowClassName }) {
  const [openId, setOpenId] = useState(null);
  const toggle = (id) => setOpenId((o) => (o === id ? null : id));
  const primary = columns.find((c) => c.primary) || columns[0];
  const rest = columns.filter((c) => c !== primary && c.card !== false);
  const cols = columns.length + (details ? 1 : 0) + (actions ? 1 : 0);

  if (loading) {
    return (
      <div className="card space-y-3 p-5">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="flex animate-pulse items-center gap-4">
            <div className="h-10 w-10 rounded-xl bg-slate-100" />
            <div className="flex-1 space-y-2">
              <div className="h-3 w-1/3 rounded bg-slate-100" />
              <div className="h-3 w-1/5 rounded bg-slate-100" />
            </div>
          </div>
        ))}
      </div>
    );
  }
  if (!rows.length) {
    const EmptyIcon = empty?.icon || Inbox;
    return (
      <div className="card flex flex-col items-center p-12 text-center">
        <div className="mb-4 flex h-16 w-16 items-center justify-center rounded-2xl bg-gradient-to-br from-brand-50 to-accent-50 text-accent-500 ring-1 ring-accent-100">
          <EmptyIcon className="h-7 w-7" />
        </div>
        <div className="font-bold text-slate-900">{empty?.title || 'Nothing here yet'}</div>
        {empty?.text && <p className="mt-1 max-w-md text-sm text-slate-500">{empty.text}</p>}
      </div>
    );
  }

  const detailBox = (row) => (
    <div className="animate-pop rounded-xl border-l-4 border-accent-400 bg-accent-50/60 p-4 sm:p-5 dark:bg-white/[0.03]">{details(row)}</div>
  );

  return (
    <>
      {/* Desktop / tablet: table */}
      <div className="card hidden overflow-hidden md:block">
        <div className="overflow-x-auto">
          <table className="rich no-cards min-w-full">
            <thead>
              <tr>
                {details && <th className="th w-10" />}
                {columns.map((c) => (
                  <th key={c.key} className={`th ${c.thClassName || ''}`}>
                    {c.label}
                  </th>
                ))}
                {actions && <th className="th text-right">Actions</th>}
              </tr>
            </thead>
            <tbody>
              {rows.map((row, i) => {
                const id = row[rowKey];
                const open = openId === id;
                const canOpen = details && details(row) !== null;
                return (
                  <Fragment key={id}>
                    <tr
                      className={`data-row ${canOpen ? 'cursor-pointer' : ''} ${i % 2 ? 'zebra' : ''} ${open ? '!bg-accent-50/70 dark:!bg-white/[0.04]' : ''} ${rowClassName?.(row) || ''}`}
                      onClick={(e) => canOpen && !ignoreClick(e) && toggle(id)}
                    >
                      {details && (
                        <td className="td w-10 pr-0 align-middle">
                          {canOpen && <ChevronRight className={`h-4 w-4 text-slate-400 transition ${open ? 'rotate-90 text-accent-500' : ''}`} />}
                        </td>
                      )}
                      {columns.map((c) => (
                        <td key={c.key} className={`td align-middle ${c.className || ''}`}>
                          {c.render(row)}
                        </td>
                      ))}
                      {actions && <td className="td text-right align-middle whitespace-nowrap">{actions(row, { open, toggle: () => toggle(id) })}</td>}
                    </tr>
                    {open && (
                      <tr>
                        <td colSpan={cols} className="p-0">
                          <div className="m-3 mt-1">{detailBox(row)}</div>
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Phone: cards */}
      <div className="space-y-3 md:hidden">
        {rows.map((row) => {
          const id = row[rowKey];
          const open = openId === id;
          const canOpen = details && details(row) !== null;
          return (
            <div key={id} className={`card relative overflow-hidden p-4 ${rowClassName?.(row) || ''}`}>
              <div className="absolute inset-x-0 top-0 h-1 bg-grad" />
              <div className="min-w-0">{primary.render(row)}</div>
              {rest.length > 0 && (
                <dl className="mt-3 grid grid-cols-1 gap-2.5">
                  {rest.map((c) => (
                    <div key={c.key} className="flex items-start justify-between gap-3">
                      <dt className="shrink-0 pt-0.5 text-[11px] font-bold tracking-wider text-slate-400 uppercase">{c.label}</dt>
                      <dd className="min-w-0 text-right text-sm text-slate-700">{c.render(row)}</dd>
                    </div>
                  ))}
                </dl>
              )}
              {open && <div className="mt-3">{detailBox(row)}</div>}
              {(canOpen || actions) && (
                <div className="mt-3 flex items-center justify-between gap-2 border-t border-slate-100 pt-3 dark:border-white/10">
                  {canOpen ? (
                    <button type="button" className="link-action text-sm" onClick={() => toggle(id)}>
                      <ChevronDown className={`h-4 w-4 transition ${open ? 'rotate-180' : ''}`} />
                      {open ? 'Hide details' : 'Details'}
                    </button>
                  ) : (
                    <span />
                  )}
                  {actions && <div className="flex flex-wrap items-center justify-end gap-1">{actions(row, { open, toggle: () => toggle(id) })}</div>}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </>
  );
}
