import 'dotenv/config';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import express from 'express';
import cookieParser from 'cookie-parser';
import cors from 'cors';
import helmet from 'helmet';
import { connectDB } from './config/db.js';
import { requireAuth, requireRole } from './middleware/auth.js';
import { ROLES } from './models/User.js';
import authRoutes from './routes/auth.js';
import userRoutes from './routes/users.js';
import activityRoutes from './routes/activities.js';
import masterRoutes from './routes/masters.js';
import reportRoutes from './routes/reports.js';
import followUpRoutes from './routes/followups.js';
import readyForReportRoutes from './routes/readyForReport.js';
import hifzRoutes from './routes/hifz.js';
import dashboardRoutes from './routes/dashboard.js';
import settingsRoutes from './routes/settings.js';
import { requireShown } from './utils/portal.js';
import Report from './models/Report.js';
import FollowUp from './models/FollowUp.js';
import AuditLog from './models/AuditLog.js';
import auditRoutes from './routes/audit.js';
import jcWorkRoutes from './routes/jcWork.js';
import ratingRoutes from './routes/ratings.js';
import publicRatingRoutes from './routes/publicRatings.js';
import { backfillEntries } from './models/entryActivity.js';
import { startKeepAlive } from './utils/keepAlive.js';
import { initRealtime } from './utils/realtime.js';
import Activity from './models/Activity.js';
import hifzIntegrationRoutes from './routes/hifzIntegration.js';
import { startHifzSender } from './utils/hifzIntegration.js';

/**
 * Brings indexes in line with the current schema (only index definitions change, never data),
 * then prepares entries saved by older versions.
 */
async function prepareEntries() {
  for (const Model of [Report, FollowUp]) {
    try {
      await Model.syncIndexes();
      await backfillEntries(Model);
    } catch (err) {
      console.warn(`! Could not prepare ${Model.modelName}:`, err.message);
    }
  }
  await AuditLog.init().catch((err) => console.warn('! Audit log indexes:', err.message));

  // Activities created before categories existed were all Tibb (confirmed by the user).
  // Only adds the missing field; activities that already have a category are untouched.
  const { modifiedCount } = await Activity.updateMany({ category: { $exists: false } }, { $set: { category: 'Tibb' } });
  if (modifiedCount) console.log(`✓ ${modifiedCount} existing activit${modifiedCount === 1 ? 'y' : 'ies'} set to category Tibb`);
}

if (!process.env.JWT_SECRET) {
  console.error('JWT_SECRET is not set in .env');
  process.exit(1);
}

const app = express();
// Number of proxies in front of the app, so req.ip is the visitor's real IP (used by the login rate limit).
// Render alone = 1; Vercel (forwarding /api) + Render = 2.
app.set('trust proxy', Number(process.env.TRUST_PROXY) || 1);
app.use(helmet());
// Ratings for other websites: no login, GET only. Before the app's own CORS rules, as any site may read it.
app.use('/api/public/ratings', publicRatingRoutes);
if (process.env.CLIENT_ORIGIN) {
  app.use(cors({ origin: process.env.CLIENT_ORIGIN.split(','), credentials: true }));
}
app.use(
  express.json({
    limit: '100kb',
    // The Hifz-us-Sehhat app signs the exact bytes it sends, so keep them for checking the signature.
    verify: (req, res, buf) => {
      if (req.originalUrl.startsWith('/api/integration/')) req.rawBody = buf.toString('utf8');
    },
  })
);
app.use(cookieParser());

app.get('/api/health', (req, res) => res.json({ ok: true }));
app.use('/api/auth', authRoutes);
app.use('/api/users', requireAuth, requireRole(ROLES.SUPER_ADMIN), userRoutes);
app.use('/api/activities', requireAuth, activityRoutes);
app.use('/api/masters', requireAuth, masterRoutes);
app.use('/api/reports', requireAuth, requireShown('report'), reportRoutes);
app.use('/api/followups', requireAuth, requireShown('followup'), followUpRoutes);
app.use('/api/ready-for-report', requireAuth, requireRole(ROLES.JC), requireShown('ready'), readyForReportRoutes);
app.use('/api/settings', requireAuth, settingsRoutes);
app.use('/api/ratings', requireAuth, ratingRoutes);
app.use('/api/hifz', requireAuth, hifzRoutes);
app.use('/api/audit', requireAuth, requireRole(ROLES.SUPER_ADMIN), auditRoutes);
app.use('/api/jc-work', requireAuth, requireRole(ROLES.SUPER_ADMIN), jcWorkRoutes);
// Public activity dashboard: no login, only a secret link the Super Admin shares.
app.use('/api/public/dashboard', dashboardRoutes);
// Saifee Hifz-us-Sehhat app: no login, every request signed with a shared secret.
app.use('/api/integration/hifz', hifzIntegrationRoutes);
app.use('/api', (req, res) => res.status(404).json({ message: 'Not found' }));

// In production, serve the built React app.
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const clientDist = path.resolve(__dirname, '../../client/dist');
if (fs.existsSync(clientDist)) {
  app.use(express.static(clientDist));
  app.use((req, res, next) => {
    if (req.method !== 'GET') return next();
    res.sendFile(path.join(clientDist, 'index.html'));
  });
}

// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  console.error(err);
  if (err.type === 'entity.parse.failed') return res.status(400).json({ message: 'Invalid JSON body' });
  res.status(err.status || 500).json({ message: err.status ? err.message : 'Something went wrong' });
});

const port = Number(process.env.PORT) || 5000;
connectDB()
  .then(prepareEntries)
  .then(() =>
    initRealtime(app.listen(port, () => {
      console.log(`Server running on http://localhost:${port}`);
      // Stops Render's free plan from putting the server to sleep (does nothing elsewhere).
      startKeepAlive();
      // Sends JCs' ticks to the Hifz-us-Sehhat app, retrying failures for 24 hours.
      startHifzSender();
    }))
  )
  .catch((err) => {
    console.error('Failed to start:', err.message);
    process.exit(1);
  });
