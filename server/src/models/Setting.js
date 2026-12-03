import mongoose from 'mongoose';

/** Small app-wide settings edited by the Super Admin (e.g. the Hifz Us Sehhat explanation text). */
const settingSchema = new mongoose.Schema(
  {
    key: { type: String, required: true, unique: true },
    value: { type: mongoose.Schema.Types.Mixed, default: '' },
  },
  { timestamps: true }
);

export default mongoose.model('Setting', settingSchema);
