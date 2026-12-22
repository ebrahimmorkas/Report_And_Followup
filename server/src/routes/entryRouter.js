import { Router } from 'express';
import ExcelJS from 'exceljs';
import Jamaat from '../models/Jamaat.js';
import Jamiat from '../models/Jamiat.js';
import Activity, { CATEGORIES } from '../models/Activity.js';
import User, { ROLES } from '../models/User.js';
import AuditLog from '../models/AuditLog.js';
import { requireRole } from '../middleware/auth.js';
import { isValidId } from '../utils/http.js';
import { parseDateOnly, formatDate, todayString } from '../utils/dates.js';
import { activityLabel, categoryFilter, entryCategory, NOT_DELETED } from '../models/entryActivity.js';
import { attachEditedAt, audit, recordHistory } from '../utils/audit.js';
import { publicAnswers, readActivityAnswers, readRemarks, readSubAnswers } from '../utils/subActivities.js';
import { applyTextFieldRules } from '../utils/fieldRules.js';
import { isMovedEntry, jcEntryFilter, movedActivityIds } from '../utils/moved.js';
import { can, canInJamiat, canReadActivityIn, getAccess, scopeFilter, visibleJamiats } from '../utils/access.js';

export const ENTRY_POPULATE = [

  { path: 'jamiat', select: 'name' },
  { path: 'jamaat', select: 'name' },
  { path: 'activity', select: 'name category' },
  { path: 'inPlaceOf', select: 'name category' },
  { path: 'createdBy', select: 'name mobile' },
  { path: 'updatedBy', select: 'name mobile' },
  { path: 'deletedBy', select: 'name mobile' },
];
const POPULATE = ENTRY_POPULATE;

const SORTS = {
  jamiat: (dir) => ({ jamiatName: dir, jamaatName: 1 }),
  jamaat: (dir) => ({ jamaatName: dir }),
};

/** Ids of Jamaats whose name contains the search text (case-insensitive), or null when there is no search. */
async function jamaatIdsMatching(q) {
  const text = typeof q === 'string' ? q.trim().slice(0, 100) : '';
  if (!text) return null;
  const re = new RegExp(text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
  return Jamaat.find({ name: re }).distinct('_id');
}

const sheetSafe = (name) => name.replace(/[\\/?*[\]:]/g, '-').slice(0, 31) || 'Sheet';

/**
 * Builds the Excel export of entries (Super Admin export and the public activity dashboard).
 * layout=all: one sheet per Jamiat, every Jamaat listed (empty ones as blank rows).
 * layout=filled-sheets: one sheet per Jamiat, only Jamiats / Jamaats that have entries.
 * layout=filled-single: one sheet, only entries, with a Jamiat column, sorted Jamiat -> Jamaat.
 * `items` must be populated with ENTRY_POPULATE. `jamiat` / `jamaat` = ids the export is limited to.
 */
export async function buildEntriesWorkbook(cfg, items, { layout = 'all', jamiat = '', jamaat = '' } = {}) {
  await attachEditedAt(cfg.title, items); // "Edited On" column
  const withEntries = new Set(items.map((i) => String(i.jamiat?._id)));
  const jamaatsWithEntries = new Set(items.map((i) => String(i.jamaat?._id)));
  const filledOnly = layout !== 'all';

  // Jamiats: the filtered one, or every active Jamiat (+ inactive ones that have entries).
  // Filled layouts: only Jamiats that have entries.
  const jamiats = (
    await Jamiat.find(jamiat ? { _id: jamiat } : {}).sort({ name: 1 }).lean()
  ).filter((j) =>
    filledOnly ? withEntries.has(String(j._id)) : jamiat || j.isActive || withEntries.has(String(j._id))
  );

  const jamaatFilter = { jamiat: { $in: jamiats.map((j) => j._id) } };
  if (jamaat) jamaatFilter._id = jamaat;
  const jamaats = (await Jamaat.find(jamaatFilter).sort({ name: 1 }).lean()).filter((j) =>
    filledOnly ? jamaatsWithEntries.has(String(j._id)) : jamaat || j.isActive || jamaatsWithEntries.has(String(j._id))
  );

  const byJamaat = new Map();
  for (const it of items) {
    const k = String(it.jamaat?._id);
    if (!byJamaat.has(k)) byJamaat.set(k, []);
    byJamaat.get(k).push(it);
  }

  // Activity dropdown values: listed activities for this tab + new activities used in entries.
  const listed = await Activity.find({ [cfg.activityFlag]: true }).sort({ name: 1 }).lean();
  const custom = await cfg.Model.distinct('customActivity', { ...NOT_DELETED, customActivity: { $nin: ['', null] } });
  const activityNames = [...new Set([...listed.map((a) => a.name), ...custom.sort((a, b) => a.localeCompare(b))])];

  const wb = new ExcelJS.Workbook();
  const usedNames = new Set();
  const entryRow = (e, jamaatName) => ({ ...cfg.toRow(e), category: entryCategory(e), jamaat: jamaatName });

  /** Adds a sheet with header, filters, and Category / Activity dropdowns. */
  const addSheet = (title, columns, rows) => {
    let name = sheetSafe(title);
    for (let n = 2; usedNames.has(name.toLowerCase()); n++) name = sheetSafe(`${title.slice(0, 27)} (${n})`);
    usedNames.add(name.toLowerCase());

    const ws = wb.addWorksheet(name);
    ws.columns = columns;
    ws.getRow(1).font = { bold: true };
    ws.views = [{ state: 'frozen', ySplit: 1 }];
    rows.forEach((r) => ws.addRow(r));
    ws.eachRow((row) => (row.alignment = { vertical: 'top', wrapText: true }));
    // Excel filter arrows on the header (e.g. filter Category = Tibb).
    ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: Math.max(ws.rowCount, 1), column: columns.length } };

    const colLetter = (key) => String.fromCharCode(65 + columns.findIndex((c) => c.key === key));
    const actCol = colLetter('activity');
    const catCol = colLetter('category');
    const lastRow = Math.max(ws.rowCount, 1) + 200;

    ws.dataValidations.add(`${catCol}2:${catCol}${lastRow}`, {
      type: 'list',
      allowBlank: true,
      formulae: [`"${CATEGORIES.join(',')}"`],
      showErrorMessage: true,
      errorTitle: 'Category',
      error: `Choose ${CATEGORIES.join(', ')}`,
    });

    if (activityNames.length) {
      // Dropdown on the Activity column (with room to add rows). Other values are allowed after a warning.
      ws.dataValidations.add(`${actCol}2:${actCol}${lastRow}`, {
        type: 'list',
        allowBlank: true,
        formulae: [`Lists!$A$1:$A$${activityNames.length}`],
        showErrorMessage: true,
        errorStyle: 'warning',
        errorTitle: 'Activity',
        error: 'This activity is not in the list. Keep it anyway?',
      });
    }
  };

  if (layout === 'filled-single') {
    const rows = [];
    for (const jamiat of jamiats) {
      for (const jm of jamaats.filter((j) => String(j.jamiat) === String(jamiat._id))) {
        for (const e of byJamaat.get(String(jm._id)) || []) rows.push({ jamiat: jamiat.name, ...entryRow(e, jm.name) });
      }
    }
    addSheet(cfg.exportName, [{ header: 'Jamiat', key: 'jamiat', width: 24 }, ...cfg.columns], rows);
  } else {
    for (const jamiat of jamiats) {
      const rows = [];
      for (const jm of jamaats.filter((j) => String(j.jamiat) === String(jamiat._id))) {
        const entries = byJamaat.get(String(jm._id)) || [];
        if (entries.length === 0) rows.push({ jamaat: jm.name });
        else entries.forEach((e) => rows.push(entryRow(e, jm.name)));
      }
      addSheet(jamiat.name, cfg.columns, rows);
    }
    // Nothing to export (filled layouts with no entries): an empty sheet with the headers.
    if (!jamiats.length) addSheet(cfg.exportName, cfg.columns, []);
  }

  const lists = wb.addWorksheet('Lists', { state: 'hidden' });
  activityNames.forEach((n, i) => (lists.getCell(`A${i + 1}`).value = n));
  return wb;
}

