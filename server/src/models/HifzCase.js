import mongoose from 'mongoose';

const { ObjectId } = mongoose.Schema.Types;

export const YES_NO = ['', 'Yes', 'No'];

/**
 * A Hifz Us Sehhat case entered by a JC for one Jamaat. One live case per Jamaat (checked in routes/hifz.js).
 * Nothing but the Jamaat is required. Case number and "uploaded on Umoor Iqtesadiyah" only apply
 * when Case raised = Yes (cleared otherwise). Deleting is a soft delete (Super Admin can restore).
 */
const hifzCaseSchema = new mongoose.Schema(
  {
    jamiat: { type: ObjectId, ref: 'Jamiat', required: true, index: true },
    jamaat: { type: ObjectId, ref: 'Jamaat', required: true, index: true },
    caseRaised: { type: String, enum: YES_NO, default: '' },
    caseNumber: { type: String, trim: true, default: '' },
    uploadedOnUmoor: { type: String, enum: YES_NO, default: '' },
    description: { type: String, trim: true, default: '' },
    createdBy: { type: ObjectId, ref: 'User', required: true },
    updatedBy: { type: ObjectId, ref: 'User' },
    isDeleted: { type: Boolean, default: false, index: true },
    deletedAt: { type: Date, default: null },
    deletedBy: { type: ObjectId, ref: 'User', default: null },
  },
  { timestamps: true }
);

export default mongoose.model('HifzCase', hifzCaseSchema);
