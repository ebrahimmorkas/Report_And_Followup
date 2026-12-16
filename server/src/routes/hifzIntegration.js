import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import mongoose from 'mongoose';
import Jamaat from '../models/Jamaat.js';
import HifzCase from '../models/HifzCase.js';
import HifzRemark from '../models/HifzRemark.js';
import { audit } from '../utils/audit.js';
import {
  CASE_NO_RE,
  CODE_RE,
  MAX_SKEW_SECONDS,
  parseIsoOffset,
  sameSignature,
  sign,
  toIst,
} from '../utils/hifzIntegration.js';

/**
 * Endpoints the Saifee Hifz-us-Sehhat app calls (no login; every request is signed).
 *   POST /api/integration/hifz/cases     a new case: case_no, location_code, location_name, submitted_at
 *   GET  /api/integration/hifz/remarks   remarks written since a time, a page at a time
 * Errors answer { error, field?, message }.
 */

const router = Router();
const APP_ACTOR = { name: 'Hifz-us-Sehhat app' };
const PAGE_SIZE = 100;

const fail = (res, status, error, message, field) => res.status(status).json({ error, ...(field ? { field } : {}), message });

// At most 60 requests a minute per caller.
router.use(
  rateLimit({
    windowMs: 60 * 1000,
    limit: 60,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    handler: (req, res) => fail(res, 429, 'rate_limited', 'Too many requests: at most 60 a minute'),
  })
);

// Optional fixed IP addresses of the app.
router.use((req, res, next) => {
  const allowed = (process.env.HIFZ_ALLOWED_IPS || '').split(',').map((s) => s.trim()).filter(Boolean);
  if (allowed.length && !allowed.includes(req.ip)) return fail(res, 403, 'forbidden', 'This address may not call the integration');
  next();
});

// Signature: X-Signature = hex HMAC-SHA256("<X-Timestamp>.<raw body>"), timestamp at most 5 minutes off.
router.use((req, res, next) => {
  const secret = process.env.HIFZ_INBOUND_SECRET;
  if (!secret) return fail(res, 503, 'not_configured', 'The integration is not switched on yet');
  const timestamp = String(req.get('X-Timestamp') || '');
  if (!/^\d{1,12}$/.test(timestamp)) return fail(res, 401, 'bad_signature', 'X-Timestamp is missing or not a number');
  if (Math.abs(Date.now() / 1000 - Number(timestamp)) > MAX_SKEW_SECONDS)
    return fail(res, 401, 'bad_signature', 'X-Timestamp is more than 5 minutes off');
  const raw = req.method === 'GET' ? '' : req.rawBody || '';
  if (!sameSignature(String(req.get('X-Signature') || '').toLowerCase(), sign(secret, timestamp, raw)))
    return fail(res, 401, 'bad_signature', 'X-Signature is missing or wrong');
  next();
});

// ---------- New cases ----------

