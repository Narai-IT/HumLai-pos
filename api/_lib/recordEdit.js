// ── แก้ตัวเลขในประวัติ ──
//   หน้าบันทึกการทิ้ง (ทิ้ง / โอน / เหลือ) → แก้จำนวน · มูลค่าคิดใหม่ตามสัดส่วนเดิม
//   หน้ารับของ (ไม่มี PO)                 → แก้จำนวน + ราคา/หน่วย · ยอดสต๊อกคิดจากแถวนี้อยู่แล้ว จึงตรงเอง
// แก้ได้ย้อนหลังไม่เกิน 7 วัน (เท่ากับที่ลงย้อนหลังได้) · ทุกครั้งต่อท้ายหมายเหตุว่าแก้จากเท่าไหร่ โดยใคร
import { query } from './db.js';

const str = (v) => String(v ?? '').trim();
const num = (v) => { const n = Number(v); return Number.isFinite(n) ? n : NaN; };
const round = (n, d = 2) => Math.round(n * 10 ** d) / 10 ** d;
const fmt = (n) => String(+Number(n).toFixed(3));
const fail = (error) => ({ success: false, error });
const BACKDATE_DAYS = 7;
const NOPO_TAG = 'รับของไม่มี PO';

// วันไทยของวันนี้ - N (เทียบกับคอลัมน์เวลาที่เก็บเป็น "นาฬิกาไทย")
const minLocal = () => { const d = new Date(Date.now() + 7 * 3600e3); d.setUTCHours(0, 0, 0, 0); d.setUTCDate(d.getUTCDate() - BACKDATE_DAYS); return d; };
const sameBranch = (a, b) => str(a).toLowerCase() === str(b).toLowerCase();
const editNote = (note, from, to, unit, staff) => [str(note), `แก้จำนวน ${fmt(from)}→${fmt(to)}${unit ? ` ${unit}` : ''} โดย ${staff}`].filter(Boolean).join(' · ');

// วัตถุดิบคลัง POS ที่ตัดสต๊อกไปแล้ว (ไม่มีรหัสระบบเบิกของ) — แก้ตรงนี้แล้วสต๊อกไม่ตาม จึงไม่ให้แก้
export const wasteCutStock = (r) => str(r.itemType) === 'ingredient' && !str(r.SourceCode ?? r.sourceCode) && str(r.kind || 'waste') !== 'leftover';

export async function updateWasteRecord(data) {
  const id = Number(data.id) || 0;
  const qty = num(data.qty);
  const staff = str(data.staff).slice(0, 120) || 'ไม่ระบุ';
  if (!id) return fail('ไม่พบรายการนี้');
  if (!(qty > 0)) return fail('จำนวนต้องมากกว่า 0');
  const has = (await query(`SELECT COL_LENGTH('dbo.Waste', 'SourceCode') AS sc, COL_LENGTH('dbo.Waste', 'Value') AS v`)).recordset[0];
  const r = (await query(`SELECT RowId, branch, qty, unit, note, kind, itemType, TsLocal${has.sc ? ', SourceCode' : ''}${has.v ? ', [Value]' : ''}
    FROM dbo.Waste WHERE RowId = @id`, { id })).recordset[0];
  if (!r) return fail('ไม่พบรายการนี้');
  if (!['waste', 'transfer', 'leftover'].includes(str(r.kind || 'waste'))) return fail('แก้ได้เฉพาะรายการในหน้าบันทึกการทิ้ง');
  // พนักงานที่ผูกสาขา: auth.js ใส่ branchId ของ token มาให้ → แก้ได้เฉพาะของสาขาตัวเอง
  if (data.branchId && !sameBranch(data.branchId, r.branch)) return fail('แก้ได้เฉพาะรายการของสาขาตัวเอง');
  if (r.TsLocal instanceof Date && r.TsLocal < minLocal()) return fail(`แก้ได้เฉพาะรายการย้อนหลังไม่เกิน ${BACKDATE_DAYS} วัน`);
  if (wasteCutStock(r)) return fail('วัตถุดิบนี้ตัดสต๊อกไปแล้ว แก้จำนวนไม่ได้ — ให้บันทึกเพิ่ม หรือแจ้งแอดมินปรับสต๊อก');
  const old = Number(r.qty) || 0;
  if (round(qty, 3) === round(old, 3)) return { success: true, id, qty: old, unchanged: true };
  // มูลค่าเดิม ÷ จำนวนเดิม = มูลค่าต่อหน่วยตอนบันทึก (ใช้ต้นทุนเดิม ไม่ดึงราคาใหม่)
  const value = has.v && r.Value !== null && r.Value !== undefined && old > 0 ? round(Number(r.Value) / old * qty) : null;
  const note = editNote(r.note, old, qty, r.unit, staff);
  await query(`UPDATE dbo.Waste SET qty = @qty, note = @note${has.v ? ', [Value] = @value' : ''} WHERE RowId = @id`, { id, qty: round(qty, 3), note, value });
  return { success: true, id, qty: round(qty, 3), value, note };
}

