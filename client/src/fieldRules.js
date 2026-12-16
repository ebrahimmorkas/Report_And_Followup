/**
 * Text boxes of entries (Follow-up: Description, Issues; Report: Remarks) follow the activity's settings:
 * a default mode (required / optional / hidden) plus a different mode for chosen activity answers.
 * Picked answers with their own mode decide (required > optional > hidden); others do not count.
 * Same rule as the server (server/src/utils/fieldRules.js).
 */
export const DEFAULT_TEXT_MODE = 'optional';
const RANK = { hidden: 0, optional: 1, required: 2 };

/** Mode of text box `key` of `activity` for the picked answers. */
export function textMode(activity, key, pickedAnswers = []) {
  const rule = activity?.textFieldRules?.[key];
  const base = rule?.mode || DEFAULT_TEXT_MODE;
  const own = (rule?.byAnswer || []).filter((r) => pickedAnswers.includes(r.answer)).map((r) => r.mode);
  if (!own.length) return base;
  return own.reduce((a, b) => (RANK[b] > RANK[a] ? b : a));
}

/** " *" for required, " (optional)" otherwise. */
export const modeSuffix = (mode) => (mode === 'required' ? ' *' : ' (optional)');
