import { Router } from 'express';
import Activity, { CATEGORIES } from '../models/Activity.js';
import { requireRole } from '../middleware/auth.js';
import { ROLES } from '../models/User.js';
import { isValidId } from '../utils/http.js';
import { audit } from '../utils/audit.js';
import { buildWorkbook, rawExcel, readUpload, sendWorkbook, yesNo as yesNoCell } from '../utils/bulkExcel.js';
import { answerError, cleanAnswers, MAX_SUB_ACTIVITIES, OTHER_ANSWER, readSubActivityDefs, subActivityDefsText } from '../utils/subActivities.js';

const router = Router();
const adminOnly = requireRole(ROLES.SUPER_ADMIN);

// ?type=report|followup filters to activities shown in that tab.
// Non-admins only ever see active activities; admins can pass ?active=true.
router.get('/', async (req, res) => {
  const filter = {};
  if (req.query.type === 'report') filter.showInReport = true;
  if (req.query.type === 'followup') filter.showInFollowUp = true;
  if (CATEGORIES.includes(req.query.category)) filter.category = req.query.category;
  if (req.user.role !== ROLES.SUPER_ADMIN || req.query.active === 'true') filter.isActive = true;
  const activities = await Activity.find(filter).sort({ name: 1 }).lean();
  res.json({ activities, categories: CATEGORIES });
});

function readBody(body = {}) {
  const name = typeof body.name === 'string' ? body.name.trim() : '';
  const showInReport = Boolean(body.showInReport);
  const showInFollowUp = Boolean(body.showInFollowUp);
  if (!name) return { error: 'Activity name is required' };
  if (!CATEGORIES.includes(body.category)) return { error: `Select a category (${CATEGORIES.join(', ')})` };
  if (!showInReport && !showInFollowUp) return { error: 'Select Report, Follow-up, or both' };
  const data = { name, category: body.category, showInReport, showInFollowUp };
  if (typeof body.isActive === 'boolean') data.isActive = body.isActive;
  // Optional sub activities with their answers (left unchanged when not sent).
  if (body.subActivities !== undefined) {
    const { subActivities, error } = readSubActivityDefs(body.subActivities);
    if (error) return { error };
    data.subActivities = subActivities;
  }
  return { data };
}

const yesNo = (v) => (v ? 'Yes' : 'No');
const snap = (a) => ({ Name: a.name, Category: a.category || '', Report: yesNo(a.showInReport), 'Follow-up': yesNo(a.showInFollowUp), Active: yesNo(a.isActive), 'Sub Activities': subActivityDefsText(a.subActivities) });

function duplicate(res, e) {
  if (e.code === 11000) return res.status(409).json({ message: 'An activity with this name already exists' });
  throw e;
}

router.post('/', adminOnly, async (req, res) => {
  const { data, error } = readBody(req.body);
  if (error) return res.status(400).json({ message: error });
  try {
    const activity = await Activity.create(data);
    await audit(req, { action: 'CREATE', entity: 'Activity', entityId: activity._id, summary: `Added activity ${activity.name}`, after: snap(activity) });
    res.status(201).json({ activity });
  } catch (e) {
    duplicate(res, e);
  }
});

router.put('/:id', adminOnly, async (req, res) => {
  if (!isValidId(req.params.id)) return res.status(404).json({ message: 'Activity not found' });
  const { data, error } = readBody(req.body);
  if (error) return res.status(400).json({ message: error });
  try {
    const before = await Activity.findById(req.params.id).lean();
    if (!before) return res.status(404).json({ message: 'Activity not found' });
    // Moved from Follow-up to Report when Report is ticked ON (it was OFF), or when Follow-up is ticked OFF
    // while Report stays ON. Its follow-ups then become "Ready for Report" for the JCs.
    // The move is undone when Report is ticked OFF, or Follow-up is ticked ON again.
    const reportTurnedOn = !before.showInReport && data.showInReport;
    const followUpTurnedOff = before.showInFollowUp && !data.showInFollowUp && data.showInReport;
    const followUpTurnedOn = !before.showInFollowUp && data.showInFollowUp;
    const undo = !data.showInReport || followUpTurnedOn;
    const movedToReport = !undo && !before.movedToReportAt && (reportTurnedOn || followUpTurnedOff);
    if (movedToReport) data.movedToReportAt = new Date();
    else if (undo && before.movedToReportAt) data.movedToReportAt = null;
    const activity = await Activity.findByIdAndUpdate(req.params.id, data, { new: true, runValidators: true });
    await audit(req, {
      action: 'UPDATE',
      entity: 'Activity',
      entityId: activity._id,
      summary: `Edited activity ${activity.name}${movedToReport ? ' (moved to Report: its follow-ups are now Ready for Report)' : ''}`,
      before: snap(before),
      after: snap(activity),
    });
    res.json({ activity });
  } catch (e) {
    duplicate(res, e);
  }
});

