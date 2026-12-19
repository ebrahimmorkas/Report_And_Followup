import { isValidId } from './http.js';
import { formatDate, parseDateOnly, todayString } from './dates.js';
import { DATE_MODES } from '../models/Activity.js';

/**
 * Sub activities (optional) of an activity, each with its own list of answers.
 * The JC picks ONE answer per list; answers the Super Admin marked "combinable" may also be ticked
 * alongside it (and alongside each other).
 * Legacy: the built-in "Other" answer (with Description + Issues) is no longer offered. Old entries keep it
 * and may untick it, but it cannot be ticked anew.
 */
export const OTHER_ANSWER = 'Other';
export const MAX_SUB_ACTIVITIES = 50;
export const MAX_ANSWERS = 50;

const clean = (s) => (typeof s === 'string' ? s.trim().replace(/\s+/g, ' ') : '');
const lower = (s) => s.toLowerCase();

/** Answers of one sub activity: trimmed, no blanks, no duplicates. */
export function cleanAnswers(list) {
  const seen = new Set();
  const out = [];
  for (const raw of list) {
    const a = clean(raw);
    if (!a || seen.has(lower(a))) continue;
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
 * Each item: { _id?, name, answers: string[], combinable?: string[] (answers that can go with others) }. An existing _id is kept so renaming keeps its identity.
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
    const ans = readAnswerGroup(item, `Sub activity "${name}"`, 'answers');
    if (ans.error) return ans;
    if (item.remarks !== undefined && item.remarks !== null && (typeof item.remarks !== 'object' || Array.isArray(item.remarks))) {
      return { error: `Sub activity "${name}": invalid remarks` };
    }
    const rem = readAnswerGroup(item.remarks || {}, `Sub activity "${name}" remarks`, 'remarks');
    if (rem.error) return rem;
    const sub = { name, ...ans.group, remarks: rem.group };
    if (item._id && isValidId(item._id)) sub._id = item._id;
    subActivities.push(sub);
  }
  return { subActivities };
}

/**
 * One answer list of a sub activity (its answers, or its remarks):
 * { answers, combinable, combineRules, answerModes } -> { group } or { error }.
 */
function readAnswerGroup(item, where, noun) {
  if (item.answers !== undefined && !Array.isArray(item.answers)) return { error: `${where}: invalid ${noun}` };
  const answers = cleanAnswers(item.answers || []);
  if (answers.length > MAX_ANSWERS) return { error: `${where}: at most ${MAX_ANSWERS} ${noun}` };
  const long = answers.find((a) => a.length > 100);
  if (long) return { error: `${where}: "${long.slice(0, 30)}…" is too long (max 100 characters)` };
  if (item.combinable !== undefined && !Array.isArray(item.combinable)) return { error: `${where}: invalid combinable ${noun}` };
  const combinable = combinableOf(answers, item.combinable || []);
  if (item.combineRules !== undefined && !Array.isArray(item.combineRules)) return { error: `${where}: invalid combine rules` };
  const combineRules = [];
  for (const rule of item.combineRules || []) {
    const answer = combinable.find((a) => lower(a) === lower(clean(rule?.answer)));
    if (!answer || combineRules.some((r) => r.answer === answer)) continue;
    if (rule.with !== undefined && !Array.isArray(rule.with)) return { error: `${where}: invalid combine rules` };
    const others = answers.filter((a) => a !== answer);
    const withList = combinableOf(others, rule.with || []);
    // Goes with every other answer: no rule needed (it then also goes with answers added later).
    if (withList.length < others.length) combineRules.push({ answer, with: withList });
  }
  if (item.answerModes !== undefined && !Array.isArray(item.answerModes)) return { error: `${where}: invalid date / description settings` };
  const modes = readAnswerModes(item.answerModes || [], answers, where);
  if (modes.error) return modes;
  return { group: { answers, combinable, combineRules, answerModes: modes.list } };
}

