import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import ExcelJS from 'exceljs';
import Activity from '../models/Activity.js';
import Jamiat from '../models/Jamiat.js';
import Jamaat from '../models/Jamaat.js';
import Report from '../models/Report.js';
import FollowUp from '../models/FollowUp.js';
import { NOT_DELETED } from '../models/entryActivity.js';
import { isValidId } from '../utils/http.js';
import { formatDate, todayString, parseDateOnly } from '../utils/dates.js';
import AuditLog from '../models/AuditLog.js';
import User, { ROLES } from '../models/User.js';
import { buildEntriesWorkbook, ENTRY_POPULATE } from './entryRouter.js';
import { reportConfig } from './reports.js';
import { followUpConfig } from './followups.js';

/**
 * Public activity dashboard (no login). The Super Admin shares /dashboard/<token>; the link works only
 * while it is turned on, and a new link makes the old one stop working.
 *
 * Total = active Jamaats of active Jamiats. A Jamaat is "filled" when it has a live entry for the activity
 * (or a new activity done in place of it). Answer counts = Jamaats whose entry ticked that answer.
 * Report and Follow-up are counted separately.
 */
const router = Router();

router.use(
  rateLimit({
    windowMs: 60 * 1000,
    limit: 120,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    message: { message: 'Too many requests, please wait a minute' },
  })
);

const MODULES = {
  report: { key: 'report', title: 'Report', Model: Report, cfg: reportConfig, flag: 'showInReport' },
  followup: { key: 'followup', title: 'Follow-up', Model: FollowUp, cfg: followUpConfig, flag: 'showInFollowUp' },
};
const OTHER = '__other__';
// Remarks travel in the same `answer` parameter as answers, marked with this prefix.
const REMARK = '__remark__:';
const isRemark = (v) => typeof v === 'string' && v.startsWith(REMARK);
const labelOf = (v) => (v === OTHER ? 'Other' : isRemark(v) ? `Remark ${v.slice(REMARK.length)}` : v);
const LAYOUTS = ['all', 'filled-sheets', 'filled-single'];
const NOT_AVAILABLE = 'This dashboard link is not valid or has been turned off. Please ask for a new link.';

/** The activity of a link that is turned on, or null (also null while the activity is inactive). */
async function activityOf(token) {
  if (typeof token !== 'string' || !/^[\w-]{20,64}$/.test(token)) return null;
  return Activity.findOne({ dashboardToken: token, dashboardEnabled: true, isActive: true }).lean();
}

/** Active Jamiats (or the chosen one) and their active Jamaats. Returns null for a bad Jamiat id. */
async function scope(jamiatId) {
  if (jamiatId && !isValidId(jamiatId)) return null;
  const jamiats = await Jamiat.find(jamiatId ? { _id: jamiatId, isActive: true } : { isActive: true }).sort({ name: 1 }).lean();
  const jamaats = await Jamaat.find({ isActive: true, jamiat: { $in: jamiats.map((j) => j._id) } }).sort({ name: 1 }).lean();
  return { jamiats, jamaats };
}

/** Did the entry tick this answer (or Other, or a remark)? */
const ticked = (e, a) =>
  a === OTHER
    ? Boolean(e.activityAnswers?.other)
    : isRemark(a)
      ? (e.activityRemarks?.answers || []).includes(a.slice(REMARK.length))
      : (e.activityAnswers?.answers || []).includes(a);

/** Live entries of the activity in these Jamaats. */
function entriesOf(mod, activity, jamaats, populate = false) {
  const q = mod.Model.find({
    ...NOT_DELETED,
    jamaat: { $in: jamaats.map((j) => j._id) },
    $or: [{ activity: activity._id }, { inPlaceOf: activity._id }],
  }).sort({ [mod.cfg.dateField]: 1, createdAt: 1 });
  return populate ? q.populate(ENTRY_POPULATE).lean() : q.select(`jamiat jamaat activityAnswers activityRemarks ${mod.cfg.dateField}`).lean();
}

