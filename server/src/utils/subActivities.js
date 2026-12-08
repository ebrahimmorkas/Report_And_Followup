import { isValidId } from './http.js';

/**
 * Sub activities (optional) of an activity, each with its own list of answers.
 * "Other" is always offered as an extra answer; it is never stored in the answer list.
 * Picking Other on an entry shows a Description and an Issues box for that sub activity.
 */
export const OTHER_ANSWER = 'Other';
export const MAX_SUB_ACTIVITIES = 50;
export const MAX_ANSWERS = 50;

const clean = (s) => (typeof s === 'string' ? s.trim().replace(/\s+/g, ' ') : '');
const lower = (s) => s.toLowerCase();

/** Answers of one sub activity: trimmed, no blanks, no duplicates, never "Other". */
export function cleanAnswers(list) {
  const seen = new Set();
  const out = [];
  for (const raw of list) {
    const a = clean(raw);
    if (!a || lower(a) === lower(OTHER_ANSWER) || seen.has(lower(a))) continue;
    seen.add(lower(a));
    out.push(a);
  }
  return out;
}

export function answerError(answers, name) {
  if (answers.length > MAX_ANSWERS) return `Sub activity "${name}": at most ${MAX_ANSWERS} answers`;
  const long = answers.find((a) => a.length > 100);
  if (long) return `Sub activity "${name}": answer "${long.slice(0, 30)}…" is too long (max 100 characters)`;
  return null;
}

/**
 * Validates the Super Admin's sub activity list for an activity.
 * Each item: { _id?, name, answers: string[] }. An existing _id is kept so renaming keeps its identity.
 */
export function readSubActivityDefs(raw) {
  if (raw === undefined || raw === null) return { subActivities: [] };
  if (!Array.isArray(raw)) return { error: 'Invalid sub activities' };
  if (raw.length > MAX_SUB_ACTIVITIES) return { error: `At most ${MAX_SUB_ACTIVITIES} sub activities` };
  const names = new Set();
  const subActivities = [];
  for (const [i, item] of raw.entries()) {
    const name = clean(item?.name);
    if (!name) return { error: `Sub activity #${i + 1}: name is required` };
    if (name.length > 100) return { error: `Sub activity "${name.slice(0, 30)}…": name is too long (max 100 characters)` };
    if (names.has(lower(name))) return { error: `Sub activity "${name}" is listed twice` };
    names.add(lower(name));
    if (item.answers !== undefined && !Array.isArray(item.answers)) return { error: `Sub activity "${name}": invalid answers` };
    const answers = cleanAnswers(item.answers || []);
    const err = answerError(answers, name);
    if (err) return { error: err };
    const sub = { name, answers };
    if (item._id && isValidId(item._id)) sub._id = item._id;
    subActivities.push(sub);
  }
  return { subActivities };
}

/** "BP check: Normal, High; Sugar: (Other only)" for the audit log. */
export const subActivityDefsText = (subs = []) =>
  subs.map((s) => `${s.name}: ${s.answers.length ? s.answers.join(', ') : '(Other only)'}`).join('; ');

/**
 * Validates a JC's sub activity answers for an entry of `activity` (a listed activity, or null for a
 * new "Other" activity, which has no sub activities).
 * `previous` = the entry's saved answers for the same activity: sub activities / answers the Super Admin
 * removed later stay allowed there, so old entries keep them.
 * Body item: { subActivity: id, answers: string[], other: bool, otherDescription, otherIssues }.
 * Only sub activities with at least one answer ticked are stored.
 */
export function readSubAnswers(raw, activity, previous = []) {
  if (raw === undefined || raw === null) return { subAnswers: [] };
  if (!Array.isArray(raw)) return { error: 'Invalid sub activity answers' };
  if (!activity) return { subAnswers: [] };

  // Allowed: current sub activities and answers, plus whatever this entry already had saved.
  const allowed = new Map();
  for (const s of activity.subActivities || []) allowed.set(String(s._id), { name: s.name, answers: [...s.answers] });
  for (const p of previous || []) {
    const k = String(p.subActivity);
    const cur = allowed.get(k) || { name: p.name, answers: [] };
    for (const a of p.answers || []) if (!cur.answers.some((x) => lower(x) === lower(a))) cur.answers.push(a);
    allowed.set(k, cur);
  }

  const subAnswers = [];
  const seen = new Set();
  for (const item of raw) {
    const id = String(item?.subActivity || '');
    const def = allowed.get(id);
    if (!def) return { error: 'A sub activity is no longer available. Close the form and open it again.' };
    if (seen.has(id)) continue;
    seen.add(id);
    if (item.answers !== undefined && !Array.isArray(item.answers)) return { error: `Sub activity "${def.name}": invalid answers` };
    const answers = [];
    for (const a of item.answers || []) {
      const match = def.answers.find((x) => lower(x) === lower(clean(a)));
      if (!match) return { error: `Sub activity "${def.name}": answer "${clean(a)}" is not in the list` };
      if (!answers.includes(match)) answers.push(match);
    }
    const other = Boolean(item.other);
    const otherDescription = other ? (typeof item.otherDescription === 'string' ? item.otherDescription.trim() : '') : '';
    const otherIssues = other ? (typeof item.otherIssues === 'string' ? item.otherIssues.trim() : '') : '';
    if (otherDescription.length > 2000) return { error: `Sub activity "${def.name}": description is too long (max 2000 characters)` };
    if (otherIssues.length > 2000) return { error: `Sub activity "${def.name}": issues are too long (max 2000 characters)` };
    if (!answers.length && !other) continue;
    // Keep the order the Super Admin set.
    answers.sort((a, b) => def.answers.indexOf(a) - def.answers.indexOf(b));
    subAnswers.push({ subActivity: id, name: def.name, answers, other, otherDescription, otherIssues });
  }
  // Same order as the activity's sub activities; ones removed later go last.
  const order = [...allowed.keys()];
  subAnswers.sort((a, b) => order.indexOf(a.subActivity) - order.indexOf(b.subActivity));
  return { subAnswers };
}

