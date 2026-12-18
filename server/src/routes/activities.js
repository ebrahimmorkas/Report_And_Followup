import crypto from 'node:crypto';
import { Router } from 'express';
import Activity, { CATEGORIES, DATE_MODES } from '../models/Activity.js';
import { requireRole } from '../middleware/auth.js';
import { ROLES } from '../models/User.js';
import { isValidId } from '../utils/http.js';
import { audit } from '../utils/audit.js';
import { formatDate, parseDateOnly, todayString } from '../utils/dates.js';
import { readTextFieldRules, textFieldRulesText } from '../utils/fieldRules.js';
import { buildWorkbook, rawExcel, readUpload, sendWorkbook, yesNo as yesNoCell } from '../utils/bulkExcel.js';
import {
  answerDefsText,
  answerError,
  cleanAnswers,
  MAX_ANSWERS,
  combinableOf,
  MAX_SUB_ACTIVITIES,
  publicAnswers,
  readAnswerDefs,
  readSubActivityDefs,
  subActivityDefsText,
} from '../utils/subActivities.js';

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
  // Answer descriptions are for the Super Admin only.
  if (req.user.role !== ROLES.SUPER_ADMIN) {
    for (const a of activities) {
      a.answers = publicAnswers(a.answers);
      a.remarks = publicAnswers(a.remarks);
      delete a.dashboardToken;
      delete a.dashboardEnabled;
    }
  }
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
  // Optional answers of the activity itself (left unchanged when not sent).
  if (body.answers !== undefined) {
    const { answers, error } = readAnswerDefs(body.answers);
    if (error) return { error };
    data.answers = answers;
  }
  // Optional remarks (same rules as answers, not linked to them; left unchanged when not sent).
  if (body.remarks !== undefined) {
    const { answers: remarks, error } = readAnswerDefs(body.remarks);
    if (error) return { error: error.replace(/^Answer/, 'Remark').replace(/answers$/, 'remarks') };
    data.remarks = remarks;
  }
  // Date setting of the Report / Follow-up date: required, optional or hidden (left unchanged when not sent).
  for (const [key, label] of [['reportDateMode', 'Report date'], ['followUpDateMode', 'Follow-up date']]) {
    if (body[key] === undefined) continue;
    if (!DATE_MODES.includes(body[key])) return { error: `${label}: choose Required, Optional or Hidden` };
    data[key] = body[key];
  }
  // Text boxes (Description, Issues, Remarks): default mode + per-answer modes (left unchanged when not sent).
  if (body.textFieldRules !== undefined) {
    const { rules, error } = readTextFieldRules(body.textFieldRules, (data.answers || []).map((a) => a.text));
    if (error) return { error };
    data.textFieldRules = rules;
  }
  // Optional default Follow-up date ('' clears it; left unchanged when not sent).
  if (body.followUpDate !== undefined) {
    if (body.followUpDate === '' || body.followUpDate === null) data.followUpDate = null;
    else {
      data.followUpDate = parseDateOnly(body.followUpDate);
      if (!data.followUpDate) return { error: 'Invalid Follow-up date' };
    }
  }
  // Optional default Report (conducted) date ('' clears it; left unchanged when not sent). Not in the future.
  if (body.reportDate !== undefined) {
    if (body.reportDate === '' || body.reportDate === null) data.reportDate = null;
    else {
      data.reportDate = parseDateOnly(body.reportDate);
      if (!data.reportDate) return { error: 'Invalid Report date' };
      if (String(body.reportDate).slice(0, 10) > todayString()) return { error: 'Report date cannot be in the future' };
    }
  }
  // Optional sub activities with their answers (left unchanged when not sent).
  if (body.subActivities !== undefined) {
    const { subActivities, error } = readSubActivityDefs(body.subActivities);
    if (error) return { error };
    data.subActivities = subActivities;
  }
  return { data };
}

const yesNo = (v) => (v ? 'Yes' : 'No');
const modeText = (m) => ({ optional: 'Optional', hidden: 'Hidden' })[m] || 'Required';
const snap = (a) => ({
  'Report Date Setting': modeText(a.reportDateMode),
  'Follow-up Date Setting': modeText(a.followUpDateMode),
  'Text Boxes': textFieldRulesText(a.textFieldRules), Name: a.name, Category: a.category || '', Report: yesNo(a.showInReport), 'Follow-up': yesNo(a.showInFollowUp), Active: yesNo(a.isActive), Answers: answerDefsText(a.answers), Remarks: answerDefsText(a.remarks), 'Sub Activities': subActivityDefsText(a.subActivities), 'Follow-up Date': formatDate(a.followUpDate), 'Report Date': formatDate(a.reportDate) });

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