/**
 * Builds a CRUD + export router shared by Report and Follow-up.
 *
 * @param {object} cfg
 * @param {import('mongoose').Model} cfg.Model
 * @param {string} cfg.title  'Report' | 'Follow-up' (messages and audit log)
 * @param {'showInReport'|'showInFollowUp'} cfg.activityFlag  which activities are allowed
 * @param {string} cfg.dateField   main date field used for sorting / date filters
 * @param {'reportDateMode'|'followUpDateMode'} cfg.dateModeField  activity field: date required / optional / hidden
 * @param {string} cfg.dateRequired  message when the date is required but missing
 * @param {string[]} cfg.textFields  text boxes ruled by the activity's textFieldRules (Required / Optional / Hidden)
 * @param {(body:any)=>({data?:object,error?:string})} cfg.readPayload  validates type-specific fields
 * @param {(doc:any)=>object} cfg.snapshot  readable copy of an entry for the audit log
 * @param {string} cfg.exportName
 * @param {{header:string,key:string,width:number}[]} cfg.columns  export columns ('jamaat' and 'activity' keys required)
 * @param {(doc:any)=>object} cfg.toRow
 */
export function createEntryRouter(cfg) {
  const router = Router();
  const jcOnly = requireRole(ROLES.JC);
  const adminOnly = requireRole(ROLES.SUPER_ADMIN);
  const module = cfg.activityFlag === 'showInReport' ? 'report' : 'followup';

  /** The JC's access in this module (full Jamiats + limited grants), loaded once per request. */
  const accessOf = async (req) => (req.access ??= await getAccess(req.user, module));

  /**
   * Super Admin "user" filter: ids of the entries this user ever created or edited
   * (creator / last editor on the entry, plus every Add / Edit in the audit log).
   */
  async function userEntryFilter(userId) {
    const ids = await AuditLog.distinct('entityId', { actor: userId, entity: cfg.title, action: { $in: ['CREATE', 'UPDATE'] } });
    return { $or: [{ createdBy: userId }, { updatedBy: userId }, { _id: { $in: ids.filter(Boolean) } }] };
  }

  /**
   * Builds the Mongo filter from query params. A JC only gets entries of full Jamiats, plus entries
   * of limited grants that include Read. Excludes deleted entries.
   */
  async function buildFilter(req) {
    const { jamiat, jamaat, activity, category, from, to } = req.query;
    const filter = { ...NOT_DELETED };

    for (const val of [jamiat, jamaat, activity]) {
      if (val && !isValidId(val)) return null;
    }

    const and = [];
    // Super Admin only: entries created or edited by one user.
    if (req.user.role === ROLES.SUPER_ADMIN && req.query.user) {
      if (!isValidId(req.query.user)) return null;
      and.push(await userEntryFilter(req.query.user));
    }
    if (req.user.role !== ROLES.SUPER_ADMIN) {
      const access = await accessOf(req);
      if (jamiat && !visibleJamiats(access).includes(String(jamiat))) return null;
      and.push(scopeFilter(access, 'read'));
      // Not shown: inactive activities, and follow-ups of moved activities (only in "Ready for Report").
      and.push(await jcEntryFilter(module));
    }
    if (jamiat) filter.jamiat = jamiat;
    if (jamaat) filter.jamaat = jamaat;
    // Jamaat name search (partial match).
    const matching = await jamaatIdsMatching(req.query.q);
    if (matching) and.push({ jamaat: { $in: matching } });
    // An activity filter also matches new activities done in place of it.
    if (activity) and.push({ $or: [{ activity }, { inPlaceOf: activity }] });
    if (category) {
      if (!CATEGORIES.includes(category)) return null;
      const ids = await Activity.find({ category }).distinct('_id');
      and.push(categoryFilter(category, ids));
    }
    if (and.length) filter.$and = and;

    const fromDate = from ? parseDateOnly(from) : null;
    const toDate = to ? parseDateOnly(to) : null;
    if ((from && !fromDate) || (to && !toDate)) return null;
    if (fromDate || toDate) {
      filter[cfg.dateField] = {};
      if (fromDate) filter[cfg.dateField].$gte = fromDate;
      if (toDate) filter[cfg.dateField].$lte = toDate;
    }
    return filter;
  }

  const findListedActivity = (id) =>
    isValidId(id) ? Activity.findOne({ _id: id, isActive: true, [cfg.activityFlag]: true }).lean() : null;

  /**
   * Resolves either a listed activity or a new (custom) activity with an optional "in place of".
   * Returns the activity fields to store, or an error.
   */
  async function resolveActivity(body) {
    const custom = typeof body.customActivity === 'string' ? body.customActivity.trim().replace(/\s+/g, ' ') : '';

    if (!custom) {
      if (!isValidId(body.activity)) return { error: 'Select an Activity' };
      const activity = await findListedActivity(body.activity);
      if (!activity) return { error: 'Activity not found or not available here' };
      return {
        listed: activity,
        fields: { activity: activity._id, customActivity: '', customCategory: '', inPlaceOf: null, activityKey: `a:${activity._id}` },
      };
    }

    if (custom.length > 100) return { error: 'New activity name is too long (max 100 characters)' };
    const listed = await Activity.findOne({ name: custom }).collation({ locale: 'en', strength: 2 }).lean();
    if (listed && !listed.isActive) return { error: 'This activity name cannot be used. Please contact the Super Admin.' };
    if (listed) return { error: `"${listed.name}" is already in the activity list. Select it from the dropdown instead.` };
    if (!CATEGORIES.includes(body.customCategory)) return { error: 'Select a category for the new activity' };

    let inPlaceOf = null;
    if (body.inPlaceOf) {
      inPlaceOf = await findListedActivity(body.inPlaceOf);
      if (!inPlaceOf) return { error: '"In place of" activity not found or not available here' };
    }
    return {
      inPlaceOf,
      fields: {
        activity: null,
        customActivity: custom,
        customCategory: body.customCategory,
        inPlaceOf: inPlaceOf?._id ?? null,
        activityKey: inPlaceOf ? `a:${inPlaceOf._id}` : `c:${custom.toLowerCase()}`,
      },
    };
  }

  /** Returns the live entry that would be duplicated, if any. */
  function findDuplicate(jamaatId, activityKey, excludeId) {
    const filter = { ...NOT_DELETED, jamaat: jamaatId, activityKey };
    if (excludeId) filter._id = { $ne: excludeId };
    return cfg.Model.findOne(filter).populate(POPULATE).lean();
  }

  function duplicateMessage(dup) {
    return (
      `A ${cfg.title} entry for ${activityLabel(dup)} in ${dup.jamaat?.name} already exists ` +
      `(${dup[cfg.dateField] ? `dated ${formatDate(dup[cfg.dateField])}, ` : ''}entered by ${dup.createdBy?.name || 'unknown'}). ` +
      'Edit that entry instead of adding a new one.'
    );
  }

  /**
   * Validates jamaat/activity access and the duplicate rule; returns the full document payload.
   * @param {'create'|'update'} perm  permission needed for a limited grant
   */
  async function buildDoc(req, perm, existing = null) {
    const excludeId = existing?._id ?? null;
    const body = req.body || {};
    const { data, error } = cfg.readPayload(body);
    if (error) return { error };

    if (!isValidId(body.jamaat)) return { error: 'Select a Jamaat' };
    const jamaat = await Jamaat.findOne({ _id: body.jamaat, isActive: true }).lean();
    if (!jamaat) return { error: 'Jamaat not found or inactive' };
    const access = await accessOf(req);
    if (!canInJamiat(access, perm, jamaat.jamiat)) return { status: 403, error: 'You do not have access to this Jamaat' };
    if (!(await Jamiat.exists({ _id: jamaat.jamiat, isActive: true })))
      return { error: 'This Jamiat is inactive' };

    const act = await resolveActivity(body);
    if (act.error) return { error: act.error };
    // Activities moved from Follow-up to Report: new entries only through "Ready for Report".
    // (Editing a report made from Ready for Report, without changing its activity, is still allowed.)
    if (act.fields.activityKey !== existing?.activityKey && isMovedEntry(await movedActivityIds(), act.fields)) {
      return {
        error:
          module === 'followup'
            ? 'This activity has been moved to Report. Its follow-ups are in "Ready for Report".'
            : 'This activity has been moved from Follow-up to Report. Add its report from "Ready for Report".',
      };
    }
    if (!can(access, perm, { jamiat: jamaat.jamiat, ...act.fields })) {
      return {
        status: 403,
        error: `Your access to this Jamiat is limited and does not allow you to ${perm === 'create' ? 'add' : 'save'} this activity here.`,
      };
    }

    // Date setting of the activity (a new activity done "in place of" one follows that one; otherwise required).
    // Hidden: no date box, a date saved earlier is kept.
    const mode = (act.listed || act.inPlaceOf)?.[cfg.dateModeField] || 'required';
    if (mode === 'hidden') data[cfg.dateField] = existing?.[cfg.dateField] ?? null;
    else if (mode === 'required' && !data[cfg.dateField]) return { error: cfg.dateRequired };

    // One live entry per Jamaat per activity (any date).
    const dup = await findDuplicate(jamaat._id, act.fields.activityKey, excludeId);
    if (dup) return { status: 409, error: duplicateMessage(dup) };

    // Sub activity answers (listed activities only). Answers saved earlier on this entry stay allowed
    // even if the Super Admin has since removed that sub activity / answer.
    const sameActivity = act.listed && existing && String(existing.activity) === String(act.listed._id);
    // Bulk cannot edit sub activity answers, so the ones it resends unchanged skip the one-answer rule.
    // Follow-up: each ticked answer may also have its own date and description (per the answer's settings).
    // Both tabs: other answer rows (in place of another answer) per the answer's settings; Report: no future dates.
    const details = Boolean(cfg.answerDetails);
    const noFuture = module === 'report';
    const sub = readSubAnswers(body.subAnswers, act.listed || null, sameActivity ? existing.subAnswers : [], { keepUnchanged: Boolean(req.bulkKeepSub), details, noFuture });
    if (sub.error) return { error: sub.error };
    const main = readActivityAnswers(body.activityAnswers, act.listed || null, sameActivity ? existing.activityAnswers : null, { details, noFuture });
    if (main.error) return { error: main.error };
    // Remarks (listed activities only; not linked to the answers). Report: remark dates cannot be in the future.
    const rem = readRemarks(body, act.listed || null, sameActivity ? existing : null, {
      noFuture: module === 'report',
      keepUnchanged: Boolean(req.bulkKeepSub),
    });
    if (rem.error) return { error: rem.error };

    // Text boxes follow the activity's settings and the picked answers (a new activity: its "in place of" one).
    const textError = applyTextFieldRules(data, cfg.textFields, act.listed || act.inPlaceOf, main.activityAnswers?.answers, existing);
    if (textError) return { error: textError };

    return {
      doc: {
        ...data,
        ...act.fields,
        activityAnswers: main.activityAnswers,
        subAnswers: sub.subAnswers,
        activityRemarks: rem.activityRemarks,
        subRemarks: rem.subRemarks,
        jamaat: jamaat._id,
        jamiat: jamaat.jamiat,
      },
    };
  }

  /** Saves, turning a unique-index race into the same friendly 409. */
  async function saveWithDuplicateGuard(fn, res) {
    try {
      return await fn();
    } catch (e) {
      if (e.code === 11000) {
        res.status(409).json({ message: `This activity has already been entered for this Jamaat in ${cfg.title}.` });
        return null;
      }
      throw e;
    }
  }

  const loadPopulated = (id) => cfg.Model.findById(id).populate(POPULATE).lean();

  /** Live entry the JC may act on with `perm` ('update' | 'delete'). */
  async function findOwned(req, perm) {
    if (!isValidId(req.params.id)) return null;
    const access = await accessOf(req);
    // Entries hidden from JCs (inactive activities, moved follow-ups) cannot be edited or deleted either.
    const and = [{ _id: req.params.id, ...NOT_DELETED }, scopeFilter(access, perm), await jcEntryFilter(module)];
    return cfg.Model.findOne({ $and: and });
  }

  const describe = (d) => `${activityLabel(d)} in ${d.jamaat?.name} (${d.jamiat?.name})`;

  /**
   * "Not filled": active Jamaats (of active Jamiats the user can read this activity in) that have no live
   * entry for the activity. An entry of a new activity done "in place of" it counts as filled. With From / To
   * dates, only entries dated in that range count. Returns { error } or { activity, items, total }.
   */
  async function notFilled(req) {
    const { activity, jamiat, jamaat, from, to } = req.query;
    if (!activity) return { error: 'Select an activity to see which Jamaats have not filled it' };
    for (const val of [activity, jamiat, jamaat]) {
      if (val && !isValidId(val)) return { error: 'Invalid filters' };
    }
    const isJC = req.user.role !== ROLES.SUPER_ADMIN;
    const act = await Activity.findOne({ _id: activity, [cfg.activityFlag]: true, ...(isJC && { isActive: true }) }).lean();
    if (!act) return { error: 'Activity not found' };
    if (isJC && module === 'followup' && (await movedActivityIds()).some((id) => String(id) === String(act._id))) {
      return { error: 'This activity has been moved to Report. Its follow-ups are in "Ready for Report".' };
    }

    const fromDate = from ? parseDateOnly(from) : null;
    const toDate = to ? parseDateOnly(to) : null;
    if ((from && !fromDate) || (to && !toDate)) return { error: 'Invalid dates' };

    let jamiats = await Jamiat.find(jamiat ? { _id: jamiat, isActive: true } : { isActive: true }).lean();
    if (isJC) {
      const access = await accessOf(req);
      jamiats = jamiats.filter((j) => canReadActivityIn(access, j._id, act));
    } else if (req.query.user) {
      // Super Admin picked a user: only the Jamiats that user can read this activity in (full + limited shared).
      if (!isValidId(req.query.user)) return { error: 'Invalid filters' };
      const target = await User.findById(req.query.user).select('jamiats limitedAccess').lean();
      if (!target) return { error: 'User not found' };
      const access = await getAccess(target, module);
      jamiats = jamiats.filter((j) => canReadActivityIn(access, j._id, act));
    }
    const jamiatName = new Map(jamiats.map((j) => [String(j._id), j.name]));
    const jamaatFilter = { isActive: true, jamiat: { $in: jamiats.map((j) => j._id) } };
    if (jamaat) jamaatFilter._id = jamaat;
    const matching = await jamaatIdsMatching(req.query.q);
    if (matching) jamaatFilter.$and = [{ _id: { $in: matching } }];
    const jamaats = await Jamaat.find(jamaatFilter).lean();

    const entryFilter = { ...NOT_DELETED, jamaat: { $in: jamaats.map((j) => j._id) }, $or: [{ activity: act._id }, { inPlaceOf: act._id }] };
    if (fromDate || toDate) {
      entryFilter[cfg.dateField] = {};
      if (fromDate) entryFilter[cfg.dateField].$gte = fromDate;
      if (toDate) entryFilter[cfg.dateField].$lte = toDate;
    }
    const filled = new Set((await cfg.Model.distinct('jamaat', entryFilter)).map(String));

    const cmp = (a, b) => a.localeCompare(b, 'en', { sensitivity: 'base' });
    const items = jamaats
      .filter((j) => !filled.has(String(j._id)))
      .map((j) => ({ _id: j._id, name: j.name, jamiat: { _id: j.jamiat, name: jamiatName.get(String(j.jamiat)) } }))
      .sort((a, b) => cmp(a.jamiat.name, b.jamiat.name) || cmp(a.name, b.name));
    return { activity: { _id: act._id, name: act.name, category: act.category }, items, total: jamaats.length };
  }

  // ---------- Not filled (Jamaats without an entry for one activity) ----------
  /**
   * Home dashboard / list page tiles: counts of the entries the user can see (same filters and access as the list).
   * thisMonth / last7 go by when the entry was saved (createdAt), in India time.
   */
  router.get('/summary', async (req, res) => {
    const filter = await buildFilter(req);
    if (!filter) return res.status(400).json({ message: 'Invalid filters' });
    const IST_MS = 330 * 60 * 1000;
    const monthStart = new Date(new Date(`${todayString().slice(0, 7)}-01T00:00:00.000Z`).getTime() - IST_MS);
    const weekStart = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
    const within = (extra) => ({ $and: [filter, extra] });

    const activityIds = {};
    for (const a of await Activity.find().select('category').lean()) (activityIds[a.category] ||= []).push(a._id);

    const [total, thisMonth, last7, jamaats, byCategory, recent] = await Promise.all([
      cfg.Model.countDocuments(filter),
      cfg.Model.countDocuments(within({ createdAt: { $gte: monthStart } })),
      cfg.Model.countDocuments(within({ createdAt: { $gte: weekStart } })),
      cfg.Model.distinct('jamaat', filter).then((ids) => ids.length),
      Promise.all(
        CATEGORIES.map(async (c) => ({ category: c, count: await cfg.Model.countDocuments(within(categoryFilter(c, activityIds[c] || []))) }))
      ),
      cfg.Model.find(filter).sort({ createdAt: -1 }).limit(Math.min(parseInt(req.query.recent, 10) || 8, 20)).populate(POPULATE).lean(),
    ]);
    res.json({ total, thisMonth, last7, jamaats, byCategory, recent });
  });

  router.get('/not-filled', async (req, res) => {
    const { error, activity, items, total } = await notFilled(req);
    if (error) return res.status(400).json({ message: error });
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 20, 1), 100);
    const page = Math.max(parseInt(req.query.page, 10) || 1, 1);
    res.json({
      activity,
      items: items.slice((page - 1) * limit, page * limit),
      total: items.length,
      jamaats: total, // Jamaats checked (filled + not filled)
      page,
      limit,
      pages: Math.max(Math.ceil(items.length / limit), 1),
    });
  });

  router.get('/not-filled/export', adminOnly, async (req, res) => {
    const { error, activity, items, total } = await notFilled(req);
    if (error) return res.status(400).json({ message: error });

    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Not filled');
    const range = [req.query.from && `from ${formatDate(parseDateOnly(req.query.from))}`, req.query.to && `to ${formatDate(parseDateOnly(req.query.to))}`]
      .filter(Boolean)
      .join(' ');
    ws.addRow([`${cfg.title}: ${activity.name} (${activity.category}) not filled${range ? ` ${range}` : ''}`]).font = { bold: true, size: 12 };
    ws.addRow([`${items.length} of ${total} Jamaats have not filled it`]);
    ws.addRow([]);
    const header = ws.addRow(['Jamiat', 'Jamaat']);
    header.font = { bold: true };
    items.forEach((j) => ws.addRow([j.jamiat.name, j.name]));
    ws.getColumn(1).width = 28;
    ws.getColumn(2).width = 36;
    ws.views = [{ state: 'frozen', ySplit: 4 }];
    ws.autoFilter = { from: { row: 4, column: 1 }, to: { row: Math.max(ws.rowCount, 4), column: 2 } };

    const stamp = new Date().toISOString().slice(0, 10);
    const safe = activity.name.replace(/[^\w-]+/g, '_').replace(/^_+|_+$/g, '');
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${cfg.exportName.replace('.xlsx', '')}_Not_filled_${safe}_${stamp}.xlsx"`);
    await wb.xlsx.write(res);
    res.end();
  });

  // ---------- Bulk: one Jamiat + one listed activity, every active Jamaat in one table ----------
  // Only the main answers (one, plus combinable ones), date, text fields (Follow-up: description, issues;
  // Report: notes), remarks and extra activities (Report: with dates) are edited here.
  // A legacy "Other" and sub activity answers already on an entry are kept as they are.
  {
    const BULK_MAX = 1000;
    const isReport = module === 'report';
    const bulkKey = (activity) => `a:${activity._id}`;

    async function bulkContext(req, jamiatId, activityId) {
      if (!isValidId(jamiatId) || !isValidId(activityId)) return { error: 'Select a Jamiat and an activity' };
      const access = await accessOf(req);
      if (!visibleJamiats(access).includes(String(jamiatId))) return { status: 403, error: 'You do not have access to this Jamiat' };
      const jamiat = await Jamiat.findOne({ _id: jamiatId, isActive: true }).lean();
      if (!jamiat) return { error: 'Jamiat not found or inactive' };
      const activity = await findListedActivity(activityId);
      if (!activity) return { error: 'Activity not found or not available here' };
      if ((await movedActivityIds()).some((id) => String(id) === String(activity._id))) {
        return {
          error: isReport
            ? 'This activity has been moved to Report. Its reports are added from "Ready for Report".'
            : 'This activity has been moved to Report. Its follow-ups are in "Ready for Report".',
        };
      }
      return { access, jamiat, activity };
    }

    const bulkEntry = (e) => ({
      _id: e._id,
      customActivity: e.customActivity || '',
      [cfg.dateField]: e[cfg.dateField],
      activityAnswers: e.activityAnswers || null,
      hasSubAnswers: Boolean(e.subAnswers?.length),
      activityRemarks: e.activityRemarks || null,
      hasSubRemarks: Boolean(e.subRemarks?.length),
      ...(isReport ? { remarks: e.remarks || '' } : { description: e.description || '', issues: e.issues || '' }),
      extraActivities: (e.extraActivities || []).map((x) => (isReport ? { name: x.name, date: x.date } : { name: x.name })),
    });

    router.get('/bulk', jcOnly, async (req, res) => {
      const ctx = await bulkContext(req, req.query.jamiat, req.query.activity);
      if (ctx.error) return res.status(ctx.status || 400).json({ message: ctx.error });
      const { access, jamiat, activity } = ctx;
      const jamaats = await Jamaat.find({ jamiat: jamiat._id, isActive: true }).collation({ locale: 'en', strength: 2 }).sort({ name: 1 }).lean();
      const entries = await cfg.Model.find({ ...NOT_DELETED, jamaat: { $in: jamaats.map((j) => j._id) }, activityKey: bulkKey(activity) }).lean();
      const byJamaat = new Map(entries.map((e) => [String(e.jamaat), e]));
      const newDoc = { jamiat: jamiat._id, activity: activity._id, customActivity: '' };
      const rows = jamaats.map((j) => {
        const e = byJamaat.get(String(j._id));
        return {
          jamaat: { _id: j._id, name: j.name },
          entry: e ? bulkEntry(e) : null,
          // A new activity done "in place of" this one is shown but edited only from its own form.
          canSave: e ? !e.customActivity && can(access, 'update', e) : can(access, 'create', newDoc),
        };
      });
      res.json({
        jamiat: { _id: jamiat._id, name: jamiat.name },
        activity: { _id: activity._id, name: activity.name, category: activity.category, answers: publicAnswers(activity.answers), remarks: publicAnswers(activity.remarks), defaultDate: (isReport ? activity.reportDate : activity.followUpDate) || null, dateMode: activity[cfg.dateModeField] || 'required', textFieldRules: activity.textFieldRules || null },
        rows,
      });
    });

    const dayOf = (d) => (d ? d.toISOString().slice(0, 10) : '');
    /** Sub activity answers / remarks already on an entry, resent unchanged (Bulk cannot edit them). */
    const keepSub = (list) =>
      (list || []).map((x) => ({
        subActivity: String(x.subActivity),
        answers: x.answers,
        other: x.other,
        otherDescription: x.otherDescription,
        otherIssues: x.otherIssues,
        details: (x.details || []).map((d) => ({
          answer: d.answer,
          date: dayOf(d.date),
          description: d.description,
          others: (d.others || []).map((o) => ({ text: o.text, inPlaceOf: o.inPlaceOf, date: dayOf(o.date) })),
        })),
      }));

    router.post('/bulk', jcOnly, async (req, res) => {
      const { jamiat: jamiatId, activity: activityId, rows } = req.body || {};
      const ctx = await bulkContext(req, jamiatId, activityId);
      if (ctx.error) return res.status(ctx.status || 400).json({ message: ctx.error });
      if (!Array.isArray(rows) || !rows.length) return res.status(400).json({ message: 'Nothing to save' });
      if (rows.length > BULK_MAX) return res.status(400).json({ message: `Too many rows (max ${BULK_MAX})` });
      const { activity } = ctx;

      const results = [];
      for (const row of rows) {
        const jamaatId = row?.jamaat;
        const fail = (error) => results.push({ jamaat: jamaatId, ok: false, error });
        if (!isValidId(jamaatId)) {
          fail('Invalid Jamaat');
          continue;
        }
        if (row.answers !== undefined && !Array.isArray(row.answers)) {
          fail('Invalid answers');
          continue;
        }
        if (row.remarks !== undefined && !Array.isArray(row.remarks)) {
          fail('Invalid remarks');
          continue;
        }
        try {
          let existing = null;
          if (row.entry) {
            req.params = { id: row.entry };
            existing = await findOwned(req, 'update');
            if (!existing || String(existing.jamaat) !== String(jamaatId) || existing.activityKey !== bulkKey(activity) || existing.customActivity) {
              fail('Entry not found or you are not allowed to edit it. Reload the table.');
              continue;
            }
          }
          const prev = existing?.activityAnswers;
          const body = {
            jamaat: jamaatId,
            activity: String(activity._id),
            [cfg.dateField]: row[cfg.dateField],
            ...(isReport ? { remarks: row.remarks } : { description: row.description, issues: row.issues }),
            extraActivities: row.extraActivities,
            // "Other" (and its text) and sub activity answers already on the entry are kept.
            activityAnswers: {
              answers: row.answers || [],
              // Date / description of the ticked answers (Follow-up) and their other answer rows (both tabs).
              details: row.answerDetails,
              other: Boolean(prev?.other),
              otherDescription: prev?.otherDescription || '',
              otherIssues: prev?.otherIssues || '',
            },
            subAnswers: keepSub(existing?.subAnswers),
            // Remarks of the activity: edited in Bulk; sub activity remarks are kept as they are.
            activityRemarks: { answers: row.remarks || [], details: row.remarkDetails },
            subRemarks: keepSub(existing?.subRemarks),
          };
          const rowReq = Object.create(req);
          rowReq.body = body;
          rowReq.bulkKeepSub = true;
          const { doc, error } = await buildDoc(rowReq, existing ? 'update' : 'create', existing);
          if (error) {
            fail(error);
            continue;
          }

          if (existing) {
            const before = await loadPopulated(existing._id);
            existing.set({ ...doc, updatedBy: req.user._id });
            await existing.save();
            const item = await loadPopulated(existing._id);
            await audit(req, { action: 'UPDATE', entity: cfg.title, entityId: item._id, summary: `Edited ${describe(item)} (bulk)`, before: cfg.snapshot(before), after: cfg.snapshot(item) });
          } else {
            const created = await cfg.Model.create({ ...doc, createdBy: req.user._id });
            const item = await loadPopulated(created._id);
            await audit(req, { action: 'CREATE', entity: cfg.title, entityId: item._id, summary: `Added ${describe(item)} (bulk)`, after: cfg.snapshot(item) });
          }
          results.push({ jamaat: jamaatId, ok: true });
        } catch (e) {
          if (e.code === 11000) fail(`This activity has already been entered for this Jamaat in ${cfg.title}. Reload the table.`);
          else throw e;
        }
      }
      const saved = results.filter((r) => r.ok).length;
      res.json({ saved, failed: results.length - saved, results });
    });
  }

  // ---------- List ----------
  // ?deleted=true (Super Admin only) lists soft-deleted entries instead.
  router.get('/', async (req, res) => {
    const filter = await buildFilter(req);
    if (!filter) return res.status(400).json({ message: 'Invalid filters' });
    if (req.query.deleted === 'true') {
      if (req.user.role !== ROLES.SUPER_ADMIN) return res.status(403).json({ message: 'Forbidden' });
      delete filter.isDeleted;
      filter.isDeleted = true;
    }

    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 20, 1), 100);
    const page = Math.max(parseInt(req.query.page, 10) || 1, 1);

    const sortBy = req.query.sortBy;
    const dir = req.query.sortDir === 'desc' ? -1 : 1;

    // Plain (non-aggregation) sort: default order, or the date column.
    const sort =
      filter.isDeleted === true
        ? { deletedAt: -1 }
        : sortBy === 'date'
          ? { [cfg.dateField]: dir, createdAt: -1, _id: 1 }
          : { [cfg.dateField]: -1, createdAt: -1 };

    const sortBuilder = SORTS[sortBy]; // only set for 'jamiat' / 'jamaat'
    const totalPromise = cfg.Model.countDocuments(filter);
    let items;

    if (sortBuilder && filter.isDeleted !== true) {
      // Sort by the referenced name: aggregate for the ordered ids, then populate as usual.
      const match = cfg.Model.find(filter).cast(cfg.Model);

      const ids = await cfg.Model.aggregate([
        { $match: match },
        { $lookup: { from: Jamiat.collection.name, localField: 'jamiat', foreignField: '_id', as: 'j' } },
        { $lookup: { from: Jamaat.collection.name, localField: 'jamaat', foreignField: '_id', as: 'm' } },
        {
          $addFields: {
            jamiatName: { $arrayElemAt: ['$j.name', 0] },
            jamaatName: { $arrayElemAt: ['$m.name', 0] },
          },
        },
        { $sort: { ...sortBuilder(dir), [cfg.dateField]: -1, createdAt: -1, _id: 1 } },
        { $skip: (page - 1) * limit },
        { $limit: limit },
        { $project: { _id: 1 } },
      ]).collation({ locale: 'en', strength: 2 });

      const docs = await cfg.Model.find({ _id: { $in: ids.map((i) => i._id) } })
        .populate(POPULATE)
        .lean();
      const byId = new Map(docs.map((d) => [String(d._id), d]));
      items = ids.map((i) => byId.get(String(i._id))).filter(Boolean);
    } else {
      // Default order, or sorting by the date column (handled in `sort` above).
      items = await cfg.Model.find(filter).sort(sort).skip((page - 1) * limit).limit(limit).populate(POPULATE).lean();
    }

    // JC: which rows may be edited / deleted (limited grants may not allow it).
    if (req.user.role !== ROLES.SUPER_ADMIN) {
      const access = await accessOf(req);
      for (const it of items) it.can = { update: can(access, 'update', it), delete: can(access, 'delete', it) };
    }

    await attachEditedAt(cfg.title, items); // "Edited by" column: date of the last edit
    const total = await totalPromise;
    res.json({ items, total, page, limit, pages: Math.max(Math.ceil(total / limit), 1) });
  });

  // ---------- Edit history of one entry (Super Admin: any entry; JC: live entries they can read) ----------
  router.get('/:id/history', async (req, res) => {
    if (!isValidId(req.params.id)) return res.status(404).json({ message: 'Entry not found' });
    const and = [{ _id: req.params.id }];
    if (req.user.role !== ROLES.SUPER_ADMIN) {
      and.push(NOT_DELETED, scopeFilter(await accessOf(req), 'read'), await jcEntryFilter(module));
    }
    const exists = await cfg.Model.exists({ $and: and });
    if (!exists) return res.status(404).json({ message: 'Entry not found' });
    res.json({ history: await recordHistory(cfg.title, exists._id) });
  });

  // ---------- Excel export ----------
  // layout=all (default): one sheet per Jamiat, every Jamaat listed (empty ones as blank rows).
  // layout=filled-sheets: one sheet per Jamiat, only Jamiats / Jamaats that have entries.
  // layout=filled-single: one sheet, only entries, with a Jamiat column, sorted Jamiat -> Jamaat.
  router.get('/export', adminOnly, async (req, res) => {
    const layout = ['all', 'filled-sheets', 'filled-single'].includes(req.query.layout) ? req.query.layout : 'all';
    const filter = await buildFilter(req);
    if (!filter) return res.status(400).json({ message: 'Invalid filters' });

    const items = await cfg.Model.find(filter).sort({ [cfg.dateField]: 1, createdAt: 1 }).populate(POPULATE).lean();
    const wb = await buildEntriesWorkbook(cfg, items, { layout, jamiat: req.query.jamiat, jamaat: req.query.jamaat });

    const stamp = new Date().toISOString().slice(0, 10);
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${cfg.exportName}_${stamp}.xlsx"`);
    await wb.xlsx.write(res);
    res.end();
  });

  // ---------- Create ----------
  router.post('/', jcOnly, async (req, res) => {
    const { doc, error, status } = await buildDoc(req, 'create');
    if (error) return res.status(status || 400).json({ message: error });
    const created = await saveWithDuplicateGuard(() => cfg.Model.create({ ...doc, createdBy: req.user._id }), res);
    if (!created) return;
    const item = await loadPopulated(created._id);
    await audit(req, { action: 'CREATE', entity: cfg.title, entityId: item._id, summary: `Added ${describe(item)}`, after: cfg.snapshot(item) });
    res.status(201).json({ item });
  });

  // ---------- Update (previous and new values kept in the audit log) ----------
  router.put('/:id', jcOnly, async (req, res) => {
    const existing = await findOwned(req, 'update');
    if (!existing) return res.status(404).json({ message: 'Entry not found or you are not allowed to edit it' });
    const before = await loadPopulated(existing._id);

    const { doc, error, status } = await buildDoc(req, 'update', existing);
    if (error) return res.status(status || 400).json({ message: error });
    existing.set({ ...doc, updatedBy: req.user._id });
    if (!(await saveWithDuplicateGuard(() => existing.save(), res))) return;

    const item = await loadPopulated(existing._id);
    await audit(req, {
      action: 'UPDATE',
      entity: cfg.title,
      entityId: item._id,
      summary: `Edited ${describe(item)}`,
      before: cfg.snapshot(before),
      after: cfg.snapshot(item),
    });
    res.json({ item });
  });

  // ---------- Soft delete ----------
  router.delete('/:id', jcOnly, async (req, res) => {
    const existing = await findOwned(req, 'delete');
    if (!existing) return res.status(404).json({ message: 'Entry not found or you are not allowed to delete it' });
    const before = await loadPopulated(existing._id);

    existing.set({ isDeleted: true, deletedAt: new Date(), deletedBy: req.user._id });
    await existing.save();
    await audit(req, { action: 'DELETE', entity: cfg.title, entityId: existing._id, summary: `Deleted ${describe(before)}`, before: cfg.snapshot(before) });
    res.json({ message: 'Deleted' });
  });

  // ---------- Restore (Super Admin) ----------
  router.post('/:id/restore', adminOnly, async (req, res) => {
    if (!isValidId(req.params.id)) return res.status(404).json({ message: 'Entry not found' });
    const existing = await cfg.Model.findOne({ _id: req.params.id, isDeleted: true });
    if (!existing) return res.status(404).json({ message: 'Deleted entry not found' });

    if (existing.activityKey) {
      const dup = await findDuplicate(existing.jamaat, existing.activityKey, existing._id);
      if (dup) {
        return res.status(409).json({ message: `Cannot restore: ${duplicateMessage(dup).replace(' Edit that entry instead of adding a new one.', '')}` });
      }
    }

    existing.set({ isDeleted: false, deletedAt: null, deletedBy: null, updatedBy: req.user._id });
    if (!(await saveWithDuplicateGuard(() => existing.save(), res))) return;
    const item = await loadPopulated(existing._id);
    await audit(req, { action: 'RESTORE', entity: cfg.title, entityId: item._id, summary: `Restored ${describe(item)}`, after: cfg.snapshot(item) });
    res.json({ item });
  });

  return router;
}

/** Validates an array of extra activities with the given item reader. */
export function readExtras(raw, readItem) {
  if (raw === undefined || raw === null) return { extras: [] };
  if (!Array.isArray(raw)) return { error: 'Invalid extra activities' };
  if (raw.length > 50) return { error: 'Too many extra activities' };
  const extras = [];
  for (const [i, item] of raw.entries()) {
    const result = readItem(item || {}, i + 1);
    if (result.error) return result;
    extras.push(result.value);
  }
  return { extras };
}
