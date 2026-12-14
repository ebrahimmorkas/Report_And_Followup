import mongoose from 'mongoose';

/** Activity categories. */
export const CATEGORIES = ['Tibb', 'Riyadah', 'Nazafat', 'Project'];

const activitySchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true },
    category: { type: String, enum: [...CATEGORIES, null], default: null },
    showInReport: { type: Boolean, default: false },
    showInFollowUp: { type: Boolean, default: false },
    isActive: { type: Boolean, default: true },
    // Optional answers of the activity itself; description is seen only by the Super Admin.
    // "Other" is always offered too (not stored here).
    answers: [
      {
        text: { type: String, required: true, trim: true },
        description: { type: String, trim: true, default: '' },
      },
    ],
    // Optional sub activities, each with its own answers. "Other" is always offered too (not stored here).
    subActivities: [
      {
        name: { type: String, required: true, trim: true },
        answers: [{ type: String, trim: true }],
      },
    ],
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
