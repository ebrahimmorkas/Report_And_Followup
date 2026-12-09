import { Router } from 'express';
import Setting from '../models/Setting.js';
import { requireRole } from '../middleware/auth.js';
import { ROLES } from '../models/User.js';
import { audit } from '../utils/audit.js';
import { getPortal, PORTAL_KEY } from '../utils/portal.js';

const router = Router();
const yesNo = (v) => (v ? 'Yes' : 'No');
const snap = (p) => ({ 'Show Report': yesNo(p.showReport), 'Show Follow-up': yesNo(p.showFollowUp) });

// Everyone signed in: the JC menu is built from this.
router.get('/portal', async (req, res) => {
  res.json({ portal: await getPortal() });
});

router.put('/portal', requireRole(ROLES.SUPER_ADMIN), async (req, res) => {
  const body = req.body || {};
  if (typeof body.showReport !== 'boolean' || typeof body.showFollowUp !== 'boolean') {
    return res.status(400).json({ message: 'Invalid settings' });
  }
  const before = await getPortal();
  const portal = { showReport: body.showReport, showFollowUp: body.showFollowUp };
  await Setting.findOneAndUpdate({ key: PORTAL_KEY }, { value: portal }, { upsert: true });
  await audit(req, { action: 'UPDATE', entity: 'Settings', summary: 'Changed JC portal settings', before: snap(before), after: snap(portal) });
  res.json({ portal });
});

export default router;
