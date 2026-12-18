import { DATE_MODES } from '../models/Activity.js';

/**
 * Text boxes of entries whose display the Super Admin sets per activity (Activity.textFieldRules):
 * a default mode (required / optional / hidden) plus a different mode for chosen activity answers.
 * Picked answers with their own mode decide (required > optional > hidden); answers without one do not count;
 * when no picked answer has its own mode, the default applies.
 */
export const TEXT_FIELDS = {
  description: 'Description', // Follow-up
  issues: 'Issues', // Follow-up
  remarks: 'Notes', // Report (stored as `remarks`)
};
export const DEFAULT_TEXT_MODE = 'optional';

const RANK = { hidden: 0, optional: 1, required: 2 };
const lower = (s) => String(s || '').trim().toLowerCase();

/** The mode of one text box for the picked activity answers. */
export function textMode(rule, pickedAnswers = []) {
  const base = rule?.mode || DEFAULT_TEXT_MODE;
  const picked = new Set((pickedAnswers || []).map(lower));
  const own = (rule?.byAnswer || []).filter((r) => picked.has(lower(r.answer))).map((r) => r.mode);
  if (!own.length) return base;
  return own.reduce((a, b) => (RANK[b] > RANK[a] ? b : a));
}

/**
 * Validates the Super Admin's text box rules: { description: { mode, byAnswer: [{ answer, mode }] }, ... }.
 * `answerTexts` = the activity's answers; per-answer modes for other answers are dropped, and so are those
 * equal to the default (they change nothing).
 */
export function readTextFieldRules(raw, answerTexts = []) {
  if (raw === undefined) return {};
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return { error: 'Invalid text box settings' };
  const rules = {};
  for (const [key, label] of Object.entries(TEXT_FIELDS)) {
    const r = raw[key];
    if (r === undefined || r === null) {
      rules[key] = { mode: DEFAULT_TEXT_MODE, byAnswer: [] };
      continue;
    }
    if (typeof r !== 'object' || !DATE_MODES.includes(r.mode)) return { error: `${label}: choose Required, Optional or Hidden` };
    if (r.byAnswer !== undefined && !Array.isArray(r.byAnswer)) return { error: `${label}: invalid answer settings` };
    const byAnswer = [];
    for (const item of r.byAnswer || []) {
      const answer = answerTexts.find((a) => lower(a) === lower(item?.answer));
      if (!answer || byAnswer.some((x) => x.answer === answer)) continue;
      if (!DATE_MODES.includes(item.mode)) return { error: `${label}, answer "${answer}": choose Required, Optional or Hidden` };
      if (item.mode !== r.mode) byAnswer.push({ answer, mode: item.mode });
    }
    rules[key] = { mode: r.mode, byAnswer };
  }
  return { rules };
}

const MODE_TEXT = { required: 'Required', optional: 'Optional', hidden: 'Hidden' };

/** "Description: Hidden (b: Required); Issues: Optional; Remarks: Optional" for the audit log. */
export const textFieldRulesText = (rules = {}) =>
  Object.entries(TEXT_FIELDS)
    .map(([key, label]) => {
      const r = rules?.[key] || {};
      const extra = (r.byAnswer || []).map((x) => `${x.answer}: ${MODE_TEXT[x.mode]}`).join(', ');
      return `${label}: ${MODE_TEXT[r.mode || DEFAULT_TEXT_MODE]}${extra ? ` (${extra})` : ''}`;
    })
    .join('; ');

/**
 * Applies an activity's text box rules to an entry's fields (`data`, changed in place).
 * Hidden because of the answers: the text is cleared. Hidden by the default with no per-answer settings
 * (the Super Admin hid the box): text saved earlier on the entry is kept.
 * Returns an error message when a required box is empty.
 */
export function applyTextFieldRules(data, fields, activity, pickedAnswers, existing = null) {
  for (const key of fields) {
    const rule = activity?.textFieldRules?.[key];
    const mode = textMode(rule, pickedAnswers);
    if (mode === 'hidden') data[key] = rule?.byAnswer?.length ? '' : existing?.[key] || '';
    else if (mode === 'required' && !String(data[key] || '').trim()) return `${TEXT_FIELDS[key]} is required`;
  }
  return null;
}
