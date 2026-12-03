import { Router } from 'express';
import bcrypt from 'bcryptjs';
import User, { ROLES, ACCESS_MODULES, ACCESS_PERMS } from '../models/User.js';
import Jamiat from '../models/Jamiat.js';
import Jamaat from '../models/Jamaat.js';
import Activity, { CATEGORIES } from '../models/Activity.js';
import { parseDateOnly, formatDate } from '../utils/dates.js';
import { normalizeMobile } from '../utils/mobile.js';
import { isValidId } from '../utils/http.js';
import { publicUser, loadPublicUser } from './auth.js';
import { audit } from '../utils/audit.js';
import { buildWorkbook, rawExcel, readUpload, sendWorkbook } from '../utils/bulkExcel.js';

const router = Router();

async function validateJamaats(ids) {
  if (!Array.isArray(ids) || !ids.every(isValidId)) return null;
  const unique = [...new Set(ids)];
  const count = await Jamaat.countDocuments({ _id: { $in: unique } });
  return count === unique.length ? unique : null;
}

async function validateJamiats(ids) {
  if (!Array.isArray(ids) || !ids.every(isValidId)) return null;
  const unique = [...new Set(ids)];
  const count = await Jamiat.countDocuments({ _id: { $in: unique } });
  return count === unique.length ? unique : null;
}

/**
 * Validates the limited-access list sent by the form. One grant per Jamiat; a Jamiat with full access
 * cannot also have a limited grant. Returns { grants } or { error }.
 */
async function validateLimited(raw, fullIds) {
  if (raw === undefined || raw === null) return { grants: [] };
  if (!Array.isArray(raw) || raw.length > 200) return { error: 'Invalid limited access' };
  const full = new Set(fullIds.map(String));
  const seen = new Set();
  const grants = [];
  for (const g of raw) {
    if (!g || !isValidId(g.jamiat)) return { error: 'Invalid Jamiat in limited access' };
    const jamiat = await Jamiat.findById(g.jamiat).select('name').lean();
    if (!jamiat) return { error: 'Invalid Jamiat in limited access' };
    const label = `Limited access to ${jamiat.name}`;
    if (seen.has(String(jamiat._id))) return { error: `${label} is added twice` };
    if (full.has(String(jamiat._id))) return { error: `${jamiat.name} already has full access; remove its limited access` };
    seen.add(String(jamiat._id));

    const activities = [...new Set(Array.isArray(g.activities) ? g.activities : [])];
    if (!activities.every(isValidId) || (await Activity.countDocuments({ _id: { $in: activities } })) !== activities.length)
      return { error: `${label}: invalid activity` };
    const categories = [...new Set(Array.isArray(g.categories) ? g.categories : [])];
    if (!categories.every((c) => CATEGORIES.includes(c))) return { error: `${label}: invalid category` };
    if (!activities.length && !categories.length) return { error: `${label}: select at least one activity or category` };

    const modules = [...new Set(Array.isArray(g.modules) ? g.modules : [])];
    if (!modules.length || !modules.every((m) => ACCESS_MODULES.includes(m))) return { error: `${label}: select Report and/or Follow-up` };

    const perms = Object.fromEntries(ACCESS_PERMS.map((p) => [p, Boolean(g.perms?.[p])]));
    if (!ACCESS_PERMS.some((p) => perms[p])) return { error: `${label}: select at least one permission` };

    let endDate = null;
    if (g.endDate) {
      endDate = parseDateOnly(g.endDate);
      if (!endDate) return { error: `${label}: invalid end date` };
    }
    grants.push({ jamiat: jamiat._id, activities, categories, modules, perms, endDate });
  }
  return { grants };
}

const populateUser = loadPublicUser;

const MODULE_LABEL = { report: 'Report', followup: 'Follow-up' };
const PERM_LABEL = { create: 'Create', read: 'Read', update: 'Update', delete: 'Delete' };

/** One readable line per limited grant, e.g. "ABC: lmn, Tibb (all) | Follow-up | Create, Read | until 31-12-2026". */
const grantText = (g) =>
  [
    `${g.jamiat?.name}: ${[...(g.activities || []).map((a) => a.name), ...(g.categories || []).map((c) => `${c} (all)`)].join(', ')}`,
    (g.modules || []).map((m) => MODULE_LABEL[m]).join(' + '),
    Object.keys(PERM_LABEL).filter((p) => g.perms?.[p]).map((p) => PERM_LABEL[p]).join(', '),
    g.endDate ? `until ${formatDate(g.endDate)}` : 'no end date',
  ].join(' | ');

