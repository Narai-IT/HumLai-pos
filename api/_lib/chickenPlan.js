// ── แพลนเตรียมข้าวมันไก่จากยอดขาย (หน้าบันทึกการเตรียม › แพลนข้าวมันไก่จากยอดขาย / คิดรอบสุดท้าย) ──
// ตัวคิดเลขอยู่ที่ src/utils/chickenPlan.js (สูตรชุดเดียวกับ Office › QC/RD › แพลนเตรียมข้าวมันไก่) หน้าเว็บคำนวณเองทันทีที่ปรับค่า
// ไฟล์นี้แค่รวบรวมข้อมูล — นิยามยอดขายเหมือน lib/humlaiSql.mjs ของออฟฟิศ ตัวเลขสองระบบจะได้ตรงกัน:
//   บิล = PaymentSummary ที่ไม่อยู่ใน BillVoids (นับวันตามเวลาชำระ) · รายการ = Orders ที่ไม่ใช่ cancelled
//   บรรทัด "↳ …" นับเฉพาะส่วนที่เป็นชื่อเมนูจริง (ของในชุด) · ยอดเงินของวัน = grandTotal ของบิล · บิลก่อนวันเปิดสาขาไม่นับ
// ค่าสูตรที่แก้ใน Office + วันที่ตัดออก: InventoryNarai.dbo.chicken_plan_setting (บัญชี QCRD_DB_USER ต้องมีสิทธิ์ SELECT ตารางนี้)
import { query } from './db.js';
import { qcrdConfigured, qcrdPool } from './qcrd.js';
import { getBranchAliases } from './branch.js';
import { getPrepItems } from './prep.js';
import { settingsFrom, summarizeDays, addDays, menuKeyOf } from '../../src/utils/chickenPlan.js';
import { rawOfLogs } from '../../src/utils/chickenPrep.js';

const str = (v) => (v === null || v === undefined ? '' : String(v).trim());
const num = (v) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
const HISTORY_DAYS = 28;   // เท่าค่าเริ่มต้นของหน้าออฟฟิศ (4 สัปดาห์ จบที่เมื่อวาน)

// ช่องสาขาของหน้าเตรียมพิมพ์เองได้ — รับทั้งรหัสและชื่อสาขา
async function findBranch(text) {
  const rows = (await query(`SELECT id, name FROM dbo.Branches`)).recordset.map(r => ({ id: str(r.id), name: str(r.name) }));
  const k = str(text).toLowerCase();
  return rows.find(b => b.id.toLowerCase() === k) || rows.find(b => b.name.toLowerCase() === k) || null;
}

// ค่าสูตรที่แก้ไว้ + วันที่ตัดออก + วันเปิดสาขา · อ่านไม่ได้ = ใช้ค่าตั้งต้น แล้วบอกหน้าเว็บให้เตือน
async function readOffice(branchId) {
  const out = { settings: {}, excluded: [], openedAt: '', error: '' };
  if (!qcrdConfigured()) return { ...out, error: 'ยังไม่ได้ตั้งค่าเชื่อม Office (QCRD_DB_USER ใน .env)' };
  let pool;
  try { pool = await qcrdPool(); } catch (e) { return { ...out, error: `ต่อฐานข้อมูล Office ไม่ได้ (${e.code || e.message})` }; }
  let outlet = '';
  try {
    const rows = (await pool.request().query('SELECT * FROM dbo.hr_branch')).recordset;
    const b = rows.find(r => str(r.pos_db_key).toLowerCase() === `humlai:${branchId}`.toLowerCase());
    if (b) {
      outlet = str(b.outlet_id);
      out.openedAt = b.opened_at instanceof Date ? b.opened_at.toISOString().slice(0, 10) : str(b.opened_at).slice(0, 10);
    }
  } catch (e) { out.error = `อ่านทะเบียนสาขาของ Office ไม่ได้ (${str(e.message).slice(0, 200)})`; }
  try {
    const rows = (await pool.request().input('ex', `excluded:${outlet}`)
      .query(`SELECT scope, item, value FROM dbo.chicken_plan_setting WHERE scope IN (N'settings', @ex)`)).recordset;
    for (const r of rows) {
      if (str(r.scope) === 'settings') out.settings[str(r.item)] = Number(r.value);
      else out.excluded.push(str(r.item));
    }
  } catch (e) {
    // 208 = ยังไม่มีตาราง (ไม่เคยมีใครแก้สูตรใน Office) → ค่าตั้งต้นถูกต้องแล้ว
    if (e.number !== 208) {
      out.error = /permission|denied/i.test(str(e.message)) ? 'บัญชี QCRD_DB_USER ยังไม่มีสิทธิ์อ่านตาราง chicken_plan_setting' : `อ่านค่าสูตรจาก Office ไม่ได้ (${str(e.message).slice(0, 200)})`;
    }
  }
  return out;
}

const inList = (list, prefix, p) => list.map((v, i) => { p[prefix + i] = v; return `@${prefix}${i}`; }).join(', ');
const isSub = (v) => str(v).startsWith('↳');

