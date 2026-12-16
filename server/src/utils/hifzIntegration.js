import crypto from 'node:crypto';
import Jamaat from '../models/Jamaat.js';
import HifzCase from '../models/HifzCase.js';
import HifzOutbox from '../models/HifzOutbox.js';
import { notifyChange } from './realtime.js';

/*
 * Integration with the Saifee Hifz-us-Sehhat app
 * (spec: "Hifz-us-Sehhat: integration requirements for the internal portal", 2026-12-14).
 *
 *   app -> portal : new cases (POST /api/integration/hifz/cases), remarks read (GET /api/integration/hifz/remarks)
 *   portal -> app : one POST per tick (Uploaded / Disbursed / Repaid), sent from the HifzOutbox queue
 *
 * Every request in both directions is signed: X-Timestamp (seconds, UTC) and X-Signature =
 * lowercase hex HMAC-SHA256 of "<timestamp>.<raw body>" (body empty for GET), one secret per direction.
 *
 * Settings (.env):
 *   HIFZ_INBOUND_SECRET   secret the app signs its requests to us with
 *   HIFZ_OUTBOUND_SECRET  secret we sign our tick messages with
 *   HIFZ_APP_TICK_URL     the app's HTTPS endpoint that receives ticks
 *   HIFZ_ALLOWED_IPS      optional, comma-separated: only these IPs may call our endpoints
 */

export const CASE_NO_RE = /^SHS-([A-Z]{4})-(\d{4})-(\d+)$/;
export const CODE_RE = /^[A-Z]{4}$/;
/** ISO 8601 date-time with seconds optional and an explicit offset (or Z). */
export const ISO_OFFSET_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})$/;

export const MAX_SKEW_SECONDS = 5 * 60;

/**
 * Days allowed from submission to the Uploaded tick (the app's target; shown red on screen after this).
 * .env HIFZ_UPLOAD_TARGET_DAYS, default 7.
 */
export function uploadTargetDays() {
  const n = Number(process.env.HIFZ_UPLOAD_TARGET_DAYS);
  return Number.isInteger(n) && n > 0 ? n : 7;
}

export const sign = (secret, timestamp, rawBody = '') =>
  crypto.createHmac('sha256', secret).update(`${timestamp}.${rawBody}`).digest('hex');