/** Readable user snapshot for the audit log (never includes the password). */
const userSnap = (u) => ({
  Name: u.name,
  Mobile: u.mobile,
  Role: u.role === ROLES.SUPER_ADMIN ? 'Super Admin' : 'JC',
  Jamiats: (u.jamiats || []).map((j) => j.name).sort().join(', '),
  'Limited access': (u.limitedAccess || []).map(grantText).join('; '),
  'Hifz Us Sehhat (extra)': [
    ...(u.hifzJamiats || []).map((j) => `${j.name} (all listed Jamaats)`),
    ...(u.hifzJamaats || []).map((j) => j.name),
  ].sort().join(', '),
  Active: u.isActive ? 'Yes' : 'No',
});

/**
 * Returns the other active JCs that already hold (full access) any of `jamiatIds`.
 * Inactive JCs do not hold Jamiats.
 */
async function findConflicts(jamiatIds, excludeUserId) {
  if (!jamiatIds.length) return [];
  const filter = { role: ROLES.JC, isActive: true, jamiats: { $in: jamiatIds } };
  if (excludeUserId) filter._id = { $ne: excludeUserId };
  const owners = await User.find(filter).populate('jamiats', 'name').lean();

  const wanted = new Set(jamiatIds.map(String));
  const conflicts = [];
  for (const owner of owners) {
    for (const j of owner.jamiats) {
      if (wanted.has(String(j._id))) {
        conflicts.push({ jamiatId: j._id, jamiatName: j.name, userId: owner._id, userName: owner.name, userMobile: owner.mobile });
      }
    }
  }
  return conflicts;
}

/**
 * Checks newly given full-access Jamiats that another active JC already holds.
 * The Super Admin decides per Jamiat in `req.body.resolutions` ({ [jamiatId]: 'transfer' | 'share' }):
 * - transfer: removed from the other JC(s);
 * - share:    both keep full access.
 * (Limited sharing is sent by the form as a limitedAccess grant instead of a full Jamiat.)
 * - No conflicts: returns true.
 * - Any conflict without a decision: sends 409 with the list, returns false.
 * Report / Follow-up entries belong to the Jamiat, so they are seen by whoever holds it.
 */
async function checkOwnership(req, res, jamiatIds, excludeUserId, newOwnerName) {
  const conflicts = await findConflicts(jamiatIds, excludeUserId);
  if (!conflicts.length) return true;

  const resolutions = req.body?.resolutions || {};
  const undecided = conflicts.filter((c) => !['transfer', 'share'].includes(resolutions[String(c.jamiatId)]));
  if (undecided.length) {
    const list = undecided.map((c) => `${c.jamiatName} (assigned to ${c.userName})`).join(', ');
    res.status(409).json({ code: 'JAMIAT_CONFLICT', message: `Already assigned: ${list}`, conflicts: undecided });
    return false;
  }

  const transfers = conflicts.filter((c) => resolutions[String(c.jamiatId)] === 'transfer');
  if (!transfers.length) return true;
  return transferFrom(req, transfers, newOwnerName);
}

/** Removes the Jamiats in `conflicts` from their current JCs (audited per JC). */
async function transferFrom(req, conflicts, newOwnerName) {
  const moving = conflicts.map((c) => c.jamiatId);
  const fromUsers = [...new Set(conflicts.map((c) => String(c.userId)))];
  const befores = await Promise.all(fromUsers.map(populateUser));
  await User.updateMany({ _id: { $in: fromUsers } }, { $pull: { jamiats: { $in: moving } } });

  for (const before of befores) {
    const names = conflicts.filter((c) => String(c.userId) === String(before._id)).map((c) => c.jamiatName);
    await audit(req, {
      action: 'TRANSFER',
      entity: 'User',
      entityId: before._id,
      summary: `Jamiat ${names.join(', ')} transferred from ${before.name} to ${newOwnerName}`,
      before: userSnap(before),
      after: userSnap(await populateUser(before._id)),
    });
  }
  return true;
}

