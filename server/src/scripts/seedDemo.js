/**
 * Demo data for trying the app on your own computer (never on a real database).
 *
 *   npm run seed:demo
 *
 * Runs only on a MongoDB on this computer, and only when the database is empty.
 * Adds a Super Admin, 3 JCs, Jamiats / Jamaats, 2 activities (answers and remarks) with dashboard links turned on,
 * and Report / Follow-up records created and edited on the same day and on different days.
 */
import 'dotenv/config';
import crypto from 'node:crypto';
import mongoose from 'mongoose';
import bcrypt from 'bcryptjs';
import { connectDB } from '../config/db.js';
import Jamiat from '../models/Jamiat.js';
import Jamaat from '../models/Jamaat.js';
import Activity from '../models/Activity.js';
import Report from '../models/Report.js';
import FollowUp from '../models/FollowUp.js';
import AuditLog from '../models/AuditLog.js';
import User, { ROLES } from '../models/User.js';
import { activityLabel } from '../models/entryActivity.js';
import { diff } from '../utils/audit.js';
import { parseDateOnly } from '../utils/dates.js';
import { ENTRY_POPULATE } from '../routes/entryRouter.js';
import { reportConfig } from '../routes/reports.js';
import { followUpConfig } from '../routes/followups.js';

const PASSWORD = '123456';
const HOUR = 3600 * 1000;
const DAY = 24 * HOUR;
const timeZone = process.env.APP_TIMEZONE || 'Asia/Kolkata';
const now = Date.now();
const dayString = (ms) => new Intl.DateTimeFormat('en-CA', { timeZone }).format(ms);
const dateOnly = (daysAgo) => parseDateOnly(dayString(now - daysAgo * DAY));

/** Time since midnight in the app timezone. */
const [h, m, s] = new Intl.DateTimeFormat('en-GB', { timeZone, timeStyle: 'medium' }).format(now).split(':').map(Number);
const sinceMidnight = ((h * 60 + m) * 60 + s) * 1000;

/** The n-th save of a day: 10:00, 12:00, 14:00...; for today, times that have already passed. */
const saveTime = (daysAgo, n) =>
  daysAgo ? new Date(now - sinceMidnight - daysAgo * DAY + (10 + 2 * n) * HOUR) : new Date(now - sinceMidnight + (sinceMidnight * (n + 1)) / 10);

const JAMIATS = {
  MUMBAI: ['ANDHERI', 'BYCULLA', 'KURLA', 'MAROL', 'MUMBRA'],
  SURAT: ['RANDER', 'UDHNA', 'ZAMPA BAZAAR'],
  INDORE: ['NOORANI NAGAR', 'SAIFEE NAGAR', 'SIYAGANJ'],
};

const JCS = {
  murtaza: { name: 'Murtaza Demo', mobile: '9000000001', jamiats: ['MUMBAI'] },
  huzaifa: { name: 'Huzaifa Demo', mobile: '9000000002', jamiats: ['MUMBAI', 'SURAT'] },
  taher: { name: 'Taher Demo', mobile: '9000000003', jamiats: ['INDORE'] },
};

const ACTIVITIES = {
  ITNC: { answers: ['Conducted', 'Not conducted', 'Will conduct later'], remarks: ['Good response', 'Need doctor support', 'Call again'] },
  'World Diabetes Day': { answers: ['Camp done', 'Awareness session done', 'Not done'], remarks: ['High turnout', 'Low turnout', 'Need material'] },
};

// Each record: Jamaat, then its saves in order: [JC, days ago, answer no., remark no. (optional)].
// The first save creates the record, the others edit it.
const RECORDS = [
  // ITNC, Report
  ['ITNC', Report, 'ANDHERI', ['murtaza', 5, 2, 2], ['murtaza', 5, 0, 0]], // created and edited on the same day
  ['ITNC', Report, 'BYCULLA', ['murtaza', 4, 2, 2], ['murtaza', 3, 0, 0]], // edited on the next day
  ['ITNC', Report, 'KURLA', ['murtaza', 2, 1, 1]], // never edited
  ['ITNC', Report, 'MAROL', ['huzaifa', 4, 2], ['murtaza', 4, 0, 0]], // two JCs on the same day
  ['ITNC', Report, 'RANDER', ['huzaifa', 3, 2], ['huzaifa', 3, 1], ['huzaifa', 3, 1, 1]], // edited twice on the same day
  ['ITNC', Report, 'UDHNA', ['huzaifa', 1, 2, 2], ['huzaifa', 0, 0, 0]], // created yesterday, edited today
  ['ITNC', Report, 'NOORANI NAGAR', ['taher', 0, 2], ['taher', 0, 0, 0]], // both today
  ['ITNC', Report, 'SAIFEE NAGAR', ['taher', 6, 2, 2], ['taher', 4, 2, 1], ['taher', 1, 0, 0]], // three different days
  // ITNC, Follow-up
  ['ITNC', FollowUp, 'MUMBRA', ['murtaza', 2, 2, 2], ['murtaza', 1, 2, 1]],
  ['ITNC', FollowUp, 'ZAMPA BAZAAR', ['huzaifa', 0, 2, 2]],
  ['ITNC', FollowUp, 'SIYAGANJ', ['taher', 3, 2], ['taher', 3, 2, 2]],
  ['ITNC', FollowUp, 'NOORANI NAGAR', ['taher', 3, 2, 1]],
  // World Diabetes Day, Report
  ['World Diabetes Day', Report, 'ANDHERI', ['murtaza', 1, 2], ['murtaza', 1, 0, 0]],
  ['World Diabetes Day', Report, 'RANDER', ['huzaifa', 3, 2, 2], ['huzaifa', 2, 1, 1]],
  ['World Diabetes Day', Report, 'UDHNA', ['huzaifa', 0, 0, 0]],
  ['World Diabetes Day', Report, 'SIYAGANJ', ['taher', 2, 1, 1]],
  // World Diabetes Day, Follow-up
  ['World Diabetes Day', FollowUp, 'BYCULLA', ['murtaza', 1, 2, 2], ['murtaza', 0, 1, 2]],
  ['World Diabetes Day', FollowUp, 'SAIFEE NAGAR', ['taher', 2, 2], ['taher', 2, 0, 2]],
];

