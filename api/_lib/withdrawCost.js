// ── ต้นทุนใบเบิกของสาขา (ใบเบิกที่คลังโอนให้สาขาจริง + ราคา) — หน้าแดชบอร์ด / นับสต๊อก › รายการเบิกแยกไอเทม ──
//
// อ่านจากฐานเดียวกับหน้า "ต้นทุนใบเบิกสาขา (Total Food Cost)" ของ NARAI OFFICE:
//   MySQL myfbdata.trans · Trn_Type IN ('TRF','RCV') · Trn_To = เลข outlet ของสาขา · ช่วง Trn_DocDate
//   (เกณฑ์เดียวกับ /api/withdrawals และ /api/food-cost ของ Office — ตัวเลขจึงตรงกันทุกบาท)
// อ่านอย่างเดียว · สาขาเห็นเฉพาะของตัวเอง (auth.js บังคับ params.branch ตาม token ของพนักงานสาขา)
//
// ตั้งใน .env ของเครื่อง POS:
//   INV_MYSQL_USER / INV_MYSQL_PASSWORD   บัญชี MySQL ของฐานเบิกของ (ใช้ชุดเดียวกับ MYSQL_* ของ Office ได้)
//   INV_MYSQL_HOST=inventory.dyndns.tv    (ค่าเริ่มต้น) · INV_MYSQL_PORT=3306 · INV_MYSQL_DB=myfbdata
//   INV_BRANCH_CODE=UHC                   รหัสสาขาในระบบ Office (ไม่ใส่ = ใช้ ORDER_SHOP_CODE ของระบบเบิกของ)
//   INV_OUTLET_ID=                        เลข outlet ของสาขา (ไม่ใส่ = อ่านจากทะเบียนสาขา hr_branch ผ่านการเชื่อม QCRD_DB_*)
//   สาขาที่เชื่อม = ORDER_POS_BRANCH (ไม่ใส่ = ทุกสาขาของ POS ใช้รหัสนี้) — กติกาเดียวกับหน้านับสต๊อก/รับสินค้า
import mysql from 'mysql2/promise';
import sql from 'mssql';
import { branchForWrite } from './branch.js';
import { qcrdConfigured, qcrdPool } from './qcrd.js';

const str = (v) => (v === null || v === undefined ? '' : String(v).trim());
const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const r3 = (n) => Math.round((Number(n) || 0) * 1000) / 1000;
const isYmd = (s) => /^\d{4}-\d{2}-\d{2}$/.test(str(s));
const MAX_DAYS = 93;

// หมวดของต้นทุนใบเบิก แยกตามช่วงรหัสสินค้า
// ⚠️ ต้องตรงกับ lib/foodCostCats.js ของ Office (naraipizzeria) — แก้ฝั่งหนึ่งต้องแก้อีกฝั่ง ไม่งั้นยอดต่อหมวดไม่ตรงกัน
export const FOOD_COST_CATS = [
  { key: 'central', label: 'ครัวกลาง', test: (c) => c >= 1000001 && c <= 5000102 },
  { key: 'food', label: 'สินค้าประเภทอาหาร', test: (c) => c >= 11000001 && c <= 11050061 },
  { key: 'veg', label: 'ผัก,ผลไม้', test: (c) => c >= 11090003 && c <= 11090999 },
  { key: 'drink', label: 'เครื่องดื่ม', test: (c) => c >= 11100001 && c <= 11130025 },
  { key: 'supply', label: 'วัสดุใช้ไป', test: (c) => c >= 11300001 && c <= 11600020 },
  { key: 'consume', label: 'วัสดุสิ้นเปลือง', test: (c) => (c >= 11800001 && c <= 11800217) || c >= 41000001 },
  { key: 'other', label: 'อื่นๆ', test: () => true },
];
const CAT_OVERRIDES = { 5000103: 'central', 11050101: 'central', 11050069: 'food' };
export function foodCostCatOf(code) {
  const n = parseInt(String(code).replace(/\D/g, ''), 10) || 0;
  return CAT_OVERRIDES[n] || (FOOD_COST_CATS.find((c) => c.test(n)) || FOOD_COST_CATS[FOOD_COST_CATS.length - 1]).key;
}

export const invConfigured = () => !!str(process.env.INV_MYSQL_USER);
const branchCode = () => str(process.env.INV_BRANCH_CODE || process.env.ORDER_SHOP_CODE).toUpperCase();

const KEY = Symbol.for('humlai.inv.pool');
function pool() {
  if (!globalThis[KEY]) {
    globalThis[KEY] = mysql.createPool({
      host: str(process.env.INV_MYSQL_HOST) || 'inventory.dyndns.tv',
      port: Number(process.env.INV_MYSQL_PORT) || 3306,
      user: str(process.env.INV_MYSQL_USER),
      password: process.env.INV_MYSQL_PASSWORD || '',
      database: str(process.env.INV_MYSQL_DB) || 'myfbdata',
      waitForConnections: true, connectionLimit: 3, connectTimeout: 15000,
    });
  }
  return globalThis[KEY];
}

// สาขานี้เชื่อมไหม — คืน { code } หรือ { reason }
async function linkOf(params) {
  if (!invConfigured()) return { reason: 'ยังไม่ได้ตั้งค่าเชื่อมฐานใบเบิกของ Office (INV_MYSQL_USER / INV_MYSQL_PASSWORD ในไฟล์ .env ของเครื่อง POS)' };
  const code = branchCode();
  if (!code) return { reason: 'ยังไม่ได้ตั้งรหัสสาขาในระบบ Office (INV_BRANCH_CODE หรือ ORDER_SHOP_CODE ในไฟล์ .env)' };
  const only = str(process.env.ORDER_POS_BRANCH).toLowerCase();
  if (only && str(await branchForWrite(params)).toLowerCase() !== only) return { reason: `สาขานี้ไม่ได้เชื่อมฐานใบเบิกของ Office (เชื่อมเฉพาะสาขา ${process.env.ORDER_POS_BRANCH})` };
  return { code };
}

