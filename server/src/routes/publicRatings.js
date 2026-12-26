import { Router } from 'express';
import cors from 'cors';
import rateLimit from 'express-rate-limit';
import { monthRatings } from '../utils/ratings.js';

/**
 * Ratings for other websites: no login, readable from any site, GET only.
 * GET /api/public/ratings?month=YYYY-MM (default: the current month). Never add mobile numbers here.
 */
const router = Router();

router.use(cors({ origin: '*', methods: ['GET'] }));
router.use((req, res, next) => {
  if (req.method === 'GET' || req.method === 'HEAD') return next();
  res.setHeader('Allow', 'GET');
  res.status(405).json({ message: 'Only GET is allowed' });
});
router.use(
  rateLimit({
    windowMs: 60 * 1000,
    limit: 60,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    message: { message: 'Too many requests, please wait a minute' },
  })
);

router.get('/', async (req, res) => {
  const data = await monthRatings(req.query.month);
  if (data.error) return res.status(400).json({ message: data.error });
  res.setHeader('Cache-Control', 'no-store');
  res.json({
    month: data.month,
    final: data.final,
    workingDays: data.workingDays,
    ratings: data.ratings.map(({ id, name, followUpCalls, reportCalls, calls, target, rating, outOf }) => ({
      id, name, followUpCalls, reportCalls, calls, target, rating, outOf,
    })),
  });
});

export default router;
