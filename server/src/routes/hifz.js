import { Router } from 'express';
import ExcelJS from 'exceljs';
import Jamiat from '../models/Jamiat.js';
import Jamaat from '../models/Jamaat.js';
import HifzJamaat from '../models/HifzJamaat.js';
import HifzCase, { CHECKS, CHECK_LABELS } from '../models/HifzCase.js';
import HifzRemark from '../models/HifzRemark.js';
import HifzOutbox from '../models/HifzOutbox.js';
import Setting from '../models/Setting.js';
import { ROLES } from '../models/User.js';
import { requireRole } from '../middleware/auth.js';
import { isValidId } from '../utils/http.js';
import { audit, recordHistory } from '../utils/audit.js';
import { buildWorkbook, rawExcel, readUpload, sendWorkbook } from '../utils/bulkExcel.js';
import { flushOutbox, outboundConfigured, toIst, uploadTargetDays } from '../utils/hifzIntegration.js';

/**
 * Hifz Us Sehhat.
 *
 * Access: only Jamaats on the Hifz Us Sehhat list (HifzJamaat, isActive) are open. A JC works on the
 * listed Jamaats of their full-access Jamiats, plus extra Hifz access given in the user form: whole
 * Jamiats (user.hifzJamiats, all their listed Jamaats) or particular Jamaats (user.hifzJamaats, if listed). Limited (shared) access to a Jamiat does not give Hifz Us Sehhat.
 * When a Jamaat leaves the list its cases stay in the database (Super Admin still sees them);
 * the JC just no longer sees them.
 */

const router = Router();
const adminOnly = requireRole(ROLES.SUPER_ADMIN);
const jcOnly = requireRole(ROLES.JC);
const isAdmin = (req) => req.user.role === ROLES.SUPER_ADMIN;

const INTRO_KEY = 'hifzIntro';
const MAX_INTRO = 10000;

// ---------- Access helpers ----------

/** Jamiats whose listed Jamaats the JC may work on (full Jamiats + extra Hifz Jamiats). */
const jcJamiatIds = (user) => [...new Set([...(user.jamiats || []), ...(user.hifzJamiats || [])].map(String))];

/** Active list rows the user may work on (all for the Super Admin). */
async function allowedRows(req) {
  if (req.hifzRows) return req.hifzRows;
  const filter = { isActive: true };
  if (!isAdmin(req)) filter.$or = [{ jamiat: { $in: jcJamiatIds(req.user) } }, { jamaat: { $in: req.user.hifzJamaats || [] } }];
  req.hifzRows = await HifzJamaat.find(filter).lean();
  return req.hifzRows;
}

const allowedJamaatIds = async (req) => (await allowedRows(req)).map((r) => r.jamaat);

/**
 * Jamiats with their listed Jamaats, sorted by name: [{ _id, name, isActive, removed, jamaats: [{ _id, name, isActive, removed }] }].
 * `removed` marks rows (row.removed) no longer on the list; a Jamiat is removed when all its Jamaats are.
 */
async function groupRows(rows) {
  const removedIds = new Set(rows.filter((r) => r.removed).map((r) => String(r.jamaat)));
  const jamaats = await Jamaat.find({ _id: { $in: rows.map((r) => r.jamaat) } }).select('name jamiat isActive').sort({ name: 1 }).lean();
  const jamiats = await Jamiat.find({ _id: { $in: [...new Set(jamaats.map((j) => String(j.jamiat)))] } })
    .select('name isActive')
    .sort({ name: 1 })
    .lean();
  return jamiats.map((j) => {
    const list = jamaats
      .filter((m) => String(m.jamiat) === String(j._id))
      .map(({ _id, name, isActive }) => ({ _id, name, isActive, removed: removedIds.has(String(_id)) }));
    return { ...j, removed: list.every((m) => m.removed), jamaats: list };
  });
}

/** Readable snapshot of the whole list for the audit log: { [Jamiat]: 'Jamaat, Jamaat' }. */
async function listSnap() {
  const snap = {};
  for (const j of await groupRows(await HifzJamaat.find({ isActive: true }).lean())) {
    snap[j.name] = j.jamaats.map((m) => m.name).join(', ');
  }
  return snap;
}

