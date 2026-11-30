// ── เชื่อมระบบเบิกของ (เว็บ ordernaraipizzeria) — หน้า "นับสต๊อกและขอเบิก" / "รับสินค้า" ──
//
// เซิร์ฟเวอร์ POS ล็อกอินเข้าเว็บเบิกของในนามร้าน (ORDER_SHOP_CODE เช่น UHC) ด้วยรหัสผ่านของร้าน
// แล้วใช้ API ชุดเดียวกับที่ร้านใช้ในเว็บเบิกของ: รายการสินค้า / ส่งใบเบิก / ใบเบิกย้อนหลัง
// รายการสินค้า รหัส หน่วย หน่วยเบิก จึงตรงกับที่คลังกลางใช้ทุกอย่าง
//
// ตั้งใน .env ของเครื่อง POS:
//   ORDER_API_URL=https://<โดเมนเว็บเบิกของ>     (ที่อยู่เว็บ ordernaraipizzeria)
//   ORDER_SHOP_CODE=UHC                          (รหัสร้านในระบบเบิกของ)
//   ORDER_SHOP_PASSWORD=...                       (รหัสผ่านร้านที่ตั้งในหน้าจัดการร้านของเว็บเบิกของ)
//   ORDER_POS_BRANCH=HL01                         (ไม่ใส่ = ทุกสาขาของ POS ใช้ร้านนี้ · ใส่ = เฉพาะสาขานี้)
import { query, insertRows, withTransaction } from './db.js';
import { toThaiClock } from './time.js';
import { branchForWrite } from './branch.js';

