import { Router } from 'express';
import mongoose from 'mongoose';
import FollowUp from '../models/FollowUp.js';
import Report from '../models/Report.js';
import Jamaat from '../models/Jamaat.js';
import Jamiat from '../models/Jamiat.js';
import Activity from '../models/Activity.js';
import { readActivityAnswers, readRemarks, readSubAnswers } from '../utils/subActivities.js';
import { applyTextFieldRules } from '../utils/fieldRules.js';
import { activityLabel, NOT_DELETED } from '../models/entryActivity.js';
import { isValidId } from '../utils/http.js';
import { formatDate } from '../utils/dates.js';
import { audit } from '../utils/audit.js';
import { movedActivityIds, movedFilter } from '../utils/moved.js';
import { can, getAccess, hasAnyAccess, scopeFilter } from '../utils/access.js';
import { CONDUCTED_DATE_REQUIRED, readPayload as readReportPayload, reportSnapshot } from './reports.js';
import { followUpSnapshot } from './followups.js';

/**
 * "Ready for Report" (JC only).
 *
 * When the Super Admin ticks Report ON for an activity that had it OFF, every live follow-up of that
 * activity (or of a new activity done "in place of" it) is listed here. The JC enters the conducted
 * date, remarks and extra activities; a Report entry is created and the follow-up is soft-deleted
 * (it stays in the DB and the Super Admin can see it under "Show deleted entries").
 */
const router = Router();

const POPULATE = [
  { path: 'jamiat', select: 'name' },
  { path: 'jamaat', select: 'name' },
  // subActivities / answers (without the Super Admin-only descriptions): the move form asks the sub activity answers afresh (they start empty).
  { path: 'activity', select: 'name category subActivities reportDateMode textFieldRules answers.text answers._id answers.combinable answers.combinesWithAll answers.combinesWith remarks.text remarks._id remarks.combinable remarks.combinesWithAll remarks.combinesWith remarks.dateMode remarks.descriptionMode remarks.otherMode answers.otherMode' },
  { path: 'inPlaceOf', select: 'name category reportDateMode textFieldRules' },
  { path: 'createdBy', select: 'name mobile' },
];

/**
 * Transactions need a replica set or sharded cluster (Atlas). A single local MongoDB server has neither.
 * Checked once per connection.
 */
let transactionSupport = null;
async function supportsTransactions() {
  if (transactionSupport === null) {
    const hello = await mongoose.connection.db.admin().command({ hello: 1 });
    transactionSupport = Boolean(hello.setName || hello.msg === 'isdbgrid');
  }
  return transactionSupport;
}

const readyFilter = movedFilter;

/** Duplicate-rule key of a follow-up (older entries may not have one stored). */
const keyOf = (f) => f.activityKey || `a:${f.activity?._id || f.activity || f.inPlaceOf?._id || f.inPlaceOf}`;

/** Live Report entry for the same Jamaat + activity, if any. */
const findReport = (jamaatId, activityKey) =>
  Report.findOne({ ...NOT_DELETED, jamaat: jamaatId, activityKey }).populate('createdBy', 'name').lean();

/**
 * Moving needs: Follow-up delete + Report create. Full Jamiats always allow both; a limited grant
 * must include them for that activity.
 */
async function moveAccess(user) {
  const [followUp, report] = await Promise.all([getAccess(user, 'followup'), getAccess(user, 'report')]);
  return { followUp, report, any: hasAnyAccess(followUp) && hasAnyAccess(report) };
}

router.get('/', async (req, res) => {
  const ids = await movedActivityIds();
  const access = await moveAccess(req.user);
  if (!ids.length || !access.any) return res.json({ items: [], total: 0 });

  const items = (
    await FollowUp.find({ $and: [{ ...NOT_DELETED, ...readyFilter(ids) }, scopeFilter(access.followUp, 'delete')] })
      .sort({ plannedDate: 1, createdAt: 1 })
      .populate(POPULATE)
      .lean()
  ).filter((it) => can(access.report, 'create', it));

  // Mark the ones whose Jamaat already has a Report entry for this activity (cannot be moved).
  const reports = await Report.find({
    ...NOT_DELETED,
    jamaat: { $in: items.map((i) => i.jamaat?._id) },
    activityKey: { $in: items.map(keyOf) },
  })
    .select('jamaat activityKey conductedDate')
    .lean();
  const reported = new Map(reports.map((r) => [`${r.jamaat}|${r.activityKey}`, r]));
  for (const it of items) {
    const r = reported.get(`${it.jamaat?._id}|${keyOf(it)}`);
    it.alreadyReported = r ? { conductedDate: r.conductedDate } : null;
  }

  res.json({ items, total: items.length });
});

