// ── หน้าบันทึกการทิ้ง: ทิ้งหลายรายการในรอบเดียว ──
// ประเภท: menu = เมนูขาย (มูลค่า = ต้นทุนตามสูตร BOM ของ POS · ไม่ตัดสต๊อก เพราะตัดไปแล้วตอนขาย)
//         prep = เมนูเตรียม (มูลค่า = ต้นทุนตามสูตร Office QC/RD · ไม่ตัดสต๊อกซ้ำ)
//         ingredient = วัตถุดิบ:
//           เชื่อมระบบเบิกของแล้ว → สินค้าจากระบบเบิกของ (ชุดเดียวกับหน้านับสต๊อกและขอเบิก) · มูลค่า = ราคาในระบบเบิกของ
//             ไม่ตัดสต๊อก (ยอดคงเหลือมาจากการนับ) · SourceCode = รหัสสินค้า
//           ยังไม่เชื่อม → คลังวัตถุดิบของ POS (มูลค่า = ต้นทุน/หน่วย · ตัดสต๊อกของสาขา = แถว StockOut 'WASTE')
import { query, withTransaction, insertRows } from './db.js';
import { toThaiClock, thaiTimeISO } from './time.js';
import { isKnownBranch } from './branch.js';
import { getStockCountSheet } from './backoffice.js';
import { getPrepItems } from './prep.js';
import { getOrderSheet } from './orderLink.js';
import { getOfficeBranches, isOfficeBranch } from './officeBranches.js';

const str = (v) => String(v ?? '').trim();
const num = (v) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
const round = (n, d = 2) => Math.round(num(n) * 10 ** d) / 10 ** d;
const fail = (error) => ({ success: false, error });
const BACKDATE_DAYS = 7;
const MAX_LINES = 60;

// ต้นทุนตามสูตรของเมนูขาย (BOM × ต้นทุนวัตถุดิบล่าสุด) — { menuId: { cost, lines } }
async function menuCosts() {
  const res = await query(
    `SELECT b.menuId, b.ingName, b.qty, b.unit, ISNULL(i.costPerUnit, 0) AS costPerUnit, i.name AS ingNow
       FROM dbo.Bom b LEFT JOIN dbo.Ingredients i ON i.id = b.ingId ORDER BY b.RowId`).catch(() => ({ recordset: [] }));
  const m = {};
  for (const r of res.recordset) {
    const id = str(r.menuId); if (!id) continue;
    const cost = num(r.qty) * num(r.costPerUnit);
    if (!m[id]) m[id] = { cost: 0, lines: [] };
    m[id].cost += cost;
    m[id].lines.push({ name: r.ingNow || r.ingName || '', qty: round(r.qty, 4), unit: r.unit || '', cost: round(cost, 4) });
  }
  for (const v of Object.values(m)) v.cost = round(v.cost, 4);
  return m;
}

// ตัวเลือกของหน้าบันทึกการทิ้ง: ต้นทุนเมนูขาย · รายการเตรียม · วัตถุดิบพร้อมคงเหลือของสาขา
export async function getWasteOptions(params = {}) {
  const branch = str(params.branch);
  const known = await isKnownBranch(branch);
  const [menu, prep, order, office] = await Promise.all([
    menuCosts(),
    getPrepItems().catch(() => ({ items: [] })),
    getOrderSheet(known ? { branch } : {}).catch((e) => ({ success: false, linked: true, error: e.message })),
    getOfficeBranches().catch(() => ({ linked: false, branches: [] }))
  ]);
  const fromOrder = !!(order && order.linked);
  const sheet = fromOrder ? null : await getStockCountSheet(known ? { branchId: branch } : {}).catch(() => ({ items: [] }));
  const ingredients = fromOrder
    ? (order.items || []).map(i => ({
      id: i.code, code: i.code, name: i.name, category: i.category || 'อื่น ๆ', unit: i.unit, useUnit: i.unit, factor: 1,
      stock: i.lastCount ? i.lastCount.qty : null, stockAt: i.lastCount ? i.lastCount.at : '', costPerUnit: i.price > 0 ? i.price : null
    }))
    : (sheet.items || []).map(i => ({
      id: i.id, name: i.name, category: i.category, unit: i.unit, useUnit: i.useUnit || i.unit, factor: i.factor,
      stock: known ? i.system : null, costPerUnit: i.costPerCountUnit
    }));
  return {
    success: true, branch, branchKnown: known,
    // order = สินค้าจากระบบเบิกของ (ไม่ตัดสต๊อก) · pos = คลังวัตถุดิบ POS (ตัดสต๊อก)
    ingredientSource: fromOrder ? 'order' : 'pos', shopCode: fromOrder ? order.shopCode || '' : '',
    ingredientError: fromOrder && order.success === false ? order.error || 'โหลดรายการจากระบบเบิกของไม่ได้' : '',
    menuCost: menu,
    // สาขาปลายทางของการโอน = ทะเบียนสาขา Office ทั้งหมด (ยังไม่เชื่อม Office = หน้าบ้านใช้รายการสาขาของ POS)
    transferBranches: office.branches, transferBranchesLinked: !!office.linked, transferBranchesError: office.error || '',
    prep: (prep.items || []).map(it => ({
      id: String(it.id), name: it.name, unit: it.unit, category: it.category || '', cost: it.cost ?? null,
      wasteUnit: it.wasteUnit || '', wasteFactor: it.wasteFactor ?? null,
      sourceCode: it.sourceType === 'qcrd' ? it.sourceId : '', batchSize: it.batchSize || '',
      recipe: Array.isArray(it.recipe) ? it.recipe : []
    })),
    ingredients
  };
}

