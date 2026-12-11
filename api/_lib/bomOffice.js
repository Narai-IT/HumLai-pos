// ── สูตร BOM ของเมนู POS ดึงจาก Office (QC/RD › เมนู ของ naraipizzeria — ฐาน InventoryNarai) ──
// แก้สูตรที่ Office ที่เดียว: เมนู POS ผูกกับรหัสเมนู Office (MenuQcrdLink) แล้วกด "ดึงสูตรจาก Office"
// สูตรที่ดึงมาเขียนลง dbo.Bom (source = 'office') การตัดสต็อก/ต้นทุนของ POS จึงใช้ต่อได้เหมือนเดิมทุกจุด
//
// จับคู่เมนู: สองระบบไม่มีรหัสร่วมกัน (เมนู HumLai ที่ Office ดึงไปได้รหัส HM000001… ใหม่ ไม่ได้จำรหัสเดิม)
// จึง "เสนอ" คู่ด้วยชื่อที่ตรงกันเป๊ะ (ตัดช่องว่าง/วงเล็บ/เครื่องหมายคั่น ไม่ตัดวรรณยุกต์ — เหมือน rcpNameKey ของ Office)
// แล้วให้คนกดยืนยัน — ผูกผิดเมนู = ตัดสต็อกผิดทั้งเดือน แย่กว่าไม่มีสูตร
//
// วัตถุดิบ: สร้าง/อัปเดตใน dbo.Ingredients ด้วยรหัส OF-<รหัสวัตถุดิบ Office>
//   หน่วย = หน่วยใช้ในสูตร (เช่น กรัม) · หน่วยซื้อ = หน่วยในทะเบียน Office (เช่น กก.) · ตัวแปลง = converter
//   ต้นทุน/หน่วยใช้ = ตาม Office (unit_cost) — ไม่แตะวัตถุดิบเดิมของ POS (รหัสอื่น) และประวัติสต็อกของมัน
import { query, withTransaction, insertRows } from './db.js';
import { loadQcrd, qcrdConfigured } from './qcrd.js';

const str = (v) => (v === null || v === undefined ? '' : String(v).trim());
const fail = (error) => ({ success: false, error });
const round = (n, d = 4) => Math.round((Number(n) || 0) * 10 ** d) / 10 ** d;

export const OFFICE_ING_PREFIX = 'OF-';
const BOM_COLS = ['menuId', 'menuName', 'menuNameEn', 'ingId', 'ingName', 'qty', 'unit', 'costPerUnit', 'note', 'source', 'noDeduct'];

