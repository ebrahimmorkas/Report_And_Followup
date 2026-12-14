import AuditLog from '../models/AuditLog.js';
import { notifyChange } from './realtime.js';

const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/** Field-by-field differences between two readable snapshots. */
export function diff(before, after) {
  const keys = new Set([...Object.keys(before || {}), ...Object.keys(after || {})]);
  const changes = [];
  for (const field of keys) {
    const from = before?.[field] ?? null;
    const to = after?.[field] ?? null;
    if (!same(from, to)) changes.push({ field, from, to });
  }
  return changes;
}

/**
 * Records an audit entry. Never throws: a logging failure is reported to the console
 * but does not undo or block the user's action.
 *
 * @param {import('express').Request} req
 * @param {object} e
 * @param {string} e.action  CREATE | UPDATE | DELETE | RESTORE | TRANSFER | LOGIN | ...
 * @param {string} e.entity  Report | Follow-up | User | Jamiat | Jamaat | Activity | Auth
 * @param {*} [e.entityId]
 * @param {string} [e.summary]
 * @param {object} [e.before]  readable snapshot before the change
 * @param {object} [e.after]   readable snapshot after the change
 * @param {object} [e.actor]   defaults to req.user
 */
export async function audit(req, { action, entity, entityId = null, summary = '', before = null, after = null, actor }) {
  try {
    const who = actor === undefined ? req.user : actor;
    const changes = before && after ? diff(before, after) : [];
    if (action === 'UPDATE' && before && after && changes.length === 0) return; // nothing actually changed

    await AuditLog.create({
      actor: who?._id ?? null,
      actorName: who?.name ?? '',
      actorMobile: who?.mobile ?? '',
      action,
      entity,
      entityId,
      summary,
      before,
      after,
      changes,
      ip: req.ip || '',
      userAgent: String(req.get?.('user-agent') || '').slice(0, 300),
    });
  } catch (err) {
    console.error('Audit log failed:', err.message);
  }
  // Live update for open screens (sent even if writing the log failed: the change itself happened).
  notifyChange(entity, entityId);
}

/** Actions that change a record after it was created (shown as "edits"). */
const EDIT_ACTIONS = ['UPDATE', 'RESTORE'];

/**
 * When each record was last edited (Edit or Restore in the audit log).
 * Sets `editedAt` on every item that has one (items need `_id`); others are left as they are.
 */
export async function attachEditedAt(entity, items) {
  if (!items.length) return items;
  const rows = await AuditLog.aggregate([
    { $match: { entity, entityId: { $in: items.map((i) => i._id) }, action: { $in: EDIT_ACTIONS } } },
    { $group: { _id: '$entityId', at: { $max: '$at' } } },
  ]);
  const at = new Map(rows.map((r) => [String(r._id), r.at]));
  for (const it of items) {
    const t = at.get(String(it._id));
    if (t) it.editedAt = t;
  }
  return items;
}

/** Whole history of one record (created, edited, deleted, restored), oldest first. */
export const recordHistory = (entity, entityId) =>
  AuditLog.find({ entity, entityId, action: { $in: ['CREATE', 'UPDATE', 'DELETE', 'RESTORE'] } })
    .sort({ at: 1, _id: 1 })
    .select('at action actorName summary changes')
    .lean();