// ---------- Explanation text ----------

router.get('/intro', async (req, res) => {
  const s = await Setting.findOne({ key: INTRO_KEY }).lean();
  res.json({ text: typeof s?.value === 'string' ? s.value : '' });
});

router.put('/intro', adminOnly, async (req, res) => {
  const text = typeof req.body?.text === 'string' ? req.body.text.trim() : null;
  if (text === null) return res.status(400).json({ message: 'Text is required' });
  if (text.length > MAX_INTRO) return res.status(400).json({ message: `Text is too long (max ${MAX_INTRO} characters)` });
  const before = await Setting.findOne({ key: INTRO_KEY }).lean();
  await Setting.findOneAndUpdate({ key: INTRO_KEY }, { value: text }, { upsert: true });
  await audit(req, {
    action: 'UPDATE',
    entity: 'Hifz Us Sehhat',
    summary: 'Edited the Hifz Us Sehhat explanation',
    before: { Explanation: before?.value || '' },
    after: { Explanation: text },
  });
  res.json({ text });
});

// ---------- Access (who sees the tab, which Jamaats) ----------

router.get('/access', async (req, res) => {
  const rows = [...(await allowedRows(req))];
  // Super Admin (case filters): also Jamaats removed from the list that still have cases, marked removed.
  if (isAdmin(req)) {
    const listed = new Set(rows.map((r) => String(r.jamaat)));
    for (const id of await HifzCase.distinct('jamaat', { source: 'app', jamaat: { $ne: null } })) if (!listed.has(String(id))) rows.push({ jamaat: id, removed: true });
  }
  const jamiats = await groupRows(rows);
  res.json({ hasAccess: isAdmin(req) || jamiats.length > 0, jamiats });
});

// ---------- Access list (Super Admin) ----------

router.get('/list', adminOnly, async (req, res) => {
  const rows = await HifzJamaat.find({ isActive: true }).lean();
  res.json({ jamiats: await groupRows(rows), total: rows.length });
});

/** Sets the listed Jamaats of one Jamiat (ticked on screen, without Excel). */
router.put('/list/:jamiatId', adminOnly, async (req, res) => {
  if (!isValidId(req.params.jamiatId)) return res.status(404).json({ message: 'Jamiat not found' });
  const jamiat = await Jamiat.findById(req.params.jamiatId).lean();
  if (!jamiat) return res.status(404).json({ message: 'Jamiat not found' });
  const ids = req.body?.jamaats;
  if (!Array.isArray(ids) || !ids.every(isValidId)) return res.status(400).json({ message: 'Invalid Jamaat selection' });
  const unique = [...new Set(ids)];
  if ((await Jamaat.countDocuments({ _id: { $in: unique }, jamiat: jamiat._id })) !== unique.length)
    return res.status(400).json({ message: `Some Jamaats do not belong to ${jamiat.name}` });

  const before = await listSnap();
  for (const id of unique) {
    await HifzJamaat.updateOne({ jamaat: id }, { $set: { jamiat: jamiat._id, isActive: true } }, { upsert: true });
  }
  await HifzJamaat.updateMany({ jamiat: jamiat._id, isActive: true, jamaat: { $nin: unique } }, { $set: { isActive: false } });
  const after = await listSnap();
  await audit(req, {
    action: 'UPDATE',
    entity: 'Hifz Us Sehhat',
    summary: `Hifz Us Sehhat access for ${jamiat.name}: ${unique.length} Jamaat${unique.length === 1 ? '' : 's'}`,
    before,
    after,
  });
  res.json({ ok: true });
});

// Excel: Jamiat | Jamaat. The file replaces the whole list. Rows whose Jamiat / Jamaat are not on the
// website are not added; they are listed at the end with the reason.
const LIST_COLUMNS = { jamiat: ['Jamiat'], jamaat: ['Jamaat'] };
const LIST_HEADERS = ['Jamiat', 'Jamaat'];