// ---------- Bulk upload (Excel): Name | Category | Report | Follow-up | Sub activity | Answers ----------
// Bad rows never stop the upload; they are returned at the end with the reason.
// Sub activity / Answers are optional. More rows with the same Name add more sub activities to that activity;
// for an activity that already exists, only new sub activities / answers are added.

const ACTIVITY_COLUMNS = {
  name: ['Name', 'Activity', 'Activity Name'],
  category: ['Category'],
  report: ['Report', 'Show in Report'],
  followUp: ['Follow-up', 'Follow up', 'Followup', 'Show in Follow-up'],
  subActivity: ['Sub activity', 'Sub-activity', 'Subactivity'],
  answers: ['Answers', 'Answers (comma-separated)', 'Answer'],
};
const OPTIONAL_COLUMNS = ['subActivity', 'answers'];
const ACTIVITY_HEADERS = ['Name', 'Category', 'Report', 'Follow-up', 'Sub activity', 'Answers (comma-separated)'];
const ACTIVITY_WIDTHS = [36, 14, 10, 12, 28, 50];
const ACTIVITY_DROPDOWNS = [
  { col: 'B', list: `"${CATEGORIES.join(',')}"`, error: `Choose ${CATEGORIES.join(', ')}` },
  { col: 'C', list: '"Yes,No"', error: 'Choose Yes or No' },
  { col: 'D', list: '"Yes,No"', error: 'Choose Yes or No' },
];

/**
 * Upload format: sheet 1 "Activities" is blank (headers + dropdowns) and is the sheet that gets uploaded.
 * Sheet 2 "Example & Instructions" shows filled-in sample rows and the rules; it is never imported.
 */
export function buildActivityTemplate() {
  return buildWorkbook({
    sheetName: 'Activities',
    headers: ACTIVITY_HEADERS,
    widths: ACTIVITY_WIDTHS,
    validations: ACTIVITY_DROPDOWNS,
    extra: [
      {
        name: 'Example & Instructions',
        widths: ACTIVITY_WIDTHS,
        boldRows: [1, 3, 14],
        rows: [
          ['EXAMPLE (fill your activities in the "Activities" sheet, not here)'],
          [],
          ACTIVITY_HEADERS,
          ['Marathon', 'Riyadah', 'Yes', 'Yes'],
          ['Cleanliness Drive', 'Nazafat', 'Yes', 'No'],
          ['Community Kitchen Project', 'Project', 'No', 'Yes'],
          ['Eye Camp', 'Tibb', 'No', 'Yes', 'Eye test', 'Normal, Needs glasses, Referred to doctor'],
          ['Eye Camp', '', '', '', 'Glasses given', 'Yes, No'],
          ['World Diabetes Day', 'Tibb', 'Yes', 'Yes', 'Sugar test', 'Normal, High, Low'],
          ['World Diabetes Day', '', '', '', 'Awareness talk', 'Done, Not done'],
          [],
          [],
          [],
          ['RULES'],
          ['Name: activity name (required on every row).'],
          [`Category: ${CATEGORIES.join(', ')}.`],
          ['Report: Yes = shown in the Report tab, No = not shown.'],
          ['Follow-up: Yes = shown in the Follow-up tab, No = not shown.'],
          ['At least one of Report / Follow-up must be Yes.'],
          ['Sub activity and Answers are optional. Answers are separated by commas.'],
          [`"${OTHER_ANSWER}" is always offered to the JC as an answer, so do not add it.`],
          ['For more sub activities of the same activity, add more rows with the same Name; Category, Report and Follow-up are needed only on its first row.'],
          ['If the activity already exists, its new sub activities / answers are added (nothing else changes). An existing activity without a sub activity is listed as failed.'],
          ['Only the first sheet ("Activities") is uploaded. Rows with mistakes are skipped and listed after upload.'],
        ],
      },
    ],
  });
}

router.get('/bulk/template', adminOnly, async (req, res) => {
  sendWorkbook(res, await buildActivityTemplate(), 'Activities_upload_format.xlsx');
});

/** Adds a sub activity (or its missing answers) to a list. Returns { list, added } or { error }. */
function mergeSub(list, name, answers) {
  const next = list.map((s) => ({ ...s, answers: [...s.answers] }));
  const sub = next.find((s) => s.name.toLowerCase() === name.toLowerCase());
  if (!sub) {
    if (next.length >= MAX_SUB_ACTIVITIES) return { error: `At most ${MAX_SUB_ACTIVITIES} sub activities per activity` };
    next.push({ name, answers });
    return { list: next, added: answers.length ? `sub activity ${name} (${answers.join(', ')})` : `sub activity ${name}` };
  }
  const missing = answers.filter((a) => !sub.answers.some((x) => x.toLowerCase() === a.toLowerCase()));
  if (!missing.length) return { error: 'This sub activity and its answers already exist (nothing added)' };
  sub.answers.push(...missing);
  const err = answerError(sub.answers, sub.name);
  if (err) return { error: err };
  return { list: next, added: `answers ${missing.join(', ')} to ${sub.name}` };
}