// ---------- Per ticked answer: date, description and other answers ----------
// The Super Admin sets, per answer, whether the JC sees a date box and a description box for it
// (Follow-up answers, and remarks), and rows of other answers (Report and Follow-up): each row is a typed
// answer "in place of" another answer of the same list, with an optional date
// (required / optional / hidden; hidden by default).

const HIDDEN = 'hidden';
const MODE_TEXT = { required: 'Required', optional: 'Optional', hidden: 'Hidden' };

export const MAX_OTHERS = 20;
const MODE_KEYS = [['dateMode', 'Date'], ['descriptionMode', 'Description'], ['otherMode', 'Other answer']];
const anyShown = (m) => MODE_KEYS.some(([k]) => (m?.[k] || HIDDEN) !== HIDDEN);

/** One answer's modes from a body item: { dateMode, descriptionMode, otherMode } (missing = hidden), or { error }. */
function readModePair(item, where) {
  const out = {};
  for (const [key, label] of MODE_KEYS) {
    const v = item?.[key] ?? HIDDEN;
    if (!DATE_MODES.includes(v)) return { error: `${where}: ${label} - choose Required, Optional or Hidden` };
    out[key] = v;
  }
  return out;
}

/** Sub activity answer modes: [{ answer, dateMode, descriptionMode, otherMode }] for answers in the list; all-hidden ones dropped. */
function readAnswerModes(raw, answers, where) {
  const list = [];
  for (const item of raw) {
    const answer = answers.find((a) => lower(a) === lower(clean(item?.answer)));
    if (!answer || list.some((x) => x.answer === answer)) continue;
    const pair = readModePair(item, `${where}, answer "${answer}"`);
    if (pair.error) return pair;
    if (anyShown(pair)) list.push({ answer, ...pair });
  }
  return { list };
}

/** " [date: Required, description: Optional, other answer: Optional]" for the audit log; '' when all hidden. */
function modesText(m) {
  const parts = [];
  if (m?.dateMode && m.dateMode !== HIDDEN) parts.push(`date: ${MODE_TEXT[m.dateMode]}`);
  if (m?.descriptionMode && m.descriptionMode !== HIDDEN) parts.push(`description: ${MODE_TEXT[m.descriptionMode]}`);
  if (m?.otherMode && m.otherMode !== HIDDEN) parts.push(`other answer: ${MODE_TEXT[m.otherMode]}`);
  return parts.length ? ` [${parts.join(', ')}]` : '';
}

/** A date given in a body (YYYY-MM-DD or empty): { date } (null when empty) or { error }. */
function readDate(v, noFuture, what) {
  if (v === undefined || v === null || v === '') return { date: null };
  const date = parseDateOnly(v);
  if (!date) return { error: `invalid date for ${what}` };
  if (noFuture && String(v).slice(0, 10) > todayString()) return { error: `the date for ${what} cannot be in the future` };
  return { date };
}

/**
 * The other answer rows the JC gave for ticked `answer`: [{ text, inPlaceOf, date }].
 * In place of is required and must be another answer of the list (`choices`), or what this row's answer
 * already had saved. Empty rows are skipped. Returns { others } or { error }.
 */
