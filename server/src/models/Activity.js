import mongoose from 'mongoose';

/** Activity categories. */
export const CATEGORIES = ['Tibb', 'Riyadah', 'Nazafat', 'Project'];

/** Date setting of an activity's Report / Follow-up date. */
export const DATE_MODES = ['required', 'optional', 'hidden'];

/** One text box rule: default mode + a different mode for chosen activity answers (by answer text). */
const textRuleSchema = new mongoose.Schema(
  {
    mode: { type: String, enum: DATE_MODES, default: 'optional' },
    byAnswer: [{ _id: false, answer: { type: String, trim: true }, mode: { type: String, enum: DATE_MODES } }],
  },
  { _id: false }
);

/** Follow-up only: whether a ticked answer gets its own date and description box. */
const answerModeSchema = new mongoose.Schema(
  {
    answer: { type: String, trim: true },
    dateMode: { type: String, enum: DATE_MODES, default: 'hidden' },
    descriptionMode: { type: String, enum: DATE_MODES, default: 'hidden' },
    // Report and Follow-up: rows of "other answer + in place of + date" when this answer is ticked.
    otherMode: { type: String, enum: DATE_MODES, default: 'hidden' },
  },
  { _id: false }
);

/** One predefined answer (or remark) of an activity. Its description is seen only by the Super Admin. */
const answerItemSchema = new mongoose.Schema({
  text: { type: String, required: true, trim: true },
  description: { type: String, trim: true, default: '' },
  combinable: { type: Boolean, default: false },
  combinesWithAll: { type: Boolean, default: true },
  combinesWith: [{ type: String, trim: true }],
  // The JC's own date / description for this answer when it is ticked (default hidden).
  // Activity answers: Follow-up only. Remarks: Follow-up and Report.
  dateMode: { type: String, enum: DATE_MODES, default: 'hidden' },
  descriptionMode: { type: String, enum: DATE_MODES, default: 'hidden' },
  // Report and Follow-up: when ticked, the JC can type other answers, each "in place of" another answer
  // of this list, with an optional date (e.g. for an answer "Any other answer").
  otherMode: { type: String, enum: DATE_MODES, default: 'hidden' },
});

/** A sub activity's remarks: same rules as its answers (pick one, combinable ones, date / description). */
const remarkGroupSchema = new mongoose.Schema(
  {
    answers: [{ type: String, trim: true }],
    combinable: [{ type: String, trim: true }],
    combineRules: [{ _id: false, answer: { type: String, trim: true }, with: [{ type: String, trim: true }] }],
    answerModes: [answerModeSchema],
  },
  { _id: false }
);

const activitySchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true },
    category: { type: String, enum: [...CATEGORIES, null], default: null },
    showInReport: { type: Boolean, default: false },
    showInFollowUp: { type: Boolean, default: false },
    isActive: { type: Boolean, default: true },
    // Optional answers of the activity itself; description is seen only by the Super Admin.
    // The JC picks ONE answer; answers marked combinable can also be ticked alongside it (and each other).
    // A combinable answer goes with every other answer (combinesWithAll, also answers added later), or only
    // with the answers in combinesWith. Two answers go together only if neither one's list forbids the other.
    answers: [answerItemSchema],
    // Optional predefined remarks (not linked to the answers): same rules as answers, in Report and Follow-up.
    remarks: [answerItemSchema],
    // Optional sub activities, each with its own answers (same one-answer rule).
    // combinable = the answers (texts, from `answers`) that may be ticked together with others.
    // combineRules = a combinable answer that goes only with some answers; one without a rule goes with all.
    subActivities: [
      {
        name: { type: String, required: true, trim: true },
        answers: [{ type: String, trim: true }],
        combinable: [{ type: String, trim: true }],
        combineRules: [{ _id: false, answer: { type: String, trim: true }, with: [{ type: String, trim: true }] }],
        // Date / description boxes (Follow-up only) and other answer rows per answer (answers not listed: all hidden).
        answerModes: [answerModeSchema],
        // The sub activity's own remarks.
        remarks: { type: remarkGroupSchema, default: () => ({}) },
      },
    ],
    // Main date of entries of this activity: required (default), optional, or hidden (no date box; dates saved
    // earlier are kept). Report = conducted date, Follow-up = planned date.
    reportDateMode: { type: String, enum: DATE_MODES, default: 'required' },
    followUpDateMode: { type: String, enum: DATE_MODES, default: 'required' },
    // Text boxes of entries (Follow-up: description, issues; Report: remarks): default mode plus a different
    // mode for chosen activity answers (see utils/fieldRules.js). Default optional = as before.
    textFieldRules: {
      description: { type: textRuleSchema, default: () => ({}) },
      issues: { type: textRuleSchema, default: () => ({}) },
      remarks: { type: textRuleSchema, default: () => ({}) },
    },
    // Set when the Super Admin moves the activity from Follow-up to Report: Report ticked ON (was OFF), or
    // Follow-up ticked OFF while Report stays ON. Cleared when Report is ticked OFF or Follow-up ticked ON again.
    // Follow-ups of such activities appear only in the JC's "Ready for Report" list.
    movedToReportAt: { type: Date, default: null },
    // Public dashboard link (no login): /dashboard/<token>. A new token makes the old link stop working;
    // dashboardEnabled = false turns the link off.
    dashboardToken: { type: String, default: null },
    dashboardEnabled: { type: Boolean, default: false },
    // Optional Follow-up "planned date" set by the Super Admin; pre-fills new rows in Follow-up Bulk.
    followUpDate: { type: Date, default: null },
    // Optional Report "conducted date" set by the Super Admin; pre-fills new rows in Report Bulk (not in the future).
    reportDate: { type: Date, default: null },
  },
  { timestamps: true }
);

activitySchema.index({ name: 1 }, { unique: true, collation: { locale: 'en', strength: 2 } });
activitySchema.index({ dashboardToken: 1 }, { unique: true, partialFilterExpression: { dashboardToken: { $type: 'string' } } });

export default mongoose.model('Activity', activitySchema);
