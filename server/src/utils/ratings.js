import AuditLog from '../models/AuditLog.js';
import FollowUp from '../models/FollowUp.js';
import Jamaat from '../models/Jamaat.js';
import Jamiat from '../models/Jamiat.js';
import RatingDayOff from '../models/RatingDayOff.js';
import Report from '../models/Report.js';
import Setting from '../models/Setting.js';
import User, { ROLES } from '../models/User.js';
import { NOT_DELETED } from '../models/entryActivity.js';
import { todayString } from './dates.js';

/**
 * Monthly rating of each JC, out of 100.
 *
 *   rating = 100 x calls / (daily target x working days), at most 100
 *
 * Calls = Jamaats the JC worked on per day (record created or edited), over all activities: several activities or
 * saves for one Jamaat on one day are 1 call. Follow-up and Report are counted separately and added up: the target
 * can be reached from either side.
 * As on the Dashboard for JC Work: days are in the app timezone, saves come from the audit log (records older than
 * the log use their own stamps), and Super Admin saves, deleted records and inactive Jamaats do not count.
 * A follow-up moved to Report through "Ready for Report" is not a deleted one: its calls stay.
 *
 * Working days = days of the month (up to today in the current month) without Sundays and removed days.
 * Calls made on a Sunday or removed day still count.
 */
export const OUT_OF = 100;
export const TARGET_KEY = 'ratingDailyTarget';
// About half an hour of calls a day (10 calls of 3 minutes), Follow-up and Report together.
export const TARGET_DEFAULT = 10;

const PARTS = [
  { key: 'followUp', Model: FollowUp, entity: 'Follow-up' },
  { key: 'report', Model: Report, entity: 'Report' },
];
const DAY = 24 * 3600 * 1000;

export const isTarget = (n) => Number.isInteger(n) && n >= 1 && n <= 1000;
export const isSunday = (date) => new Date(`${date}T00:00:00Z`).getUTCDay() === 0;

export async function getDailyTarget() {
  const v = (await Setting.findOne({ key: TARGET_KEY }).lean())?.value;
  return isTarget(v) ? v : TARGET_DEFAULT;
}

/** Every date ('YYYY-MM-DD') of a 'YYYY-MM' month. */
function datesOf(month) {
  const [y, m] = month.split('-').map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return Array.from({ length: last }, (_, i) => `${month}-${String(i + 1).padStart(2, '0')}`);
}

/** Rating out of 100 with one decimal; null while there is no working day yet. */
export const ratingFor = (calls, target) => (target > 0 ? Math.round(Math.min(OUT_OF, (OUT_OF * calls) / target) * 10) / 10 : null);