router.post('/bulk', adminOnly, rawExcel, async (req, res) => {
  const { rows, error } = await readUpload(req.body, ACTIVITY_COLUMNS, OPTIONAL_COLUMNS);
  if (error) return res.status(400).json({ message: error });

  const byName = new Map((await Activity.find().lean()).map((a) => [a.name.toLowerCase(), a]));
  const seen = new Map(); // lowercase name -> row that created the activity in this file
  const created = [];
  const failed = [];

  for (const { rowNumber, values } of rows) {
    const fail = (reason) => failed.push({ row: rowNumber, ...values, reason });
    const name = values.name.replace(/\s+/g, ' ');
    if (!name) { fail('Name is missing'); continue; }
    if (name.length > 100) { fail('Name is too long (max 100 characters)'); continue; }
    const key = name.toLowerCase();

    const subName = values.subActivity.replace(/\s+/g, ' ').trim();
    const answers = cleanAnswers(values.answers.split(','));
    if (!subName && values.answers) { fail('Answers are given but Sub activity is missing'); continue; }
    if (subName.length > 100) { fail('Sub activity name is too long (max 100 characters)'); continue; }
    const ansErr = subName && answerError(answers, subName);
    if (ansErr) { fail(ansErr); continue; }

    const current = byName.get(key);
    if (current) {
      // Existing activity (in the database, or created by an earlier row of this file): add the sub activity.
      if (!subName) { fail(seen.has(key) ? `Same activity as row ${seen.get(key)}` : 'This activity already exists'); continue; }
      const merged = mergeSub(current.subActivities || [], subName, answers);
      if (merged.error) { fail(merged.error); continue; }
      try {
        const activity = await Activity.findByIdAndUpdate(current._id, { subActivities: merged.list }, { new: true, runValidators: true }).lean();
        await audit(req, {
          action: 'UPDATE',
          entity: 'Activity',
          entityId: activity._id,
          summary: `Added ${merged.added} to activity ${activity.name} (Excel upload)`,
          before: snap(current),
          after: snap(activity),
        });
        byName.set(key, activity);
        created.push({ row: rowNumber, name: activity.name, category: activity.category, report: yesNo(activity.showInReport), followUp: yesNo(activity.showInFollowUp), subActivity: subName, answers: answers.join(', ') });
      } catch {
        fail('Could not save this row');
      }
      continue;
    }

    const category = CATEGORIES.find((c) => c.toLowerCase() === values.category.toLowerCase());
    if (!category) { fail(values.category ? `Unknown category "${values.category}" (use ${CATEGORIES.join(', ')})` : 'Category is missing'); continue; }

    const showInReport = yesNoCell(values.report);
    const showInFollowUp = yesNoCell(values.followUp);
    if (showInReport === null) { fail('Report must be Yes or No'); continue; }
    if (showInFollowUp === null) { fail('Follow-up must be Yes or No'); continue; }
    if (!showInReport && !showInFollowUp) { fail('Report or Follow-up (or both) must be Yes'); continue; }

    try {
      const subActivities = subName ? [{ name: subName, answers }] : [];
      const activity = await Activity.create({ name, category, showInReport, showInFollowUp, subActivities });
      byName.set(key, activity.toObject());
      seen.set(key, rowNumber);
      await audit(req, { action: 'CREATE', entity: 'Activity', entityId: activity._id, summary: `Added activity ${name} (Excel upload)`, after: snap(activity) });
      created.push({ row: rowNumber, name, category, report: yesNo(showInReport), followUp: yesNo(showInFollowUp), subActivity: subName, answers: answers.join(', ') });
    } catch (e) {
      fail(e.code === 11000 ? 'This activity already exists' : 'Could not save this row');
    }
  }

  const failedFile = failed.length
    ? (await buildWorkbook({
        sheetName: 'Activities',
        headers: [...ACTIVITY_HEADERS, 'Error'],
        widths: [...ACTIVITY_WIDTHS, 50],
        rows: failed.map((f) => [f.name, f.category, f.report, f.followUp, f.subActivity, f.answers, `Row ${f.row}: ${f.reason}`]),
        validations: ACTIVITY_DROPDOWNS,
      })).toString('base64')
    : null;

  res.json({ total: rows.length, created, failed, failedFile });
});

export default router;