/** Per Jamaat: which answers and remarks were ticked (over all its entries) and whether Other was. */
function answersByJamaat(entries) {
  const map = new Map();
  for (const e of entries) {
    const k = String(e.jamaat);
    if (!map.has(k)) map.set(k, { answers: new Set(), remarks: new Set(), other: false });
    const m = map.get(k);
    for (const a of e.activityAnswers?.answers || []) m.answers.add(a);
    for (const a of e.activityRemarks?.answers || []) m.remarks.add(a);
    if (e.activityAnswers?.other) m.other = true;
  }
  return map;
}

/**
 * Answer (or remark: key 'remarks') list: the activity's ones (with descriptions), plus ones found only on
 * older entries.
 */
function answerList(activity, byJamaat, key = 'answers') {
  const list = (activity[key] || []).map((a) => ({ text: a.text, description: a.description || '' }));
  for (const m of byJamaat.values()) {
    for (const a of m[key]) if (!list.some((x) => x.text === a)) list.push({ text: a, description: '', removed: true });
  }
  return list;
}

function counts(jamaats, byJamaat, answers, remarks = []) {
  const filled = jamaats.filter((j) => byJamaat.has(String(j._id)));
  const tick = (text, key = 'answers') => filled.filter((j) => byJamaat.get(String(j._id))[key].has(text)).length;
  return {
    total: jamaats.length,
    filled: filled.length,
    notFilled: jamaats.length - filled.length,
    answerCounts: Object.fromEntries(answers.map((a) => [a.text, tick(a.text)])),
    remarkCounts: Object.fromEntries(remarks.map((a) => [a.text, tick(a.text, 'remarks')])),
    other: filled.filter((j) => byJamaat.get(String(j._id)).other).length,
  };
}

/** Modules shown: those the activity is ticked for, or that already have entries. */
async function modulesOf(activity) {
  const out = [];
  for (const mod of Object.values(MODULES)) {
    if (activity[mod.flag] || (await mod.Model.exists({ ...NOT_DELETED, $or: [{ activity: activity._id }, { inPlaceOf: activity._id }] }))) {
      out.push(mod);
    }
  }
  return out;
}