/** Constant-time comparison of two hex signatures. */
export function sameSignature(a, b) {
  const x = Buffer.from(String(a || ''), 'utf8');
  const y = Buffer.from(String(b || ''), 'utf8');
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

/** Date -> '2026-12-15T10:05:00+05:30' (Indian time, as the spec asks for every timestamp). */
export function toIst(date) {
  const d = new Date(new Date(date).getTime() + 330 * 60 * 1000);
  return `${d.toISOString().slice(0, 19)}+05:30`;
}

/** Parses an ISO 8601 date-time with offset; null when malformed. */
export function parseIsoOffset(value) {
  if (typeof value !== 'string' || !ISO_OFFSET_RE.test(value)) return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}

// ---------- Linking cases to Jamaats by location code ----------

/**
 * Puts every app case with this location code on the Jamaat that now carries the code,
 * or marks them "Not linked" when no Jamaat has it. Returns the number of cases changed.
 */
export async function relinkCode(code) {
  if (!code) return 0;
  const jamaat = await Jamaat.findOne({ code }).select('jamiat').lean();
  const set = jamaat ? { jamaat: jamaat._id, jamiat: jamaat.jamiat } : { jamaat: null, jamiat: null };
  const { modifiedCount } = await HifzCase.updateMany(
    { source: 'app', locationCode: code, $or: [{ jamaat: { $ne: set.jamaat } }, { jamiat: { $ne: set.jamiat } }] },
    { $set: set }
  );
  return modifiedCount;
}

// ---------- Sending ticks to the app ----------

const SEND_TIMEOUT_MS = 15 * 1000;
const RETRY_WINDOW_MS = 24 * 60 * 60 * 1000;
const LOOP_MS = 60 * 1000;

/** Growing gaps between tries: 1, 2, 4, 8, 16, 32, then every 60 minutes. */
const retryDelayMs = (attempts) => Math.min(2 ** Math.max(attempts - 1, 0), 60) * 60 * 1000;

export const outboundConfigured = () => Boolean(process.env.HIFZ_APP_TICK_URL && process.env.HIFZ_OUTBOUND_SECRET);

/** The message body for one tick, exactly as the spec lists it. */
export const tickBody = (row) => ({
  event_id: `p-${row._id}`,
  case_no: row.caseNo,
  check: row.check,
  occurred_at: toIst(row.occurredAt),
  by: row.byName,
});

/** Sends one queued tick and records the outcome. Never throws. */
async function sendOne(row) {
  const raw = JSON.stringify(tickBody(row));
  const timestamp = String(Math.floor(Date.now() / 1000));
  const now = new Date();
  const update = { attempts: row.attempts + 1, lastAttemptAt: now };
  let retry = false;

  try {
    const res = await fetch(process.env.HIFZ_APP_TICK_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Timestamp': timestamp,
        'X-Signature': sign(process.env.HIFZ_OUTBOUND_SECRET, timestamp, raw),
      },
      body: raw,
      signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
    });
    const data = await res.json().catch(() => ({}));
    update.lastStatus = res.status;
    if (res.ok) {
      Object.assign(update, { status: 'sent', sentAt: now, applied: data?.applied ?? null, lastError: '' });
    } else if (res.status === 404) {
      Object.assign(update, { status: 'failed', lastError: 'The app does not know this case number' });
    } else if (res.status === 400) {
      const field = data?.field || data?.message || data?.error || '';
      Object.assign(update, { status: 'failed', lastError: `The app called the message malformed${field ? `: ${field}` : ''}` });
    } else {
      // 401 (secret mismatch, may be fixed by updating a secret), 5xx and anything else: try again.
      update.lastError = res.status === 401 ? 'The app refused the signature (check the secrets)' : `The app answered ${res.status}`;
      retry = true;
    }
  } catch (err) {
    update.lastStatus = null;
    update.lastError = `No answer from the app (${err.name === 'TimeoutError' ? 'timed out' : err.message})`;
    retry = true;
  }

  if (retry) {
    const next = new Date(now.getTime() + retryDelayMs(update.attempts));
    if (next.getTime() - new Date(row.retryFrom).getTime() > RETRY_WINDOW_MS) {
      update.status = 'failed';
      update.lastError = `Gave up after 24 hours. Last problem: ${update.lastError}`;
    } else {
      update.nextAttemptAt = next;
    }
  }

  await HifzOutbox.updateOne({ _id: row._id }, { $set: update }).catch((err) => console.error('Hifz outbox update failed:', err.message));
}

let running = false;
let again = false;
let warned = false;

/** Sends every tick that is due. Safe to call often: only one run at a time. */
export async function flushOutbox() {
  if (running) {
    again = true;
    return;
  }
  if (!outboundConfigured()) {
    if (!warned && (await HifzOutbox.exists({ status: 'pending' }))) {
      console.warn('! Hifz ticks are waiting but HIFZ_APP_TICK_URL / HIFZ_OUTBOUND_SECRET are not set; they will be sent once they are.');
      warned = true;
    }
    return;
  }
  running = true;
  try {
    let changed = false;
    do {
      again = false;
      const due = await HifzOutbox.find({ status: 'pending', nextAttemptAt: { $lte: new Date() } })
        .sort({ nextAttemptAt: 1, _id: 1 })
        .limit(50)
        .lean();
      for (const row of due) await sendOne(row);
      if (due.length) changed = true;
      if (due.length === 50) again = true;
    } while (again);
    // Open Hifz screens reload to show the new send status.
    if (changed) notifyChange('Hifz Case');
  } catch (err) {
    console.error('Hifz outbox run failed:', err.message);
  } finally {
    running = false;
  }
}

let timer = null;

export function startHifzSender() {
  if (timer) return;
  timer = setInterval(flushOutbox, LOOP_MS);
  timer.unref();
  flushOutbox();
}
