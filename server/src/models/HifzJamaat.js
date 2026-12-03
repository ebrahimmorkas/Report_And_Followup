import mongoose from 'mongoose';

const { ObjectId } = mongoose.Schema.Types;

/**
 * Hifz Us Sehhat access list: the Jamaats (and so their Jamiats) that get the Hifz Us Sehhat portal.
 * Filled by the Super Admin's Excel upload (Jamiat | Jamaat, replaces the list) or one Jamaat at a time on screen.
 * Removing a Jamaat only sets isActive = false, so nothing is deleted; its cases stay in the database.
 */
const hifzJamaatSchema = new mongoose.Schema(
  {
    jamaat: { type: ObjectId, ref: 'Jamaat', required: true, unique: true },
    jamiat: { type: ObjectId, ref: 'Jamiat', required: true, index: true },
    isActive: { type: Boolean, default: true, index: true },
  },
  { timestamps: true }
);

export default mongoose.model('HifzJamaat', hifzJamaatSchema);
