import Activity from '../models/Activity.js';

/**
 * Activities the Super Admin moved from Follow-up to Report (Report ticked ON while it was OFF).
 * On the JC portal their follow-ups appear only in "Ready for Report" (not in the Follow-up tab), and
 * the activity is not offered for new Follow-up or Report entries: its reports come from Ready for Report.
 */
export const movedActivityIds = () =>
  Activity.find({ movedToReportAt: { $ne: null }, showInReport: true, isActive: true }).distinct('_id');

/** Entries of moved activities, incl. new ("Other") activities done in place of one. */
export const movedFilter = (ids) => ({
  $or: [{ activity: { $in: ids } }, { customActivity: { $nin: ['', null] }, inPlaceOf: { $in: ids } }],
});

/** The opposite of movedFilter. */
export const notMovedFilter = (ids) => ({ $nor: [movedFilter(ids)] });

/**
 * Filter for the entries a JC may see in one module ('report' | 'followup'). Left out:
 *  - entries of inactive activities (and new activities done in place of one), until reactivated;
 *  - follow-ups of moved activities (shown only in "Ready for Report").
 */
export async function jcEntryFilter(module) {
  const [inactive, moved] = await Promise.all([
    Activity.find({ isActive: { $ne: true } }).distinct('_id'),
    module === 'followup' ? movedActivityIds() : [],
  ]);
  return notMovedFilter([...inactive, ...moved]);
}

/** True if an entry payload (activity / customActivity / inPlaceOf ids) belongs to a moved activity. */
export function isMovedEntry(ids, doc) {
  const set = new Set(ids.map(String));
  const id = doc.customActivity ? doc.inPlaceOf : doc.activity;
  return Boolean(id) && set.has(String(id));
}