/** One sub activity's answers, e.g. "Normal, Other (Description: …; Issues: …)". */
function answersOnly(s) {
  const parts = [...s.answers];
  if (s.other) {
    const extra = [s.otherDescription && `Description: ${s.otherDescription}`, s.otherIssues && `Issues: ${s.otherIssues}`].filter(Boolean);
    parts.push(extra.length ? `${OTHER_ANSWER} (${extra.join('; ')})` : OTHER_ANSWER);
  }
  return parts.join(', ');
}

// ---------- Answers of the activity itself ----------
// Each predefined answer has a description that only the Super Admin sees (never sent to JCs).
// "Other" is always offered too and shows Description + Issues boxes, as for sub activities.

/**
 * Validates the Super Admin's answer list for an activity: [{ _id?, text, description }].
 */
export function readAnswerDefs(raw) {
  if (raw === undefined || raw === null) return { answers: [] };
  if (!Array.isArray(raw)) return { error: 'Invalid answers' };
  if (raw.length > MAX_ANSWERS) return { error: `At most ${MAX_ANSWERS} answers` };
  const seen = new Set();
  const answers = [];
  for (const [i, item] of raw.entries()) {
    const text = clean(item?.text);
    if (!text) return { error: `Answer #${i + 1}: answer is required` };
    if (text.length > 100) return { error: `Answer "${text.slice(0, 30)}…" is too long (max 100 characters)` };
    if (lower(text) === lower(OTHER_ANSWER)) return { error: `"${OTHER_ANSWER}" is always offered; do not add it as an answer` };
    if (seen.has(lower(text))) return { error: `Answer "${text}" is listed twice` };
    seen.add(lower(text));
    const description = typeof item.description === 'string' ? item.description.trim() : '';
    if (description.length > 2000) return { error: `Answer "${text}": description is too long (max 2000 characters)` };
    const a = { text, description };
    if (item._id && isValidId(item._id)) a._id = item._id;
    answers.push(a);
  }
  return { answers };
}

/** "Done (description); Not done" for the audit log (Super Admin only). */
export const answerDefsText = (answers = []) =>
  (answers || []).map((a) => (a.description ? `${a.text} (${a.description})` : a.text)).join('; ');

/** Activity answers without the Super Admin-only descriptions (for JCs). */
export const publicAnswers = (answers = []) => (answers || []).map((a) => ({ _id: a._id, text: a.text }));

/**
 * Validates a JC's answers for the activity itself. Body: { answers: string[], other, otherDescription, otherIssues }.
 * `previous` = the entry's saved activity answers (same activity): answers removed later stay allowed there.
 * Returns { activityAnswers } (null when nothing ticked) or { error }.
 */
export function readActivityAnswers(raw, activity, previous = null) {
  if (raw === undefined || raw === null || !activity) return { activityAnswers: null };
  if (typeof raw !== 'object' || Array.isArray(raw)) return { error: 'Invalid activity answers' };
  // Same rules as one sub activity, under a fixed key.
  const def = { _id: 'activity', name: activity.name, answers: (activity.answers || []).map((a) => a.text) };
  const prev = previous ? [{ subActivity: 'activity', name: activity.name, answers: previous.answers || [] }] : [];
  const { subAnswers, error } = readSubAnswers([{ ...raw, subActivity: 'activity' }], { subActivities: [def] }, prev);
  if (error) return { error: error.replace(`Sub activity "${activity.name}"`, 'Activity answers') };
  if (!subAnswers.length) return { activityAnswers: null };
  const { answers, other, otherDescription, otherIssues } = subAnswers[0];
  return { activityAnswers: { answers, other, otherDescription, otherIssues } };
}

/** The activity's answers as text, e.g. "Done, Other (Description: …; Issues: …)". */
export const activityAnswersText = (a) => (a && (a.answers?.length || a.other) ? answersOnly(a) : '');

/** All sub activity answers of an entry as text (audit log). */
export const subAnswersText = (list = [], sep = '\n') => (list || []).map((s) => `${s.name}: ${answersOnly(s)}`).join(sep);

/** Same text for an Excel cell, with each sub activity name in bold (one line per sub activity). */
export function subAnswersRichText(list = []) {
  if (!list?.length) return '';
  const richText = [];
  list.forEach((s, i) => {
    richText.push({ text: `${i ? '\n' : ''}${s.name}:`, font: { bold: true } });
    richText.push({ text: ` ${answersOnly(s)}` });
  });
  return { richText };
}