function readOthers(raw, answer, choices, saved = [], mode, { name, relaxed, noFuture }) {
  if (raw !== undefined && raw !== null && !Array.isArray(raw)) return { error: `${name}: invalid other answers for "${answer}"` };
  const pickable = [...choices, ...saved.map((o) => o.inPlaceOf)].filter((a) => a && lower(a) !== lower(answer));
  const others = [];
  for (const o of raw || []) {
    if (o !== null && typeof o !== 'object') return { error: `${name}: invalid other answers for "${answer}"` };
    const text = clean(o?.text);
    const place = clean(o?.inPlaceOf);
    if (!text && !place && !o?.date) continue;
    if (!text) return { error: `${name}: type the other answer for "${answer}"` };
    if (text.length > 200) return { error: `${name}: other answer "${text.slice(0, 30)}…" is too long (max 200 characters)` };
    if (!place) return { error: `${name}: choose "In place of" for the other answer "${text}"` };
    if (lower(place) === lower(answer)) return { error: `${name}: the other answer "${text}" cannot be in place of "${answer}" itself` };
    const inPlaceOf = pickable.find((a) => lower(a) === lower(place));
    if (!inPlaceOf) return { error: `${name}: "In place of" "${place}" is not in the list` };
    const d = readDate(o.date, noFuture, `the other answer "${text}"`);
    if (d.error) return { error: `${name}: ${d.error}` };
    others.push({ text, inPlaceOf, date: d.date });
  }
  if (others.length > MAX_OTHERS) return { error: `${name}: at most ${MAX_OTHERS} other answers for "${answer}"` };
  if (!others.length && mode === 'required' && !relaxed) return { error: `${name}: add at least one other answer for "${answer}"` };
  return { others };
}

/**
 * Validates the details the JC gave for each ticked answer (`answers`, already validated): date / description
 * (only when `dateDesc`: Follow-up answers, and remarks) and other answer rows (always, per the answer's setting).
 * `modes` = Map(lowercase answer -> { dateMode, descriptionMode, otherMode }); answers without one have no boxes.
 * `choices` = every answer of the list (for "In place of"). Hidden boxes keep what was saved earlier (`saved`
 * details). `relaxed` skips the Required checks (Bulk resending sub activity answers it cannot edit).
 * Returns { details } or { error }.
 */
function readDetails(raw, answers, modes, saved = [], name, { relaxed = false, noFuture = false, dateDesc = true, choices = answers } = {}) {
  if (raw !== undefined && raw !== null && !Array.isArray(raw)) return { error: `${name}: invalid answer details` };
  const given = new Map((raw || []).map((d) => [lower(clean(d?.answer)), d]));
  const before = new Map((saved || []).map((d) => [lower(d.answer), d]));
  const details = [];
  for (const answer of answers) {
    const m = modes.get(lower(answer)) || {};
    const old = before.get(lower(answer));
    const item = given.get(lower(answer)) || {};
    let date = old?.date ?? null;
    if (dateDesc && (m.dateMode || HIDDEN) !== HIDDEN) {
      const d = readDate(item.date, noFuture, `"${answer}"`);
      if (d.error) return { error: `${name}: ${d.error}` };
      date = d.date;
      if (!date && m.dateMode === 'required' && !relaxed) return { error: `${name}: enter the date for "${answer}"` };
    }
    let description = old?.description || '';
    if (dateDesc && (m.descriptionMode || HIDDEN) !== HIDDEN) {
      if (item.description !== undefined && item.description !== null && typeof item.description !== 'string') {
        return { error: `${name}: invalid description for "${answer}"` };
      }
      description = (item.description || '').trim();
      if (description.length > 2000) return { error: `${name}: description for "${answer}" is too long (max 2000 characters)` };
      if (!description && m.descriptionMode === 'required' && !relaxed) return { error: `${name}: enter the description for "${answer}"` };
    }
    let others = old?.others || [];
    if ((m.otherMode || HIDDEN) !== HIDDEN) {
      const o = readOthers(item.others, answer, choices, old?.others || [], m.otherMode, { name, relaxed, noFuture });
      if (o.error) return o;
      others = o.others;
    }
    if (date || description || others.length) details.push({ answer, date, description, others });
  }
  return { details };
}

/** The answers of `answers` named in `list` (case-insensitive), in the answer order. */
export function combinableOf(answers, list) {
  const wanted = new Set((list || []).map((x) => lower(clean(x))));
  return answers.filter((a) => wanted.has(lower(a)));
}