router.get('/list/bulk/template', adminOnly, async (req, res) => {
  const current = await groupRows(await HifzJamaat.find({ isActive: true }).lean());
  const buffer = await buildWorkbook({
    sheetName: 'Sheet1',
    headers: LIST_HEADERS,
    widths: [30, 36],
    // Starts with the current list, so it can be edited and uploaded again.
    rows: current.flatMap((j) => j.jamaats.map((m) => [j.name, m.name])),
    extra: [
      {
        name: 'Instructions',
        widths: [110],
        boldRows: [1],
        rows: [
          ['HOW TO USE'],
          ['One row per Jamaat: the Jamiat name and the Jamaat name, exactly as on the website (Jamiat / Jamaat page).'],
          ['Sheet1 starts with the current list. Uploading REPLACES the whole list:'],
          ['  - Jamaats in the file get Hifz Us Sehhat access.'],
          ['  - Jamaats not in the file lose access. Their cases are kept and stay visible to the Super Admin.'],
          ['Rows with a Jamiat or Jamaat that is not on the website are not added; they are listed after upload.'],
          ['If no row is valid, the list is not changed.'],
          ['Only the first sheet is uploaded.'],
        ],
      },
    ],
  });
  sendWorkbook(res, buffer, 'Hifz_Us_Sehhat_list_format.xlsx');
});

router.post('/list/bulk', adminOnly, rawExcel, async (req, res) => {
  const { rows, error } = await readUpload(req.body, LIST_COLUMNS);
  if (error) return res.status(400).json({ message: error });

  const jamiatByName = new Map((await Jamiat.find().lean()).map((j) => [j.name.toLowerCase(), j]));
  const jamaatByKey = new Map((await Jamaat.find().lean()).map((m) => [`${m.jamiat}|${m.name.toLowerCase()}`, m]));

  const valid = new Map(); // jamaat id -> { jamaat, jamiat }
  const seenRow = new Map();
  const created = [];
  const failed = [];
  for (const { rowNumber, values } of rows) {
    const fail = (reason) => failed.push({ row: rowNumber, ...values, reason });
    const jamiatName = values.jamiat.replace(/\s+/g, ' ');
    const jamaatName = values.jamaat.replace(/\s+/g, ' ');
    if (!jamiatName) { fail('Jamiat is missing'); continue; }
    if (!jamaatName) { fail('Jamaat is missing'); continue; }
    const jamiat = jamiatByName.get(jamiatName.toLowerCase());
    if (!jamiat) { fail(`Jamiat "${jamiatName}" is not on the website, so it was not added`); continue; }
    const jamaat = jamaatByKey.get(`${jamiat._id}|${jamaatName.toLowerCase()}`);
    if (!jamaat) { fail(`Jamaat "${jamaatName}" is not in ${jamiat.name} on the website, so it was not added`); continue; }
    const key = String(jamaat._id);
    if (seenRow.has(key)) { fail(`Same Jamaat as row ${seenRow.get(key)}`); continue; }
    seenRow.set(key, rowNumber);
    valid.set(key, { jamaat, jamiat });
    created.push({ row: rowNumber, jamiat: jamiat.name, jamaat: jamaat.name });
  }

  const failedFile = failed.length
    ? (await buildWorkbook({
        sheetName: 'Sheet1',
        headers: [...LIST_HEADERS, 'Error'],
        widths: [30, 36, 70],
        rows: failed.map((f) => [f.jamiat, f.jamaat, `Row ${f.row}: ${f.reason}`]),
      })).toString('base64')
    : null;

  // Nothing valid: keep the current list instead of removing everyone's access.
  if (!valid.size) {
    return res.json({ total: rows.length, created: [], failed, failedFile, message: 'No valid rows, so the list was not changed.' });
  }

  const before = await listSnap();
  const wasActive = new Set((await HifzJamaat.find({ isActive: true }).select('jamaat').lean()).map((r) => String(r.jamaat)));
  for (const { jamaat, jamiat } of valid.values()) {
    await HifzJamaat.updateOne({ jamaat: jamaat._id }, { $set: { jamiat: jamiat._id, isActive: true } }, { upsert: true });
  }
  const { modifiedCount: removed } = await HifzJamaat.updateMany(
    { isActive: true, jamaat: { $nin: [...valid.keys()] } },
    { $set: { isActive: false } }
  );
  const added = [...valid.keys()].filter((id) => !wasActive.has(id)).length;
  const after = await listSnap();
  await audit(req, {
    action: 'UPDATE',
    entity: 'Hifz Us Sehhat',
    summary: `Hifz Us Sehhat list uploaded from Excel: ${valid.size} Jamaats (${added} new, ${removed} removed)`,
    before,
    after,
  });

  res.json({
    total: rows.length,
    created,
    failed,
    failedFile,
    message: `The list now has ${valid.size} Jamaat${valid.size === 1 ? '' : 's'}: ${added} newly added, ${removed} removed (their cases are kept).`,
  });
});