// ---------- Active / inactive straight from the Activities table ----------
router.post('/:id/active', adminOnly, async (req, res) => {
  if (!isValidId(req.params.id)) return res.status(404).json({ message: 'Activity not found' });
  if (typeof req.body?.isActive !== 'boolean') return res.status(400).json({ message: 'Invalid value' });
  const before = await Activity.findById(req.params.id).lean();
  if (!before) return res.status(404).json({ message: 'Activity not found' });
  if (before.isActive === req.body.isActive) return res.json({ activity: before });
  const activity = await Activity.findByIdAndUpdate(before._id, { isActive: req.body.isActive }, { new: true }).lean();
  await audit(req, {
    action: 'UPDATE',
    entity: 'Activity',
    entityId: activity._id,
    summary: `${activity.isActive ? 'Activated' : 'Deactivated'} activity ${activity.name}`,
    before: { Active: yesNo(before.isActive) },
    after: { Active: yesNo(activity.isActive) },
  });
  res.json({ activity });
});

// ---------- Public dashboard link ----------
// action: 'new' = make a new link (the old one stops working) and turn it on; 'on' / 'off' = turn the link on / off.
router.post('/:id/dashboard', adminOnly, async (req, res) => {
  if (!isValidId(req.params.id)) return res.status(404).json({ message: 'Activity not found' });
  const action = req.body?.action;
  if (!['new', 'on', 'off'].includes(action)) return res.status(400).json({ message: 'Invalid action' });
  const before = await Activity.findById(req.params.id).lean();
  if (!before) return res.status(404).json({ message: 'Activity not found' });
  if (action === 'on' && !before.dashboardToken) return res.status(400).json({ message: 'Make a link first' });

  const set =
    action === 'new'
      ? { dashboardToken: crypto.randomBytes(24).toString('base64url'), dashboardEnabled: true }
      : { dashboardEnabled: action === 'on' };
  const activity = await Activity.findByIdAndUpdate(before._id, set, { new: true }).lean();
  const what = { new: before.dashboardToken ? 'Made a new dashboard link (old link stopped)' : 'Made a dashboard link', on: 'Turned ON the dashboard link', off: 'Turned OFF the dashboard link' }[action];
  await audit(req, {
    action: 'UPDATE',
    entity: 'Activity',
    entityId: activity._id,
    summary: `${what} for activity ${activity.name}`,
    before: { 'Dashboard link': before.dashboardToken ? (before.dashboardEnabled ? 'On' : 'Off') : 'None' },
    after: { 'Dashboard link': activity.dashboardEnabled ? 'On' : 'Off' },
  });
  res.json({ activity });
});

// ---------- Bulk upload (Excel): Name | Category | Report | Follow-up | Activity answer | Answer description |
// Answer combinable | Sub activity | Answers | Combinable answers ----------
// Bad rows never stop the upload; they are returned at the end with the reason.
// Sub activity / Answers are optional. More rows with the same Name add more sub activities to that activity;
// for an activity that already exists, only new sub activities / answers are added.