router.get('/', async (req, res) => {
  const users = await User.find()
    .populate('jamiats', 'name isActive')
    .populate('limitedAccess.jamiat', 'name isActive')
    .populate('limitedAccess.activities', 'name category')
    .populate('hifzJamiats', 'name isActive')
    .populate('hifzJamaats', 'name jamiat isActive')
    .sort({ role: -1, name: 1 })
    .lean();
  res.json({ users: users.map(publicUser) });
});

router.post('/', async (req, res) => {
  const { name, password } = req.body || {};
  const role = req.body?.role || ROLES.JC;
  const mobile = normalizeMobile(req.body?.mobile);

  if (typeof name !== 'string' || !name.trim()) return res.status(400).json({ message: 'Name is required' });
  if (!mobile) return res.status(400).json({ message: 'Mobile must be a valid 10-digit number' });
  if (typeof password !== 'string' || password.length < 6)
    return res.status(400).json({ message: 'Password must be at least 6 characters' });
  if (!Object.values(ROLES).includes(role)) return res.status(400).json({ message: 'Invalid role' });

  let jamiats = [];
  let limitedAccess = [];
  let hifzJamiats = [];
  let hifzJamaats = [];
  if (role === ROLES.JC) {
    jamiats = await validateJamiats(req.body?.jamiats || []);
    if (!jamiats) return res.status(400).json({ message: 'Invalid Jamiat selection' });
    const limited = await validateLimited(req.body?.limitedAccess, jamiats);
    if (limited.error) return res.status(400).json({ message: limited.error });
    limitedAccess = limited.grants;
    hifzJamiats = await validateJamiats(req.body?.hifzJamiats || []);
    if (!hifzJamiats) return res.status(400).json({ message: 'Invalid Hifz Us Sehhat Jamiat selection' });
    hifzJamaats = await validateJamaats(req.body?.hifzJamaats || []);
    if (!hifzJamaats) return res.status(400).json({ message: 'Invalid Hifz Us Sehhat Jamaat selection' });
  }

  if (await User.exists({ mobile })) {
    return res.status(409).json({ message: 'A user with this mobile number already exists' });
  }

  if (role === ROLES.JC && !(await checkOwnership(req, res, jamiats, null, name.trim()))) return;

  const user = await User.create({
    name: name.trim(),
    mobile,
    password: await bcrypt.hash(password, 10),
    role,
    jamiats,
    limitedAccess,
    hifzJamiats,
    hifzJamaats,
  });
  const created = await populateUser(user._id);
  await audit(req, { action: 'CREATE', entity: 'User', entityId: user._id, summary: `Added user ${created.name}`, after: userSnap(created) });
  res.status(201).json({ user: publicUser(created) });
});

