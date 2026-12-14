import { Router } from 'express';
import ExcelJS from 'exceljs';
import mongoose from 'mongoose';
import Activity from '../models/Activity.js';
import Jamiat from '../models/Jamiat.js';
import Jamaat from '../models/Jamaat.js';
import Report from '../models/Report.js';
import FollowUp from '../models/FollowUp.js';
import AuditLog from '../models/AuditLog.js';
import User, { ROLES } from '../models/User.js';
import { NOT_DELETED } from '../models/entryActivity.js';
import { formatDate, todayString, parseDateOnly } from '../utils/dates.js';

const router = Router();

const MODULES = [
  { Model: Report, entity: 'Report' },
  { Model: FollowUp, entity: 'Follow-up' },
];

const idList = (v) =>
  typeof v === 'string' && v
    ? [...new Set(v.split(','))].filter((id) => mongoose.isValidObjectId(id)).map((id) => new mongoose.Types.ObjectId(id))
    : [];

/** JCs for the picker (active first, then inactive). */
router.get('/options', async (req, res) => {
  const jcs = await User.find({ role: ROLES.JC }).select('name mobile isActive').sort({ isActive: -1, name: 1 }).lean();
  res.json({ jcs });
});

/**
 * Excel: one sheet per chosen JC who worked on a chosen activity, one section per activity:
 * Jamiat | No. of Jamaats | Jamaats (comma-separated).
 * A live Report or Follow-up record (incl. "Other" ones done in place of the activity) counts for every JC who
 * created it or edited it later (creator, last saver and every editor in the audit log). Super Admin saves don't count.
 * Optional from/to (inclusive, app timezone): only saves made on those days count.
 */