export async function updateReceiveNoPo(data) {
  const id = Number(data.id) || 0;
  const qty = num(data.qty);
  const price = num(data.price);
  const staff = str(data.staff).slice(0, 120) || 'ไม่ระบุ';
  if (!id) return fail('ไม่พบรายการนี้');
  if (!(qty > 0)) return fail('จำนวนต้องมากกว่า 0');
  if (!(price >= 0)) return fail('ราคาต่อหน่วยต้องไม่ติดลบ');
  const src = !!(await query(`SELECT COL_LENGTH('dbo.StockIn', 'Source') AS s`)).recordset[0].s;
  const r = (await query(`SELECT RowId, ts, usageQty, purchaseQty, purchaseUnit, pricePerPurchase, note, BranchId${src ? ', Source' : ''}
    FROM dbo.StockIn WHERE RowId = @id`, { id })).recordset[0];
  if (!r) return fail('ไม่พบรายการนี้');
  if (!((src && str(r.Source) === 'nopo') || str(r.note).startsWith(NOPO_TAG))) return fail('แก้ได้เฉพาะรายการรับของ (ไม่มี PO)');
  if (data.branchId && !sameBranch(data.branchId, r.BranchId)) return fail('แก้ได้เฉพาะรายการของสาขาตัวเอง');
  if (r.ts instanceof Date && r.ts < minLocal()) return fail(`แก้ได้เฉพาะรายการย้อนหลังไม่เกิน ${BACKDATE_DAYS} วัน`);
  const oldQty = Number(r.purchaseQty) || 0;
  const oldPrice = Number(r.pricePerPurchase) || 0;
  if (round(qty, 4) === round(oldQty, 4) && round(price, 4) === round(oldPrice, 4)) return { success: true, id, unchanged: true };
  // หน่วยใช้ต่อหน่วยนับ (เช่น 1 กก. = 1000 กรัม) ตามแถวเดิม
  const factor = oldQty > 0 && Number(r.usageQty) > 0 ? Number(r.usageQty) / oldQty : 1;
  const parts = [];
  if (round(qty, 4) !== round(oldQty, 4)) parts.push(`จำนวน ${fmt(oldQty)}→${fmt(qty)}${r.purchaseUnit ? ` ${r.purchaseUnit}` : ''}`);
  if (round(price, 4) !== round(oldPrice, 4)) parts.push(`ราคา ${fmt(oldPrice)}→${fmt(price)}`);
  const note = [str(r.note), `แก้${parts.join(', ')} โดย ${staff}`].join(' · ');
  const v = { id, qty: round(qty, 4), usage: round(qty * factor, 4), price: round(price, 4), usageCost: round(price / factor, 4), total: round(qty * price), note };
  await query(`UPDATE dbo.StockIn SET purchaseQty = @qty, usageQty = @usage, pricePerPurchase = @price, costPerUsageUnit = @usageCost, total = @total, note = @note
    WHERE RowId = @id`, v);
  return { success: true, id, qty: v.qty, price: v.price, total: v.total };
}
