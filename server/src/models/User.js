import mongoose from 'mongoose';

export const ROLES = { SUPER_ADMIN: 'SUPER_ADMIN', JC: 'JC' };

export const ACCESS_MODULES = ['report', 'followup'];
export const ACCESS_PERMS = ['create', 'read', 'update', 'delete'];

/**
 * Limited access to a Jamiat held (with full access) by another JC: only some activities and/or
 * categories, in Report and/or Follow-up, with chosen permissions, optionally until an end date.
 * One grant per Jamiat. Full access (`jamiats`) always wins over a grant for the same Jamiat.
 */
const limitedAccessSchema = new mongoose.Schema(
  {
    jamiat: { type: mongoose.Schema.Types.ObjectId, ref: 'Jamiat', required: true },
    activities: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Activity' }],
    categories: [{ type: String }],
    modules: [{ type: String, enum: ACCESS_MODULES }],
    perms: {
      create: { type: Boolean, default: false },
      read: { type: Boolean, default: false },
      update: { type: Boolean, default: false },
      delete: { type: Boolean, default: false },
    },
    // Last day of access (UTC midnight of that date, inclusive). null = until removed.
    endDate: { type: Date, default: null },
  },
  { _id: false }
);

const userSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true },
    mobile: { type: String, required: true, unique: true, match: /^\d{10}$/ },
    password: { type: String, required: true, select: false },
    role: { type: String, enum: Object.values(ROLES), default: ROLES.JC },
    // Full access. Several JCs may share a Jamiat (Super Admin chooses transfer or share).
    jamiats: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Jamiat' }],
    limitedAccess: { type: [limitedAccessSchema], default: [] },
    // Extra Hifz Us Sehhat access given in the user form: Jamiats whose listed Hifz Jamaats this user may
    // work on even without full access to the Jamiat (full-access Jamiats get Hifz Us Sehhat automatically).
    hifzJamiats: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Jamiat' }],
    // Extra Hifz Us Sehhat access to particular Jamaats only (must also be on the Hifz list to be usable).
    hifzJamaats: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Jamaat' }],
    isActive: { type: Boolean, default: true },
    passwordChangedAt: { type: Date },
  },
  { timestamps: true }
);

export default mongoose.model('User', userSchema);