const ACTIVITY_COLUMNS = {
  name: ['Name', 'Activity', 'Activity Name'],
  category: ['Category'],
  report: ['Report', 'Show in Report'],
  followUp: ['Follow-up', 'Follow up', 'Followup', 'Show in Follow-up'],
  activityAnswer: ['Activity answer', 'Activity answers'],
  answerDescription: ['Answer description', 'Activity answer description'],
  answerCombinable: ['Answer combinable', 'Activity answer combinable', 'Combinable'],
  subActivity: ['Sub activity', 'Sub-activity', 'Subactivity'],
  answers: ['Answers', 'Answers (comma-separated)', 'Answer'],
  combinableAnswers: ['Combinable answers', 'Combinable answers (comma-separated)'],
  activityRemark: ['Activity remark', 'Activity remarks', 'Remark'],
  remarkDescription: ['Remark description', 'Activity remark description'],
  remarkCombinable: ['Remark combinable', 'Activity remark combinable'],
  subRemarks: ['Sub activity remarks', 'Sub activity remarks (comma-separated)'],
  combinableSubRemarks: ['Combinable remarks', 'Combinable remarks (comma-separated)', 'Combinable sub activity remarks'],
};
const OPTIONAL_COLUMNS = [
  'activityAnswer', 'answerDescription', 'answerCombinable', 'subActivity', 'answers', 'combinableAnswers',
  'activityRemark', 'remarkDescription', 'remarkCombinable', 'subRemarks', 'combinableSubRemarks',
];
const ACTIVITY_HEADERS = [
  'Name', 'Category', 'Report', 'Follow-up', 'Activity answer', 'Answer description', 'Answer combinable', 'Sub activity', 'Answers (comma-separated)', 'Combinable answers (comma-separated)',
  'Activity remark', 'Remark description', 'Remark combinable', 'Sub activity remarks (comma-separated)', 'Combinable remarks (comma-separated)',
];
const ACTIVITY_WIDTHS = [36, 14, 10, 12, 24, 40, 18, 28, 50, 40, 24, 40, 18, 50, 40];
const ACTIVITY_DROPDOWNS = [
  { col: 'B', list: `"${CATEGORIES.join(',')}"`, error: `Choose ${CATEGORIES.join(', ')}` },
  { col: 'C', list: '"Yes,No"', error: 'Choose Yes or No' },
  { col: 'D', list: '"Yes,No"', error: 'Choose Yes or No' },
  { col: 'G', list: '"Yes,No"', error: 'Choose Yes or No' },
  { col: 'M', list: '"Yes,No"', error: 'Choose Yes or No' },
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
        boldRows: [1, 3, 16],
        rows: [
          ['EXAMPLE (fill your activities in the "Activities" sheet, not here)'],
          [],
          ACTIVITY_HEADERS,
          ['Marathon', 'Riyadah', 'Yes', 'Yes'],
          ['Cleanliness Drive', 'Nazafat', 'Yes', 'No'],
          ['Community Kitchen Project', 'Project', 'No', 'Yes'],
          ['Eye Camp', 'Tibb', 'No', 'Yes', 'Conducted', 'Camp held as planned', 'No', 'Eye test', 'Normal, Needs glasses, Referred to doctor', 'Referred to doctor'],
          ['Eye Camp', '', '', '', 'Postponed', 'Camp moved to a later date', 'No', 'Glasses given', 'Yes, No'],
          ['Eye Camp', '', '', '', 'Photos sent', 'Photos shared on the group', 'Yes'],
          ['World Diabetes Day', 'Tibb', 'Yes', 'Yes', '', '', '', 'Sugar test', 'Normal, High, Low'],
          ['World Diabetes Day', '', '', '', '', '', '', 'Awareness talk', 'Done, Not done'],
          ['Eye Camp', '', '', '', '', '', '', 'Eye test', '', '', 'Venue booked', 'Hall confirmed', 'No', 'Doctor arranged, Doctor pending', 'Doctor arranged'],
          [],
          [],
          [],
          ['RULES'],
          ['Name: activity name (required on every row).'],
          [`Category: ${CATEGORIES.join(', ')}.`],
          ['Report: Yes = shown in the Report tab, No = not shown.'],
          ['Follow-up: Yes = shown in the Follow-up tab, No = not shown.'],
          ['At least one of Report / Follow-up must be Yes.'],
          ['Activity answer: one answer of the activity itself per row (optional). Answer description: seen only by the Super Admin (optional).'],
          ['Answer combinable: Yes = the JC can tick this answer together with other answers. No or empty = normal answer (the JC picks only one normal answer).'],
          ['Sub activity and Answers are optional. Answers of a sub activity are separated by commas.'],
          ['Combinable answers: answers of that sub activity (also listed in Answers) that the JC can tick together with others, separated by commas.'],
          ['Activity remark: one remark of the activity per row (optional), with Remark description (only for the Super Admin) and Remark combinable (Yes / No). Remarks are separate from answers.'],
          ['Sub activity remarks: remarks of the Sub activity on that row, separated by commas. Combinable remarks: those of them the JC can tick together with others.'],
          ['For more activity answers or sub activities of the same activity, add more rows with the same Name; Category, Report and Follow-up are needed only on its first row.'],
          ['If the activity already exists, its new answers / remarks / sub activities are added (nothing else changes). An existing activity with nothing new is listed as failed.'],
          ['Only the first sheet ("Activities") is uploaded. Rows with mistakes are skipped and listed after upload.'],
        ],
      },
    ],
  });
}

router.get('/bulk/template', adminOnly, async (req, res) => {
  sendWorkbook(res, await buildActivityTemplate(), 'Activities_upload_format.xlsx');
});

/**
 * Adds a sub activity (or its missing answers) to a list. `combinable` marks new answers as combinable
 * (answers already there keep their setting). Returns { list, added } or { error }.
 */
