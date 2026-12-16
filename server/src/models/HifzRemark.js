import mongoose from 'mongoose';

const { ObjectId } = mongoose.Schema.Types;

/**
 * A follow-up remark on a Hifz Us Sehhat app case, written by a JC.
 * Remarks can only be added: never edited or deleted (the Hifz-us-Sehhat app fetches them by
 * `remark_id` = "r-<_id>" and relies on them never changing).
 */
const hifzRemarkSchema = new mongoose.Schema(
  {
    case: { type: ObjectId, ref: 'HifzCase', required: true, index: true },
    text: { type: String, required: true, trim: true },
    writtenBy: { type: ObjectId, ref: 'User', required: true },
    writtenByName: { type: String, default: '' },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

// The app reads remarks "changed since" a time, oldest first, a page at a time.
hifzRemarkSchema.index({ createdAt: 1, _id: 1 });

export default mongoose.model('HifzRemark', hifzRemarkSchema);