const safeName = (s) => String(s).replace(/[^\w-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 60) || 'file';

async function sendWorkbook(res, wb, name) {
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="${name}_${new Date().toISOString().slice(0, 10)}.xlsx"`);
  res.setHeader('Cache-Control', 'no-store');
  await wb.xlsx.write(res);
  res.end();
}

/** Common checks for the per-module endpoints. */
async function load(req, res) {
  const activity = await activityOf(req.params.token);
  if (!activity) {
    res.status(404).json({ message: NOT_AVAILABLE });
    return null;
  }
  const mod = MODULES[req.query.module];
  if (!mod) {
    res.status(400).json({ message: 'Choose Report or Follow-up' });
    return null;
  }
  const sc = await scope(req.query.jamiat);
  if (!sc) {
    res.status(400).json({ message: 'Invalid Jamiat' });
    return null;
  }
  return { activity, mod, ...sc };
}

// ---------- Dashboard data ----------
router.get('/:token', async (req, res) => {
  const activity = await activityOf(req.params.token);
  if (!activity) return res.status(404).json({ message: NOT_AVAILABLE });
  const sc = await scope(req.query.jamiat);
  if (!sc) return res.status(400).json({ message: 'Invalid Jamiat' });
  const allJamiats = await Jamiat.find({ isActive: true }).sort({ name: 1 }).select('name').lean();

  const sections = [];
  for (const mod of await modulesOf(activity)) {
    const byJamaat = answersByJamaat(await entriesOf(mod, activity, sc.jamaats));
    const answers = answerList(activity, byJamaat);
    const remarks = answerList(activity, byJamaat, 'remarks');
    const jamiatRows = sc.jamiats.map((j) => ({
      _id: j._id,
      name: j.name,
      ...counts(sc.jamaats.filter((m) => String(m.jamiat) === String(j._id)), byJamaat, answers, remarks),
    }));
    sections.push({ module: mod.key, title: mod.title, answers, remarks, ...counts(sc.jamaats, byJamaat, answers, remarks), jamiatRows });
  }

  res.setHeader('Cache-Control', 'no-store');
  res.json({
    activity: { name: activity.name, category: activity.category },
    jamiats: allJamiats,
    totalJamaats: sc.jamaats.length,
    sections,
    updatedAt: new Date(),
  });
});

// ---------- One Jamiat's Jamaats, each with what it answered (table drill-down) ----------
router.get('/:token/jamaats', async (req, res) => {
  if (!req.query.jamiat) return res.status(400).json({ message: 'Choose a Jamiat' });
  const ctx = await load(req, res);
  if (!ctx) return;
  if (!ctx.jamiats.length) return res.status(404).json({ message: 'Jamiat not found' });
  const entries = await entriesOf(ctx.mod, ctx.activity, ctx.jamaats);
  const date = new Map();
  for (const e of entries) if (!date.has(String(e.jamaat))) date.set(String(e.jamaat), e[ctx.mod.cfg.dateField]);
  // Other's Description / Issues (joined if a Jamaat has more than one entry).
  const otherText = new Map();
  for (const e of entries) {
    if (!e.activityAnswers?.other) continue;
    const k = String(e.jamaat);
    const cur = otherText.get(k) || { description: [], issues: [] };
    if (e.activityAnswers.otherDescription) cur.description.push(e.activityAnswers.otherDescription);
    if (e.activityAnswers.otherIssues) cur.issues.push(e.activityAnswers.otherIssues);
    otherText.set(k, cur);
  }
  const byJamaat = answersByJamaat(entries);
  const items = ctx.jamaats.map((j) => {
    const k = String(j._id);
    const m = byJamaat.get(k);
    const o = otherText.get(k);
    return {
      _id: j._id,
      name: j.name,
      filled: Boolean(m),
      date: date.get(k) || null,
      answers: m ? [...m.answers] : [],
      remarks: m ? [...m.remarks] : [],
      other: Boolean(m?.other),
      otherDescription: o ? o.description.join('\n') : '',
      otherIssues: o ? o.issues.join('\n') : '',
    };
  });
  res.setHeader('Cache-Control', 'no-store');
  res.json({ jamiat: { _id: ctx.jamiats[0]._id, name: ctx.jamiats[0].name }, items });
});

// ---------- "Other": each Jamaat's Description and Issues ----------
router.get('/:token/other', async (req, res) => {
  const ctx = await load(req, res);
  if (!ctx) return;
  const entries = (await entriesOf(ctx.mod, ctx.activity, ctx.jamaats, true)).filter((e) => e.activityAnswers?.other);
  const cmp = (a, b) => a.localeCompare(b, 'en', { sensitivity: 'base' });
  const items = entries
    .map((e) => ({
      jamiat: e.jamiat?.name || '',
      jamaat: e.jamaat?.name || '',
      date: e[ctx.mod.cfg.dateField],
      description: e.activityAnswers.otherDescription || '',
      issues: e.activityAnswers.otherIssues || '',
    }))
    .sort((a, b) => cmp(a.jamiat, b.jamiat) || cmp(a.jamaat, b.jamaat));
  res.setHeader('Cache-Control', 'no-store');
  res.json({ items });
});

// ---------- Excel: entries that ticked an answer (or Other), same 3 layouts as the Super Admin export ----------
router.get('/:token/export', async (req, res) => {
  const ctx = await load(req, res);
  if (!ctx) return;
  const answer = typeof req.query.answer === 'string' ? req.query.answer : '';
  if (!answer) return res.status(400).json({ message: 'Choose an answer' });
  const layout = LAYOUTS.includes(req.query.layout) ? req.query.layout : 'all';

  const entries = await entriesOf(ctx.mod, ctx.activity, ctx.jamaats, true);
  const items = entries.filter((e) => ticked(e, answer));
  const wb = await buildEntriesWorkbook(ctx.mod.cfg, items, { layout, jamiat: req.query.jamiat || '' });
  const label = labelOf(answer);
  await sendWorkbook(res, wb, `${safeName(ctx.activity.name)}_${ctx.mod.cfg.exportName}_${safeName(label)}`);
});

// ---------- Excel: Jamaats that did NOT tick an answer (or, without an answer, Jamaats not filled at all) ----------
router.get('/:token/not-ticked', async (req, res) => {
  const ctx = await load(req, res);
  if (!ctx) return;
  const answer = typeof req.query.answer === 'string' ? req.query.answer : '';
  const byJamaat = answersByJamaat(await entriesOf(ctx.mod, ctx.activity, ctx.jamaats));
  const jamiatName = new Map(ctx.jamiats.map((j) => [String(j._id), j.name]));
  const label = labelOf(answer);
  const remark = isRemark(answer);

  const rows = [];
  for (const j of ctx.jamaats) {
    const m = byJamaat.get(String(j._id));
    let status = null;
    if (!m) status = 'No entry';
    else if (remark && !m.remarks.has(answer.slice(REMARK.length))) {
      status = m.remarks.size ? `Entry with other remarks: ${[...m.remarks].join(', ')}` : 'Entry without any remark';
    } else if (answer && !remark && !(answer === OTHER ? m.other : m.answers.has(answer))) {
      const given = [...m.answers, ...(m.other ? ['Other'] : [])];
      status = given.length ? `Entry with other answers: ${given.join(', ')}` : 'Entry without any answer';
    }
    if (status) rows.push([jamiatName.get(String(j.jamiat)) || '', j.name, status]);
  }
  const cmp = (a, b) => a.localeCompare(b, 'en', { sensitivity: 'base' });
  rows.sort((a, b) => cmp(a[0], b[0]) || cmp(a[1], b[1]));

  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet(answer ? 'Not ticked' : 'Not filled');
  const title = answer
    ? `${ctx.mod.title}: ${ctx.activity.name} – Jamaats that did not tick ${remark ? `remark "${answer.slice(REMARK.length)}"` : `"${label}"`}`
    : `${ctx.mod.title}: ${ctx.activity.name} – Jamaats not filled`;
  ws.addRow([title]).font = { bold: true, size: 12 };
  ws.addRow([`${rows.length} of ${ctx.jamaats.length} Jamaats (as on ${formatDate(new Date())})`]);
  ws.addRow([]);
  ws.addRow(['Jamiat', 'Jamaat', 'Status']).font = { bold: true };
  rows.forEach((r) => ws.addRow(r));
  ws.getColumn(1).width = 28;
  ws.getColumn(2).width = 36;
  ws.getColumn(3).width = 50;
  ws.views = [{ state: 'frozen', ySplit: 4 }];
  ws.autoFilter = { from: { row: 4, column: 1 }, to: { row: Math.max(ws.rowCount, 4), column: 3 } };
  const name = answer ? `Not_ticked_${safeName(label)}` : 'Not_filled';
  await sendWorkbook(res, wb, `${safeName(ctx.activity.name)}_${ctx.mod.cfg.exportName}_${name}`);
});

// ---------- Excel: work of each JC ----------
/**
 * Every live record is credited to whoever saved it last: the last editor, or the creator if never
 * edited. Records last saved by a Super Admin are left out. Optional from/to dates (inclusive, app timezone)
 * keep only records whose last save falls in that range; either end may be left open.
 * One row per JC: the Jamiats of those records, Calls done per Jamiat (records in each Jamiat),
 * a count per chosen answer (records that ticked it), and Total = the sum of the chosen answer columns.
 */
router.get('/:token/jc-work', async (req, res) => {
  const ctx = await load(req, res);
  if (!ctx) return;
  let chosen = [];
  try {
    chosen = JSON.parse(typeof req.query.answers === 'string' ? req.query.answers : '[]');
  } catch {
    chosen = null;
  }
  if (!Array.isArray(chosen) || !chosen.length || chosen.length > 100 || chosen.some((a) => typeof a !== 'string' || !a)) {
    return res.status(400).json({ message: 'Choose at least one answer' });
  }
  chosen = [...new Set(chosen)];

  const from = req.query.from ? parseDateOnly(req.query.from) : null;
  const to = req.query.to ? parseDateOnly(req.query.to) : null;
  if ((req.query.from && !from) || (req.query.to && !to)) return res.status(400).json({ message: 'Invalid date' });
  if (from && to && from > to) return res.status(400).json({ message: 'Start date must be on or before End date' });
  const timeZone = process.env.APP_TIMEZONE || 'Asia/Kolkata';
  const dayOf = (d) => new Intl.DateTimeFormat('en-CA', { timeZone }).format(new Date(d));
  const DAY = 24 * 3600 * 1000;
  // Loose bounds for the query (a day either side covers any timezone); the exact day check is below.
  const saved = {};
  if (from) saved.$gte = new Date(from.getTime() - DAY);
  if (to) saved.$lt = new Date(to.getTime() + 2 * DAY);

  const entries = await ctx.mod.Model.find({
    ...NOT_DELETED,
    jamaat: { $in: ctx.jamaats.map((j) => j._id) },
    $or: [{ activity: ctx.activity._id }, { inPlaceOf: ctx.activity._id }],
    ...(from || to ? { updatedAt: saved } : {}),
  })
    .select('jamiat activityAnswers activityRemarks createdBy updatedBy updatedAt')
    .populate('createdBy', 'name role')
    .populate('updatedBy', 'name role')
    .lean();

  const jamiatName = new Map(ctx.jamiats.map((j) => [String(j._id), j.name]));
  const byJc = new Map();
  const fromDay = req.query.from || '';
  const toDay = req.query.to || '';
  for (const e of entries) {
    const day = dayOf(e.updatedAt);
    if ((fromDay && day < fromDay) || (toDay && day > toDay)) continue;
    const by = e.updatedBy || e.createdBy;
    if (!by || by.role !== ROLES.JC) continue;
    const k = String(by._id);
    if (!byJc.has(k)) byJc.set(k, { name: by.name || 'Unknown', jamiats: new Map(), counts: chosen.map(() => 0) });
    const row = byJc.get(k);
    const jn = jamiatName.get(String(e.jamiat)) || '';
    row.jamiats.set(jn, (row.jamiats.get(jn) || 0) + 1);
    chosen.forEach((a, i) => {
      if (ticked(e, a)) row.counts[i] += 1;
    });
  }

  const cmp = (a, b) => a.localeCompare(b, 'en', { sensitivity: 'base' });
  const rows = [...byJc.values()].sort((a, b) => cmp(a.name, b.name));
  const labels = chosen.map(labelOf);
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('JC Work');
  ws.addRow([`${ctx.mod.title}: ${ctx.activity.name} – JC work as on ${formatDate(new Date(`${todayString()}T00:00:00Z`))}`]).font = { bold: true, size: 12 };
  const range =
    from && to ? `last saved from ${formatDate(from)} to ${formatDate(to)}`
    : from ? `last saved on or after ${formatDate(from)}`
    : to ? `last saved on or before ${formatDate(to)}`
    : 'all dates';
  ws.addRow([`Records ${range}, each credited to the JC who saved it last. Records last saved by a Super Admin are not included.`]);
  ws.addRow([]);
  const head = ws.addRow(['JC Name', 'Jamiats', 'Calls done per Jamiat', ...labels, 'Total']);
  head.font = { bold: true };
  head.alignment = { vertical: 'middle', wrapText: true };
  const sums = chosen.map(() => 0);
  for (const r of rows) {
    const total = r.counts.reduce((x, y) => x + y, 0);
    r.counts.forEach((c, i) => (sums[i] += c));
    const names = [...r.jamiats.keys()].filter(Boolean).sort(cmp);
    const perJamiat = names.map((n) => `${n}: ${r.jamiats.get(n)}`).join(', ');
    const row = ws.addRow([r.name, names.join(', '), perJamiat, ...r.counts, total]);
    row.getCell(2).alignment = { wrapText: true, vertical: 'top' };
    row.getCell(3).alignment = { wrapText: true, vertical: 'top' };
  }
  if (!rows.length) ws.addRow(['No JC has saved a record of this activity yet.']);
  else {
    const totalRow = ws.addRow(['Total', '', '', ...sums, sums.reduce((x, y) => x + y, 0)]);
    totalRow.font = { bold: true };
    totalRow.eachCell((c) => (c.border = { top: { style: 'thin' } }));
  }
  ws.getColumn(1).width = 26;
  ws.getColumn(2).width = 45;
  ws.getColumn(3).width = 45;
  labels.forEach((_, i) => (ws.getColumn(4 + i).width = 18));
  ws.getColumn(4 + labels.length).width = 12;
  ws.views = [{ state: 'frozen', ySplit: 4 }];
  await sendWorkbook(res, wb, `${safeName(ctx.activity.name)}_${ctx.mod.cfg.exportName}_JC_Work`);
});

// ---------- Dashboard for JC Work: how many records each JC created or edited ----------
/**
 * Count of a JC = distinct (record, day) pairs on which that JC created or edited the record: created and edited
 * on the same day counts once, edited again on another day counts once more. Days are in the app timezone.
 * Saves come from the audit log. Records older than the log fall back to their own created / last edited stamps.
 * Only live records of active Jamaats count (as on the total count dashboard); Super Admin saves do not.
 * Breakdown: every counted pair is in exactly one answer group (the answers its record has now, joined when there
 * are several) and, inside it, in exactly one remark row. So groups add up to the count, and remarks to their group.
 * Dates (inclusive): day = one date or 'today' (today in the app timezone), or from / to; none = all dates.
 * Returns { error } for bad dates.
 */
async function jcWorkData(ctx, params) {
  const day = params.day === 'today' ? todayString() : params.day;
  const query = day ? { from: day, to: day } : params;
  const from = query.from ? parseDateOnly(query.from) : null;
  const to = query.to ? parseDateOnly(query.to) : null;
  if ((query.from && !from) || (query.to && !to)) return { error: 'Invalid date' };
  if (from && to && from > to) return { error: 'Start date must be on or before End date' };
  const dayFormat = new Intl.DateTimeFormat('en-CA', { timeZone: process.env.APP_TIMEZONE || 'Asia/Kolkata' });
  const inRange = (day) => !(from && day < query.from) && !(to && day > query.to);

  const users = await User.find({ role: ROLES.JC }).select('name isActive').lean();
  const jcs = new Map(users.map((u) => [String(u._id), { _id: u._id, name: u.name, isActive: u.isActive, count: 0, modules: {} }]));

  const sections = [];
  for (const mod of await modulesOf(ctx.activity)) {
    const entries = await mod.Model.find({
      ...NOT_DELETED,
      jamaat: { $in: ctx.jamaats.map((j) => j._id) },
      $or: [{ activity: ctx.activity._id }, { inPlaceOf: ctx.activity._id }],
    })
      .select('jamaat activityAnswers activityRemarks createdBy createdAt updatedBy updatedAt')
      .lean();
    const logs = await AuditLog.find({
      entity: mod.cfg.title,
      entityId: { $in: entries.map((e) => e._id) },
      action: { $in: ['CREATE', 'UPDATE'] },
    })
      .select('entityId actor action at')
      .lean();
    const logsOf = new Map();
    for (const l of logs) {
      const k = String(l.entityId);
      if (!logsOf.has(k)) logsOf.set(k, []);
      logsOf.get(k).push(l);
    }

    const byJamaat = answersByJamaat(entries);
    const answers = answerList(ctx.activity, byJamaat);
    const remarks = answerList(ctx.activity, byJamaat, 'remarks');
    // Current answers are listed also with 0; removed ones and combinations only when they occur.
    const blank = () => ({
      count: 0,
      groups: answers.filter((a) => !a.removed).map((a) => ({ label: a.text, answer: a.text, count: 0, remarks: [] })),
    });
    const pickedIn = (list, picked) => list.map((x) => x.text).filter((t) => picked?.includes(t));
    for (const jc of jcs.values()) jc.modules[mod.key] = blank();

    for (const e of entries) {
      const own = logsOf.get(String(e._id)) || [];
      const saves = own.map((l) => [l.actor, l.at]);
      if (!own.some((l) => l.action === 'CREATE')) {
        saves.push([e.createdBy, e.createdAt]);
        if (e.updatedBy && !own.length) saves.push([e.updatedBy, e.updatedAt]);
      }
      const seen = new Set();
      const picked = pickedIn(answers, e.activityAnswers?.answers);
      if (e.activityAnswers?.other) picked.push('Other');
      const label = picked.join(' + ') || 'No answer selected';
      const remarkLabel = pickedIn(remarks, e.activityRemarks?.answers).join(' + ') || 'No remark';
      for (const [user, at] of saves) {
        const jc = jcs.get(String(user));
        if (!jc || !at) continue;
        const day = dayFormat.format(at);
        const key = `${user}|${day}`;
        if (seen.has(key) || !inRange(day)) continue;
        seen.add(key);
        const m = jc.modules[mod.key];
        jc.count += 1;
        m.count += 1;
        let group = m.groups.find((g) => g.label === label);
        if (!group) m.groups.push((group = { label, answer: picked[0] || '', count: 0, remarks: [] }));
        group.count += 1;
        let remark = group.remarks.find((r) => r.label === remarkLabel);
        if (!remark) group.remarks.push((remark = { label: remarkLabel, count: 0 }));
        remark.count += 1;
      }
    }
    sections.push({ module: mod.key, title: mod.title, answers });
  }

  // Every active JC is listed, also with 0; an inactive one only if they did some work.
  const list = [...jcs.values()]
    .filter((j) => j.isActive || j.count)
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }));
  return { from, to, sections, jcs: list, total: list.reduce((n, j) => n + j.count, 0) };
}

/** Link + Jamiat checks of the two JC work dashboard endpoints (Report and Follow-up together). */
async function loadJcWork(req, res) {
  const activity = await activityOf(req.params.token);
  if (!activity) {
    res.status(404).json({ message: NOT_AVAILABLE });
    return null;
  }
  const sc = await scope(req.query.jamiat);
  if (!sc) {
    res.status(400).json({ message: 'Invalid Jamiat' });
    return null;
  }
  const data = await jcWorkData({ activity, ...sc }, req.query);
  if (data.error) {
    res.status(400).json({ message: data.error });
    return null;
  }
  return { activity, ...sc, ...data };
}

router.get('/:token/jc-dashboard', async (req, res) => {
  const d = await loadJcWork(req, res);
  if (!d) return;
  const jamiats = await Jamiat.find({ isActive: true }).sort({ name: 1 }).select('name').lean();
  res.setHeader('Cache-Control', 'no-store');
  res.json({
    activity: { name: d.activity.name, category: d.activity.category },
    jamiats,
    sections: d.sections,
    jcs: d.jcs,
    total: d.total,
    today: todayString(),
    updatedAt: new Date(),
  });
});

/** Excel of the same numbers: a Summary sheet (every JC), then per module the answer + remark rows behind each count. */
router.get('/:token/jc-dashboard/export', async (req, res) => {
  const d = await loadJcWork(req, res);
  if (!d) return;
  const range =
    d.from && d.to && +d.from === +d.to ? `on ${formatDate(d.from)}`
    : d.from && d.to ? `from ${formatDate(d.from)} to ${formatDate(d.to)}`
    : d.from ? `on or after ${formatDate(d.from)}`
    : d.to ? `on or before ${formatDate(d.to)}`
    : 'on all dates';
  const where = req.query.jamiat ? d.jamiats[0]?.name || 'inactive Jamiat' : 'All Jamiats';
  const wb = new ExcelJS.Workbook();
  /** `textCols` = leading text columns; the others are numbers and get a total. */
  const addSheet = (name, headers, textCols, rows) => {
    const ws = wb.addWorksheet(name);
    ws.addRow([`Dashboard for JC Work: ${d.activity.name} – ${name}`]).font = { bold: true, size: 12 };
    ws.addRow([`${where}. Records created or edited ${range} (as on ${formatDate(`${todayString()}T00:00:00Z`)}). A record counts once per JC per day.`]);
    ws.addRow([]);
    ws.addRow(headers).font = { bold: true };
    rows.forEach((r) => ws.addRow(r));
    const total = ws.addRow(headers.map((_, c) => (c >= textCols ? rows.reduce((n, r) => n + r[c], 0) : c ? '' : 'Total')));
    total.font = { bold: true };
    total.eachCell((c) => (c.border = { top: { style: 'thin' } }));
    headers.forEach((_, i) => (ws.getColumn(1 + i).width = i < textCols ? 34 : 14));
    ws.views = [{ state: 'frozen', ySplit: 4 }];
  };

  addSheet(
    'Summary',
    ['JC Name', ...d.sections.map((s) => s.title), 'Total count'],
    1,
    d.jcs.map((j) => [j.name, ...d.sections.map((s) => j.modules[s.module].count), j.count])
  );
  for (const s of d.sections) {
    const rows = d.jcs.flatMap((j) => j.modules[s.module].groups.flatMap((g) => g.remarks.map((r) => [j.name, g.label, r.label, r.count])));
    addSheet(s.title, ['JC Name', 'Answer', 'Remark', 'Count'], 3, rows);
  }
  await sendWorkbook(res, wb, `${safeName(d.activity.name)}_Dashboard_for_JC_Work`);
});

export default router;