function mergeSub(list, name, answers, combinable = [], remarks = [], remarkCombinable = []) {
  const next = list.map((s) => ({
    ...s,
    answers: [...s.answers],
    combinable: [...(s.combinable || [])],
    remarks: { ...(s.remarks || {}), answers: [...(s.remarks?.answers || [])], combinable: [...(s.remarks?.combinable || [])] },
  }));
  const sub = next.find((s) => s.name.toLowerCase() === name.toLowerCase());
  if (!sub) {
    if (next.length >= MAX_SUB_ACTIVITIES) return { error: `At most ${MAX_SUB_ACTIVITIES} sub activities per activity` };
    next.push({ name, answers, combinable, remarks: { answers: remarks, combinable: remarkCombinable } });
    const parts = [answers.length && answers.join(', '), remarks.length && `remarks: ${remarks.join(', ')}`].filter(Boolean);
    return { list: next, added: parts.length ? `sub activity ${name} (${parts.join('; ')})` : `sub activity ${name}` };
  }
  const has = (list2, a) => list2.some((x) => x.toLowerCase() === a.toLowerCase());
  const missing = answers.filter((a) => !has(sub.answers, a));
  const missingRemarks = remarks.filter((a) => !has(sub.remarks.answers, a));
  if (!missing.length && !missingRemarks.length) return { list: next, added: '' };
  sub.answers.push(...missing);
  sub.combinable.push(...combinableOf(missing, combinable));
  sub.remarks.answers.push(...missingRemarks);
  sub.remarks.combinable.push(...combinableOf(missingRemarks, remarkCombinable));
  const err = answerError(sub.answers, sub.name) || (sub.remarks.answers.length > MAX_ANSWERS && `Sub activity "${sub.name}": at most ${MAX_ANSWERS} remarks`);
  if (err) return { error: err };
  const parts = [missing.length && `answers ${missing.join(', ')}`, missingRemarks.length && `remarks ${missingRemarks.join(', ')}`].filter(Boolean);
  return { list: next, added: `${parts.join(' and ')} to ${sub.name}` };
}