// ---------- Cases (from the Hifz-us-Sehhat app) ----------
//
// Cases arrive from the app (routes/hifzIntegration.js) and belong to the Jamaat carrying their location
// code. JCs with Hifz access to that Jamaat tick Uploaded / Disbursed / Repaid (final, sent to the app) and
// add remarks (never edited or deleted; the app reads them). The older hand-typed test cases were deleted
// on 2026-12-16 (backups in "Report and Followup backups"); only app cases are shown.

const describe = (c) => `Hifz Us Sehhat case ${c.caseNumber}${c.jamaat?.name ? ` in ${c.jamaat.name} (${c.jamiat?.name})` : ''}`;

const NOT_LINKED = 'none';

/** Filter from query params. A JC only sees app cases of Jamaats on their list. */
async function buildFilter(req) {
  const { jamiat, jamaat } = req.query;
  if (jamiat && jamiat !== NOT_LINKED && !isValidId(jamiat)) return null;
  if (jamaat && !isValidId(jamaat)) return null;
  const filter = { source: 'app' };
  if (!isAdmin(req)) filter.jamaat = { $in: await allowedJamaatIds(req) };
  if (jamiat === NOT_LINKED) {
    if (!isAdmin(req)) return null;
    filter.jamaat = null;
  } else if (jamiat) filter.jamiat = jamiat;
  if (jamaat && jamiat !== NOT_LINKED) {
    if (!isAdmin(req) && !filter.jamaat.$in.some((id) => String(id) === jamaat)) return null;
    filter.jamaat = jamaat;
  }
  // Search by case number (part of it, any case).
  const q = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 100) : '';
  if (q) filter.caseNumber = { $regex: q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), $options: 'i' };
  for (const check of CHECKS) {
    const v = req.query[check];
    if (!v) continue;
    if (!['yes', 'no'].includes(v)) return null;
    filter[`checks.${check}`] = v === 'yes' ? { $exists: true, $ne: null } : null;
  }
  return filter;
}

const POPULATE_CASE = [
  { path: 'jamiat', select: 'name' },
  { path: 'jamaat', select: 'name code' },
  { path: 'createdBy', select: 'name mobile' },
  { path: 'updatedBy', select: 'name mobile' },
];

/** Adds remark counts and, per ticked check, how sending it to the app went. */
async function attachSync(items) {
  if (!items.length) return items;
  const ids = items.map((c) => c._id);
  const [counts, rows] = await Promise.all([
    HifzRemark.aggregate([{ $match: { case: { $in: ids } } }, { $group: { _id: '$case', n: { $sum: 1 } } }]),
    HifzOutbox.find({ case: { $in: ids } }).sort({ _id: 1 }).select('case check status lastError attempts nextAttemptAt applied sentAt').lean(),
  ]);
  const n = new Map(counts.map((c) => [String(c._id), c.n]));
  const sync = new Map();
  for (const r of rows) sync.set(`${r.case}|${r.check}`, r); // latest row wins
  for (const c of items) {
    c.remarkCount = n.get(String(c._id)) || 0;
    c.sync = {};
    for (const check of CHECKS) {
      const r = sync.get(`${c._id}|${check}`);
      if (r) c.sync[check] = { _id: r._id, status: r.status, lastError: r.lastError, attempts: r.attempts, nextAttemptAt: r.nextAttemptAt, applied: r.applied, sentAt: r.sentAt };
    }
  }
  return items;
}