// ของในชุดจากบรรทัด "↳ เป๊บซี่, เฉาก๊วย ×2" — กติกาเดียวกับ setItemsOf ของออฟฟิศ (นับเฉพาะที่ตรงชื่อเมนูจริง)
export function setItemsOf(detail, menuNames) {
  const text = str(detail).replace(/^↳\s*/, '');
  const out = [];
  for (const raw of menuNames.has(text) ? [text] : text.split(',')) {
    const t = raw.trim();
    if (!t || t.includes('📝')) continue;
    let name = t; let qty = 1;
    const m = t.match(/(.*?)\s*[([]\s*x?\s*(\d+)\s*[)\]]$/i) || t.match(/(.*?)\s*[xX*×]\s*(\d+)$/);
    if (m && menuNames.has(m[1].trim())) { name = m[1].trim(); qty = parseInt(m[2], 10) || 1; }
    if (menuNames.has(name)) out.push({ name, qty });
  }
  return out;
}

async function readSales(ids, from, to) {
  const p = { start: `${from} 00:00:00`, end: `${to} 23:59:59` };
  const rows = (await query(`
    WITH bills AS (
      SELECT p.orderNumber, p.tableNo, p.grandTotal, CONVERT(varchar(19), TRY_CONVERT(datetime2(0), LEFT(p.[timestamp], 19), 126), 120) AS paidAt
      FROM dbo.PaymentSummary p
      WHERE p.BranchId IN (${inList(ids, 'b', p)})
        AND TRY_CONVERT(datetime2(0), LEFT(p.[timestamp], 19), 126) BETWEEN @start AND @end
        AND NOT EXISTS (SELECT 1 FROM dbo.BillVoids v WHERE v.OrderNumber = p.orderNumber)
    )
    SELECT b.orderNumber, b.tableNo, b.grandTotal, b.paidAt, o.ItemDetail, o.Price, o.Quantity, CONVERT(varchar(19), o.TsLocal, 120) AS postAt
    FROM bills b JOIN dbo.Orders o ON o.OrderNumber = b.orderNumber
    WHERE ISNULL(o.[Status], '') <> 'cancelled'
    ORDER BY b.paidAt, b.orderNumber, o.RowId`, p)).recordset;
  return rows;
}

// โต๊ะที่ยังไม่ปิดบิล (เฉพาะวันนี้) — ของออกจากครัวไปแล้วแต่ยังไม่มีบิล
async function readOpenTables(ids, day) {
  const p = { day: `${day}%` };
  try {
    return (await query(`SELECT TableNumber, ItemName, ItemPrice, Quantity, [Options], LEFT([Timestamp], 19) AS at FROM dbo.TableOrders
      WHERE BranchId IN (${inList(ids, 'b', p)}) AND ISNULL([Status], '') NOT IN ('paid', 'cancelled') AND [Timestamp] LIKE @day`, p)).recordset;
  } catch { return []; }
}

const saleRows = (rows, menuNames, openedAt) => {
  const out = []; const bills = new Map(); let order = null; let mainQty = 1;
  for (const r of rows) {
    if (openedAt && str(r.paidAt).slice(0, 10) < openedAt) continue;
    if (r.orderNumber !== order) { order = r.orderNumber; mainQty = 1; }
    const base = { tableID: str(r.tableNo), postTime: str(r.postAt) || str(r.paidAt) };
    if (isSub(r.ItemDetail)) {
      for (const it of setItemsOf(r.ItemDetail, menuNames)) out.push({ ...base, nameThai: it.name, quantity: mainQty * it.qty });
      continue;
    }
    mainQty = num(r.Quantity) || 1;
    out.push({ ...base, nameThai: str(r.ItemDetail), quantity: mainQty, grossPrice: num(r.Price) });
    const b = bills.get(order) || { base, total: num(r.grandTotal), lines: 0 };
    b.lines += num(r.Price); bills.set(order, b);
  }
  // ส่วนลด/ค่าธรรมเนียม = ส่วนต่างจากยอดบิล → ยอดเงินของวันเท่ากับที่จ่ายจริง
  for (const b of bills.values()) out.push({ ...b.base, nameThai: '', quantity: 0, grossPrice: b.total - b.lines });
  return out;
};