router.put('/:id', async (req, res) => {
  if (!isValidId(req.params.id)) return res.status(404).json({ message: 'User not found' });
  const user = await User.findById(req.params.id);
  if (!user) return res.status(404).json({ message: 'User not found' });
  const before = userSnap(await populateUser(user._id));
  let passwordReset = false;

  const isSelf = String(user._id) === String(req.user._id);
  const { name, password, isActive } = req.body || {};
  const role = req.body?.role ?? user.role;

  if (!Object.values(ROLES).includes(role)) return res.status(400).json({ message: 'Invalid role' });
  if (isSelf && (role !== user.role || isActive === false)) {
    return res.status(400).json({ message: 'You cannot change your own role or deactivate yourself' });
  }

  if (name !== undefined) {
    if (typeof name !== 'string' || !name.trim()) return res.status(400).json({ message: 'Name is required' });
    user.name = name.trim();
  }

  if (req.body?.mobile !== undefined) {
    const mobile = normalizeMobile(req.body.mobile);
    if (!mobile) return res.status(400).json({ message: 'Mobile must be a valid 10-digit number' });
    if (mobile !== user.mobile && (await User.exists({ mobile, _id: { $ne: user._id } }))) {
      return res.status(409).json({ message: 'A user with this mobile number already exists' });
    }
    user.mobile = mobile;
  }

  // Only Jamiats newly given full access (or all of them when re-activating) need a transfer/share decision,
  // so Jamiats already shared earlier do not ask again on every edit.
  const wasActiveJc = user.role === ROLES.JC && user.isActive;
  const heldBefore = new Set(user.jamiats.map(String));

  user.role = role;
  if (role === ROLES.JC) {
    if (req.body?.jamiats !== undefined) {
      const jamiats = await validateJamiats(req.body.jamiats);
      if (!jamiats) return res.status(400).json({ message: 'Invalid Jamiat selection' });
      user.jamiats = jamiats;
    }
    if (req.body?.limitedAccess !== undefined) {
      const limited = await validateLimited(req.body.limitedAccess, user.jamiats);
      if (limited.error) return res.status(400).json({ message: limited.error });
      user.limitedAccess = limited.grants;
    } else {
      // Full access replaces a limited grant for the same Jamiat.
      const full = new Set(user.jamiats.map(String));
      user.limitedAccess = user.limitedAccess.filter((g) => !full.has(String(g.jamiat)));
    }
    if (req.body?.hifzJamiats !== undefined) {
      const hifzJamiats = await validateJamiats(req.body.hifzJamiats);
      if (!hifzJamiats) return res.status(400).json({ message: 'Invalid Hifz Us Sehhat Jamiat selection' });
      user.hifzJamiats = hifzJamiats;
    }
    if (req.body?.hifzJamaats !== undefined) {
      const hifzJamaats = await validateJamaats(req.body.hifzJamaats);
      if (!hifzJamaats) return res.status(400).json({ message: 'Invalid Hifz Us Sehhat Jamaat selection' });
      user.hifzJamaats = hifzJamaats;
    }
  } else {
    user.jamiats = [];
    user.limitedAccess = [];
    user.hifzJamiats = [];
    user.hifzJamaats = [];
  }

  if (typeof isActive === 'boolean') user.isActive = isActive;
  const toCheck = wasActiveJc ? user.jamiats.filter((id) => !heldBefore.has(String(id))) : user.jamiats;

  // Optional password reset by the super admin.
  if (password !== undefined && password !== '') {
    if (typeof password !== 'string' || password.length < 6)
      return res.status(400).json({ message: 'Password must be at least 6 characters' });
    user.password = await bcrypt.hash(password, 10);
    user.passwordChangedAt = new Date();
    passwordReset = true;
  }

  // Ownership is checked last, so nothing is transferred if another validation fails.
  // Also covers re-activating a JC whose Jamiats were given to someone else meanwhile.
  if (user.role === ROLES.JC && user.isActive && !(await checkOwnership(req, res, toCheck, user._id, user.name))) return;

  await user.save();
  const updated = await populateUser(user._id);
  const after = userSnap(updated);
  if (passwordReset) {
    before.Password = '';
    after.Password = '(reset by admin)';
  }
  await audit(req, { action: 'UPDATE', entity: 'User', entityId: user._id, summary: `Edited user ${updated.name}`, before, after });
  res.json({ user: publicUser(updated) });
});

// ---------- Bulk upload (Excel) ----------
// Format = the user's own sheet: Name | Mobile | Password | Jamiat (several Jamiats separated by commas).
// Every row becomes a JC. Bad rows never stop the upload; they are returned at the end with the reason.

const USER_COLUMNS = {
  name: ['Name'],
  mobile: ['Mobile', 'Mobile Number', 'Mobile No'],
  password: ['Password'],
  jamiat: ['Jamiat', 'Jamiats'],
};
const USER_HEADERS = ['Name', 'Mobile', 'Password', 'Jamiat'];

router.get('/bulk/template', async (req, res) => {
  const jamiats = await Jamiat.find({ isActive: true }).sort({ name: 1 }).lean();
  const buffer = await buildWorkbook({
    sheetName: 'Sheet1',
    headers: USER_HEADERS,
    widths: [32, 16, 16, 40],
    extra: [
      {
        name: 'Example & Instructions',
        widths: [32, 16, 16, 40],
        boldRows: [1, 3, 8],
        rows: [
          ['EXAMPLE (fill your users in "Sheet1", not here)'],
          [],
          USER_HEADERS,
          ['Abbas Bhai Example', '9800000001', 'pass123', 'Surat'],
          ['Hussain Bhai Example', '+91 98000 00002', 'secret9', 'Nagpur, Rampura'],
          [],
          [],
          ['RULES'],
          ['Name: required.'],
          ['Mobile: 10 digits (+91 is removed automatically). Must not already be a user.'],
          ['Password: at least 6 characters.'],
          ['Jamiat: one or more Jamiat names separated by commas (see the "Jamiat names" sheet). A Jamiat can belong to only one JC. Leave empty to create the user without access (assign a Jamiat later).'],
          ['Every user is added as a JC. Only the first sheet is uploaded. Rows with mistakes are skipped and listed after upload.'],
        ],
      },
      { name: 'Jamiat names', bold: true, rows: [['Valid Jamiat names (separate several with commas)'], ...jamiats.map((j) => [j.name])] },
    ],
  });
  sendWorkbook(res, buffer, 'Users_upload_format.xlsx');
});