/** App case the user may see (Super Admin: any; JC: Jamaats on their Hifz list). */
async function findVisibleAppCase(req) {
  if (!isValidId(req.params.id)) return null;
  const filter = { _id: req.params.id, source: 'app' };
  if (!isAdmin(req)) filter.jamaat = { $in: await allowedJamaatIds(req) };
  return HifzCase.findOne(filter);
}

router.get('/cases', async (req, res) => {
  const filter = await buildFilter(req);
  if (!filter) return res.status(400).json({ message: 'Invalid filters' });
  const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 20, 1), 100);
  const page = Math.max(parseInt(req.query.page, 10) || 1, 1);
  const sort = { submittedAt: -1, _id: -1 };
  const [items, total] = await Promise.all([
    HifzCase.find(filter).sort(sort).skip((page - 1) * limit).limit(limit).populate(POPULATE_CASE).lean(),
    HifzCase.countDocuments(filter),
  ]);
  // Summary tiles: of the filtered cases, how many have each check ticked.
  const done = { $exists: true, $ne: null };
  const [, unlinked, ...ticked] = await Promise.all([
    attachSync(items),
    isAdmin(req) ? HifzCase.countDocuments({ source: 'app', jamaat: null }) : 0,
    ...CHECKS.map((check) => HifzCase.countDocuments({ $and: [filter, { [`checks.${check}`]: done }] })),
  ]);
  const counts = Object.fromEntries(CHECKS.map((check, i) => [check, ticked[i]]));
  res.json({ items, total, counts, page, limit, pages: Math.max(Math.ceil(total / limit), 1), unlinked, outboundConfigured: outboundConfigured(), targetDays: uploadTargetDays() });
});

// History of one case (received, ticks, remarks): Super Admin any case; JC cases of their Jamaats.
router.get('/cases/:id/history', async (req, res) => {
  if (!isValidId(req.params.id)) return res.status(404).json({ message: 'Case not found' });
  const filter = { _id: req.params.id };
  if (!isAdmin(req)) Object.assign(filter, { source: 'app', jamaat: { $in: await allowedJamaatIds(req) } });
  const exists = await HifzCase.exists(filter);
  if (!exists) return res.status(404).json({ message: 'Case not found' });
  res.json({ history: await recordHistory('Hifz Case', exists._id) });
});

// ----- Ticks -----

router.post('/cases/:id/checks/:check', jcOnly, async (req, res) => {
  const { check } = req.params;
  if (!CHECKS.includes(check)) return res.status(400).json({ message: 'Unknown check' });
  const found = await findVisibleAppCase(req);
  if (!found) return res.status(404).json({ message: 'Case not found or you do not have access to it' });

  // Ticks are final: only set when not set yet (atomic, so two JCs cannot both tick it).
  const at = new Date();
  const updated = await HifzCase.findOneAndUpdate(
    { _id: found._id, [`checks.${check}`]: { $in: [null] } },
    { $set: { [`checks.${check}`]: { at, by: req.user._id, byName: req.user.name }, updatedBy: req.user._id } },
    { new: true }
  )
    .populate(POPULATE_CASE)
    .lean();
  if (!updated) return res.status(409).json({ message: `${CHECK_LABELS[check]} is already ticked on this case` });

  await HifzOutbox.create({ case: updated._id, caseNo: updated.caseNumber, check, occurredAt: at, byName: req.user.name });
  await audit(req, {
    action: 'UPDATE',
    entity: 'Hifz Case',
    entityId: updated._id,
    summary: `Ticked ${CHECK_LABELS[check]} on ${describe(updated)}`,
    before: { [CHECK_LABELS[check]]: '' },
    after: { [CHECK_LABELS[check]]: `Ticked ${toIst(at).slice(0, 16).replace('T', ' ')}` },
  });
  flushOutbox(); // send now, without waiting for the next round
  res.json({ item: updated });
});

