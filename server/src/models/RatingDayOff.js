import mongoose from 'mongoose';

const { ObjectId } = mongoose.Schema.Types;

/** A day the Super Admin removed from the ratings (e.g. a holiday), with the reason. Sundays never need one. */
const ratingDayOffSchema = new mongoose.Schema(
  {
    date: { type: String, required: true, unique: true, match: /^\d{4}-\d{2}-\d{2}$/ },
    reason: { type: String, required: true, trim: true, maxlength: 200 },
    createdBy: { type: ObjectId, ref: 'User', required: true },
  },
  { timestamps: true }
);

export default mongoose.model('RatingDayOff', ratingDayOffSchema);