router.post('/bulk', rawExcel, async (req, res) => {
  const { rows, error } = await readUpload(req.body, USER_COLUMNS);
  if (error) return res.status(400).json({ message: error });

  const jamiats = await Jamiat.find().lean();
  const jamiatByName = new Map(jamiats.map((j) => [j.name.toLowerCase(), j]));
  // Current holder of each Jamiat (active JCs only); updated as rows are created.
  const holder = new Map();
  for (const u of await User.find({ role: ROLES.JC, isActive: true }).select('name jamiats').lean()) {
    for (const j of u.jamiats) holder.set(String(j), u.name);
  }
  const existingMobiles = new Set((await User.find().select('mobile').lean()).map((u) => u.mobile));
  const seenMobiles = new Map(); // mobile -> row number in this file

  const created = [];
  const failed = [];
  for (const { rowNumber, values } of rows) {
    const fail = (reason) => failed.push({ row: rowNumber, ...values, reason });
    const name = values.name.replace(/\s+/g, ' ');
    if (!name) { fail('Name is missing'); continue; }

    const mobile = normalizeMobile(values.mobile);
    if (!mobile) { fail(values.mobile ? 'Mobile must be a 10-digit number' : 'Mobile is missing'); continue; }
    if (seenMobiles.has(mobile)) { fail(`Same mobile number as row ${seenMobiles.get(mobile)}`); continue; }
    if (existingMobiles.has(mobile)) { fail('A user with this mobile number already exists'); continue; }

    if (!values.password) { fail('Password is missing'); continue; }
    if (values.password.length < 6) { fail('Password must be at least 6 characters'); continue; }

    const names = [...new Set(values.jamiat.split(/[,;\n]/).map((s) => s.trim()).filter(Boolean))];
    // An empty Jamiat cell is allowed: the JC is created without access until a Jamiat is assigned.
    const unknown = names.filter((n) => !jamiatByName.has(n.toLowerCase()));
    if (unknown.length) { fail(`Unknown Jamiat: ${unknown.join(', ')}`); continue; }
    const picked = names.map((n) => jamiatByName.get(n.toLowerCase()));
    const inactive = picked.filter((j) => !j.isActive);
    if (inactive.length) { fail(`Inactive Jamiat: ${inactive.map((j) => j.name).join(', ')}`); continue; }
    const taken = picked.filter((j) => holder.has(String(j._id)));
    if (taken.length) {
      fail(`Already assigned: ${taken.map((j) => `${j.name} (to ${holder.get(String(j._id))})`).join(', ')}`);
      continue;
    }

    try {
      const user = await User.create({
        name,
        mobile,
        password: await bcrypt.hash(values.password, 10),
        role: ROLES.JC,
        jamiats: picked.map((j) => j._id),
      });
      existingMobiles.add(mobile);
      seenMobiles.set(mobile, rowNumber);
      picked.forEach((j) => holder.set(String(j._id), name));
      const full = await populateUser(user._id);
      await audit(req, { action: 'CREATE', entity: 'User', entityId: user._id, summary: `Added user ${name} (Excel upload)`, after: userSnap(full) });
      created.push({ row: rowNumber, name, mobile, jamiats: picked.map((j) => j.name).join(', ') });
    } catch (e) {
      if (e.code === 11000) fail('A user with this mobile number already exists');
      else fail('Could not save this row');
    }
  }

  // Failed rows in the same format (+ Error column) so they can be fixed and uploaded again.
  const failedFile = failed.length
    ? (await buildWorkbook({
        sheetName: 'Sheet1',
        headers: [...USER_HEADERS, 'Error'],
        widths: [32, 16, 16, 40, 50],
        rows: failed.map((f) => [f.name, f.mobile, f.password, f.jamiat, `Row ${f.row}: ${f.reason}`]),
      })).toString('base64')
    : null;

  res.json({
    total: rows.length,
    created,
    // Passwords are only in the downloadable file, never in the list shown on screen.
    failed: failed.map(({ password, ...f }) => f),
    failedFile,
  });
});

export default router;