/** Super Admin: try again to send a tick the app did not accept (starts a new 24-hour retry window). */
router.post('/outbox/:id/resend', adminOnly, async (req, res) => {
  if (!isValidId(req.params.id)) return res.status(404).json({ message: 'Not found' });
  const now = new Date();
  const row = await HifzOutbox.findOneAndUpdate(
    { _id: req.params.id, status: { $ne: 'sent' } },
    { $set: { status: 'pending', nextAttemptAt: now, retryFrom: now, lastError: '' } },
    { new: true }
  ).lean();
  if (!row) return res.status(404).json({ message: 'Nothing to send again' });
  await audit(req, {
    action: 'UPDATE',
    entity: 'Hifz Us Sehhat',
    summary: `Sent the ${CHECK_LABELS[row.check]} tick of case ${row.caseNo} to the app again`,
  });
  await flushOutbox();
  res.json({ ok: true });
});

// ----- Remarks -----

const MAX_REMARK = 2000;

router.get('/cases/:id/remarks', async (req, res) => {
  const found = await findVisibleAppCase(req);
  if (!found) return res.status(404).json({ message: 'Case not found' });
  const remarks = await HifzRemark.find({ case: found._id }).sort({ createdAt: 1, _id: 1 }).select('text writtenByName createdAt').lean();
  res.json({ remarks });
});

router.post('/cases/:id/remarks', jcOnly, async (req, res) => {
  const text = typeof req.body?.text === 'string' ? req.body.text.trim() : '';
  if (!text) return res.status(400).json({ message: 'Write the remark' });
  if (text.length > MAX_REMARK) return res.status(400).json({ message: `The remark is too long (max ${MAX_REMARK} characters)` });
  const found = await findVisibleAppCase(req);
  if (!found) return res.status(404).json({ message: 'Case not found or you do not have access to it' });
  const remark = await HifzRemark.create({ case: found._id, text, writtenBy: req.user._id, writtenByName: req.user.name });
  const item = await HifzCase.findById(found._id).populate(POPULATE_CASE).lean();
  await audit(req, {
    action: 'UPDATE',
    entity: 'Hifz Case',
    entityId: found._id,
    summary: `Added a remark on ${describe(item)}`,
    before: { Remark: '' },
    after: { Remark: text },
  });
  res.status(201).json({ remark: { _id: remark._id, text: remark.text, writtenByName: remark.writtenByName, createdAt: remark.createdAt } });
});

// ----- Export -----
// Same layouts as the Report / Follow-up export, built on the Hifz Us Sehhat list:
// layout=all (default): one sheet per Jamiat on the list, every listed Jamaat (blank row when it has no case);
//   Jamaats removed from the list that still have cases are included too.
// layout=filled-sheets: one sheet per Jamiat, only Jamiats / Jamaats that have cases.
// layout=filled-single: one sheet, only cases, with a Jamiat column, sorted Jamiat -> Jamaat.
// Cases not linked to a Jamaat (location code on no Jamaat) get their own "Not linked" sheet / rows.
const sheetSafe = (name) => name.replace(/[\\/?*[\]:]/g, '-').slice(0, 31) || 'Sheet';
const istDateTime = (d) => (d ? toIst(d).slice(0, 16).replace('T', ' ') : '');
const CASE_COLUMNS = [
  { header: 'Jamaat', key: 'jamaat', width: 30 },
  { header: 'Case number', key: 'caseNumber', width: 22 },
  { header: 'Location code', key: 'locationCode', width: 10 },
  { header: 'Location (app)', key: 'locationName', width: 26 },
  { header: 'Submitted on', key: 'submittedAt', width: 17 },
  ...CHECKS.flatMap((c) => [
    { header: `${CHECK_LABELS[c]} on`, key: `${c}At`, width: 17 },
    { header: `${CHECK_LABELS[c]} by`, key: `${c}By`, width: 22 },
  ]),
  { header: 'Remarks', key: 'remarks', width: 70 },
];

