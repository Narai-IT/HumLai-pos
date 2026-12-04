// ── พนักงาน / ตารางงาน / สแกนหน้า: ใช้ฐาน HR ชุดเดียวกับออฟฟิศนารายณ์ (narai_hr + ZKBio9) ──
// HumLai ไม่เก็บพนักงาน/ตารางงานเองแล้ว (ตาราง Employees / WorkSchedule เดิมเลิกใช้)
// เครื่องนี้ส่งต่อคำสั่งไปที่ office-server (Narai Usage API พอร์ต 8787 เครื่องเดียวกัน) ตัวเดียวกับที่เว็บ Branch ใช้
//   เบราว์เซอร์ → HumLai API (ตรวจล็อกอิน · บังคับสาขา · แปลงรหัสสาขา) → office-server /schedule, /attendance → SQL Server
// ข้อดี: ตรรกะ (ล็อกตาราง ค่าแรง สิทธิ์สาขา ประวัติการแก้) มีที่เดียว ออฟฟิศเห็นข้อมูล HumLai ทันที
//
// office-server เชื่อชื่อผู้ใช้ที่ส่งมาใน _user (ไม่มีรหัสยืนยัน) — จึงต้องกันที่นี่ทุกอย่าง:
//   ต้องล็อกอิน HumLai เสมอ · สาขาบังคับตาม token · ไม่เคยส่งสาขา "all" · ส่งต่อเฉพาะคำสั่งในรายการ OPS
//
// ตั้งค่า: หลังบ้าน › สาขา › เชื่อม HR ออฟฟิศ (เก็บใน Settings 'hr_link')
//   { token, tail, savedAt, savedBy, branches: { HL01: { hr: 'uhc', scan: 'UHC' } } }
// .env (ไม่บังคับ): HR_OFFICE_URL (ค่าเริ่ม http://127.0.0.1:8787) · HR_OFFICE_TOKEN (= API_TOKEN ของ office-server ถ้าตั้งไว้)
import { query } from './db.js';
import { defaultBranchId } from './branch.js';
import { readShifts } from './backoffice.js';

const CONFIG_KEY = 'hr_link';
const ALL = '*';
const TIMEOUT_MS = 25000;
const str = (v) => (v === null || v === undefined ? '' : String(v).trim());
const parse = (s) => { try { return JSON.parse(s); } catch { return null; } };
const tail = (k) => (k ? String(k).slice(-4) : '');
const officeUrl = () => str(process.env.HR_OFFICE_URL || 'http://127.0.0.1:8787').replace(/\/+$/, '');

let cache = { at: 0, cfg: null };
async function readConfig(fresh = false) {
  if (!fresh && cache.cfg && Date.now() - cache.at < 20000) return cache.cfg;
  let cfg = {};
  try {
    const r = await query(`SELECT [value] FROM dbo.Settings WHERE [key] = '${CONFIG_KEY}'`);
    cfg = (r.recordset.length && parse(r.recordset[0].value)) || {};
  } catch { cfg = {}; }
  if (!cfg.branches || typeof cfg.branches !== 'object') cfg.branches = {};
  cache = { at: Date.now(), cfg };
  return cfg;
}
async function writeConfig(cfg) {
  const value = JSON.stringify(cfg);
  const r = await query(`UPDATE dbo.Settings SET [value] = @value WHERE [key] = '${CONFIG_KEY}'`, { value });
  if (!r.rowsAffected[0]) await query(`INSERT INTO dbo.Settings ([key], [value]) VALUES ('${CONFIG_KEY}', @value)`, { value });
  cache = { at: Date.now(), cfg };
}
const tokenOf = (cfg) => (cfg.token ? { token: cfg.token, source: 'db' }
  : str(process.env.HR_OFFICE_TOKEN) ? { token: str(process.env.HR_OFFICE_TOKEN), source: 'env' } : { token: '', source: '' });
