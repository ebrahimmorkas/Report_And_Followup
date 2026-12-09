import Setting from '../models/Setting.js';
import { ROLES } from '../models/User.js';

/**
 * What the JC portal shows (Super Admin > Settings). Hidden modules are removed from the JC menu and
 * refused by the server for JCs; data is never touched, and the Super Admin and public dashboards are unaffected.
 * "Ready for Report" needs both Report and Follow-up.
 */
export const PORTAL_KEY = 'jcPortal';
export const PORTAL_DEFAULTS = { showReport: true, showFollowUp: true };

export async function getPortal() {
  const s = await Setting.findOne({ key: PORTAL_KEY }).lean();
  const v = s?.value && typeof s.value === 'object' ? s.value : {};
  return {
    showReport: v.showReport !== false,
    showFollowUp: v.showFollowUp !== false,
  };
}

const LABEL = { report: 'Report', followup: 'Follow-up', ready: 'Ready for Report' };

/** Express middleware: refuses JC requests to a module the Super Admin has hidden. */
export const requireShown = (module) => async (req, res, next) => {
  if (req.user?.role === ROLES.SUPER_ADMIN) return next();
  const p = await getPortal();
  const shown = module === 'report' ? p.showReport : module === 'followup' ? p.showFollowUp : p.showReport && p.showFollowUp;
  if (!shown) return res.status(403).json({ message: `${LABEL[module]} is not available right now.` });
  next();
};
