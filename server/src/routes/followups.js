import FollowUp from '../models/FollowUp.js';
import { createEntryRouter, readExtras } from './entryRouter.js';
import { entryCategory } from '../models/entryActivity.js';
import { activityAnswersText, answerDetailsText, remarkDetailsText, remarksRichText, remarksText, subAnswersRichText, subAnswersText } from '../utils/subActivities.js';
import { parseDateOnly, formatDate } from '../utils/dates.js';

function readText(body, key, label) {
  if (body[key] !== undefined && typeof body[key] !== 'string') return { error: `Invalid ${label.toLowerCase()}` };
  const value = (body[key] || '').trim();
  if (value.length > 2000) return { error: `${label} is too long (max 2000 characters)` };
  return { value };
}

/** Validates the Follow-up fields. The planned date may be empty here; whether it is required depends on the activity. */
function readPayload(body) {
  const given = body.plannedDate !== undefined && body.plannedDate !== null && body.plannedDate !== '';
  const plannedDate = given ? parseDateOnly(body.plannedDate) : null;
  if (given && !plannedDate) return { error: 'Invalid planned date' };

  const issues = readText(body, 'issues', 'Issues');
  if (issues.error) return issues;
  const description = readText(body, 'description', 'Description');
  if (description.error) return description;

  const { extras, error } = readExtras(body.extraActivities, (item, n) => {
    const name = typeof item.name === 'string' ? item.name.trim() : '';
    if (!name) return { error: `Extra activity #${n}: name is required` };
    return { value: { name } };
  });
  if (error) return { error };

  return { data: { plannedDate, issues: issues.value, description: description.value, extraActivities: extras } };
}

/** Readable copy of a follow-up for the audit log. */
export const followUpSnapshot = (d) => ({
  Jamiat: d.jamiat?.name || '',
  Jamaat: d.jamaat?.name || '',
  Activity: d.customActivity || d.activity?.name || '',
  Category: entryCategory(d),
  'New Activity': d.customActivity ? 'Yes' : 'No',
  'In Place Of': d.inPlaceOf?.name || '',
  'Activity Answers': activityAnswersText(d.activityAnswers),
  'Sub Activities': subAnswersText(d.subAnswers, ' | '),
  'Answer Details': answerDetailsText(d, ' | '),
  Remarks: remarksText(d),
  'Remark Details': remarkDetailsText(d, ' | '),
  'Planned Date': formatDate(d.plannedDate),
  Description: d.description || '',
  Issues: d.issues || '',
  'Extra Activities': d.extraActivities.map((e) => e.name).join(', '),
});

/** Report settings, also used by the public activity dashboard's Excel downloads. */
export const followUpConfig = {
  Model: FollowUp,
  title: 'Follow-up',
  activityFlag: 'showInFollowUp',
  dateField: 'plannedDate',
  dateModeField: 'followUpDateMode',
  textFields: ['description', 'issues'],
  // Ticked answers may have their own date and description (Activity answer settings).
  answerDetails: true,
  dateRequired: 'Enter the date on which it will be done',
  readPayload,
  snapshot: followUpSnapshot,
  exportName: 'Follow_Up',
  columns: [
    { header: 'Jamaat', key: 'jamaat', width: 28 },
    { header: 'Activity', key: 'activity', width: 24 },
    { header: 'Category', key: 'category', width: 12 },
    { header: 'New Activity?', key: 'isNew', width: 13 },
    { header: 'In Place Of', key: 'inPlaceOf', width: 22 },
    { header: 'Planned Date', key: 'date', width: 15 },
    { header: 'Activity Answers', key: 'activityAnswers', width: 35 },
    { header: 'Sub Activities', key: 'subAnswers', width: 45 },
    { header: 'Answer Details', key: 'answerDetails', width: 45 },
    { header: 'Remarks', key: 'pickedRemarks', width: 40 },
    { header: 'Remark Details', key: 'remarkDetails', width: 45 },
    { header: 'Description', key: 'description', width: 40 },
    { header: 'Issues', key: 'issues', width: 40 },
    { header: 'Extra Activities', key: 'extras', width: 40 },
    { header: 'Created By', key: 'createdBy', width: 22 },
    { header: 'Created On', key: 'createdAt', width: 15 },
    { header: 'Edited By', key: 'editedBy', width: 22 },
    { header: 'Edited On', key: 'editedAt', width: 15 },
  ],
  toRow: (d) => ({
    jamaat: d.jamaat?.name,
    activity: d.customActivity || d.activity?.name,
    isNew: d.customActivity ? 'Yes' : '',
    inPlaceOf: d.inPlaceOf?.name || '',
    activityAnswers: activityAnswersText(d.activityAnswers),
    subAnswers: subAnswersRichText(d.subAnswers),
    answerDetails: answerDetailsText(d),
    pickedRemarks: remarksRichText(d),
    remarkDetails: remarkDetailsText(d),
    date: formatDate(d.plannedDate),
    issues: d.issues,
    description: d.description,
    extras: d.extraActivities.map((e) => e.name).join('\n'),
    createdBy: d.createdBy?.name,
    createdAt: formatDate(d.createdAt),
    editedBy: d.updatedBy?.name || '',
    editedAt: d.updatedBy ? formatDate(d.editedAt || d.updatedAt) : '',
  }),
};

export default createEntryRouter(followUpConfig);