// เลข outlet ของสาขา: .env ก่อน · ไม่มี = ทะเบียนสาขา InventoryNarai.dbo.hr_branch (ตารางเดียวกับที่ Office ใช้แปลงรหัส)
let outletCache = { code: '', id: '', at: 0 };
async function outletOf(code) {
  const env = str(process.env.INV_OUTLET_ID);
  if (env) return env;
  if (outletCache.code === code && outletCache.id && Date.now() - outletCache.at < 10 * 60e3) return outletCache.id;
  if (!qcrdConfigured()) throw new Error('ไม่รู้เลข outlet ของสาขา — ใส่ INV_OUTLET_ID ในไฟล์ .env หรือตั้งการเชื่อม Office (QCRD_DB_USER / QCRD_DB_PASSWORD)');
  let id = '';
  try {
    const p = await qcrdPool();
    const r = await p.request().input('code', sql.NVarChar(40), code.toLowerCase())
      .query(`SELECT TOP (1) outlet_id FROM dbo.hr_branch WHERE LOWER(LTRIM(RTRIM(branch_code))) = @code`);
    id = r.recordset.length && r.recordset[0].outlet_id !== null ? str(r.recordset[0].outlet_id) : '';
  } catch (e) {
    throw new Error(`อ่านเลข outlet ของสาขา ${code} จากทะเบียนสาขา Office ไม่ได้ (${e.message}) — ใส่ INV_OUTLET_ID ในไฟล์ .env แทนได้`);
  }
  if (!id) throw new Error(`ทะเบียนสาขา Office ไม่มีเลข outlet ของสาขา ${code} — ใส่ INV_OUTLET_ID ในไฟล์ .env`);
  outletCache = { code, id, at: Date.now() };
  return id;
}

// ใบเบิกของสาขาในช่วงวันที่ (ตามวันที่ในใบเบิก) — ส่งเป็นบรรทัดสินค้า หน้าบ้านจัดกลุ่มเอง (รายวัน / หมวด / ไอเทม)
//   ?from=YYYY-MM-DD&to=YYYY-MM-DD → { linked, code, from, to, cats:[{key,label}], lines:[{date,invNo,docNo,type,code,name,qty,unit,price,amount,cat}] }
export async function getWithdrawCost(params = {}) {
  const from = str(params.from);
  const to = str(params.to);
  if (!isYmd(from) || !isYmd(to)) return { success: false, error: 'ระบุช่วงวันที่ไม่ถูกต้อง (YYYY-MM-DD)' };
  if (from > to) return { success: false, error: 'วันที่เริ่มต้นต้องไม่เกินวันที่สิ้นสุด' };
  const days = Math.round((new Date(to + 'T00:00:00Z') - new Date(from + 'T00:00:00Z')) / 86400e3) + 1;
  if (days > MAX_DAYS) return { success: false, error: `เลือกช่วงได้ไม่เกิน ${MAX_DAYS} วันต่อครั้ง` };

  const link = await linkOf(params);
  if (link.reason) return { success: true, linked: false, reason: link.reason };
  try {
    const outletId = await outletOf(link.code);
    const [rows] = await pool().query(
      `SELECT Trn_InvNo AS invNo, Trn_Type AS docType, Trn_DocNo AS docNo,
              DATE_FORMAT(Trn_DocDate, '%Y-%m-%d') AS docDate,
              Trn_itemCode AS itemCode, Trn_itemName AS itemName,
              Trn_InvQty AS qty, Trn_Unit AS unit, Trn_UnitPr AS unitPrice
         FROM trans
        WHERE Trn_Type IN ('TRF','RCV')
          AND Trn_To = ?
          AND Trn_DocDate BETWEEN ? AND ?
        ORDER BY Trn_DocDate ASC, Trn_InvNo ASC, Trn_Seq ASC`,
      [outletId, from, to]
    );
    const lines = rows.map((r) => {
      const qty = Number(r.qty) || 0;
      const price = Number(r.unitPrice) || 0;
      return {
        date: str(r.docDate), invNo: str(r.invNo) || `DOC-${str(r.docNo)}`, docNo: str(r.docNo), type: str(r.docType),
        code: str(r.itemCode), name: str(r.itemName), qty: r3(qty), unit: str(r.unit), price: r2(price),
        // ปัดสองตำแหน่งต่อบรรทัดก่อนรวม — วิธีเดียวกับ Office (SUM(ROUND(qty × price, 2)))
        amount: r2(qty * price), cat: foodCostCatOf(r.itemCode),
      };
    });
    return { success: true, linked: true, code: link.code, from, to, cats: FOOD_COST_CATS.map(({ key, label }) => ({ key, label })), lines };
  } catch (e) {
    const msg = e && e.code === 'ER_ACCESS_DENIED_ERROR' ? 'ฐานใบเบิกของ Office ไม่รับรหัสผ่าน (INV_MYSQL_USER / INV_MYSQL_PASSWORD)'
      : e && /ETIMEDOUT|ECONNREFUSED|ENOTFOUND|EAI_AGAIN/.test(String(e.code || e.message)) ? `ต่อฐานใบเบิกของ Office ไม่ได้ (${e.code || e.message})`
      : (e && e.message) || 'อ่านใบเบิกไม่สำเร็จ';
    return { success: false, linked: true, error: msg };
  }
}