// คีย์ชื่อเมนู — ต้องตรงกันแบบนี้เท่านั้นถึงเสนอให้ผูก (ไม่ตัดวรรณยุกต์: ของคนละตัวจะชนกัน)
export const menuNameKey = (v) => String(v ?? '')
  .normalize('NFC')
  .replace(/[\s ]+/g, '')
  .replace(/[()[\]{}]/g, '')
  .replace(/[.,;:'"`/\\_-]/g, '')
  .toLowerCase();

export const officeIngId = (line) => `${OFFICE_ING_PREFIX}${str(line.key) || str(line.code)}`.slice(0, 60);

// ต้นทุนต่อหน่วยใช้ของบรรทัดสูตร: unit_cost ของ Office · ไม่มี = ต้นทุนบรรทัด ÷ ปริมาณ
const lineUnitCost = (l) => {
  if (l.unitCost !== null && l.unitCost !== undefined && Number.isFinite(Number(l.unitCost))) return Number(l.unitCost);
  return l.qty > 0 && l.cost !== null && l.cost !== undefined ? Number(l.cost) / l.qty : 0;
};

async function readLinks() {
  try {
    const r = await query(`SELECT menuId, qcrdCode, syncedAt FROM dbo.MenuQcrdLink`);
    return r.recordset.map(x => ({ menuId: str(x.menuId), qcrdCode: str(x.qcrdCode), syncedAt: x.syncedAt ? new Date(x.syncedAt).toISOString() : '' }));
  } catch {
    throw new Error('ยังไม่มีตารางผูกเมนูกับ Office — รัน update-api.bat (หรือ npm run sql:init) ที่เครื่องเซิร์ฟเวอร์ก่อน');
  }
}

// หน้าเชื่อม Office: เมนู POS ทุกตัว + ผูกกับรหัสไหน/เสนอคู่ไหน + รายชื่อเมนู Office ให้เลือก
export async function getBomOffice(params = {}) {
  if (!qcrdConfigured()) return { success: true, configured: false, menus: [], office: [], groups: [] };
  let links;
  try { links = await readLinks(); } catch (e) { return fail(e.message); }
  let office;
  try { office = await loadQcrd({ fresh: !!params.fresh }); } catch (e) { return fail(e.message); }

  const posMenus = (await query(`SELECT id, name, nameEn, category, price, isActive FROM dbo.Menu ORDER BY Seq`)).recordset;
  const linkOf = new Map(links.map(l => [l.menuId, l]));
  const linkedCodes = new Set(links.map(l => l.qcrdCode));

  // ชื่อ → เมนู Office (ชื่อซ้ำกันหลายตัว = ไม่เสนอ ให้คนเลือกเอง)
  const byKey = new Map();
  for (const m of office.menus.values()) {
    const k = menuNameKey(m.name);
    if (!k) continue;
    byKey.set(k, byKey.has(k) ? null : m);
  }

  const menus = posMenus.map(m => {
    const id = str(m.id);
    const link = linkOf.get(id) || null;
    let suggest = '';
    if (!link) {
      const hit = byKey.get(menuNameKey(m.name));
      if (hit && hit.recipe.length > 0) suggest = hit.code;
    }
    return {
      id, name: str(m.name), nameEn: str(m.nameEn), price: Number(m.price) || 0, isActive: m.isActive !== false,
      qcrdCode: link ? link.qcrdCode : '', syncedAt: link ? link.syncedAt : '',
      missing: !!link && !office.menus.has(link.qcrdCode), suggest
    };
  });

  const officeList = [...office.menus.values()].map(m => ({
    code: m.code, name: m.name, group: m.group, groupName: m.groupName, active: m.active,
    cost: m.cost, lines: m.recipe.length, linked: linkedCodes.has(m.code)
  }));
  return { success: true, configured: true, groups: office.groups, menus, office: officeList };
}

// ผูก/เลิกผูก — links: [{ menuId, qcrdCode }] · qcrdCode ว่าง = เลิกผูก (ลบสูตรที่ดึงมาของเมนูนั้นด้วย)
export async function saveBomOfficeLinks(data = {}) {
  const list = Array.isArray(data.links) ? data.links : [];
  const clean = list.map(l => ({ menuId: str(l.menuId).slice(0, 60), qcrdCode: str(l.qcrdCode).slice(0, 50) })).filter(l => l.menuId);
  if (clean.length === 0) return fail('ไม่มีเมนูที่จะผูก');
  try { await readLinks(); } catch (e) { return fail(e.message); }
  let linked = 0, unlinked = 0;
  await withTransaction(async (run) => {
    for (const l of clean) {
      if (!l.qcrdCode) {
        await run(`DELETE FROM dbo.MenuQcrdLink WHERE menuId = @menuId`, l);
        await run(`DELETE FROM dbo.Bom WHERE menuId = @menuId AND source = 'office'`, l);
        unlinked++;
        continue;
      }
      const r = await run(`UPDATE dbo.MenuQcrdLink SET qcrdCode = @qcrdCode, linkedAt = SYSUTCDATETIME(),
                             syncedAt = CASE WHEN qcrdCode = @qcrdCode THEN syncedAt ELSE NULL END
                            WHERE menuId = @menuId`, l);
      if (!r.rowsAffected[0]) await run(`INSERT INTO dbo.MenuQcrdLink (menuId, qcrdCode) VALUES (@menuId, @qcrdCode)`, l);
      linked++;
    }
  });
  return { success: true, linked, unlinked };
}

// ดึงสูตรของทุกเมนูที่ผูกไว้จาก Office มาเขียนทับแถว source = 'office' ใน Bom (ทำในทรานแซกชันเดียว)
// เมนูที่ Office ลบไปแล้ว = ลบสูตรที่ดึงมาออกด้วย (ยึด Office) แล้วรายงานชื่อให้รู้
export async function syncBomOffice() {
  if (!qcrdConfigured()) return fail('ยังไม่ได้ตั้งค่าเชื่อม Office (QCRD_DB_USER / QCRD_DB_PASSWORD ในไฟล์ .env ของเครื่อง POS)');
  let links;
  try { links = await readLinks(); } catch (e) { return fail(e.message); }
  if (links.length === 0) return fail('ยังไม่ได้ผูกเมนูกับ Office เลย — ผูกเมนูก่อนแล้วค่อยดึงสูตร');
  let office;
  try { office = await loadQcrd({ fresh: true }); } catch (e) { return fail(e.message); }

  const posMenus = new Map((await query(`SELECT id, name, nameEn FROM dbo.Menu`)).recordset.map(m => [str(m.id), m]));
  const rows = [];
  const ings = new Map();
  const missing = [], empty = [];
  let menusSynced = 0;

  for (const l of links) {
    const pos = posMenus.get(l.menuId);
    if (!pos) continue;                                   // เมนู POS ถูกลบไปแล้ว — แถวผูกค้างไว้เฉย ๆ ไม่กระทบอะไร
    const m = office.menus.get(l.qcrdCode);
    if (!m) { missing.push(`${str(pos.name)} (${l.qcrdCode})`); continue; }
    if (m.recipe.length === 0) { empty.push(`${str(pos.name)} (${l.qcrdCode})`); continue; }
    menusSynced++;
    for (const line of m.recipe) {
      if (!line.code && !line.key) continue;
      const ingId = officeIngId(line);
      const cost = round(lineUnitCost(line), 6);
      rows.push([l.menuId, str(pos.name), str(pos.nameEn), ingId, line.name, round(line.qty, 4), line.unit, round(cost, 4),
        `Office ${m.code}`, 'office', line.noDeduct ? 1 : 0]);
      if (!ings.has(ingId)) {
        ings.set(ingId, {
          id: ingId, name: line.name || line.code, unit: line.unit, costPerUnit: round(cost, 4),
          purchaseUnit: line.purchaseUnit || line.unit, unitsPerPurchase: Number(line.converter) || 1,
          note: `Office ${line.code}`
        });
      }
    }
  }

  const hasRecipe = (l) => office.menus.has(l.qcrdCode) && office.menus.get(l.qcrdCode).recipe.length > 0;
  const linkedIds = links.filter(l => posMenus.has(l.menuId)).map(l => l.menuId);
  const syncedIds = links.filter(l => posMenus.has(l.menuId) && hasRecipe(l)).map(l => l.menuId);
  await withTransaction(async (run) => {
    for (const ing of ings.values()) {
      // อัปเดตชื่อ/หน่วย/ต้นทุนตาม Office · ไม่แตะ minStock/หมวดที่ร้านตั้งเอง
      const r = await run(`UPDATE dbo.Ingredients SET name = @name, unit = @unit, costPerUnit = @costPerUnit,
                             purchaseUnit = @purchaseUnit, unitsPerPurchase = @unitsPerPurchase, note = @note
                            WHERE id = @id`, ing);
      if (!r.rowsAffected[0]) {
        await run(`INSERT INTO dbo.Ingredients (id, name, nameEn, unit, minStock, costPerUnit, category, note, purchaseUnit, unitsPerPurchase)
                   VALUES (@id, @name, N'', @unit, 0, @costPerUnit, N'Office', @note, @purchaseUnit, @unitsPerPurchase)`, ing);
      }
    }
    // แถวที่ดึงมาครั้งก่อนทั้งหมดออก แล้วใส่ชุดใหม่ — เมนูที่เลิกผูก/Office ลบไป จะไม่มีแถวค้าง
    await run(`DELETE FROM dbo.Bom WHERE source = 'office'`);
    // เมนูที่ผูกแล้วใช้สูตรตาม Office อย่างเดียว — สูตรที่เคยตั้งเองใน POS เลิกใช้ (ไม่งั้นตัดสต็อกซ้ำสองชุด)
    // รวมเมนูที่ Office ยังไม่มีสูตร/ลบไปแล้ว: หน้า BOM แสดงว่าไม่มีสูตร ก็ต้องไม่ตัดสต็อกจริงด้วย
    for (const menuId of linkedIds) await run(`DELETE FROM dbo.Bom WHERE menuId = @menuId`, { menuId });
    await insertRows('Bom', BOM_COLS, rows, run);
    for (const menuId of syncedIds) await run(`UPDATE dbo.MenuQcrdLink SET syncedAt = SYSUTCDATETIME() WHERE menuId = @menuId`, { menuId });
  });

  return { success: true, menus: menusSynced, lines: rows.length, ingredients: ings.size, missing, empty };
}
