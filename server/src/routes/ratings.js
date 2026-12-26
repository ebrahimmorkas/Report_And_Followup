import { Router } from 'express';
import RatingDayOff from '../models/RatingDayOff.js';
import Setting from '../models/Setting.js';
import { isSuperAdmin, requireRole } from '../middleware/auth.js';
import { ROLES } from '../models/User.js';
import { audit } from '../utils/audit.js';
import { formatDate, parseDateOnly } from '../utils/dates.js';
import { TARGET_KEY, getDailyTarget, isSunday, isTarget, monthRatings } from '../utils/ratings.js';

const router = Router();
const adminOnly = requireRole(ROLES.SUPER_ADMIN);

// Super Admin: every JC. JC: only their own rating.
router.get('/', async (req, res) => {
  const data = await monthRatings(req.query.month, isSuperAdmin(req.user) ? undefined : req.user._id);
  if (data.error) return res.status(400).json({ message: data.error });
  res.setHeader('Cache-Control', 'no-store');
  res.json(data);
});

const snap = (n) => ({ 'Expected calls per day': n });

router.put('/target', adminOnly, async (req, res) => {
  const { dailyTarget } = req.body || {};
  if (!isTarget(dailyTarget)) return res.status(400).json({ message: 'Calls per day must be a whole number from 1 to 1000' });
  const before = await getDailyTarget();
  await Setting.findOneAndUpdate({ key: TARGET_KEY }, { value: dailyTarget }, { upsert: true });
  await audit(req, { action: 'UPDATE', entity: 'Settings', summary: 'Changed rating target', before: snap(before), after: snap(dailyTarget) });
  res.json({ dailyTarget });
});

const dayText = (d) => formatDate(`${d.date}T00:00:00Z`);
const daySnap = (d) => ({ Date: dayText(d), Reason: d.reason });

router.post('/days-off', adminOnly, async (req, res) => {
  const { date } = req.body || {};
  const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim() : '';
  if (!parseDateOnly(date)) return res.status(400).json({ message: 'Choose a valid date' });
  if (isSunday(date)) return res.status(400).json({ message: 'Sundays are already left out' });
  if (!reason) return res.status(400).json({ message: 'Enter the reason for removing this day' });
  if (reason.length > 200) return res.status(400).json({ message: 'The reason can have at most 200 characters' });
  let day;
  try {
    day = await RatingDayOff.create({ date, reason, createdBy: req.user._id });
  } catch (e) {
    if (e.code === 11000) return res.status(409).json({ message: 'This day is already removed' });
    throw e;
  }
  await audit(req, { action: 'CREATE', entity: 'Settings', entityId: day._id, summary: `Removed ${dayText(day)} from ratings: ${reason}`, after: daySnap(day) });
  res.status(201).json({ day: { date: day.date, reason: day.reason } });
});

router.delete('/days-off/:date', adminOnly, async (req, res) => {
  const day = await RatingDayOff.findOneAndDelete({ date: String(req.params.date) });
  if (!day) return res.status(404).json({ message: 'This day is not removed' });
  await audit(req, { action: 'DELETE', entity: 'Settings', entityId: day._id, summary: `Added ${dayText(day)} back to ratings`, before: daySnap(day) });
  res.json({ ok: true });
});

export default router;
