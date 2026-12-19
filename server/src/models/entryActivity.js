import mongoose from 'mongoose';

const { ObjectId } = mongoose.Schema.Types;

/**
 * Details of one ticked answer: the JC's own date and description (Follow-up answers, and remarks), and
 * other answers typed for it (Report and Follow-up), each "in place of" another answer of the same list.
 * An other answer is shown with its In place of answer but never counted as that answer.
 */
const answerDetailSchema = new mongoose.Schema(
  {
    answer: { type: String, trim: true },
    date: { type: Date, default: null },
    description: { type: String, trim: true, default: '' },
    others: [
      {
        _id: false,
        text: { type: String, trim: true },
        inPlaceOf: { type: String, trim: true },
        // Follow-up: planned date; Report: date (not in the future). Optional.
        date: { type: Date, default: null },
      },
    ],
  },
  { _id: false }
);

/**
 * Activity fields shared by Report and Follow-up.
 *
 * An entry is either:
 *  - a listed activity:   activity = <Activity id>
 *  - a new activity:      customActivity = 'Walkathon', optionally inPlaceOf = <Activity id> (e.g. done instead of ITNC)
 *
 * activityKey identifies "the same activity" for the duplicate rule
 * (one entry per Jamaat per activity, any date):
 *  - 'a:<activityId>'  for a listed activity, or a new activity done in place of that activity
 *  - 'c:<lowercase name>' for a new activity not mapped to any listed activity
 */
/** Picked answers (or remarks) of the activity itself. */
const pickSchema = () =>
  new mongoose.Schema(
    {
      answers: [{ type: String, trim: true }],
      // Legacy: the built-in "Other" answer is no longer offered; old entries keep it (and can untick it).
      other: { type: Boolean, default: false },
      otherDescription: { type: String, trim: true, default: '' },
      otherIssues: { type: String, trim: true, default: '' },
      details: [answerDetailSchema],
    },
    { _id: false }
  );

/** Picked answers (or remarks) of one sub activity. */
const subPickFields = () => ({
  _id: false,
  subActivity: { type: ObjectId },
  name: { type: String, trim: true },
  answers: [{ type: String, trim: true }],
  other: { type: Boolean, default: false },
  otherDescription: { type: String, trim: true, default: '' },
  otherIssues: { type: String, trim: true, default: '' },
  details: [answerDetailSchema],
});

export const activityFields = {
  activity: { type: ObjectId, ref: 'Activity', default: null, index: true },
  customActivity: { type: String, trim: true, default: '' },
  inPlaceOf: { type: ObjectId, ref: 'Activity', default: null, index: true },
  // Category picked by the JC for a new activity (listed activities carry their own category).
  customCategory: { type: String, default: '' },
  activityKey: { type: String },
  // Answers to the activity itself (listed activities only), stored as text like subAnswers. null = none.
  activityAnswers: {
    type: pickSchema(),
    default: null,
  },
  // Remarks picked from the activity's remark list (same shape as activityAnswers; "other" unused). null = none.
  activityRemarks: {
    type: pickSchema(),
    default: null,
  },
  // Answers to the activity's sub activities (listed activities only). Name and answers are stored as text,
  // so entries keep them even if the Super Admin later renames or removes a sub activity / answer.
  subAnswers: [subPickFields()],
  // Remarks picked for the sub activities (same shape as subAnswers; "other" unused).
  subRemarks: [subPickFields()],
  // Soft delete: entries are never removed from the database.
  isDeleted: { type: Boolean, default: false, index: true },
  deletedAt: { type: Date, default: null },
  deletedBy: { type: ObjectId, ref: 'User', default: null },
};

/** Filter for entries that are not soft-deleted (older entries may lack the field). */
export const NOT_DELETED = { isDeleted: { $ne: true } };

/**
 * One live entry per Jamaat per activity. Deleted entries and older entries
 * without a key are not constrained.
 */
export function addDuplicateIndex(schema) {
  schema.index(
    { jamaat: 1, activityKey: 1 },
    {
      name: 'uniq_live_jamaat_activity',
      unique: true,
      partialFilterExpression: { activityKey: { $type: 'string' }, isDeleted: false },
    }
  );
}

/** Human-readable activity label, e.g. "ITNC" or "Walkathon (in place of ITNC)". */
export function activityLabel(doc) {
  if (!doc.customActivity) return doc.activity?.name || '';
  return doc.inPlaceOf?.name ? `${doc.customActivity} (in place of ${doc.inPlaceOf.name})` : doc.customActivity;
}

/**
 * Category of an entry (needs activity / inPlaceOf populated with `category`).
 * Older new-activity entries without a picked category fall back to their "in place of" activity.
 */
export function entryCategory(doc) {
  if (!doc.customActivity) return doc.activity?.category || '';
  return doc.customCategory || doc.inPlaceOf?.category || '';
}

/**
 * Mongo filter for entries of one category, matching entryCategory().
 * @param {string} category
 * @param {import('mongoose').Types.ObjectId[]} activityIds  listed activities in that category
 */
export function categoryFilter(category, activityIds) {
  return {
    $or: [
      { activity: { $in: activityIds } },
      { customActivity: { $nin: ['', null] }, customCategory: category },
      { customActivity: { $nin: ['', null] }, customCategory: { $in: ['', null] }, inPlaceOf: { $in: activityIds } },
    ],
  };
}

/**
 * Prepares entries created by older versions: sets isDeleted=false and the duplicate-rule key.
 * If an older entry duplicates another live one, it is kept unchanged but without a key.
 * Nothing is ever deleted.
 */
export async function backfillEntries(Model) {
  const docs = await Model.find({
    $or: [{ isDeleted: { $exists: false } }, { activityKey: { $exists: false }, activity: { $ne: null } }],
  })
    .select('_id activity activityKey isDeleted')
    .lean();

  let duplicates = 0;
  for (const d of docs) {
    const set = { isDeleted: d.isDeleted ?? false };
    if (!d.activityKey && d.activity) set.activityKey = `a:${d.activity}`;
    try {
      await Model.updateOne({ _id: d._id }, { $set: set });
    } catch (e) {
      if (e.code !== 11000) throw e;
      duplicates++;
      await Model.updateOne({ _id: d._id }, { $set: { isDeleted: set.isDeleted }, $unset: { activityKey: 1 } });
    }
  }
  if (duplicates) {
    console.warn(`! ${Model.modelName}: ${duplicates} older duplicate entr${duplicates === 1 ? 'y' : 'ies'} kept unchanged`);
  }
}