/** "Photos (combinable)" or "Photos (combinable with Done, Video)"; plain text when not combinable. */
function markCombinable(text, combinable, withList) {
  if (!combinable) return text;
  return withList ? `${text} (combinable with ${withList.length ? withList.join(', ') : 'none'})` : `${text} (combinable)`;
}

/** One answer list as text: "Normal, Referred (combinable) [date: Required]". */
function groupText(g) {
  const comb = new Set((g.combinable || []).map(lower));
  const modes = new Map((g.answerModes || []).map((m) => [lower(m.answer), m]));
  return (g.answers || [])
    .map((a) => markCombinable(a, comb.has(lower(a)), (g.combineRules || []).find((r) => lower(r.answer) === lower(a))?.with) + modesText(modes.get(lower(a))))
    .join(', ');
}

/** "BP check: Normal, High, Referred (combinable with Normal); Sugar: (no answers)" for the audit log. */
export const subActivityDefsText = (subs = []) =>
  subs
    .map((s) => {
      const list = groupText(s);
      const rem = s.remarks?.answers?.length ? ` | remarks: ${groupText(s.remarks)}` : '';
      return `${s.name}: ${list || '(no answers)'}${rem}`;
    })
    .join('; ');

/**
 * The answer rules of one list: { combinable: Set, rules: Map(answer -> Set of answers it goes with) }
 * (all lowercase; a combinable answer without a rule goes with every answer).
 */
function ruleSet(combinable = [], combineRules = []) {
  return {
    combinable: new Set(combinable.map(lower)),
    rules: new Map(combineRules.map((r) => [lower(r.answer), new Set((r.with || []).map(lower))])),
  };
}

/**
 * The one-answer rule: at most one ticked answer may be a normal (not combinable) one, and a combinable answer
 * goes only with the answers its list allows (both answers of a pair must allow each other).
 * Answers no longer in the list (removed by the Super Admin) count as normal.
 */
function oneAnswerError(answers, { combinable, rules }, name) {
  const normal = answers.filter((a) => !combinable.has(lower(a)));
  if (normal.length > 1) return `${name}: pick only one of ${normal.map((a) => `"${a}"`).join(', ')}`;
  const allows = (x, y) => !combinable.has(lower(x)) || !rules.has(lower(x)) || rules.get(lower(x)).has(lower(y));
  for (const [i, x] of answers.entries()) {
    for (const y of answers.slice(i + 1)) {
      if (!allows(x, y) || !allows(y, x)) return `${name}: "${x}" cannot be picked together with "${y}"`;
    }
  }
  return null;
}

/**
 * Validates a JC's sub activity answers for an entry of `activity` (a listed activity, or null for a
 * new "Other" activity, which has no sub activities).
 * `previous` = the entry's saved answers for the same activity: sub activities / answers the Super Admin
 * removed later stay allowed there, so old entries keep them. The legacy "Other" stays allowed only where
 * it was already ticked.
 * Body item: { subActivity: id, answers: string[], other: bool, otherDescription, otherIssues }.
 * Only sub activities with at least one answer ticked are stored.
 * options.keepUnchanged: skip the one-answer rule for a sub activity whose answers are exactly the saved ones
 * (used by Bulk, which cannot edit sub activity answers).
 * item.details = [{ answer, date, description, others: [{ text, inPlaceOf, date }] }] for the ticked answers,
 * following the Super Admin's settings of each answer: other answer rows always; date / description only with
 * options.details (Follow-up answers, and remarks). options.noFuture (Report): no dates in the future.
 */
