import Report from '../models/Report.js';
import { createEntryRouter, readExtras } from './entryRouter.js';
import { entryCategory } from '../models/entryActivity.js';
import { activityAnswersText, answerDetailsText, remarkDetailsText, remarksRichText, remarksText, subAnswersRichText, subAnswersText } from '../utils/subActivities.js';
import { parseDateOnly, todayString, formatDate } from '../utils/dates.js';

/** Message when the conducted date is required (activity date setting) but missing. */
export const CONDUCTED_DATE_REQUIRED = 'Enter the date the activity was conducted';

/** Validates the Report fields. The conducted date may be empty here; whether it is required depends on the activity. */
export function readPayload(body) {
  const given = body.conductedDate !== undefined && body.conductedDate !== null && body.conductedDate !== '';
  const conductedDate = given ? parseDateOnly(body.conductedDate) : null;
  if (given && !conductedDate) return { error: 'Invalid conducted date' };
  if (given && body.conductedDate > todayString()) return { error: 'Conducted date cannot be in the future' };

  // Free-text "Notes" box (stored as `remarks`; the picked remarks are activityRemarks / subRemarks).
  if (body.remarks !== undefined && typeof body.remarks !== 'string') return { error: 'Invalid notes' };
  const remarks = (body.remarks || '').trim();
  if (remarks.length > 2000) return { error: 'Notes are too long (max 2000 characters)' };

  const { extras, error } = readExtras(body.extraActivities, (item, n) => {
    const name = typeof item.name === 'string' ? item.name.trim() : '';
    if (!name) return { error: `Extra activity #${n}: name is required` };
    const date = parseDateOnly(item.date);
    if (!date) return { error: `Extra activity #${n}: date is required` };
    if (item.date > todayString()) return { error: `Extra activity #${n}: date cannot be in the future` };
    return { value: { name, date } };
  });
  if (error) return { error };

  return { data: { conductedDate, remarks, extraActivities: extras } };
}

const extrasText = (d, sep) => d.extraActivities.map((e) => `${e.name} (${formatDate(e.date)})`).join(sep);

/** Readable copy of a report for the audit log. */
export const reportSnapshot = (d) => ({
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
  'Conducted Date': formatDate(d.conductedDate),
  Notes: d.remarks || '',
  'Extra Activities': extrasText(d, ', '),
});

/** Report settings, also used by the public activity dashboard's Excel downloads. */
export const reportConfig = {
  Model: Report,
  title: 'Report',
  activityFlag: 'showInReport',
  dateField: 'conductedDate',
  dateModeField: 'reportDateMode',
  textFields: ['remarks'],
  dateRequired: CONDUCTED_DATE_REQUIRED,
  readPayload,
  snapshot: reportSnapshot,
  exportName: 'Report',
  columns: [
    { header: 'Jamaat', key: 'jamaat', width: 28 },
    { header: 'Activity', key: 'activity', width: 24 },
    { header: 'Category', key: 'category', width: 12 },
    { header: 'New Activity?', key: 'isNew', width: 13 },
    { header: 'In Place Of', key: 'inPlaceOf', width: 22 },
    { header: 'Conducted Date', key: 'date', width: 15 },
    { header: 'Activity Answers', key: 'activityAnswers', width: 35 },
    { header: 'Sub Activities', key: 'subAnswers', width: 45 },
    // Other answers typed for ticked answers (in place of another answer).
    { header: 'Answer Details', key: 'answerDetails', width: 45 },
    { header: 'Remarks', key: 'pickedRemarks', width: 40 },
    { header: 'Remark Details', key: 'remarkDetails', width: 45 },
    { header: 'Extra Activities', key: 'extras', width: 40 },
    { header: 'Notes', key: 'remarks', width: 40 },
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
    date: formatDate(d.conductedDate),
    extras: extrasText(d, '\n'),
    remarks: d.remarks,
    createdBy: d.createdBy?.name,
    createdAt: formatDate(d.createdAt),
    editedBy: d.updatedBy?.name || '',
    editedAt: d.updatedBy ? formatDate(d.editedAt || d.updatedAt) : '',
  }),
};

export default createEntryRouter(reportConfig);