router.get('/download', async (req, res) => {
  const actIds = idList(req.query.activities);
  if (!actIds.length || actIds.length > 200) return res.status(400).json({ message: 'Choose at least one activity' });
  const jcIds = idList(req.query.jcs);
  if (!jcIds.length) return res.status(400).json({ message: 'Choose at least one JC' });

  const from = req.query.from ? parseDateOnly(req.query.from) : null;
  const to = req.query.to ? parseDateOnly(req.query.to) : null;
  if ((req.query.from && !from) || (req.query.to && !to)) return res.status(400).json({ message: 'Invalid date' });
  if (from && to && from > to) return res.status(400).json({ message: 'Start date must be on or before End date' });
  const fromDay = req.query.from || '';
  const toDay = req.query.to || '';
  const timeZone = process.env.APP_TIMEZONE || 'Asia/Kolkata';
  const dayOf = (d) => new Intl.DateTimeFormat('en-CA', { timeZone }).format(new Date(d));
  const inRange = (d) => {
    if (!fromDay && !toDay) return true;
    if (!d) return false;
    const day = dayOf(d);
    return !(fromDay && day < fromDay) && !(toDay && day > toDay);
  };

  const cmp = (a, b) => a.localeCompare(b, 'en', { sensitivity: 'base' });
  const activities = (await Activity.find({ _id: { $in: actIds } }).select('name').lean()).sort((a, b) => cmp(a.name, b.name));
  if (!activities.length) return res.status(400).json({ message: 'Choose at least one activity' });
  const jcs = await User.find({ _id: { $in: jcIds }, role: ROLES.JC }).select('name mobile').lean();
  const jcById = new Map(jcs.map((u) => [String(u._id), u]));
  const [jamiats, jamaats] = await Promise.all([Jamiat.find().select('name').lean(), Jamaat.find().select('name').lean()]);
  const jamiatName = new Map(jamiats.map((j) => [String(j._id), j.name]));
  const jamaatName = new Map(jamaats.map((j) => [String(j._id), j.name]));

  // data[jcId][activityId][jamiatName] = Set(jamaatName)
  const data = {};
  const actOf = new Set(activities.map((a) => String(a._id)));
  for (const { Model, entity } of MODULES) {
    const docs = await Model.find({
      ...NOT_DELETED,
      $or: [{ activity: { $in: actIds } }, { inPlaceOf: { $in: actIds } }],
    })
      .select('jamiat jamaat activity inPlaceOf createdBy createdAt updatedBy updatedAt')
      .lean();
    if (!docs.length) continue;
    const logs = await AuditLog.find({ entity, entityId: { $in: docs.map((d) => d._id) }, action: { $in: ['CREATE', 'UPDATE'] } })
      .select('entityId actor at')
      .lean();
    const saves = {}; // record id -> [[userId, date]]
    for (const l of logs) if (l.actor) (saves[l.entityId] ??= []).push([String(l.actor), l.at]);
    for (const d of docs) {
      const act = actOf.has(String(d.activity)) ? String(d.activity) : String(d.inPlaceOf);
      const list = [...(saves[d._id] || []), [String(d.createdBy), d.createdAt]];
      if (d.updatedBy) list.push([String(d.updatedBy), d.updatedAt]);
      const who = new Set(list.filter(([uid, at]) => jcById.has(uid) && inRange(at)).map(([uid]) => uid));
      const jm = jamiatName.get(String(d.jamiat)) || '(unknown)';
      for (const uid of who) {
        (((data[uid] ??= {})[act] ??= {})[jm] ??= new Set()).add(jamaatName.get(String(d.jamaat)) || '(unknown)');
      }
    }
  }

  const wb = new ExcelJS.Workbook();
  const today = formatDate(new Date(`${todayString()}T00:00:00Z`));
  const range =
    fromDay || toDay
      ? `Created or edited ${fromDay ? `from ${formatDate(from)}` : ''}${fromDay && toDay ? ' ' : ''}${toDay ? `to ${formatDate(to)}` : ''}`
      : 'All time';
  const used = new Set();
  const sheetName = (n) => {
    const base = n.replace(/[\\/*?:[\]]/g, ' ').trim().slice(0, 31) || 'JC';
    let s = base;
    for (let k = 2; used.has(s.toLowerCase()); k++) s = `${base.slice(0, 26)} (${k})`;
    used.add(s.toLowerCase());
    return s;
  };
  const solid = (argb) => ({ type: 'pattern', pattern: 'solid', fgColor: { argb } });
  const workers = Object.keys(data).sort((a, b) => cmp(jcById.get(a).name, jcById.get(b).name));
  for (const uid of workers) {
    const u = jcById.get(uid);
    const ws = wb.addWorksheet(sheetName(u.name));
    ws.columns = [{ width: 32 }, { width: 16 }, { width: 80 }];
    ws.addRow([`${u.name} (${u.mobile})`]).font = { bold: true, size: 14 };
    ws.addRow([`${range} · as on ${today}`]).font = { italic: true, color: { argb: 'FF808080' } };
    for (const act of activities) {
      ws.addRow([]);
      const h = ws.addRow([act.name]);
      h.font = { bold: true, size: 12, color: { argb: 'FFFFFFFF' } };
      [1, 2, 3].forEach((c) => (h.getCell(c).fill = solid('FF1F4E78')));
      const hh = ws.addRow(['Jamiat', 'No. of Jamaats', 'Jamaats']);
      hh.font = { bold: true };
      hh.eachCell((c) => (c.fill = solid('FFD9E1F2')));
      const rows = data[uid][String(act._id)] || {};
      const names = Object.keys(rows).sort(cmp);
      if (!names.length) ws.addRow(['(none)']).font = { italic: true, color: { argb: 'FF808080' } };
      let total = 0;
      for (const n of names) {
        const r = ws.addRow([n, rows[n].size, [...rows[n]].sort(cmp).join(', ')]);
        r.alignment = { vertical: 'top' };
        r.getCell(3).alignment = { wrapText: true, vertical: 'top' };
        total += rows[n].size;
      }
      if (names.length) ws.addRow(['Total', total]).font = { bold: true };
    }
  }
  if (!workers.length) {
    const ws = wb.addWorksheet('No data');
    ws.addRow(['None of the chosen JCs created or edited a record of the chosen activities' + (fromDay || toDay ? ' in this date range.' : '.')]);
  }

  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="JC Work ${todayString()}.xlsx"`);
  await wb.xlsx.write(res);
  res.end();
});

export default router;