async function addRecord([activityName, Model, jamaatName, ...saves], { users, jamaats, activities }) {
  const cfg = Model === Report ? reportConfig : followUpConfig;
  const activity = activities[activityName];
  const jamaat = jamaats[jamaatName];
  const picks = ([, , answer, remark]) => ({
    activityAnswers: { answers: [activity.answers[answer].text] },
    activityRemarks: remark === undefined ? null : { answers: [activity.remarks[remark].text] },
  });
  const usedOnDay = {};
  const times = saves.map(([, daysAgo]) => saveTime(daysAgo, (usedOnDay[daysAgo] = (usedOnDay[daysAgo] ?? -1) + 1)));
  const last = saves.at(-1);

  const doc = new Model({
    jamiat: jamaat.jamiat,
    jamaat: jamaat._id,
    activity: activity._id,
    activityKey: `a:${activity._id}`,
    ...picks(last),
    [cfg.dateField]: dateOnly(Model === Report ? saves[0][1] : -7),
    createdBy: users[saves[0][0]]._id,
    ...(saves.length > 1 ? { updatedBy: users[last[0]]._id } : {}),
    createdAt: times[0],
    updatedAt: times.at(-1),
  });
  await doc.save({ timestamps: false });

  // The same audit entries the app writes on every save.
  const item = await Model.findById(doc._id).populate(ENTRY_POPULATE).lean();
  const label = `${activityLabel(item)} in ${item.jamaat.name} (${item.jamiat.name})`;
  const snapshots = saves.map((save) => cfg.snapshot({ ...item, ...picks(save) }));
  await AuditLog.insertMany(
    saves.map(([jc], i) => ({
      at: times[i],
      actor: users[jc]._id,
      actorName: users[jc].name,
      actorMobile: users[jc].mobile,
      action: i ? 'UPDATE' : 'CREATE',
      entity: cfg.title,
      entityId: doc._id,
      summary: `${i ? 'Edited' : 'Added'} ${label}`,
      before: i ? snapshots[i - 1] : null,
      after: snapshots[i],
      changes: i ? diff(snapshots[i - 1], snapshots[i]) : [],
    }))
  );
}

async function main() {
  if (!/^mongodb:\/\/([^@/]*@)?(localhost|127\.0\.0\.1)(:\d+)?\//.test(process.env.MONGODB_URI || '')) {
    throw new Error('demo data can only be added to a MongoDB on this computer (check MONGODB_URI)');
  }
  await connectDB();
  for (const Model of [User, Jamiat, Jamaat, Activity, Report, FollowUp]) {
    if (await Model.exists({})) throw new Error(`the database "${mongoose.connection.name}" already has data; nothing was changed`);
  }
  await Promise.all([User, Jamiat, Jamaat, Activity, Report, FollowUp].map((M) => M.syncIndexes()));

  const jamiats = {};
  const jamaats = {};
  for (const [name, list] of Object.entries(JAMIATS)) {
    jamiats[name] = await Jamiat.create({ name });
    for (const j of list) jamaats[j] = await Jamaat.create({ name: j, jamiat: jamiats[name]._id });
  }

  const password = await bcrypt.hash(PASSWORD, 10);
  const admin = await User.create({ name: 'superadmin', mobile: '9999999999', password, role: ROLES.SUPER_ADMIN });
  const users = {};
  for (const [key, u] of Object.entries(JCS)) {
    users[key] = await User.create({ ...u, jamiats: u.jamiats.map((n) => jamiats[n]._id), password, role: ROLES.JC });
  }

  const activities = {};
  for (const [name, a] of Object.entries(ACTIVITIES)) {
    activities[name] = await Activity.create({
      name,
      category: 'Tibb',
      showInReport: true,
      showInFollowUp: true,
      answers: a.answers.map((text) => ({ text })),
      remarks: a.remarks.map((text) => ({ text })),
      dashboardToken: crypto.randomBytes(24).toString('base64url'),
      dashboardEnabled: true,
    });
  }
  for (const r of RECORDS) await addRecord(r, { users, jamaats, activities });

  console.log(`✓ ${RECORDS.length} records added. Password of every login: ${PASSWORD}`);
  for (const u of [admin, ...Object.values(users)]) console.log(`  ${u.mobile}  ${u.name}`);
  for (const a of Object.values(activities)) console.log(`  ${a.name}: http://localhost:5173/dashboard/${a.dashboardToken}/jc-work`);
}

main()
  .catch((err) => {
    console.error('Demo seed failed:', err.message);
    process.exitCode = 1;
  })
  .finally(() => mongoose.disconnect());
