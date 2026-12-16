import mongoose from 'mongoose';
import { CHECKS } from './HifzCase.js';

const { ObjectId } = mongoose.Schema.Types;

/**
 * A tick waiting to be (or already) sent to the Hifz-us-Sehhat app. One row per tick; its
 * `event_id` is "p-<_id>", so a repeat of the same row is ignored by the app.
 *
 * status: pending (not sent yet, or will be retried at nextAttemptAt)
 *         sent    (the app answered 200; `applied` is what it said)
 *         failed  (the app refused it for good: unknown case / malformed, or 24 hours of retries ran out)
 */
const hifzOutboxSchema = new mongoose.Schema(
  {
    case: { type: ObjectId, ref: 'HifzCase', required: true, index: true },
    caseNo: { type: String, required: true },
    check: { type: String, enum: CHECKS, required: true },
    occurredAt: { type: Date, required: true },
    byName: { type: String, default: '' },

    status: { type: String, enum: ['pending', 'sent', 'failed'], default: 'pending', index: true },
    attempts: { type: Number, default: 0 },
    nextAttemptAt: { type: Date, default: Date.now, index: true },
    // Start of the current 24-hour retry window (reset when the Super Admin sends it again).
    retryFrom: { type: Date, default: Date.now },
    lastAttemptAt: { type: Date, default: null },
    lastStatus: { type: Number, default: null },
    lastError: { type: String, default: '' },
    applied: { type: Boolean, default: null },
    sentAt: { type: Date, default: null },
  },
  { timestamps: true }
);

export default mongoose.model('HifzOutbox', hifzOutboxSchema);