// action: waste = ทิ้ง · transfer = โอนไปสาขาอื่น (ต้องมีสาขาปลายทาง) · leftover = ของเหลือ (บันทึกจำนวนที่เหลือ ไม่ตัดสต๊อก)
// เก็บในตาราง Waste คนละ kind — รายงานการทิ้งเดิมนับเฉพาะ kind = waste
export const WASTE_ACTIONS = ['waste', 'transfer', 'leftover'];

export async function saveWasteBatch(data) {
  const staff = str(data.staff).slice(0, 120) || 'ไม่ระบุ';
  // พนักงานที่ผูกสาขา: auth.js ใส่ branchId ของ token มาให้ (กันลงสาขาอื่น)
  const branch = str(data.branchId || data.branch).slice(0, 120);
  if (!branch) return fail('กรุณากรอกสาขา');
  const action = WASTE_ACTIONS.includes(data.wasteAction) ? data.wasteAction : 'waste';   // data.action = ชื่อคำสั่ง API (saveWasteBatch)
  const toBranch = action === 'transfer' ? str(data.toBranch).slice(0, 120) : '';
  if (action === 'transfer') {
    if (!toBranch) return fail('กรุณาเลือกสาขาที่โอนไป');
    if (toBranch.toLowerCase() === branch.toLowerCase()) return fail('สาขาที่โอนไปต้องไม่ใช่สาขาเดียวกัน');
    if (!(await isKnownBranch(toBranch)) && !(await isOfficeBranch(toBranch))) return fail(`สาขา "${toBranch}" ไม่มีในรายการสาขา`);
  }
  const ts = str(data.timestamp) || thaiTimeISO();
  const at = new Date(ts).getTime();
  if (!Number.isFinite(at)) return fail('วันเวลาไม่ถูกต้อง');
  if (at > Date.now() + 10 * 60e3) return fail('วันเวลาที่เลือกยังไม่ถึง');
  if (at < Date.now() - (BACKDATE_DAYS + 1) * 86400e3) return fail(`ลงย้อนหลังได้ไม่เกิน ${BACKDATE_DAYS} วัน`);

  const list = (Array.isArray(data.items) ? data.items : [])
    .map(i => ({ ...i, itemType: ['ingredient', 'prep'].includes(i && i.itemType) ? i.itemType : 'menu', name: str(i && i.name), qty: num(i && i.qty) }))
    .filter(i => i.name && i.qty > 0);
  if (!list.length) return fail('กรุณาเลือกรายการและกรอกจำนวนอย่างน้อย 1 รายการ');
  if (list.length > MAX_LINES) return fail(`บันทึกได้ครั้งละไม่เกิน ${MAX_LINES} รายการ`);

  // ตัดสต๊อกต้องรู้สาขาจริง — ช่องสาขาพิมพ์เองได้ ไม่ตรงรายการสาขา = ไม่ตัดผิดสาขา
  // ของเหลือไม่ยุ่งกับสต๊อก (แค่บันทึกว่าเหลือเท่าไหร่)
  const ingLines = action === 'leftover' ? [] : list.filter(i => i.itemType === 'ingredient');
  const ingAll = list.filter(i => i.itemType === 'ingredient');
  // วัตถุดิบจากระบบเบิกของ: ราคาจากรายการล่าสุดของระบบเบิกของ · ไม่ตัดสต๊อก
  let order = null;
  if (ingAll.length) {
    const sheet = await getOrderSheet({ branch }).catch((e) => ({ success: false, linked: true, error: e.message }));
    if (sheet.linked) {
      if (sheet.success === false) return fail(`โหลดรายการจากระบบเบิกของไม่ได้: ${sheet.error || ''}`);
      order = new Map((sheet.items || []).map(it => [it.code, it]));
    }
  }
  let stockBranch = null; let toStockBranch = null;
  if (ingLines.length && !order && await isKnownBranch(branch)) {
    const all = (await query(`SELECT id FROM dbo.Branches`)).recordset.map(r => String(r.id).trim());
    stockBranch = all.find(id => id.toLowerCase() === branch.toLowerCase()) || null;
    if (toBranch) toStockBranch = all.find(id => id.toLowerCase() === toBranch.toLowerCase()) || null;
  }
  if (ingLines.length && !order && !stockBranch) {
    return fail(`สาขา "${branch}" ไม่มีในรายการสาขา — ตัดสต๊อกวัตถุดิบไม่ได้ แก้ช่องสาขาให้ตรงรหัสสาขา (เช่น UHC)`);
  }
  // สาขาที่ไม่ได้ใช้ POS นี้ (มีแค่ในทะเบียน Office) = บันทึกการโอน + ตัดสต๊อกต้นทาง ไม่มีสต๊อกปลายทางให้รับเข้า
  if (action === 'transfer' && ingLines.length && !order && !toStockBranch && !(await isOfficeBranch(toBranch))) {
    return fail(`สาขา "${toBranch}" ไม่มีในรายการสาขา — โอนวัตถุดิบเข้าสต๊อกสาขาปลายทางไม่ได้`);
  }

  const [menu, prep] = await Promise.all([
    list.some(i => i.itemType === 'menu') ? menuCosts() : {},
    list.some(i => i.itemType === 'prep') ? getPrepItems().catch(() => ({ items: [] })) : { items: [] }
  ]);
  const prepBy = new Map((prep.items || []).map(it => [it.name, it]));
  const ings = new Map();
  if (ingAll.length && !order) {
    const p = {}; const ids = [...new Set(ingAll.map(i => str(i.id)))].map((id, k) => { p[`i${k}`] = id; return `@i${k}`; });
    const r = await query(`SELECT id, name, unit, category, costPerUnit, purchaseUnit, unitsPerPurchase FROM dbo.Ingredients WHERE id IN (${ids.join(',')})`, p);
    for (const x of r.recordset) ings.set(String(x.id), x);
  }

  const local = toThaiClock(ts);
  const extra = str(data.note).slice(0, 300);
  const wasteRows = []; const stockRows = []; const inRows = [];
  let total = 0;
  for (const i of list) {
    const reason = (action === 'transfer' ? `โอนไป ${toBranch}` : action === 'leftover' ? 'เหลือ' : (str(i.reason) || 'อื่น ๆ')).slice(0, 100);
    const note = extra ? `${reason} · ${extra}` : reason;
    let value = null; let unit = str(i.unit).slice(0, 40); let category = str(i.category).slice(0, 100); let code = '';
    if (i.itemType === 'menu') {
      const c = menu[str(i.id)];
      value = c ? round(c.cost * i.qty) : null;
    } else if (i.itemType === 'prep') {
      const it = prepBy.get(i.name);
      if (it) { unit = unit || it.unit; category = category || it.category || ''; code = it.sourceType === 'qcrd' ? str(it.sourceId) : ''; }
      // ลงเป็นหน่วยหน้าทิ้ง (เช่น ลิตร) = แปลงกลับเป็นหน่วยเตรียมด้วยอัตรา · ไม่มีอัตรา = ไม่รู้มูลค่า
      const inWasteUnit = it && it.wasteUnit && unit === it.wasteUnit && unit !== it.unit;
      const perUnit = !it || it.cost == null ? null : inWasteUnit ? (it.wasteFactor > 0 ? num(it.cost) / it.wasteFactor : null) : num(it.cost);
      value = perUnit != null ? round(perUnit * i.qty) : null;
    } else if (order) {
      const it = order.get(str(i.id));
      if (!it) return fail(`ไม่พบ "${i.name}" ในรายการของระบบเบิกของ`);
      unit = it.unit || unit; category = category || it.category || ''; code = it.code;
      value = it.price > 0 ? round(it.price * i.qty) : null;
    } else {
      const ing = ings.get(str(i.id));
      if (!ing) return fail(`ไม่พบวัตถุดิบ "${i.name}" ในสต๊อก`);
      const factor = num(ing.unitsPerPurchase) > 0 ? num(ing.unitsPerPurchase) : 1;
      const countUnit = str(ing.purchaseUnit) || str(ing.unit);
      // กรอกเป็นหน่วยใช้ (เช่น กรัม) ได้ด้วย นอกนั้นถือเป็นหน่วยนับ (หน่วยซื้อ)
      const usage = round(unit && unit === str(ing.unit) && unit !== countUnit ? i.qty : i.qty * factor, 4);
      unit = unit || countUnit; category = category || str(ing.category);
      value = round(usage * num(ing.costPerUnit));
      if (action !== 'leftover') {
        // tableNo = ผู้บันทึก · menuName = สาเหตุ (แบบเดียวกับหลังบ้าน > WASTE วัตถุดิบ)
        stockRows.push([local, action === 'transfer' ? 'TRANSFER' : 'WASTE', staff.slice(0, 50), null, reason, null, String(ing.id), ing.name || '', usage, ing.unit || '', round(usage * num(ing.costPerUnit), 4), stockBranch]);
        // โอน: สาขาปลายทางรับเข้าสต๊อกเท่ากัน ราคาทุนเดิม
        if (action === 'transfer' && toStockBranch) {
          inRows.push([local, String(ing.id), ing.name || '', usage, ing.unit || '', num(ing.costPerUnit), round(usage * num(ing.costPerUnit), 2), staff,
            `รับโอนจาก ${branch}${extra ? ` · ${extra}` : ''}`.slice(0, 300), round(usage / factor, 4), str(ing.purchaseUnit) || str(ing.unit), round(num(ing.costPerUnit) * factor, 4), toStockBranch]);
        }
      }
    }
    if (value != null) total += value;
    wasteRows.push({ row: [ts, branch, i.name.slice(0, 300), category, round(i.qty, 3), unit, note, staff, local, action, i.itemType], code, value });
  }

  const cols = ['timestamp', 'branch', 'itemName', 'category', 'qty', 'unit', 'note', 'staff', 'TsLocal', 'kind', 'itemType'];
  const hasCols = (await query(`SELECT COL_LENGTH('dbo.Waste', 'SourceCode') AS sc, COL_LENGTH('dbo.Waste', 'Value') AS v, COL_LENGTH('dbo.Waste', 'ToBranch') AS tb`)).recordset[0];
  // ToBranch = สาขาที่โอนไป (ยังไม่ได้รัน sql:init = ยังมีชื่อสาขาอยู่ในหมายเหตุ "โอนไป …")
  const full = [...cols, ...(hasCols.sc ? ['SourceCode'] : []), ...(hasCols.v ? ['Value'] : []), ...(hasCols.tb ? ['ToBranch'] : [])];
  const rows = wasteRows.map(w => [...w.row, ...(hasCols.sc ? [w.code || null] : []), ...(hasCols.v ? [w.value] : []), ...(hasCols.tb ? [toBranch || null] : [])]);
  await withTransaction(async (run) => {
    await insertRows('Waste', full, rows, run);
    if (stockRows.length) await insertRows('StockOut', ['ts', 'orderNumber', 'tableNo', 'menuId', 'menuName', 'menuQty', 'ingId', 'ingName', 'deductQty', 'unit', 'cost', 'BranchId'], stockRows, run);
    if (inRows.length) await insertRows('StockIn', ['ts', 'ingId', 'ingName', 'usageQty', 'usageUnit', 'costPerUsageUnit', 'total', 'staff', 'note', 'purchaseQty', 'purchaseUnit', 'pricePerPurchase', 'BranchId'], inRows, run);
  }, { isolation: 'READ_COMMITTED' });
  return { success: true, action, saved: rows.length, stockDeducted: stockRows.length, stockReceived: inRows.length, total: round(total) };
}
