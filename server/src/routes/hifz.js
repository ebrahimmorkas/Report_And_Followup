import { Router } from 'express';
import ExcelJS from 'exceljs';
import Jamiat from '../models/Jamiat.js';
import Jamaat from '../models/Jamaat.js';
import HifzJamaat from '../models/HifzJamaat.js';
import HifzCase, { YES_NO } from '../models/HifzCase.js';
import Setting from '../models/Setting.js';
import { ROLES } from '../models/User.js';
import { requireRole } from '../middleware/auth.js';
import { isValidId } from '../utils/http.js';
import { formatDate } from '../utils/dates.js';
import { audit } from '../utils/audit.js';
import { buildWorkbook, rawExcel, readUpload, sendWorkbook } from '../utils/bulkExcel.js';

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

const POPULATE = [
  { path: 'jamiat', select: 'name' },
  { path: 'jamaat', select: 'name' },
  { path: 'createdBy', select: 'name mobile' },
  { path: 'updatedBy', select: 'name mobile' },
  { path: 'deletedBy', select: 'name mobile' },
];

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
    for (const id of await HifzCase.distinct('jamaat')) if (!listed.has(String(id))) rows.push({ jamaat: id, removed: true });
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

// ---------- Cases ----------

const describe = (c) => `Hifz Us Sehhat case in ${c.jamaat?.name} (${c.jamiat?.name})`;

const snapshot = (c) => ({
  Jamiat: c.jamiat?.name || '',
  Jamaat: c.jamaat?.name || '',
  'Case raised': c.caseRaised || '',
  'Case number': c.caseNumber || '',
  'Uploaded on Umoor Iqtesadiyah': c.uploadedOnUmoor || '',
  Description: c.description || '',
});

/** Filter from query params. A JC only sees live cases of Jamaats on their list. */
async function buildFilter(req) {
  const { jamiat, jamaat, caseRaised, uploadedOnUmoor } = req.query;
  for (const v of [jamiat, jamaat]) if (v && !isValidId(v)) return null;
  const filter = { isDeleted: req.query.deleted === 'true' && isAdmin(req) };
  if (!isAdmin(req)) filter.jamaat = { $in: await allowedJamaatIds(req) };
  if (jamiat) filter.jamiat = jamiat;
  if (jamaat) {
    if (!isAdmin(req) && !filter.jamaat.$in.some((id) => String(id) === jamaat)) return null;
    filter.jamaat = jamaat;
  }
  // Search by case number (part of it, any case).
  const q = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 100) : '';
  if (q) filter.caseNumber = { $regex: q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), $options: 'i' };
  for (const [key, val] of [['caseRaised', caseRaised], ['uploadedOnUmoor', uploadedOnUmoor]]) {
    if (!val) continue;
    if (!['Yes', 'No', 'blank'].includes(val)) return null;
    filter[key] = val === 'blank' ? '' : val;
  }
  return filter;
}

const yesNoField = (v) => (YES_NO.includes(v ?? '') ? v ?? '' : null);

/** The live case of this Jamaat, other than `excludeId` (one case per Jamaat). */
const findDuplicate = (jamaatId, excludeId) =>
  HifzCase.findOne({ jamaat: jamaatId, isDeleted: false, ...(excludeId ? { _id: { $ne: excludeId } } : {}) })
    .populate(POPULATE)
    .lean();

const duplicateMessage = (dup) =>
  `A Hifz Us Sehhat case for ${dup.jamaat?.name} already exists (entered by ${dup.createdBy?.name || 'unknown'} on ` +
  `${formatDate(dup.createdAt)}). Edit that case instead of adding a new one.`;

