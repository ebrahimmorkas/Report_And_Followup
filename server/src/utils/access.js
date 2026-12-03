import Activity, { CATEGORIES } from '../models/Activity.js';
import { categoryFilter } from '../models/entryActivity.js';
import { todayString } from './dates.js';

/**
 * What a JC may do in one module ('report' | 'followup').
 *
 * - Full Jamiats (`user.jamiats`): everything, as before.
 * - Limited grants (`user.limitedAccess`): only entries of the granted activities / categories in that
 *   Jamiat, and only the ticked permissions (create, read, update, delete). Expired grants are ignored.
 *
 * An entry is "in" a grant when its Jamiat matches and:
 *  - listed activity: the activity is granted, or its category is granted;
 *  - new ("Other") activity: its "in place of" activity is granted, or its category is granted
 *    (category = the one the JC picked, else the "in place of" activity's category).
 */

const str = (v) => String(v?._id ?? v);

/** True while the grant has not passed its end date (the end date itself is still allowed). */
export function isGrantActive(grant, today = todayString()) {
  return !grant.endDate || new Date(grant.endDate).toISOString().slice(0, 10) >= today;
}

export async function getAccess(user, module) {
  const full = (user.jamiats || []).map(str);
  const fullSet = new Set(full);
  const today = todayString();
  const grants = (user.limitedAccess || [])
    .filter((g) => (g.modules || []).includes(module) && isGrantActive(g, today) && !fullSet.has(str(g.jamiat)))
    .map((g) => ({
      jamiat: str(g.jamiat),
      activities: (g.activities || []).map(str),
      categories: (g.categories || []).filter((c) => CATEGORIES.includes(c)),
      perms: g.perms || {},
    }));

  // Category of every listed activity (needed for category grants).
  const categoryOf = new Map();
  const idsByCategory = {};
  if (grants.length) {
    for (const a of await Activity.find().select('category').lean()) {
      categoryOf.set(String(a._id), a.category);
      (idsByCategory[a.category] ||= []).push(a._id);
    }
  }
  return { module, full, fullSet, grants, categoryOf, idsByCategory };
}

/** Jamiats the user can see anything in (full + any grant of this module). */
export const visibleJamiats = (access) => [...new Set([...access.full, ...access.grants.map((g) => g.jamiat)])];

/** True if the user has any access at all in this module. */
export const hasAnyAccess = (access) => access.full.length > 0 || access.grants.length > 0;

/** Mongo filter for the entries of one grant. */
function grantFilter(access, g) {
  const or = [];
  if (g.activities.length) {
    or.push({ activity: { $in: g.activities } });
    or.push({ customActivity: { $nin: ['', null] }, inPlaceOf: { $in: g.activities } });
  }
  for (const c of g.categories) or.push(categoryFilter(c, access.idsByCategory[c] || []));
  return or.length ? { jamiat: g.jamiat, $or: or } : null;
}

/**
 * Mongo filter for the entries the user may act on with `perm` ('read', 'update', 'delete', 'create').
 * Matches nothing when there is no access.
 */
export function scopeFilter(access, perm) {
  const or = [];
  if (access.full.length) or.push({ jamiat: { $in: access.full } });
  for (const g of access.grants) {
    if (!g.perms[perm]) continue;
    const f = grantFilter(access, g);
    if (f) or.push(f);
  }
  return or.length ? { $or: or } : { _id: { $in: [] } };
}

/** Category of an entry-like object (ids or populated). */
function categoryOfEntry(access, doc) {
  if (doc.customActivity) return doc.customCategory || access.categoryOf.get(str(doc.inPlaceOf)) || '';
  return access.categoryOf.get(str(doc.activity)) || '';
}

function inGrant(access, g, doc) {
  if (str(doc.jamiat) !== g.jamiat) return false;
  const actId = doc.customActivity ? (doc.inPlaceOf ? str(doc.inPlaceOf) : null) : str(doc.activity);
  if (actId && g.activities.includes(actId)) return true;
  const cat = categoryOfEntry(access, doc);
  return Boolean(cat) && g.categories.includes(cat);
}

/** Can the user do `perm` on this entry (or entry payload)? */
export function can(access, perm, doc) {
  if (access.fullSet.has(str(doc.jamiat))) return true;
  return access.grants.some((g) => g.perms[perm] && inGrant(access, g, doc));
}

/** Can the user do `perm` on anything in this Jamiat (used for Jamaat pickers)? */
export function canInJamiat(access, perm, jamiatId) {
  const id = str(jamiatId);
  return access.fullSet.has(id) || access.grants.some((g) => g.jamiat === id && g.perms[perm]);
}

/** Can the user read entries of this listed activity ({ _id, category }) in this Jamiat? */
export function canReadActivityIn(access, jamiatId, activity) {
  const id = str(jamiatId);
  if (access.fullSet.has(id)) return true;
  return access.grants.some(
    (g) => g.jamiat === id && g.perms.read && (g.activities.includes(str(activity._id)) || g.categories.includes(activity.category))
  );
}

/** Every Jamiat a JC can see in any module (full + active limited grants). */
export function allVisibleJamiatIds(user) {
  const today = todayString();
  const ids = [
    ...(user.jamiats || []).map(str),
    ...(user.limitedAccess || []).filter((g) => isGrantActive(g, today) && g.modules?.length).map((g) => str(g.jamiat)),
  ];
  return [...new Set(ids)];
}