const linkOf = (cfg, branchId) => {
  const id = str(branchId).toLowerCase();
  const hit = Object.keys(cfg.branches).find(k => k.toLowerCase() === id);
  const b = (hit && cfg.branches[hit]) || {};
  return { hr: str(b.hr).toLowerCase(), scan: str(b.scan || b.hr).toUpperCase() };
};

// ── เรียก office-server ──
async function office(path, { body, qs, token } = {}) {
  const url = officeUrl() + path + (qs ? '?' + new URLSearchParams(qs) : '');
  const headers = { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(token ? { 'x-api-token': token } : {}) };
  let res;
  try {
    res = await fetch(url, { method: body ? 'POST' : 'GET', headers, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch (e) {
    const timeout = e && (e.name === 'TimeoutError' || e.name === 'AbortError');
    return { ok: false, status: 0, error: timeout ? 'ระบบ HR ออฟฟิศตอบช้าเกินไป ลองใหม่อีกครั้ง'
      : `ต่อระบบ HR ออฟฟิศไม่ได้ (${officeUrl()}) — เช็กว่า service NaraiUsageAPI บนเครื่องเซิร์ฟเวอร์ทำงานอยู่` };
  }
  const json = await res.json().catch(() => null);
  if (res.status === 401 && json && json.message === 'unauthorized') {
    return { ok: false, status: 401, error: 'ระบบ HR ออฟฟิศไม่รับกุญแจ — ตั้งกุญแจ (API_TOKEN ของ office-server) ที่หลังบ้าน › สาขา › เชื่อม HR ออฟฟิศ' };
  }
  if (!json) return { ok: false, status: res.status, error: `ระบบ HR ออฟฟิศตอบไม่ถูกรูปแบบ (HTTP ${res.status})` };
  if (json.status !== 'success' && json.ok !== true) {
    return { ok: false, status: res.status, error: json.message || `ระบบ HR ออฟฟิศตอบ HTTP ${res.status}`, code: json.code, locks: json.locks };
  }
  return { ok: true, status: res.status, json };
}

// ── คำสั่งที่ส่งต่อได้ + สิทธิ์ขั้นต่ำ (staff = ทุกคนที่ล็อกอิน · admin = ผู้จัดการ/แอดมิน) ──
const OPS = {
  getEmployees: 'staff',          // หน้ารายชื่อ (รวมคนลาออก)
  getScheduleEmployees: 'staff',  // หน้าลงตาราง / ผู้นับสต๊อก (เฉพาะคนที่ทำงานอยู่)
  getHistoryData: 'staff',        // กะของสัปดาห์ / วัน
  getScheduleLocks: 'staff',      // วันที่ออฟฟิศล็อกตารางไว้
  getBranchStats: 'staff',
  getScanFixes: 'staff',          // เวลาสแกนที่แก้แทน
  getNextHrCode: 'admin',
  addEmployee: 'admin',
  resignEmployee: 'admin',
  saveTimesheet: 'admin',
  updateOTApprovalBulk: 'hq',     // อนุมัติ OT = งานของออฟฟิศ (เหมือน Narai-branch ที่ให้เฉพาะสิทธิ์ all)
  saveScanFix: 'admin',
  deleteScanFix: 'admin',
};
// ข้อมูลส่วนที่พนักงานทั่วไปไม่ควรเห็น (ค่าแรงรายคน)
const hideWage = (list) => (Array.isArray(list) ? list.map(({ dailyWage, wage, ...rest }) => rest) : list);

async function whoIs(user) {
  if (!user || !user.uid) return null;
  const r = await query(`SELECT username FROM dbo.Users WHERE CAST(id AS NVARCHAR(60)) = @id`, { id: String(user.uid) }).catch(() => ({ recordset: [] }));
  return r.recordset.length ? str(r.recordset[0].username) || String(user.uid) : String(user.uid);
}

// สาขาของคำขอ: พนักงานสาขาใช้สาขาใน token เสมอ · แอดมินสำนักงานใหญ่เลือกได้ (ต้องเป็นสาขาที่ผูกไว้)
async function isHqUser(user) {
  const own = str(user && user.branch);
  const main = await defaultBranchId();
  return !!user && user.role === 'admin' && (own === ALL || (!!main && own === main));
}
async function branchOfRequest(data, user) {
  const own = str(user && user.branch);
  const main = await defaultBranchId();
  if (await isHqUser(user)) return str(data.branchId) || main;
  return own && own !== ALL ? own : str(data.branchId) || main;
}

// POST { action: 'hrCall', op, branchId?, ...ข้อมูลของคำสั่งนั้น }
export async function hrCall(data, user) {
  const op = str(data.op);
  if (!OPS[op] && op !== 'attendance') return { success: false, error: `ไม่รู้จักคำสั่ง HR "${op}"` };
  if (!user) return { success: false, auth: 'required', error: 'ต้องล็อกอินพนักงานก่อน' };
  const isManager = user.role === 'admin';
  const need = OPS[op] || 'staff';
  if (need !== 'staff' && !isManager) return { success: false, auth: 'forbidden', error: 'เฉพาะผู้จัดการ/แอดมินเท่านั้น' };
  const isHq = isManager && await isHqUser(user);
  if (need === 'hq' && !isHq) return { success: false, auth: 'forbidden', error: 'อนุมัติ OT ได้เฉพาะแอดมินสำนักงานใหญ่' };

  const cfg = await readConfig();
  const branchId = await branchOfRequest(data, user);
  const link = linkOf(cfg, branchId);
  if (!link.hr || link.hr === 'all') {
    return { success: false, notLinked: true, branchId, error: `สาขา ${branchId || '-'} ยังไม่ได้ผูกกับ HR ออฟฟิศ — แอดมินสำนักงานใหญ่ตั้งได้ที่ หลังบ้าน › สาขา › เชื่อม HR ออฟฟิศ` };
  }
  const { token } = tokenOf(cfg);

  // เวลาสแกนหน้าจากเครื่อง ZKBio9 (GET /attendance)
  if (op === 'attendance') {
    const ymd = /^\d{4}-\d{2}-\d{2}$/;
    if (!ymd.test(str(data.start)) || !ymd.test(str(data.end))) return { success: false, error: 'ระบุช่วงวันที่ไม่ถูกต้อง' };
    if (data.start > data.end) return { success: false, error: 'วันเริ่มต้องไม่เกินวันสุดท้าย' };
    const r = await office('/attendance', { token, qs: { branch: link.scan, start: data.start, end: data.end } });
    if (!r.ok) return { success: false, error: r.error };
    return { success: true, branchId, hrBranch: link.hr, scanBranch: link.scan, data: r.json.data || [] };
  }

  const username = await whoIs(user);
  // ตัดของที่ผู้เรียกห้ามกำหนดเอง แล้วบังคับสาขาเป็นรหัส HR ของสาขานี้ทุกช่อง
  const { action, op: _op, branchId: _b, _user, _token, _ip, ...payload } = data;
  const body = { ...payload, action: op, branch: link.hr, searchBranch: link.hr };
  if (op === 'saveTimesheet') body.logs = (Array.isArray(payload.logs) ? payload.logs : []).map(l => ({ ...l, branch: link.hr }));
  if (op === 'addEmployee') { delete body.department; delete body.hrCode; }
  body._user = { username: `humlai:${username}`, name: `${username} (HumLai)`, branch: link.hr };

  const r = await office('/schedule', { token, body });
  if (!r.ok) return { success: false, error: r.error, ...(r.code === 'SCHEDULE_LOCKED' ? { locked: true, locks: r.locks || [] } : {}) };
  let out = r.json.data;
  if (!isManager && (op === 'getEmployees' || op === 'getScheduleEmployees' || op === 'getHistoryData')) out = hideWage(out);
  return { success: true, branchId, hrBranch: link.hr, scanBranch: link.scan, canEdit: isManager, canApproveOt: isHq, data: out, ...(r.json.message ? { message: r.json.message } : {}) };
}

// ── หลังบ้าน › สาขา › เชื่อม HR ออฟฟิศ (แอดมินสำนักงานใหญ่) ──
export async function getHrLink() {
  const cfg = await readConfig(true);
  const t = tokenOf(cfg);
  const health = await office('/health', { token: t.token });
  const hrList = health.ok ? await office('/schedule', { token: t.token, body: { action: 'getBranches', _user: { username: 'humlai:setup', branch: 'all' } } }) : null;
  const hrBranches = hrList && hrList.ok && Array.isArray(hrList.json.data) ? hrList.json.data.map(b => ({ code: str(b.name).toLowerCase(), name: b.fullName || b.name })) : [];
  const rows = (await query(`SELECT id, name FROM dbo.Branches ORDER BY Seq`)).recordset;
  const branches = [];
  for (const b of rows) {
    const id = str(b.id);
    const link = linkOf(cfg, id);
    let staff = null;
    if (link.hr && health.ok) {
      const e = await office('/schedule', { token: t.token, body: { action: 'getScheduleEmployees', branch: link.hr, _user: { username: 'humlai:setup', branch: link.hr } } });
      staff = e.ok && Array.isArray(e.json.data) ? e.json.data.length : null;
    }
    branches.push({ id, name: b.name || id, hr: link.hr, scan: link.hr ? link.scan : '', staff });
  }
  return {
    success: true, url: officeUrl(), reachable: health.ok, error: health.ok ? '' : health.error,
    version: health.ok ? str(health.json.code_sha) : '',
    hasHrDb: !!(health.ok && hrList && hrList.ok), hrError: hrList && !hrList.ok ? hrList.error : '',
    tokenSource: t.source, tokenTail: tail(t.token), savedBy: cfg.savedBy || '', savedAt: cfg.savedAt || null,
    hrBranches, branches
  };
}

// data: { token?, removeToken?, branches?: [{ id, hr, scan }] }
export async function saveHrLink(data, user) {
  const cfg = { ...(await readConfig(true)) };
  const newToken = str(data.token).replace(/\s+/g, '');
  if (newToken) {
    if (newToken.length > 300) return { success: false, error: 'กุญแจยาวเกินไป' };
    const h = await office('/health', { token: newToken });
    if (!h.ok) return { success: false, error: `ใช้กุญแจนี้ไม่ได้: ${h.error}` };
    cfg.token = newToken; cfg.tail = tail(newToken);
  } else if (data.removeToken === true) {
    delete cfg.token; delete cfg.tail;
  }
  if (Array.isArray(data.branches)) {
    const next = {};
    for (const b of data.branches) {
      const id = str(b && b.id);
      const hr = str(b && b.hr).toLowerCase();
      if (!id || !hr) continue;
      if (hr === 'all' || !/^[a-z0-9_-]{1,50}$/.test(hr)) return { success: false, error: `รหัสสาขา HR ของ ${id} ไม่ถูกต้อง` };
      const scan = str(b.scan).toUpperCase() || hr.toUpperCase();
      if (!/^[A-Z0-9_-]{1,50}$/.test(scan)) return { success: false, error: `รหัสเครื่องสแกนของ ${id} ไม่ถูกต้อง` };
      next[id] = { hr, scan };
    }
    cfg.branches = next;
  }
  cfg.savedAt = new Date().toISOString();
  cfg.savedBy = str(await whoIs(user));
  await writeConfig(cfg);
  return { success: true, ...(await getHrLink()) };
}

// หน้าเว็บถามว่าสาขานี้ผูก HR แล้วหรือยัง (ซ่อน/แสดงเมนู) — ไม่ต้องเรียก office-server
export async function hrLinkStatus(data, user) {
  const cfg = await readConfig();
  const branchId = await branchOfRequest(data || {}, user);
  const link = linkOf(cfg, branchId);
  return { success: true, branchId, linked: !!link.hr, hrBranch: link.hr, canEdit: !!user && user.role === 'admin', canApproveOt: await isHqUser(user), shifts: await readShifts() };
}
