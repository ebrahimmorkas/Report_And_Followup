/**
 * Client mirror of the server's access rules (server/src/utils/access.js). The server always decides;
 * this only hides choices the JC is not allowed to use.
 *
 * Full Jamiats (user.jamiats) allow everything. Limited grants (user.limitedAccess) allow only their
 * activities / categories, in their modules, with their permissions, until their end date.
 */

export const MODULES = [
  { key: 'report', label: 'Report' },
  { key: 'followup', label: 'Follow-up' },
];
export const PERMS = [
  { key: 'create', label: 'Create' },
  { key: 'read', label: 'Read' },
  { key: 'update', label: 'Update' },
  { key: 'delete', label: 'Delete' },
];

const id = (v) => String(v?._id ?? v);

export const fullJamiatIds = (user) => (user?.jamiats || []).map(id);

/** Active limited grants of a module (a Jamiat with full access ignores its grant). */
export function grantsFor(user, module) {
  const full = new Set(fullJamiatIds(user));
  return (user?.limitedAccess || []).filter((g) => g.active && g.modules?.includes(module) && !full.has(id(g.jamiat)));
}

/** Any access at all in the module. */
export const hasAccess = (user, module) => fullJamiatIds(user).length > 0 || grantsFor(user, module).length > 0;

/** Jamiat ids where the user may use `perm` in the module. */
export function jamiatIdsFor(user, module, perm) {
  return new Set([...fullJamiatIds(user), ...grantsFor(user, module).filter((g) => g.perms?.[perm]).map((g) => id(g.jamiat))]);
}

/**
 * Activities allowed in a Jamiat for `perm`: null = all (full access),
 * otherwise { activities: Set<id>, categories: Set<category> }.
 */
export function allowedInJamiat(user, module, perm, jamiatId) {
  if (!jamiatId || fullJamiatIds(user).includes(String(jamiatId))) return null;
  const allowed = { activities: new Set(), categories: new Set() };
  for (const g of grantsFor(user, module)) {
    if (id(g.jamiat) !== String(jamiatId) || !g.perms?.[perm]) continue;
    (g.activities || []).forEach((a) => allowed.activities.add(id(a)));
    (g.categories || []).forEach((c) => allowed.categories.add(c));
  }
  return allowed;
}

/** True if the listed activity is allowed by `allowedInJamiat` result. */
export const activityAllowed = (allowed, activity) =>
  !allowed || allowed.activities.has(id(activity)) || allowed.categories.has(activity.category);