router.post('/:id', async (req, res) => {
  if (!isValidId(req.params.id)) return res.status(404).json({ message: 'Entry not found' });
  const ids = await movedActivityIds();
  const access = await moveAccess(req.user);
  const found = await FollowUp.findOne({
    $and: [{ _id: req.params.id, ...NOT_DELETED, ...readyFilter(ids) }, scopeFilter(access.followUp, 'delete')],
  });
  const followUp = found && can(access.report, 'create', found) ? found : null;
  if (!followUp) return res.status(404).json({ message: 'This entry is no longer ready for report. Reload the page.' });

  const { data, error } = readReportPayload(req.body || {});
  if (error) {
    const future = /future/.test(error) && !/Extra/.test(error);
    return res.status(400).json({ message: future ? 'The event is not completed yet. Report only after the event is completed (conducted date cannot be in the future).' : error });
  }

  // Sub activity answers of the listed activity (new "Other" activities have none).
  const listed = followUp.activity ? await Activity.findById(followUp.activity).lean() : null;
  const sub = readSubAnswers(req.body?.subAnswers, listed, [], { noFuture: true });
  if (sub.error) return res.status(400).json({ message: sub.error });
  const main = readActivityAnswers(req.body?.activityAnswers, listed, null, { noFuture: true });
  if (main.error) return res.status(400).json({ message: main.error });
  // Remarks start empty on the move form too (the follow-up's remarks are copied into Notes).
  const rem = readRemarks(req.body || {}, listed, null, { noFuture: true });
  if (rem.error) return res.status(400).json({ message: rem.error });

  // Report date setting of the activity (a new activity done "in place of" one follows that one).
  const dateActivity = listed || (followUp.inPlaceOf ? await Activity.findById(followUp.inPlaceOf).select('reportDateMode textFieldRules').lean() : null);
  const dateMode = dateActivity?.reportDateMode || 'required';
  if (dateMode === 'hidden') data.conductedDate = null;
  else if (dateMode === 'required' && !data.conductedDate) return res.status(400).json({ message: CONDUCTED_DATE_REQUIRED });
  // Notes box (`remarks`): the activity's setting and the picked answers.
  const textError = applyTextFieldRules(data, ['remarks'], dateActivity, main.activityAnswers?.answers);
  if (textError) return res.status(400).json({ message: textError });

  if (!(await Jamaat.exists({ _id: followUp.jamaat, isActive: true }))) return res.status(400).json({ message: 'Jamaat not found or inactive' });
  if (!(await Jamiat.exists({ _id: followUp.jamiat, isActive: true }))) return res.status(400).json({ message: 'This Jamiat is inactive' });

  const activityKey = keyOf(followUp);
  const existing = await findReport(followUp.jamaat, activityKey);
  if (existing) {
    return res.status(409).json({
      message: `A Report entry for this activity in this Jamaat already exists (${existing.conductedDate ? `dated ${formatDate(existing.conductedDate)}, ` : ''}entered by ${existing.createdBy?.name || 'unknown'}).`,
    });
  }

  const before = await FollowUp.findById(followUp._id).populate(POPULATE).lean();
  const reportDoc = {
    ...data,
    jamiat: followUp.jamiat,
    jamaat: followUp.jamaat,
    activity: followUp.activity,
    customActivity: followUp.customActivity,
    customCategory: followUp.customCategory,
    inPlaceOf: followUp.inPlaceOf,
    activityAnswers: main.activityAnswers,
    subAnswers: sub.subAnswers,
    activityRemarks: rem.activityRemarks,
    subRemarks: rem.subRemarks,
    activityKey,
    createdBy: req.user._id,
  };
  const removeFollowUp = (session) => {
    followUp.set({ isDeleted: true, deletedAt: new Date(), deletedBy: req.user._id });
    return followUp.save({ session });
  };

  let reportId;
  try {
    if (await supportsTransactions()) {
      // Atlas: both writes happen together or not at all.
      const session = await mongoose.startSession();
      try {
        await session.withTransaction(async () => {
          const [report] = await Report.create([reportDoc], { session });
          reportId = report._id;
          await removeFollowUp(session);
        });
      } finally {
        await session.endSession();
      }
    } else {
      // Single local MongoDB server (no transactions): create the report, then remove the follow-up.
      // If removing the follow-up fails, the report just created is undone so nothing is half-moved.
      const report = await Report.create(reportDoc);
      reportId = report._id;
      try {
        await removeFollowUp();
      } catch (e) {
        await Report.deleteOne({ _id: report._id });
        throw e;
      }
    }
  } catch (e) {
    if (e.code === 11000) return res.status(409).json({ message: 'This activity has already been entered for this Jamaat in Report.' });
    throw e;
  }

  const item = await Report.findById(reportId).populate(POPULATE).lean();
  const label = `${activityLabel(item)} in ${item.jamaat?.name} (${item.jamiat?.name})`;
  await audit(req, { action: 'CREATE', entity: 'Report', entityId: item._id, summary: `Added ${label} from Ready for Report`, after: reportSnapshot(item) });
  await audit(req, { action: 'DELETE', entity: 'Follow-up', entityId: before._id, summary: `Moved ${label} from Follow-up to Report`, before: followUpSnapshot(before) });
  res.status(201).json({ item });
});

export default router;
