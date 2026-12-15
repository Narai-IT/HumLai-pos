// ── หน้าขาย › เพิ่มเติม › รับของ (ไม่มี PO) ──
// รับวัตถุดิบเข้าสต๊อกโดยไม่ต้องมีใบเบิก/ใบสั่งซื้อ — เลือกวันเวลาที่ของเข้า · เลือกรายการจากวัตถุดิบ · กรอกจำนวน + ราคาต่อหน่วย
// เก็บในตาราง StockIn (Source = 'nopo') ชุดเดียวกับการรับของแบบอื่น:
//   คลังวัตถุดิบ POS → จำนวนเป็นหน่วยนับ (หน่วยซื้อ) แปลงเป็นหน่วยใช้ก่อนเก็บ · ของเข้าสต๊อกสาขา · อัปเดตต้นทุนล่าสุดของวัตถุดิบ
//   เชื่อมระบบเบิกของ → สินค้าของระบบเบิกของ (รหัสสินค้า) · เก็บเป็นประวัติการรับของ (ยอดคงเหลือมาจากการนับเหมือนเดิม)
import { query, withTransaction, insertRows } from './db.js';
import { isKnownBranch } from './branch.js';
import { getOrderSheet } from './orderLink.js';

const str = (v) => String(v ?? '').trim();
const num = (v) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
const round = (n, d = 2) => Math.round(num(n) * 10 ** d) / 10 ** d;
const fail = (error) => ({ success: false, error });
const YMD = /^\d{4}-\d{2}-\d{2}$/;
const HM = /^\d{2}:\d{2}$/;
const BACKDATE_DAYS = 7;
const MAX_LINES = 80;
const NOTE_TAG = 'รับของไม่มี PO';
const COLS = ['ts', 'ingId', 'ingName', 'usageQty', 'usageUnit', 'costPerUsageUnit', 'total', 'staff', 'note', 'purchaseQty', 'purchaseUnit', 'pricePerPurchase', 'BranchId'];