// day = ขอเฉพาะวันนั้นวันเดียว (การ์ดในหน้าบันทึกการเตรียม: ยอดขายของวัน + ใช้ไปตามสูตร) · ไม่ใส่ = ย้อนหลัง 28 วันสำหรับคิดแพลน
export async function getChickenPlan(params = {}) {
  const branch = await findBranch(params.branch);
  if (!branch) return { success: false, error: `ไม่พบสาขา "${str(params.branch)}" ในรายการสาขา แก้ช่องสาขาให้ตรงรหัสสาขา (เช่น UHC)` };
  const now = new Date(Date.now() + 7 * 3600e3).toISOString();
  const today = now.slice(0, 10); const from = addDays(today, -HISTORY_DAYS); const yesterday = addDays(today, -1);
  const one = str(params.day);
  if (one && (!/^\d{4}-\d{2}-\d{2}$/.test(one) || Number.isNaN(Date.parse(one)) || addDays(one, 0) !== one || one > today)) return { success: false, error: 'วันที่ไม่ถูกต้อง' };

  const aliases = await getBranchAliases();
  const ids = [branch.id, ...Object.entries(aliases).filter(([, to]) => to.toLowerCase() === branch.id.toLowerCase()).map(([k]) => k)];
  const names = [...new Set([...ids, branch.name].filter(Boolean))];
  const logP = { from: new Date(`${one && one <= from ? addDays(one, -1) : from}T00:00:00Z`), to: new Date(`${today}T23:59:59.999Z`) };
  const [office, sales, open, menu, logs, prep] = await Promise.all([
    readOffice(branch.id),
    readSales(ids, one || from, one || today),
    one && one !== today ? [] : readOpenTables(ids, today),
    query(`SELECT name FROM dbo.Menu`).then(r => new Set(r.recordset.map(x => str(x.name)).filter(Boolean))),
    query(`SELECT itemName, qty, unit, itemType, kind, CONVERT(varchar(19), TsLocal, 120) AS at FROM dbo.Waste
      WHERE kind IN ('prep', 'waste', 'transfer', 'leftover') AND LTRIM(RTRIM(branch)) IN (${inList(names, 'n', logP)}) AND TsLocal BETWEEN @from AND @to`, logP).then(r => r.recordset),
    getPrepItems({ all: 1 })
  ]);
  const settings = settingsFrom(office.settings);
  const items = prep.items || [];

  const rows = saleRows(sales, menu, office.openedAt);
  for (const t of open) {
    const base = { tableID: str(t.TableNumber), postTime: str(t.at).replace('T', ' ') }; const q = num(t.Quantity) || 1;
    rows.push({ ...base, nameThai: str(t.ItemName), quantity: q, grossPrice: num(t.ItemPrice) * q });
    for (const it of setItemsOf(str(t.Options).split('|')[0], menu)) rows.push({ ...base, nameThai: it.name, quantity: q * it.qty });
  }
  const preps = logs.filter(l => l.kind === 'prep' && (!office.openedAt || l.at.slice(0, 10) >= office.openedAt));
  const days = summarizeDays(rows, preps.map(l => ({ tableID: 'เตรียม', postTime: l.at, quantity: num(l.qty), nameThai: str(l.unit) ? `${str(l.itemName)} (${str(l.unit)})` : str(l.itemName) })), settings);
  const todayDay = days[today] || null;
  delete days[today];   // วันนี้ยังขายไม่จบ เอามาเฉลี่ยไม่ได้

  // ยอดเงินรายวันแยกเมนู (ตารางยอดขายในหน้าแพลน) — other = เมนูที่ไม่มีในสูตร · adjust = ส่วนลด/ค่าธรรมเนียมของบิล
  const baht = {};
  for (const r of rows) {
    if (!r.grossPrice || /เตรียม|ทิ้ง/.test(r.tableID)) continue;
    const day = baht[r.postTime.slice(0, 10)] = baht[r.postTime.slice(0, 10)] || {};
    const k = r.nameThai ? menuKeyOf(r.nameThai) || 'other' : 'adjust';
    day[k] = (day[k] || 0) + r.grossPrice;
  }

  const uses = {};
  for (const l of preps) { const k = `${str(l.itemName)}|${str(l.unit)}`; uses[k] = (uses[k] || 0) + 1; }
  const on = (l, d) => l.at.slice(0, 10) === d;
  const clean = (l) => ({ itemName: str(l.itemName), qty: num(l.qty), unit: str(l.unit), itemType: str(l.itemType) || 'menu' });
  // ของเหลือที่ลงไว้ (หน้าทิ้ง › เหลือ): ลงหลายครั้งในวันเดียว = ใช้ครั้งล่าสุดของแต่ละรายการ
  const leftover = (d) => {
    const last = {};
    const list = logs.filter(l => l.kind === 'leftover' && on(l, d));
    for (const l of list) if (!last[l.itemName] || l.at > last[l.itemName]) last[l.itemName] = l.at;
    return rawOfLogs(list.filter(l => l.at === last[l.itemName]).map(clean), items, settings);
  };
  const wasteOf = (d) => rawOfLogs(logs.filter(l => (l.kind === 'waste' || l.kind === 'transfer') && on(l, d)).map(clean), items, settings, menuKeyOf);
  const info = { success: true, branch: branch.id, branchName: branch.name, now: now.slice(0, 16), uses, openTables: new Set(open.map(t => str(t.TableNumber))).size,
    office: { settings: office.settings, excluded: office.excluded, error: office.error } };
  if (one) return { ...info, day: one, sale: one === today ? todayDay : days[one] || null, baht: baht[one] || {}, waste: wasteOf(one), carry: leftover(addDays(one, -1)) };
  return {
    ...info, days, today: todayDay, baht,
    waste: wasteOf(today),
    leftover: { [yesterday]: leftover(yesterday), [today]: leftover(today) }
  };
}