/** Validates the form; returns { doc } or { error, status }. */
async function buildDoc(req, excludeId = null) {
  const body = req.body || {};
  if (!isValidId(body.jamaat)) return { error: 'Select a Jamaat' };
  if (!(await allowedJamaatIds(req)).some((id) => String(id) === body.jamaat))
    return { status: 403, error: 'This Jamaat does not have Hifz Us Sehhat access' };
  const jamaat = await Jamaat.findOne({ _id: body.jamaat, isActive: true }).lean();
  if (!jamaat) return { error: 'Jamaat not found or inactive' };
  if (!(await Jamiat.exists({ _id: jamaat.jamiat, isActive: true }))) return { error: 'This Jamiat is inactive' };

  const caseRaised = yesNoField(body.caseRaised);
  const uploadedOnUmoor = yesNoField(body.uploadedOnUmoor);
  if (caseRaised === null) return { error: 'Case raised must be Yes or No' };
  if (uploadedOnUmoor === null) return { error: 'Case uploaded on Umoor Iqtesadiyah must be Yes or No' };
  const caseNumber = typeof body.caseNumber === 'string' ? body.caseNumber.trim() : '';
  const description = typeof body.description === 'string' ? body.description.trim() : '';
  if (caseNumber.length > 100) return { error: 'Case number is too long (max 100 characters)' };
  if (description.length > 5000) return { error: 'Description is too long (max 5000 characters)' };

  const dup = await findDuplicate(jamaat._id, excludeId);
  if (dup) return { status: 409, error: duplicateMessage(dup) };

  const raised = caseRaised === 'Yes';
  return {
    doc: {
      jamiat: jamaat.jamiat,
      jamaat: jamaat._id,
      caseRaised,
      // Only asked when the case was raised.
      caseNumber: raised ? caseNumber : '',
      uploadedOnUmoor: raised ? uploadedOnUmoor : '',
      description,
    },
  };
}

const loadPopulated = (id) => HifzCase.findById(id).populate(POPULATE).lean();

/** Live case the JC may edit / delete (a Jamaat on their list). */
async function findOwned(req) {
  if (!isValidId(req.params.id)) return null;
  return HifzCase.findOne({ _id: req.params.id, isDeleted: false, jamaat: { $in: await allowedJamaatIds(req) } });
}

router.get('/cases', async (req, res) => {
  const filter = await buildFilter(req);
  if (!filter) return res.status(400).json({ message: 'Invalid filters' });
  const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 20, 1), 100);
  const page = Math.max(parseInt(req.query.page, 10) || 1, 1);
  const sort = filter.isDeleted ? { deletedAt: -1 } : { createdAt: -1 };
  const [items, total] = await Promise.all([
    HifzCase.find(filter).sort(sort).skip((page - 1) * limit).limit(limit).populate(POPULATE).lean(),
    HifzCase.countDocuments(filter),
  ]);
  res.json({ items, total, page, limit, pages: Math.max(Math.ceil(total / limit), 1) });
});

// Same layouts as the Report / Follow-up export, built on the Hifz Us Sehhat list:
// layout=all (default): one sheet per Jamiat on the list, every listed Jamaat (blank row when it has no case);
//   Jamaats removed from the list that still have cases are included too.
// layout=filled-sheets: one sheet per Jamiat, only Jamiats / Jamaats that have cases.
// layout=filled-single: one sheet, only cases, with a Jamiat column, sorted Jamiat -> Jamaat.
const sheetSafe = (name) => name.replace(/[\\/?*[\]:]/g, '-').slice(0, 31) || 'Sheet';
const CASE_COLUMNS = [
  { header: 'Jamaat', key: 'jamaat', width: 30 },
  { header: 'Case raised', key: 'caseRaised', width: 13 },
  { header: 'Case number', key: 'caseNumber', width: 18 },
  { header: 'Case uploaded on Umoor Iqtesadiyah', key: 'uploadedOnUmoor', width: 20 },
  { header: 'Description', key: 'description', width: 50 },
  { header: 'Entered by', key: 'createdBy', width: 22 },
  { header: 'Entered on', key: 'createdAt', width: 13 },
  { header: 'Last edited by', key: 'updatedBy', width: 22 },
];