const str = (v) => (v === null || v === undefined ? '' : String(v).trim());
const num = (v) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
const base = () => str(process.env.ORDER_API_URL).replace(/^['"]|['"]$/g, '').trim().replace(/\/api\/?$/i, '').replace(/\/+$/, '');
const shopCode = () => str(process.env.ORDER_SHOP_CODE || 'UHC').toUpperCase();
const KEY_PREFIX = 'ORD:';   // StockCounts.IngId ของสินค้าจากระบบเบิกของ (ไม่ชนกับรหัสวัตถุดิบของ POS)

// สาขานี้เชื่อมระบบเบิกของไหม — คืนเหตุผลถ้าไม่เชื่อม ('' = เชื่อมแล้ว)
async function notLinked(data) {
  if (!base() || !process.env.ORDER_SHOP_PASSWORD) return 'ยังไม่ได้ตั้งค่าเชื่อมระบบเบิกของ (ORDER_API_URL / ORDER_SHOP_PASSWORD ในไฟล์ .env ของเครื่อง POS)';
  const only = str(process.env.ORDER_POS_BRANCH).toLowerCase();
  if (only && str(await branchForWrite(data)).toLowerCase() !== only) return `สาขานี้ไม่ได้เชื่อมระบบเบิกของ (เชื่อมเฉพาะสาขา ${process.env.ORDER_POS_BRANCH})`;
  return '';
}

// fetch ของ Node บอกแค่ "fetch failed" — เหตุผลจริงอยู่ใน e.cause (หาโดเมนไม่เจอ / ปลายทางปิด / SSL)
const CAUSE_HINTS = {
  ENOTFOUND: 'หาโดเมนไม่เจอ — ที่อยู่สะกดผิด',
  EAI_AGAIN: 'หาโดเมนไม่เจอชั่วคราว (DNS / อินเทอร์เน็ต)',
  ECONNREFUSED: 'ปลายทางไม่รับการเชื่อมต่อ — พอร์ต/ที่อยู่ผิด',
  ECONNRESET: 'ปลายทางตัดการเชื่อมต่อ',
  ETIMEDOUT: 'ต่อไม่ติดภายในเวลา — ไฟร์วอลล์/อินเทอร์เน็ต',
  UND_ERR_CONNECT_TIMEOUT: 'ต่อไม่ติดภายในเวลา — ไฟร์วอลล์/อินเทอร์เน็ต',
  CERT_HAS_EXPIRED: 'ใบรับรอง SSL หมดอายุ',
  UNABLE_TO_VERIFY_LEAF_SIGNATURE: 'ตรวจใบรับรอง SSL ไม่ผ่าน',
  SELF_SIGNED_CERT_IN_CHAIN: 'ตรวจใบรับรอง SSL ไม่ผ่าน (มีโปรแกรมดักเน็ต/แอนตี้ไวรัส?)',
  EPROTO: 'คุย SSL ไม่ได้ — ที่อยู่อาจต้องเป็น http ไม่ใช่ https',
};
function describeFetchError(e) {
  if (!/^https?:\/\/[^\s/<>"']+/i.test(base())) return `ที่อยู่ไม่ถูกต้อง: "${base()}" ต้องขึ้นต้นด้วย https://`;
  let cause = e && e.cause;
  if (cause && cause.errors && cause.errors.length) cause = cause.errors[0];
  const code = (cause && cause.code) || (e && e.code) || '';
  let host = '';
  try { host = new URL(base()).host; } catch { host = base(); }
  return [code ? `${code}${CAUSE_HINTS[code] ? ' ' + CAUSE_HINTS[code] : ''}` : ((cause && cause.message) || (e && e.message) || 'ไม่ทราบสาเหตุ'), host].filter(Boolean).join(' · ');
}

class OrderError extends Error {
  constructor(message, status, body) { super(message); this.status = status; this.body = body; }
}

async function http(path, { method = 'GET', body, token, timeoutMs = 30000 } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  let r;
  try {
    r = await fetch(base() + path, { method, headers, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(timeoutMs) });
  } catch (e) {
    if (e && e.name === 'TimeoutError') throw new OrderError('ระบบเบิกของตอบช้าเกินไป ลองใหม่อีกครั้ง', 504);
    throw new OrderError(`ติดต่อระบบเบิกของไม่ได้ (${describeFetchError(e)}) — ตรวจ ORDER_API_URL ในไฟล์ .env`, 504);
  }
  const data = await r.json().catch(() => null);
  if (!data) throw new OrderError(`ระบบเบิกของตอบกลับผิดรูปแบบ (HTTP ${r.status})`, r.status);
  if (data.status === 'error') throw new OrderError(data.message || 'ระบบเบิกของแจ้งข้อผิดพลาด', r.status, data);
  return data;
}

// token ของร้าน (อายุ 12 ชม.) — เก็บไว้ในหน่วยความจำ หมดอายุ/ถูกปฏิเสธแล้วล็อกอินใหม่เอง
let session = { token: '', at: 0 };
async function login() {
  const res = await http('/api/auth', { method: 'POST', body: { mode: 'shop', shop: shopCode(), password: process.env.ORDER_SHOP_PASSWORD } });
  session = { token: res.token, at: Date.now() };
  return res.token;
}
async function call(path, opts = {}) {
  const fresh = session.token && Date.now() - session.at < 10 * 3600e3;
  const token = fresh ? session.token : await login();
  try {
    return await http(path, { ...opts, token });
  } catch (e) {
    if (e.status !== 401) throw e;
    return http(path, { ...opts, token: await login() });   // token เก่าใช้ไม่ได้ (เปลี่ยนรหัส/รีสตาร์ต) ลองใหม่ครั้งเดียว
  }
}

const fail = (error, extra = {}) => ({ success: false, error, ...extra });

// ── อ่านรายการสินค้า + ยอดนับครั้งก่อน ──
export async function getOrderSheet(params = {}) {
  const reason = await notLinked(params);
  if (reason) return { success: true, linked: false, reason };
  const b = str(await branchForWrite(params));
  try {
    const res = await call('/api/items');
    const last = await query(
      `SELECT c.IngId, c.CountQty, c.TsLocal, c.Staff FROM dbo.StockCounts c
        WHERE c.IngId LIKE 'ORD:%' AND ${b ? 'c.BranchId = @b' : '1 = 1'}
          AND c.RowId = (SELECT MAX(x.RowId) FROM dbo.StockCounts x WHERE x.IngId = c.IngId AND ${b ? 'x.BranchId = @b' : '1 = 1'})`, { b });
    const lastBy = new Map(last.recordset.map(r => [r.IngId.slice(KEY_PREFIX.length), {
      qty: num(r.CountQty), at: r.TsLocal instanceof Date ? r.TsLocal.toISOString().slice(0, 16).replace('T', ' ') : '', staff: r.Staff || ''
    }]));
    // ค่าเติมเต็มของสาขานี้ (ยังไม่ได้รัน sql:init = ไม่มีตาราง → ไม่มีค่า)
    const pars = await query(`SELECT ItemCode, ParQty FROM dbo.OrderPar WHERE BranchId = @b`, { b: b || '' })
      .then(r => new Map(r.recordset.map(x => [x.ItemCode, num(x.ParQty)]))).catch(() => new Map());
    const items = (res.items || []).map(it => ({
      code: str(it.code), name: str(it.name), unit: str(it.unit), requestUnit: num(it.requestUnit), price: num(it.price),
      category: str(it.storeCat), lastCount: lastBy.get(str(it.code)) || null, par: pars.get(str(it.code)) || 0
    }));
    return { success: true, linked: true, shopCode: shopCode(), itemsBranch: res.itemsBranch || null, items };
  } catch (e) {
    return fail(e.message, { linked: true, shopCode: shopCode() });
  }
}

// ปัดจำนวนขอเบิกขึ้นตามหน่วยเบิก (เบิกทีละ N) — แบบเดียวกับเว็บเบิกของ
export const roundUp = (qty, step) => (step > 0 ? Math.ceil(Math.round(qty / step * 1e6) / 1e6) * step : qty);

// ── บันทึกยอดนับ (เก็บใน POS) แล้วส่งใบเบิกเข้าระบบเบิกของ ──
export async function saveOrderCount(data) {
  const reason = await notLinked(data);
  if (reason) return fail(reason);
  const staff = str(data.staff).slice(0, 120);
  if (!staff) return fail('กรุณาเลือกพนักงานที่นับสต๊อก');
  const list = (Array.isArray(data.items) ? data.items : []).filter(i => i && str(i.code));
  const counts = list.filter(i => i.count !== '' && i.count !== null && i.count !== undefined && num(i.count) >= 0);
  const requests = list.filter(i => num(i.request) > 0);
  if (!counts.length && !requests.length) return fail('ยังไม่ได้กรอกยอดนับหรือจำนวนขอเบิก');
  if (requests.length && !/^\d{4}-\d{2}-\d{2}$/.test(str(data.deldate))) return fail('กรุณาเลือกวันที่รับสินค้า');

  // ตรวจกับรายการล่าสุดของระบบเบิกของ (รหัสที่ถูกเอาออกไปแล้วส่งไม่ได้)
  let registry;
  try { registry = new Map(((await call('/api/items')).items || []).map(it => [str(it.code), it])); }
  catch (e) { return fail(e.message); }

  const b = str(await branchForWrite(data));
  const now = toThaiClock(new Date());
  const countRows = counts.filter(i => registry.has(str(i.code))).map(i => {
    const it = registry.get(str(i.code));
    return [b || null, now, KEY_PREFIX + str(i.code), str(it.name), null, Math.round(num(i.count) * 1000) / 1000, staff, null];
  });
  await insertRows('StockCounts', ['BranchId', 'TsLocal', 'IngId', 'IngName', 'SystemQty', 'CountQty', 'Staff', 'ReqId'], countRows);

  if (!requests.length) return { success: true, counted: countRows.length, sent: false };
  const lines = requests.map(i => {
    const it = registry.get(str(i.code));
    return { code: str(i.code), qty: it ? roundUp(num(i.request), num(it.requestUnit)) : num(i.request) };
  });
  try {
    const res = await call('/api/orders', { method: 'POST', body: { deldate: str(data.deldate), items: lines }, timeoutMs: 90000 });
    return { success: true, counted: countRows.length, sent: true, status: res.status, message: res.message, results: res.results || [] };
  } catch (e) {
    // ยอดนับบันทึกแล้ว — แจ้งให้กดส่งใบเบิกซ้ำ
    return { success: false, counted: countRows.length, sent: false, error: `บันทึกยอดนับแล้ว ${countRows.length} รายการ แต่ส่งใบเบิกไม่สำเร็จ: ${e.message}`, results: (e.body && e.body.results) || [] };
  }
}

// ── ใบเบิกย้อนหลัง / รายการในใบ ──
export async function getOrderHistory(params = {}) {
  const reason = await notLinked(params);
  if (reason) return { success: true, linked: false, reason };
  try {
    if (params.no) {
      const res = await call(`/api/orders?no=${encodeURIComponent(String(params.no).replace(/\D/g, ''))}`);
      return { success: true, linked: true, no: res.no, items: res.items || [] };
    }
    const res = await call('/api/orders');
    return { success: true, linked: true, shopCode: shopCode(), orders: res.orders || [] };
  } catch (e) {
    return fail(e.message, { linked: true });
  }
}

// ── ค่าเติมเต็มต่อสาขา: pars = [{ code, par }] · par ว่าง/0 = ลบค่า ──
export async function saveOrderPar(data) {
  const b = str(await branchForWrite(data));
  const list = (Array.isArray(data.pars) ? data.pars : []).filter(p => p && str(p.code));
  if (!list.length) return fail('ไม่มีค่าที่จะบันทึก');
  if (list.length > 2000) return fail('รายการเกิน 2,000 รายการ');
  const by = str(data.staff).slice(0, 120) || null;
  let saved = 0; let removed = 0;
  await withTransaction(async (run) => {
    for (const p of list) {
      const code = str(p.code).slice(0, 60);
      const par = Math.round(num(p.par) * 1000) / 1000;
      if (!(par > 0)) {
        const r = await run(`DELETE FROM dbo.OrderPar WHERE BranchId = @b AND ItemCode = @code`, { b, code });
        removed += r.rowsAffected[0] || 0;
        continue;
      }
      const r = await run(`UPDATE dbo.OrderPar SET ParQty = @par, UpdatedBy = @by, UpdatedAt = SYSUTCDATETIME() WHERE BranchId = @b AND ItemCode = @code`, { b, code, par, by });
      if (!r.rowsAffected[0]) await run(`INSERT INTO dbo.OrderPar (BranchId, ItemCode, ParQty, UpdatedBy) VALUES (@b, @code, @par, @by)`, { b, code, par, by });
      saved++;
    }
  }, { isolation: 'READ_COMMITTED' });
  return { success: true, saved, removed };
}