export function readSubAnswers(raw, activity, previous = [], options = {}) {
  if (raw === undefined || raw === null) return { subAnswers: [] };
  if (!Array.isArray(raw)) return { error: 'Invalid sub activity answers' };
  if (!activity) return { subAnswers: [] };

  // Allowed: current sub activities and answers, plus whatever this entry already had saved.
  const allowed = new Map();
  for (const s of activity.subActivities || []) {
    allowed.set(String(s._id), {
      name: s.name,
      answers: [...s.answers],
      rules: ruleSet(s.combinable, s.combineRules),
      modes: new Map((s.answerModes || []).map((m) => [lower(m.answer), m])),
      other: false,
      saved: [],
      savedDetails: [],
    });
  }
  for (const p of previous || []) {
    const k = String(p.subActivity);
    const cur = allowed.get(k) || { name: p.name, answers: [], rules: ruleSet(), modes: new Map(), other: false, saved: [], savedDetails: [] };
    for (const a of p.answers || []) if (!cur.answers.some((x) => lower(x) === lower(a))) cur.answers.push(a);
    cur.saved = [...(p.answers || [])];
    cur.savedDetails = p.details || [];
    if (p.other) cur.other = true;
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
    if (item.other && !def.other) return { error: `${label(def.name)}: "${OTHER_ANSWER}" is no longer offered` };
    const other = Boolean(item.other);
    const otherDescription = other ? (typeof item.otherDescription === 'string' ? item.otherDescription.trim() : '') : '';
    const otherIssues = other ? (typeof item.otherIssues === 'string' ? item.otherIssues.trim() : '') : '';
    if (otherDescription.length > 2000) return { error: `Sub activity "${def.name}": description is too long (max 2000 characters)` };
    if (otherIssues.length > 2000) return { error: `Sub activity "${def.name}": issues are too long (max 2000 characters)` };
    if (!answers.length && !other) continue;
    const unchanged =
      options.keepUnchanged && answers.length === def.saved.length && answers.every((a) => def.saved.some((x) => lower(x) === lower(a)));
    const oneErr = !unchanged && oneAnswerError(answers, def.rules, label(def.name));
    if (oneErr) return { error: oneErr };
    // Keep the order the Super Admin set.
    answers.sort((a, b) => def.answers.indexOf(a) - def.answers.indexOf(b));
    // Date / description only where the tab has them (options.details); other answer rows always.
    const d = readDetails(item.details, answers, def.modes, def.savedDetails, options.label || label(def.name), {
      relaxed: Boolean(unchanged),
      noFuture: Boolean(options.noFuture),
      dateDesc: Boolean(options.details),
      choices: def.answers,
    });
    if (d.error) return d;
    const details = d.details;
    subAnswers.push({ subActivity: id, name: def.name, answers, other, otherDescription, otherIssues, details });
  }
  // Same order as the activity's sub activities; ones removed later go last.
  const order = [...allowed.keys()];
  subAnswers.sort((a, b) => order.indexOf(a.subActivity) - order.indexOf(b.subActivity));
  return { subAnswers };
}

const label = (name) => `Sub activity "${name}"`;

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
// Same one-answer rule as sub activities; `combinable` answers may be ticked alongside others.

/**
 * Validates the Super Admin's answer list for an activity:
 * [{ _id?, text, description, combinable, combinesWith?: string[] (missing / null = goes with all) }].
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
    if (seen.has(lower(text))) return { error: `Answer "${text}" is listed twice` };
    seen.add(lower(text));
    const description = typeof item.description === 'string' ? item.description.trim() : '';
    if (description.length > 2000) return { error: `Answer "${text}": description is too long (max 2000 characters)` };
    if (item.combinesWith !== undefined && item.combinesWith !== null && !Array.isArray(item.combinesWith)) {
      return { error: `Answer "${text}": invalid combine list` };
    }
    const pair = readModePair(item, `Answer "${text}"`);
    if (pair.error) return pair;
    const a = { text, description, combinable: Boolean(item.combinable), combinesWithAll: true, combinesWith: [], ...pair, raw: item.combinesWith };
    if (item._id && isValidId(item._id)) a._id = item._id;
    answers.push(a);
  }
  // Combine lists refer to the other answers of this list (by text).
  const texts = answers.map((a) => a.text);
  for (const a of answers) {
    const { raw } = a;
    delete a.raw;
    if (!a.combinable || !Array.isArray(raw)) continue;
    const others = texts.filter((t) => t !== a.text);
    const withList = combinableOf(others, raw);
    if (withList.length < others.length) {
      a.combinesWithAll = false;
      a.combinesWith = withList;
    }
  }
  return { answers };
}

/** The combine list of an activity answer: null = goes with all. */
const withListOf = (a) => (a.combinable && a.combinesWithAll === false ? a.combinesWith || [] : null);