router.post('/cases', async (req, res) => {
  const b = req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : null;
  if (!b) return fail(res, 400, 'malformed', 'The body must be a JSON object');

  const caseNo = typeof b.case_no === 'string' ? b.case_no.trim() : '';
  const match = CASE_NO_RE.exec(caseNo);
  if (!match) return fail(res, 400, 'malformed', 'case_no must look like SHS-INDA-2026-0001', 'case_no');
  const code = typeof b.location_code === 'string' ? b.location_code.trim() : '';
  if (!CODE_RE.test(code)) return fail(res, 400, 'malformed', 'location_code must be four capital letters', 'location_code');
  if (match[1] !== code) return fail(res, 400, 'malformed', 'location_code does not match the code inside case_no', 'location_code');
  const locationName = typeof b.location_name === 'string' ? b.location_name.trim().slice(0, 200) : '';
  if (b.location_name !== undefined && typeof b.location_name !== 'string')
    return fail(res, 400, 'malformed', 'location_name must be text', 'location_name');
  const submittedAt = parseIsoOffset(b.submitted_at);
  if (!submittedAt) return fail(res, 400, 'malformed', 'submitted_at must be ISO 8601 with an offset, e.g. 2026-12-15T10:05:00+05:30', 'submitted_at');

  // A repeat of a case already received is accepted and changes nothing.
  if (await HifzCase.exists({ source: 'app', caseNumber: caseNo })) {
    return res.status(200).json({ received: true, duplicate: true, case_no: caseNo });
  }

  const jamaat = await Jamaat.findOne({ code }).select('name jamiat').lean();
  let created;
  try {
    created = await HifzCase.create({
      source: 'app',
      caseNumber: caseNo,
      locationCode: code,
      locationName,
      submittedAt,
      jamaat: jamaat?._id || null,
      jamiat: jamaat?.jamiat || null,
    });
  } catch (err) {
    // Two copies of the same case arriving at once.
    if (err.code === 11000) return res.status(200).json({ received: true, duplicate: true, case_no: caseNo });
    throw err;
  }

  await audit(req, {
    action: 'CREATE',
    entity: 'Hifz Case',
    entityId: created._id,
    actor: APP_ACTOR,
    summary: `Hifz Us Sehhat case ${caseNo} received from the app (${code}${jamaat ? ` → ${jamaat.name}` : ', not linked to a Jamaat'})`,
    after: { 'Case number': caseNo, 'Location code': code, Location: locationName, Submitted: toIst(submittedAt) },
  });
  res.status(201).json({ received: true, duplicate: false, case_no: caseNo });
});

// ---------- Remarks ----------

/** Cursor = where the previous page stopped: base64url of "<createdAt ms>.<remark id>". */
const encodeCursor = (r) => Buffer.from(`${new Date(r.createdAt).getTime()}.${r._id}`).toString('base64url');
function decodeCursor(value) {
  const [ms, id] = Buffer.from(String(value), 'base64url').toString('utf8').split('.');
  if (!/^\d+$/.test(ms || '') || !mongoose.isValidObjectId(id)) return null;
  return { at: new Date(Number(ms)), id: new mongoose.Types.ObjectId(id) };
}

router.get('/remarks', async (req, res) => {
  const filter = {};
  const and = [];
  if (req.query.changed_since !== undefined && req.query.changed_since !== '') {
    // An unencoded "+05:30" arrives as " 05:30".
    const since = parseIsoOffset(String(req.query.changed_since).replace(' ', '+'));
    if (!since) return fail(res, 400, 'malformed', 'changed_since must be ISO 8601 with an offset', 'changed_since');
    and.push({ createdAt: { $gte: since } });
  }
  if (req.query.cursor) {
    const c = decodeCursor(req.query.cursor);
    if (!c) return fail(res, 400, 'malformed', 'cursor is not valid', 'cursor');
    and.push({ $or: [{ createdAt: { $gt: c.at } }, { createdAt: c.at, _id: { $gt: c.id } }] });
  }
  if (and.length) filter.$and = and;
  let limit = PAGE_SIZE;
  if (req.query.limit !== undefined) {
    limit = parseInt(req.query.limit, 10);
    if (!(limit >= 1 && limit <= PAGE_SIZE)) return fail(res, 400, 'malformed', `limit must be 1 to ${PAGE_SIZE}`, 'limit');
  }

  // Remarks are only ever written on app cases.
  const rows = await HifzRemark.find(filter)
    .sort({ createdAt: 1, _id: 1 })
    .limit(limit + 1)
    .populate({ path: 'case', select: 'caseNumber source' })
    .lean();
  const more = rows.length > limit;
  const page = rows.slice(0, limit);
  res.json({
    remarks: page
      .filter((r) => r.case?.source === 'app')
      .map((r) => ({
        remark_id: `r-${r._id}`,
        case_no: r.case.caseNumber,
        text: r.text,
        written_by: r.writtenByName,
        written_at: toIst(r.createdAt),
      })),
    next_cursor: more ? encodeCursor(page[page.length - 1]) : null,
  });
});

export default router;
