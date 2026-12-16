import mongoose from 'mongoose';

const { ObjectId } = mongoose.Schema.Types;

export const YES_NO = ['', 'Yes', 'No'];

/** The three checks the portal team ticks, in the order they are shown. */
export const CHECKS = ['uploaded', 'disbursed', 'repaid'];
export const CHECK_LABELS = { uploaded: 'Uploaded', disbursed: 'Disbursed', repaid: 'Repaid' };

const isApp = function () {
  return this.source !== 'app';
};

/** One tick: when, and by whom. Missing = not ticked. A tick is final (never unticked here). */
const checkSchema = new mongoose.Schema(
  {
    at: { type: Date, required: true },
    by: { type: ObjectId, ref: 'User', required: true },
    byName: { type: String, default: '' },
  },
  { _id: false }
);

/**
 * A Hifz Us Sehhat case.
 *
 * source 'app' (from 2026-12): sent by the Saifee Hifz-us-Sehhat app with its case number and four-letter
 *   location code. It belongs to the Jamaat that carries that code (Jamaat.code); while no Jamaat has the
 *   code, jamiat / jamaat are empty ("Not linked"). JCs tick the three checks and add remarks; they do not
 *   create, edit or delete these cases.
 * source 'manual' (older cases, the field is missing on them): typed by JCs before the app integration.
 *   They are hidden from the screens but never deleted.
 */
const hifzCaseSchema = new mongoose.Schema(
  {
    source: { type: String, enum: ['manual', 'app'], default: 'manual', index: true },
    jamiat: { type: ObjectId, ref: 'Jamiat', required: isApp, default: null, index: true },
    jamaat: { type: ObjectId, ref: 'Jamaat', required: isApp, default: null, index: true },
    caseNumber: { type: String, trim: true, default: '' },

    // App cases
    locationCode: { type: String, default: '', index: true },
    locationName: { type: String, default: '' },
    submittedAt: { type: Date, default: null },
    checks: {
      uploaded: { type: checkSchema, default: undefined },
      disbursed: { type: checkSchema, default: undefined },
      repaid: { type: checkSchema, default: undefined },
    },

    // Manual (older) cases
    caseRaised: { type: String, enum: YES_NO, default: '' },
    uploadedOnUmoor: { type: String, enum: YES_NO, default: '' },
    description: { type: String, trim: true, default: '' },

    createdBy: { type: ObjectId, ref: 'User', required: isApp, default: null },
    updatedBy: { type: ObjectId, ref: 'User' },
    isDeleted: { type: Boolean, default: false, index: true },
    deletedAt: { type: Date, default: null },
    deletedBy: { type: ObjectId, ref: 'User', default: null },
  },
  { timestamps: true }
);

// The app's case number is the key of the integration: one case per number.
hifzCaseSchema.index({ caseNumber: 1 }, { unique: true, partialFilterExpression: { source: 'app' } });

export default mongoose.model('HifzCase', hifzCaseSchema);
