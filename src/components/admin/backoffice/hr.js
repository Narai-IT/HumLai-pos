// หน้า "พนักงาน / ตารางงาน / สแกนหน้า" ใช้ร่วมกัน — ทุกอย่างอ่าน/เขียนฐาน HR ออฟฟิศ (narai_hr) ผ่าน api/_lib/hrBridge.js
// สูตรค่าแรงและรหัสการลา ต้องตรงกับหน้าลงตารางของ Narai-branch (ScheduleWeekly.jsx) และ cellWage ของ office-server
import { API_URL } from '../../../utils/api';

// POST { action:'hrCall', op, ... } → { data, canEdit, hrBranch, scanBranch } · error.notLinked = สาขายังไม่ผูก HR
export async function hrCall(op, body = {}) {
  const res = await fetch(API_URL, { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: JSON.stringify({ action: 'hrCall', op, ...body }) });
  const json = await res.json().catch(() => null);
  if (!json) throw new Error('เชื่อมต่อเซิร์ฟเวอร์ไม่ได้');
  if (json.success !== true) {
    const e = new Error(/Unknown action/i.test(json.error || '') ? 'API ยังเป็นรุ่นเก่า — รัน update-api.bat ที่เครื่อง SQL ก่อน' : (json.error || 'ไม่สำเร็จ'));
    e.notLinked = !!json.notLinked; e.locked = !!json.locked; e.locks = json.locks || [];
    throw e;
  }
  return json;
}

export const EMP_TYPES = [
  { code: 'F/T', label: 'F/T · ประจำรายเดือน' },
  { code: 'DAY', label: 'DAY · รายวัน 8 ชม.' },
  { code: 'DAY9', label: 'DAY9 · รายวัน 9 ชม.' },
  { code: 'P/T', label: 'P/T · พาร์ทไทม์รายชั่วโมง' },
];
export const wageUnit = (type) => (type === 'P/T' ? 'บาท/ชม.' : 'บาท/วัน');
export const POSITIONS = ['ผู้จัดการ', 'ผู้ช่วยผู้จัดการ', 'แคชเชียร์', 'พนักงานเสิร์ฟ', 'กุ๊ก', 'ผู้ช่วยกุ๊ก', 'บาร์', 'ล้างจาน'];

// รหัสการลา (เหมือน Narai-branch)
export const PAID_LEAVE = [
  ['10', 'หยุด'], ['11', 'ชดเชย'], ['12', 'V'], ['13', 'ป่วย'], ['14', 'กิจ'], ['15', 'cd off'], ['16', 'M ประชุม'], ['17', 'คลอด'], ['19', 'อบรม'], ['80', '8hr'],
].map(([c, t]) => `${c} ${t}`);
export const UNPAID_LEAVE = [['10', 'หยุด'], ['21', 'ป่วย'], ['22', 'กิจ'], ['23', 'ขาดงาน'], ['18', 'ลาออก']].map(([c, t]) => `${c} ${t}`);
export const HOURLY_LEAVE = ['0', '1', '2', '3', '4', '5', '6', '7', '8'];
export const BREAK_OPTS = [{ value: '0', label: 'ไม่เบรค' }, ...Array.from({ length: 10 }, (_, i) => ({ value: String((i + 1) * 30), label: `${(i + 1) / 2} ชม.` }))];
export const OT_OPTS = ['0', '0.5', '1', '1.5', '2', '2.5', '3', '3.5', '4', '4.5', '5'];
export const USE_ACCUM_OPTS = Array.from({ length: 17 }, (_, i) => String(i / 2));

// ── ช่องตาราง 1 ช่อง (คน × วัน) ──
// { isStop, checkIn:'HH:MM', checkOut, breakMin:''|'0'|'60', breakStart:'HH:MM', ot, otAccum, leave1, leave2, hourlyLeave, useAccum, otherNote, otApprover }
export const EMPTY_CELL = { isStop: false, checkIn: '', checkOut: '', breakMin: '', breakStart: '', ot: '', otAccum: '', leave1: '', leave2: '', hourlyLeave: '', useAccum: '', otherNote: '', otApprover: '' };
const toMin = (t) => { const m = /^(\d{1,2}):(\d{2})/.exec(String(t || '')); return m ? Number(m[1]) * 60 + Number(m[2]) : null; };
const hhmm = (min) => { const h = Math.floor(min / 60); return `${String(h === 24 && min % 60 === 0 ? 24 : h % 24).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`; };
const zero = (v) => !v || v === '0';
export const isCleared = (c) => !c || (!c.checkIn && !c.checkOut && !c.isStop && !c.leave1 && !c.leave2 && zero(c.otAccum) && !c.hourlyLeave && !c.useAccum && !c.otherNote);
export const isStopCell = (c) => !!(c && (c.isStop || c.leave1 || c.leave2));