/** "Done (description); Not done; Photos sent (combinable with Done)" for the audit log (Super Admin only). */
export const answerDefsText = (answers = []) =>
  (answers || []).map((a) => markCombinable(a.description ? `${a.text} (${a.description})` : a.text, a.combinable, withListOf(a)) + modesText(a)).join('; ');

/** Activity answers without the Super Admin-only descriptions (for JCs). */
export const publicAnswers = (answers = []) =>
  (answers || []).map((a) => ({
    _id: a._id,
    text: a.text,
    combinable: Boolean(a.combinable),
    combinesWithAll: a.combinesWithAll !== false,
    combinesWith: a.combinesWith || [],
    dateMode: a.dateMode || HIDDEN,
    descriptionMode: a.descriptionMode || HIDDEN,
    otherMode: a.otherMode || HIDDEN,
  }));

/**
 * Validates a JC's answers for the activity itself. Body: { answers: string[], other, otherDescription, otherIssues }.
 * `previous` = the entry's saved activity answers (same activity): answers removed later stay allowed there.
 * Returns { activityAnswers } (null when nothing ticked) or { error }.
 */
export function readActivityAnswers(raw, activity, previous = null, options = {}) {
  if (raw === undefined || raw === null || !activity) return { activityAnswers: null };
  if (typeof raw !== 'object' || Array.isArray(raw)) return { error: 'Invalid activity answers' };
  // Same rules as one sub activity, under a fixed key.
  const def = {
    _id: 'activity',
    name: activity.name,
    answers: (activity.answers || []).map((a) => a.text),
    combinable: (activity.answers || []).filter((a) => a.combinable).map((a) => a.text),
    combineRules: (activity.answers || []).filter((a) => withListOf(a)).map((a) => ({ answer: a.text, with: withListOf(a) })),
    answerModes: (activity.answers || []).map((a) => ({
      answer: a.text,
      dateMode: a.dateMode || HIDDEN,
      descriptionMode: a.descriptionMode || HIDDEN,
      otherMode: a.otherMode || HIDDEN,
    })),
  };
  const prev = previous
    ? [{ subActivity: 'activity', name: activity.name, answers: previous.answers || [], other: previous.other, details: previous.details || [] }]
    : [];
  const title = options.title || 'Activity answers';
  const { subAnswers, error } = readSubAnswers([{ ...raw, subActivity: 'activity' }], { subActivities: [def] }, prev, {
    details: Boolean(options.details),
    noFuture: Boolean(options.noFuture),
    label: title,
  });
  if (error) return { error: error.replace(`Sub activity "${activity.name}"`, title).replace(/\banswer "/, options.title ? 'remark "' : 'answer "') };
  if (!subAnswers.length) return { activityAnswers: null };
  const { answers, other, otherDescription, otherIssues, details } = subAnswers[0];
  return { activityAnswers: { answers, other, otherDescription, otherIssues, details } };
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

/** "Camp (in place of Screening, 25-12-2026)" for one other answer row. */
const otherLine = (o) => `${o.text} (in place of ${o.inPlaceOf}${o.date ? `, ${formatDate(o.date)}` : ''})`;

/**
 * "Screening (25-12-2026): called twice" for one answer's detail; its other answers are added after it,
 * e.g. "Any other answer - other answers: Camp (in place of Screening); Rally (in place of Walk, 26-12-2026)".
 */
const detailLine = (d) => {
  const base = d.date || d.description ? `${d.answer}${d.date ? ` (${formatDate(d.date)})` : ''}${d.description ? `: ${d.description}` : ''}` : d.answer;
  return d.others?.length ? `${base} - other answers: ${d.others.map(otherLine).join('; ')}` : base;
};

/**
 * The details of every ticked answer, one per line: date / description (Follow-up) and other answers, e.g.
 * "Screening (25-12-2026): called twice" and "Eye test - Normal (26-12-2026)". '' when there are none.
 */
export function answerDetailsText(entry, sep = '\n') {
  const lines = (entry?.activityAnswers?.details || []).map(detailLine);
  for (const s of entry?.subAnswers || []) for (const d of s.details || []) lines.push(`${s.name} - ${detailLine(d)}`);
  return lines.join(sep);
}

// ---------- Remarks ----------
// The Super Admin's predefined remarks (activity and each sub activity), not linked to the answers.
// Same rules as answers: pick one plus combinable ones, date / description per remark, admin-only descriptions.
// Stored on entries as activityRemarks / subRemarks, in the same shape as activityAnswers / subAnswers.

/** The activity seen through its remarks: answers = remarks, so the answer readers can be reused. */
export function remarkView(activity) {
  if (!activity) return null;
  return {
    _id: activity._id,
    name: activity.name,
    answers: activity.remarks || [],
    subActivities: (activity.subActivities || []).map((s) => ({
      _id: s._id,
      name: s.name,
      answers: s.remarks?.answers || [],
      combinable: s.remarks?.combinable || [],
      combineRules: s.remarks?.combineRules || [],
      answerModes: s.remarks?.answerModes || [],
    })),
  };
}

/** Error text of the answer readers, worded for remarks. */
const remarkError = (e) => e.replace(/^Sub activity "([^"]*)"/, 'Sub activity "$1" remarks').replace(/answer "/g, 'remark "');

/**
 * Validates a JC's remarks for an entry (listed activities only). Remarks always may have dates /
 * descriptions; `noFuture` (Report) refuses future dates.
 * Returns { activityRemarks, subRemarks } or { error }.
 */
export function readRemarks(body, activity, existing = null, { noFuture = false, keepUnchanged = false } = {}) {
  if (!activity) return { activityRemarks: null, subRemarks: [] };
  const view = remarkView(activity);
  const main = readActivityAnswers(body.activityRemarks, view, existing?.activityRemarks || null, { details: true, noFuture, title: 'Remarks' });
  if (main.error) return { error: main.error };
  const sub = readSubAnswers(body.subRemarks, view, existing?.subRemarks || [], { details: true, noFuture, keepUnchanged });
  if (sub.error) return { error: remarkError(sub.error) };
  return { activityRemarks: main.activityAnswers, subRemarks: sub.subAnswers };
}

/** Picked remarks as text: "Called; Eye: Weak" (audit log). */
export function remarksText(entry, sep = ' | ') {
  const parts = [];
  const main = activityAnswersText(entry?.activityRemarks);
  if (main) parts.push(main);
  if (entry?.subRemarks?.length) parts.push(subAnswersText(entry.subRemarks, sep));
  return parts.join(sep);
}

/** Excel cell of the picked remarks: the activity's remarks, then one line per sub activity (name in bold). */
export function remarksRichText(entry) {
  const main = activityAnswersText(entry?.activityRemarks);
  const subs = subAnswersRichText(entry?.subRemarks || []);
  if (!subs) return main;
  return main ? { richText: [{ text: `${main}\n` }, ...subs.richText] } : subs;
}

/** Dates / descriptions of the picked remarks, one per line. */
export const remarkDetailsText = (entry, sep = '\n') =>
  answerDetailsText({ activityAnswers: entry?.activityRemarks, subAnswers: entry?.subRemarks }, sep);