/** Calls of one part in the month: Map of JC id -> Set of 'jamaat|day'. */
async function callsOf({ Model, entity }, month, jcIds, jamaatIds) {
  // Loose bounds for the queries (a day either side covers any timezone); the exact day check is below.
  const dates = datesOf(month);
  const range = {
    $gte: new Date(Date.parse(`${dates[0]}T00:00:00Z`) - DAY),
    $lt: new Date(Date.parse(`${dates.at(-1)}T00:00:00Z`) + 2 * DAY),
  };
  const SAVES = { $in: ['CREATE', 'UPDATE'] };
  const [logs, moved] = await Promise.all([
    AuditLog.find({ entity, action: SAVES, at: range, actor: { $in: jcIds } }).select('entityId actor at').lean(),
    entity === 'Follow-up' ? AuditLog.distinct('entityId', { entity, action: 'DELETE', summary: /^Moved / }) : [],
  ]);
  const entries = await Model.find({
    $and: [
      { $or: [NOT_DELETED, { _id: { $in: moved } }] },
      { $or: [{ _id: { $in: logs.map((l) => l.entityId) } }, { createdAt: range }, { updatedAt: range }] },
    ],
    jamaat: { $in: jamaatIds },
  })
    .select('jamaat createdBy createdAt updatedBy updatedAt')
    .lean();

  // Records older than the audit log: no CREATE in it, or nothing at all.
  const ids = entries.map((e) => e._id);
  const [created, logged] = await Promise.all([
    AuditLog.distinct('entityId', { entity, entityId: { $in: ids }, action: 'CREATE' }),
    AuditLog.distinct('entityId', { entity, entityId: { $in: ids }, action: SAVES }),
  ]);
  const hasCreate = new Set(created.map(String));
  const hasLog = new Set(logged.map(String));

  const jamaatOf = new Map(entries.map((e) => [String(e._id), String(e.jamaat)]));
  const saves = logs.map((l) => [l.actor, jamaatOf.get(String(l.entityId)), l.at]);
  for (const e of entries) {
    const k = String(e._id);
    if (hasCreate.has(k)) continue;
    saves.push([e.createdBy, String(e.jamaat), e.createdAt]);
    if (e.updatedBy && !hasLog.has(k)) saves.push([e.updatedBy, String(e.jamaat), e.updatedAt]);
  }

  const dayFormat = new Intl.DateTimeFormat('en-CA', { timeZone: process.env.APP_TIMEZONE || 'Asia/Kolkata' });
  const calls = new Map(jcIds.map((id) => [String(id), new Set()]));
  for (const [user, jamaat, at] of saves) {
    const set = calls.get(String(user));
    if (!set || !jamaat || !at) continue;
    const day = dayFormat.format(at);
    if (day.startsWith(month)) set.add(`${jamaat}|${day}`);
  }
  return calls;
}

/**
 * Ratings of a 'YYYY-MM' month (default: the current one), best first. `userId` = only that JC.
 * Returns { error } for a bad or future month.
 */
export async function monthRatings(monthParam, userId) {
  const today = todayString();
  const month = monthParam === undefined || monthParam === '' ? today.slice(0, 7) : monthParam;
  if (typeof month !== 'string' || !/^20\d{2}-(0[1-9]|1[0-2])$/.test(month)) return { error: 'Invalid month. Use YYYY-MM' };
  if (month > today.slice(0, 7)) return { error: 'This month has not started yet' };

  const [dailyTarget, daysOff, users, jamiatIds] = await Promise.all([
    getDailyTarget(),
    RatingDayOff.find({ date: { $gte: `${month}-01`, $lte: `${month}-31` } }).sort({ date: 1 }).select('date reason').lean(),
    User.find({ role: ROLES.JC, ...(userId ? { _id: userId } : {}) }).select('name isActive').lean(),
    Jamiat.distinct('_id', { isActive: true }),
  ]);
  const jamaatIds = await Jamaat.distinct('_id', { isActive: true, jamiat: { $in: jamiatIds } });
  const removed = new Set(daysOff.map((d) => d.date));
  const workingDays = datesOf(month).filter((d) => d <= today && !isSunday(d) && !removed.has(d)).length;

  const jcIds = users.map((u) => u._id);
  const [followUps, reports] = await Promise.all(PARTS.map((p) => callsOf(p, month, jcIds, jamaatIds)));
  const target = dailyTarget * workingDays;
  const ratings = users
    .map((u) => {
      const followUpCalls = followUps.get(String(u._id)).size;
      const reportCalls = reports.get(String(u._id)).size;
      const calls = followUpCalls + reportCalls;
      return { id: u._id, name: u.name, isActive: u.isActive, followUpCalls, reportCalls, calls, target, rating: ratingFor(calls, target), outOf: OUT_OF };
    })
    // Every active JC is listed, also with 0; an inactive one only if they made calls.
    .filter((r) => userId || r.isActive || r.calls)
    .sort((a, b) => b.rating - a.rating || b.calls - a.calls || a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }));

  return { month, final: month < today.slice(0, 7), workingDays, dailyTarget, daysOff: daysOff.map(({ date, reason }) => ({ date, reason })), ratings };
}
