import mongoose from 'mongoose';

const jamaatSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true },
    jamiat: { type: mongoose.Schema.Types.ObjectId, ref: 'Jamiat', required: true, index: true },
    isActive: { type: Boolean, default: true },
    // Four-letter location code of the Hifz-us-Sehhat app (e.g. INDA). Optional; unique when set.
    code: { type: String, uppercase: true, trim: true },
  },
  { timestamps: true }
);

jamaatSchema.index({ jamiat: 1, name: 1 }, { unique: true, collation: { locale: 'en', strength: 2 } });
jamaatSchema.index({ code: 1 }, { unique: true, partialFilterExpression: { code: { $type: 'string' } } });

export default mongoose.model('Jamaat', jamaatSchema);