/** Adds one answer of the activity itself. Returns { list, added } or { error }. */
function mergeAnswer(list, text, description, combinable = false) {
  if (list.some((a) => a.text.toLowerCase() === text.toLowerCase())) return { list, added: '' };
  if (list.length >= MAX_ANSWERS) return { error: `At most ${MAX_ANSWERS} answers per activity` };
  return { list: [...list, { text, description, combinable }], added: `answer ${text}` };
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

    // Answer of the activity itself (one per row) with its Super Admin-only description.
    const answerText = values.activityAnswer.replace(/\s+/g, ' ').trim();
    const answerDescription = values.answerDescription.trim();
    if (!answerText && answerDescription) { fail('Answer description is given but Activity answer is missing'); continue; }
    if (answerText.length > 100) { fail('Activity answer is too long (max 100 characters)'); continue; }
    const answerCombinable = values.answerCombinable ? yesNoCell(values.answerCombinable) : false;
    if (answerCombinable === null) { fail('Answer combinable must be Yes or No'); continue; }
    if (!answerText && answerCombinable) { fail('Answer combinable is given but Activity answer is missing'); continue; }
    if (answerDescription.length > 2000) { fail('Answer description is too long (max 2000 characters)'); continue; }

    // Remark of the activity itself (one per row), like the activity answer.
    const remarkText = values.activityRemark.replace(/\s+/g, ' ').trim();
    const remarkDescription = values.remarkDescription.trim();
    if (!remarkText && remarkDescription) { fail('Remark description is given but Activity remark is missing'); continue; }
    if (remarkText.length > 100) { fail('Activity remark is too long (max 100 characters)'); continue; }
    const remarkCombinable = values.remarkCombinable ? yesNoCell(values.remarkCombinable) : false;
    if (remarkCombinable === null) { fail('Remark combinable must be Yes or No'); continue; }
    if (!remarkText && remarkCombinable) { fail('Remark combinable is given but Activity remark is missing'); continue; }
    if (remarkDescription.length > 2000) { fail('Remark description is too long (max 2000 characters)'); continue; }

    const subName = values.subActivity.replace(/\s+/g, ' ').trim();
    const answers = cleanAnswers(values.answers.split(','));
    if (!subName && values.answers) { fail('Answers are given but Sub activity is missing'); continue; }
    const subRemarks = cleanAnswers(values.subRemarks.split(','));
    if (!subName && values.subRemarks) { fail('Sub activity remarks are given but Sub activity is missing'); continue; }
    const combinableRemarkList = cleanAnswers(values.combinableSubRemarks.split(','));
    const remarkNotListed = combinableRemarkList.filter((c) => !subRemarks.some((a) => a.toLowerCase() === c.toLowerCase()));
    if (remarkNotListed.length) { fail(`Combinable remarks must also be in Sub activity remarks: ${remarkNotListed.join(', ')}`); continue; }
    const subRemarkCombinable = combinableOf(subRemarks, combinableRemarkList);
    if (subRemarks.length > MAX_ANSWERS || subRemarks.some((r) => r.length > 100)) { fail(`Sub activity remarks: at most ${MAX_ANSWERS}, each up to 100 characters`); continue; }
    const combinableList = cleanAnswers(values.combinableAnswers.split(','));
    const notListed = combinableList.filter((c) => !answers.some((a) => a.toLowerCase() === c.toLowerCase()));
    if (notListed.length) { fail(`Combinable answers must also be in Answers: ${notListed.join(', ')}`); continue; }
    const combinable = combinableOf(answers, combinableList);
    if (subName.length > 100) { fail('Sub activity name is too long (max 100 characters)'); continue; }
    const ansErr = subName && answerError(answers, subName);
    if (ansErr) { fail(ansErr); continue; }
    const result = { name, subActivity: subName, answers: answers.join(', '), activityAnswer: answerText, activityRemark: remarkText, subRemarks: subRemarks.join(', ') };

    const current = byName.get(key);
    if (current) {
      // Existing activity (in the database, or created by an earlier row of this file): add what is new.
      if (!subName && !answerText && !remarkText) { fail(seen.has(key) ? `Same activity as row ${seen.get(key)}` : 'This activity already exists'); continue; }
      const ans = answerText ? mergeAnswer(current.answers || [], answerText, answerDescription, answerCombinable) : { list: current.answers || [], added: '' };
      if (ans.error) { fail(ans.error); continue; }
      const rem = remarkText ? mergeAnswer(current.remarks || [], remarkText, remarkDescription, remarkCombinable) : { list: current.remarks || [], added: '' };
      if (rem.error) { fail(rem.error.replace('answers', 'remarks')); continue; }
      const sub = subName ? mergeSub(current.subActivities || [], subName, answers, combinable, subRemarks, subRemarkCombinable) : { list: current.subActivities || [], added: '' };
      if (sub.error) { fail(sub.error); continue; }
      const added = [ans.added, rem.added.replace(/^answer /, 'remark '), sub.added].filter(Boolean).join(' and ');
      if (!added) { fail('These answers / remarks / sub activity already exist (nothing added)'); continue; }
      try {
        const activity = await Activity.findByIdAndUpdate(
          current._id,
          { answers: ans.list, remarks: rem.list, subActivities: sub.list },
          { new: true, runValidators: true }
        ).lean();
        await audit(req, {
          action: 'UPDATE',
          entity: 'Activity',
          entityId: activity._id,
          summary: `Added ${added} to activity ${activity.name} (Excel upload)`,
          before: snap(current),
          after: snap(activity),
        });
        byName.set(key, activity);
        created.push({ row: rowNumber, ...result, category: activity.category, report: yesNo(activity.showInReport), followUp: yesNo(activity.showInFollowUp) });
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
      const activity = await Activity.create({
        name,
        category,
        showInReport,
        showInFollowUp,
        answers: answerText ? [{ text: answerText, description: answerDescription, combinable: answerCombinable }] : [],
        remarks: remarkText ? [{ text: remarkText, description: remarkDescription, combinable: remarkCombinable }] : [],
        subActivities: subName ? [{ name: subName, answers, combinable, remarks: { answers: subRemarks, combinable: subRemarkCombinable } }] : [],
      });
      byName.set(key, activity.toObject());
      seen.set(key, rowNumber);
      await audit(req, { action: 'CREATE', entity: 'Activity', entityId: activity._id, summary: `Added activity ${name} (Excel upload)`, after: snap(activity) });
      created.push({ row: rowNumber, ...result, category, report: yesNo(showInReport), followUp: yesNo(showInFollowUp) });
    } catch (e) {
      fail(e.code === 11000 ? 'This activity already exists' : 'Could not save this row');
    }
  }

  const failedFile = failed.length
    ? (await buildWorkbook({
        sheetName: 'Activities',
        headers: [...ACTIVITY_HEADERS, 'Error'],
        widths: [...ACTIVITY_WIDTHS, 50],
        rows: failed.map((f) => [
          f.name, f.category, f.report, f.followUp, f.activityAnswer, f.answerDescription, f.answerCombinable, f.subActivity, f.answers, f.combinableAnswers,
          f.activityRemark, f.remarkDescription, f.remarkCombinable, f.subRemarks, f.combinableSubRemarks, `Row ${f.row}: ${f.reason}`,
        ]),
        validations: ACTIVITY_DROPDOWNS,
      })).toString('base64')
    : null;

  res.json({ total: rows.length, created, failed, failedFile });
});

export default router;