// แถวจาก getHistoryData → ช่อง
export function cellFromRecord(r) {
  let breakMin = '';
  if (r.breakTime === 'ไม่เบรค') breakMin = '0';
  else if (r.breakTime && String(r.breakTime).includes('ชม.')) breakMin = String(Math.round(parseFloat(r.breakTime) * 60));
  return {
    isStop: r.status === 'หยุด', checkIn: String(r.checkIn || '').slice(0, 5), checkOut: String(r.checkOut || '').slice(0, 5),
    breakMin, breakStart: r.breakTimeRange ? String(r.breakTimeRange).split('-')[0] : '',
    ot: zero(String(r.ot || '')) ? '' : String(r.ot), otAccum: zero(String(r.otAccumulated || '')) ? '' : String(r.otAccumulated),
    leave1: r.leaveNote || '', leave2: r.unpaidLeave || '', hourlyLeave: zero(String(r.hourlyLeave || '')) ? '' : String(r.hourlyLeave),
    useAccum: zero(String(r.useAccumulatedHours || '')) ? '' : String(r.useAccumulatedHours), otherNote: r.otherNote || '', otApprover: r.otApprover || ''
  };
}

// ค่าแรงของ 1 ช่อง — สูตรเดียวกับ calculateCellWage ของ Narai-branch (ScheduleWeekly.jsx)
export function cellWage(cell, emp) {
  const rate = Number(emp && emp.dailyWage) || 0;
  const type = (emp && emp.type) || '';
  let wage = 0;
  if (isCleared(cell)) wage = type === 'F/T' ? rate : 0;
  else if (cell.leave2) wage = cell.leave2 === 'วันหยุดธรรมดา' && type === 'F/T' ? rate : 0;
  else if (cell.leave1) wage = type === 'P/T' ? 0 : rate;
  else if (type === 'F/T') {
    wage = rate;
    if (cell.hourlyLeave && rate > 0) wage = rate - (rate / 8) * (cell.hourlyLeave === 'ครึ่งวัน' ? 4 : cell.hourlyLeave === 'เต็มวัน' ? 8 : parseInt(cell.hourlyLeave, 10) || 0);
  } else if (type === 'DAY' || type === 'DAY9') {
    const base = type === 'DAY9' ? 9 : 8;
    if (!isStopCell(cell) && cell.checkIn) {
      wage = rate;
      if (cell.hourlyLeave && rate > 0) wage = rate - (rate / base) * (cell.hourlyLeave === 'ครึ่งวัน' ? base / 2 : cell.hourlyLeave === 'เต็มวัน' ? base : parseInt(cell.hourlyLeave, 10) || 0);
    }
  } else if (type === 'P/T') {
    const a = toMin(cell.checkIn); let b = toMin(cell.checkOut);
    if (!isStopCell(cell) && a != null && b != null) {
      if (b < a) b += 1440;
      const dur = (b - a) - (parseInt(cell.breakMin, 10) || 0);
      if (dur > 0) wage = (dur / 60) * rate;
    }
  }
  return parseFloat(wage.toFixed(2));
}

// เวลาออกอัตโนมัติ (ไม่ใช่ P/T): เข้า + 8/9 ชม. + พัก + OT + OT สะสม — เหมือนหน้าลงตารางของ Narai-branch
export function autoCheckOut(cell, type) {
  const a = toMin(cell.checkIn);
  if (a == null || type === 'P/T') return cell.checkOut;
  const total = a + (type === 'DAY9' ? 540 : 480) + (parseInt(cell.breakMin, 10) || 0) + (parseFloat(cell.ot) || 0) * 60 + (parseFloat(cell.otAccum) || 0) * 60;
  return hhmm(Math.round(total) % 1440 === 0 && total > 0 ? 1440 : Math.round(total) % 1440);
}

// ช่อง → แถวที่ส่ง saveTimesheet (สาขาเซิร์ฟเวอร์ใส่ให้เอง)
export function logFromCell(emp, workDate, cell) {
  const cleared = isCleared(cell);
  const c = cell || EMPTY_CELL;
  let breakTimeRange = '';
  const bs = toMin(c.breakStart);
  if (bs != null && c.breakMin && c.breakMin !== '0') breakTimeRange = `${c.breakStart}-${hhmm((bs + Number(c.breakMin)) % 1440)}`;
  return {
    workDate, hrCode: emp.hrCode, name: emp.name, position: emp.position, empType: emp.type || '',
    checkIn: c.checkIn, checkOut: c.checkOut,
    breakTime: c.breakMin === '0' ? 'ไม่เบรค' : c.breakMin ? `${Number(c.breakMin) / 60} ชม.` : '', breakTimeRange,
    ot: c.ot || '0', otAccumulated: c.otAccum || '0', wage: cellWage(c, emp), status: isStopCell(c) ? 'หยุด' : 'มาทำงาน',
    leaveNote: c.leave1, unpaidLeave: c.leave2, hourlyLeave: c.hourlyLeave, useAccumulatedHours: c.useAccum,
    otherNote: cleared ? 'ล้างข้อมูล' : c.otherNote, isStop: isStopCell(c)
  };
}

// ชื่อย่อสำหรับวงกลมรูปคน
export const initials = (name) => String(name || '?').replace(/^(นาย|นางสาว|นาง|น\.ส\.)\s*/, '').trim().slice(0, 2);