router.get('/cases/export', adminOnly, async (req, res) => {
  const layout = ['all', 'filled-sheets', 'filled-single'].includes(req.query.layout) ? req.query.layout : 'all';
  const filter = await buildFilter(req);
  if (!filter) return res.status(400).json({ message: 'Invalid filters' });
  const items = await HifzCase.find(filter).sort({ submittedAt: 1, _id: 1 }).populate(POPULATE_CASE).lean();

  const remarks = await HifzRemark.find({ case: { $in: items.map((c) => c._id) } }).sort({ createdAt: 1, _id: 1 }).lean();
  const remarksOf = new Map();
  for (const r of remarks) {
    const k = String(r.case);
    if (!remarksOf.has(k)) remarksOf.set(k, []);
    remarksOf.get(k).push(`${istDateTime(r.createdAt)} ${r.writtenByName}: ${r.text}`);
  }

  // Jamaats to show: those with cases, plus (layout=all) every Jamaat on the list, within the Jamiat / Jamaat filter.
  const linked = items.filter((c) => c.jamaat);
  const unlinked = items.filter((c) => !c.jamaat);
  const jamaatIds = new Set(linked.map((c) => String(c.jamaat._id)));
  if (layout === 'all' && req.query.jamiat !== NOT_LINKED) {
    const listFilter = { isActive: true };
    if (req.query.jamiat) listFilter.jamiat = req.query.jamiat;
    if (req.query.jamaat) listFilter.jamaat = req.query.jamaat;
    for (const r of await HifzJamaat.find(listFilter).select('jamaat').lean()) jamaatIds.add(String(r.jamaat));
  }
  const groups = await groupRows([...jamaatIds].map((id) => ({ jamaat: id })));

  const byJamaat = new Map();
  for (const c of linked) {
    const k = String(c.jamaat._id);
    if (!byJamaat.has(k)) byJamaat.set(k, []);
    byJamaat.get(k).push(c);
  }
  const caseRow = (c, jamaatName) => {
    const row = {
      jamaat: jamaatName,
      caseNumber: c.caseNumber,
      locationCode: c.locationCode,
      locationName: c.locationName,
      submittedAt: istDateTime(c.submittedAt),
      remarks: (remarksOf.get(String(c._id)) || []).join('\n'),
    };
    for (const k of CHECKS) {
      row[`${k}At`] = istDateTime(c.checks?.[k]?.at);
      row[`${k}By`] = c.checks?.[k]?.byName || '';
    }
    return row;
  };

  const wb = new ExcelJS.Workbook();
  const usedNames = new Set();
  const addSheet = (title, columns, rows) => {
    let sheetName = sheetSafe(title);
    for (let n = 2; usedNames.has(sheetName.toLowerCase()); n++) sheetName = sheetSafe(`${title.slice(0, 27)} (${n})`);
    usedNames.add(sheetName.toLowerCase());
    const ws = wb.addWorksheet(sheetName);
    ws.columns = columns;
    ws.getRow(1).font = { bold: true };
    ws.views = [{ state: 'frozen', ySplit: 1 }];
    rows.forEach((r) => ws.addRow(r));
    ws.eachRow((row) => (row.alignment = { vertical: 'top', wrapText: true }));
    ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: Math.max(ws.rowCount, 1), column: columns.length } };
  };

  if (layout === 'filled-single') {
    const rows = [];
    for (const j of groups) for (const m of j.jamaats) for (const c of byJamaat.get(String(m._id)) || []) rows.push({ jamiat: j.name, ...caseRow(c, m.name) });
    for (const c of unlinked) rows.push({ jamiat: 'Not linked', ...caseRow(c, '') });
    addSheet('Hifz Us Sehhat', [{ header: 'Jamiat', key: 'jamiat', width: 24 }, ...CASE_COLUMNS], rows);
  } else {
    for (const j of groups) {
      const rows = [];
      for (const m of j.jamaats) {
        const cases = byJamaat.get(String(m._id)) || [];
        if (!cases.length) rows.push({ jamaat: m.name });
        else cases.forEach((c) => rows.push(caseRow(c, m.name)));
      }
      addSheet(j.name, CASE_COLUMNS, rows);
    }
    if (unlinked.length) addSheet('Not linked', CASE_COLUMNS, unlinked.map((c) => caseRow(c, '')));
    if (!groups.length && !unlinked.length) addSheet('Hifz Us Sehhat', CASE_COLUMNS, []);
  }

  const stamp = new Date().toISOString().slice(0, 10);
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="Hifz_Us_Sehhat_${stamp}.xlsx"`);
  await wb.xlsx.write(res);
  res.end();
});

export default router;