router.get('/cases/export', adminOnly, async (req, res) => {
  const layout = ['all', 'filled-sheets', 'filled-single'].includes(req.query.layout) ? req.query.layout : 'all';
  const filter = await buildFilter(req);
  if (!filter) return res.status(400).json({ message: 'Invalid filters' });
  const items = await HifzCase.find(filter).sort({ createdAt: 1 }).populate(POPULATE).lean();
  const name = (v) => v?.name || '';

  // Jamaats to show: those with cases, plus (layout=all) every Jamaat on the list, within the Jamiat / Jamaat filter.
  const jamaatIds = new Set(items.map((c) => String(c.jamaat?._id)));
  if (layout === 'all') {
    const listFilter = { isActive: true };
    if (req.query.jamiat) listFilter.jamiat = req.query.jamiat;
    if (req.query.jamaat) listFilter.jamaat = req.query.jamaat;
    for (const r of await HifzJamaat.find(listFilter).select('jamaat').lean()) jamaatIds.add(String(r.jamaat));
  }
  const groups = await groupRows([...jamaatIds].map((id) => ({ jamaat: id })));

  const byJamaat = new Map();
  for (const c of items) {
    const k = String(c.jamaat?._id);
    if (!byJamaat.has(k)) byJamaat.set(k, []);
    byJamaat.get(k).push(c);
  }
  const caseRow = (c, jamaatName) => ({
    jamaat: jamaatName,
    caseRaised: c.caseRaised,
    caseNumber: c.caseNumber,
    uploadedOnUmoor: c.uploadedOnUmoor,
    description: c.description,
    createdBy: name(c.createdBy),
    createdAt: formatDate(c.createdAt),
    updatedBy: name(c.updatedBy),
  });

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
    // Yes / No dropdowns (with room to add rows).
    const lastRow = Math.max(ws.rowCount, 1) + 200;
    for (const key of ['caseRaised', 'uploadedOnUmoor']) {
      const col = String.fromCharCode(65 + columns.findIndex((c) => c.key === key));
      ws.dataValidations.add(`${col}2:${col}${lastRow}`, {
        type: 'list',
        allowBlank: true,
        formulae: ['"Yes,No"'],
        showErrorMessage: true,
        errorTitle: 'Yes / No',
        error: 'Choose Yes or No',
      });
    }
  };

  if (layout === 'filled-single') {
    const rows = [];
    for (const j of groups) for (const m of j.jamaats) for (const c of byJamaat.get(String(m._id)) || []) rows.push({ jamiat: j.name, ...caseRow(c, m.name) });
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
    if (!groups.length) addSheet('Hifz Us Sehhat', CASE_COLUMNS, []);
  }

  const stamp = new Date().toISOString().slice(0, 10);
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="Hifz_Us_Sehhat_${stamp}.xlsx"`);
  await wb.xlsx.write(res);
  res.end();
});

router.post('/cases', jcOnly, async (req, res) => {
  const { doc, error, status } = await buildDoc(req);
  if (error) return res.status(status || 400).json({ message: error });
  const created = await HifzCase.create({ ...doc, createdBy: req.user._id });
  const item = await loadPopulated(created._id);
  await audit(req, { action: 'CREATE', entity: 'Hifz Case', entityId: item._id, summary: `Added ${describe(item)}`, after: snapshot(item) });
  res.status(201).json({ item });
});

router.put('/cases/:id', jcOnly, async (req, res) => {
  const existing = await findOwned(req);
  if (!existing) return res.status(404).json({ message: 'Case not found or you are not allowed to edit it' });
  const before = await loadPopulated(existing._id);
  const { doc, error, status } = await buildDoc(req, existing._id);
  if (error) return res.status(status || 400).json({ message: error });
  existing.set({ ...doc, updatedBy: req.user._id });
  await existing.save();
  const item = await loadPopulated(existing._id);
  await audit(req, {
    action: 'UPDATE',
    entity: 'Hifz Case',
    entityId: item._id,
    summary: `Edited ${describe(item)}`,
    before: snapshot(before),
    after: snapshot(item),
  });
  res.json({ item });
});

router.delete('/cases/:id', jcOnly, async (req, res) => {
  const existing = await findOwned(req);
  if (!existing) return res.status(404).json({ message: 'Case not found or you are not allowed to delete it' });
  const before = await loadPopulated(existing._id);
  existing.set({ isDeleted: true, deletedAt: new Date(), deletedBy: req.user._id });
  await existing.save();
  await audit(req, { action: 'DELETE', entity: 'Hifz Case', entityId: existing._id, summary: `Deleted ${describe(before)}`, before: snapshot(before) });
  res.json({ message: 'Deleted' });
});

router.post('/cases/:id/restore', adminOnly, async (req, res) => {
  if (!isValidId(req.params.id)) return res.status(404).json({ message: 'Case not found' });
  const existing = await HifzCase.findOne({ _id: req.params.id, isDeleted: true });
  if (!existing) return res.status(404).json({ message: 'Deleted case not found' });
  const dup = await findDuplicate(existing.jamaat, existing._id);
  if (dup) return res.status(409).json({ message: `Cannot restore: ${duplicateMessage(dup).replace(' Edit that case instead of adding a new one.', '')}` });
  existing.set({ isDeleted: false, deletedAt: null, deletedBy: null, updatedBy: req.user._id });
  await existing.save();
  const item = await loadPopulated(existing._id);
  await audit(req, { action: 'RESTORE', entity: 'Hifz Case', entityId: item._id, summary: `Restored ${describe(item)}`, after: snapshot(item) });
  res.json({ item });
});

export default router;