// เวลาไทยตอนนี้ แบบ "นาฬิกาไทยเก็บเป็น UTC" (รูปแบบเดียวกับคอลัมน์ ts ของ StockIn/StockOut)
const thaiNow = () => new Date(Date.now() + 7 * 3600e3);
const ymd = (d) => d.toISOString().slice(0, 10);
const addDays = (s, n) => { const d = new Date(`${s}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return ymd(d); };

async function stockBranchId(branch) {
  if (!(await isKnownBranch(branch))) return null;
  const all = (await query(`SELECT id FROM dbo.Branches`)).recordset.map(r => String(r.id).trim());
  return all.find(id => id.toLowerCase() === branch.toLowerCase()) || null;
}
const hasSourceCol = async () => !!(await query(`SELECT COL_LENGTH('dbo.StockIn', 'Source') AS s`).catch(() => ({ recordset: [{}] }))).recordset[0].s;

export async function saveReceiveNoPo(data) {
  const staff = str(data.staff).slice(0, 120) || 'ไม่ระบุ';
  // พนักงานที่ผูกสาขา: auth.js ใส่ branchId ของ token มาให้ (กันลงสาขาอื่น)
  const branch = str(data.branchId || data.branch).slice(0, 120);
  if (!branch) return fail('กรุณากรอกสาขา');
  const date = str(data.date); const time = str(data.time);
  if (!YMD.test(date) || !HM.test(time)) return fail('กรุณาเลือกวันที่และเวลาที่รับของ');
  const today = ymd(thaiNow());
  if (date > today || date < addDays(today, -BACKDATE_DAYS)) return fail(`เลือกวันที่ได้ตั้งแต่ ${BACKDATE_DAYS} วันก่อนถึงวันนี้`);
  const ts = new Date(`${date}T${time}:00Z`);
  if (ts.getTime() > thaiNow().getTime() + 10 * 60e3) return fail('เวลาที่เลือกยังไม่ถึง');

  const list = (Array.isArray(data.items) ? data.items : [])
    .map(i => ({ id: str(i && i.id), name: str(i && i.name), qty: num(i && i.qty), price: i && i.price !== '' && i.price != null ? num(i.price) : null }))
    .filter(i => i.id && i.qty > 0);
  if (!list.length) return fail('กรุณาเลือกรายการและกรอกจำนวนอย่างน้อย 1 รายการ');
  if (list.length > MAX_LINES) return fail(`บันทึกได้ครั้งละไม่เกิน ${MAX_LINES} รายการ`);
  if (list.some(i => i.price != null && i.price < 0)) return fail('ราคาต่อหน่วยต้องไม่ติดลบ');

  const supplier = str(data.supplier).slice(0, 120);
  const extra = str(data.note).slice(0, 300);
  const note = [NOTE_TAG, supplier && `ผู้ขาย ${supplier}`, extra].filter(Boolean).join(' · ');

  // เชื่อมระบบเบิกของ = รายการสินค้าของระบบเบิกของ · ไม่เชื่อม = คลังวัตถุดิบของ POS
  const sheet = await getOrderSheet({ branch }).catch((e) => ({ success: false, linked: true, error: e.message }));
  const fromOrder = !!(sheet && sheet.linked);
  if (fromOrder && sheet.success === false) return fail(`โหลดรายการจากระบบเบิกของไม่ได้: ${sheet.error || ''}`);
  const bid = await stockBranchId(branch);
  if (!fromOrder && !bid) return fail(`สาขา "${branch}" ไม่มีในรายการสาขา — รับของเข้าสต๊อกไม่ได้ แก้ช่องสาขาให้ตรงรหัสสาขา (เช่น UHC)`);

  const rows = []; const costUpdates = [];
  let total = 0;
  if (fromOrder) {
    const items = new Map((sheet.items || []).map(it => [str(it.code), it]));
    for (const i of list) {
      const it = items.get(i.id);
      if (!it) return fail(`ไม่พบ "${i.name || i.id}" ในรายการของระบบเบิกของ`);
      const price = i.price != null ? i.price : num(it.price);
      const sum = round(i.qty * price);
      total += sum;
      rows.push([ts, i.id, str(it.name).slice(0, 300), round(i.qty, 4), str(it.unit), round(price, 4), sum, staff, note, round(i.qty, 4), str(it.unit), round(price, 4), bid || branch]);
    }
  } else {
    const p = {}; const ids = [...new Set(list.map(i => i.id))].map((id, k) => { p[`i${k}`] = id; return `@i${k}`; });
    const ings = new Map((await query(`SELECT id, name, unit, costPerUnit, purchaseUnit, unitsPerPurchase FROM dbo.Ingredients WHERE id IN (${ids.join(',')})`, p))
      .recordset.map(r => [String(r.id), r]));
    for (const i of list) {
      const ing = ings.get(i.id);
      if (!ing) return fail(`ไม่พบวัตถุดิบ "${i.name || i.id}" ในสต๊อก`);
      // จำนวน/ราคาที่กรอก = ต่อหน่วยนับ (หน่วยซื้อ เช่น กก.) → เก็บสต๊อกเป็นหน่วยใช้ (เช่น กรัม) แบบเดียวกับรับของตามใบเบิก
      const factor = num(ing.unitsPerPurchase) > 0 ? num(ing.unitsPerPurchase) : 1;
      const price = i.price != null ? i.price : num(ing.costPerUnit) * factor;
      const usage = round(i.qty * factor, 4);
      const usageCost = price / factor;
      const sum = round(i.qty * price);
      total += sum;
      rows.push([ts, String(ing.id), str(ing.name).slice(0, 300), usage, str(ing.unit), round(usageCost, 4), sum, staff, note, round(i.qty, 4), str(ing.purchaseUnit) || str(ing.unit), round(price, 4), bid]);
      if (i.price != null) costUpdates.push({ id: String(ing.id), cost: round(usageCost, 4) });
    }
  }

  const src = await hasSourceCol();
  await withTransaction(async (run) => {
    await insertRows('StockIn', src ? [...COLS, 'Source'] : COLS, src ? rows.map(r => [...r, 'nopo']) : rows, run);
    for (const u of costUpdates) await run('UPDATE dbo.Ingredients SET costPerUnit = @cost WHERE id = @id', u);
  }, { isolation: 'READ_COMMITTED' });
  return { success: true, saved: rows.length, total: round(total), source: fromOrder ? 'order' : 'pos' };
}

// ประวัติการรับของแบบไม่มี PO ของสาขา ในช่วงวันที่ (ค่าเริ่มต้น = วันนี้)
export async function getReceiveNoPo(params = {}) {
  const branch = str(params.branchId || params.branch);
  const from = YMD.test(str(params.from)) ? str(params.from) : ymd(thaiNow());
  const to = YMD.test(str(params.to)) ? str(params.to) : from;
  const bid = branch ? (await stockBranchId(branch)) || branch : '';
  const src = await hasSourceCol();
  const res = await query(
    `SELECT TOP (500) RowId, ts, ingId, ingName, purchaseQty, purchaseUnit, pricePerPurchase, total, staff, note, BranchId
       FROM dbo.StockIn
      WHERE ts >= @from AND ts < @to ${bid ? 'AND BranchId = @bid' : ''}
        AND ${src ? `(Source = 'nopo' OR note LIKE @tag)` : 'note LIKE @tag'}
      ORDER BY ts DESC, RowId DESC`,
    { from: new Date(`${from}T00:00:00Z`), to: new Date(`${addDays(to, 1)}T00:00:00Z`), bid, tag: `${NOTE_TAG}%` });
  return {
    success: true, from, to,
    records: res.recordset.map(r => ({
      id: r.RowId, at: r.ts instanceof Date ? r.ts.toISOString().slice(0, 16).replace('T', ' ') : '', ingId: r.ingId || '', name: r.ingName || '',
      qty: num(r.purchaseQty), unit: r.purchaseUnit || '', price: num(r.pricePerPurchase), total: num(r.total), staff: r.staff || '',
      note: String(r.note || '').replace(new RegExp(`^${NOTE_TAG}( · )?`), ''), branch: r.BranchId || ''
    }))
  };
}
