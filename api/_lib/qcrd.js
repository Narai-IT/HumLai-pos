// ── อ่านเมนู/สูตรจาก Office (QC/RD › เมนู) — ฐาน InventoryNarai ที่ Office ใช้ ──
// ใช้กับรายการเตรียม: ชื่อ ผลผลิตต่อสูตร ต้นทุน และสูตร (วัตถุดิบ × ปริมาณ) ตาม Office เสมอ (แก้ที่ Office ที่เดียว)
// อ่านอย่างเดียว · ตั้งใน .env ของเครื่อง POS:
//   QCRD_DB_HOST=inventory.dyndns.tv   (ค่าเริ่มต้น · เครื่องเดียวกันใช้ localhost ได้)
//   QCRD_DB_PORT=1433  QCRD_DB_NAME=InventoryNarai
//   QCRD_DB_USER / QCRD_DB_PASSWORD     บัญชี SQL ที่อ่านได้อย่างเดียว (qcrd_menu, qcrd_menu_group, qcrd_bom, stock_item)
import sql from 'mssql';

const str = (v) => (v === null || v === undefined ? '' : String(v).trim());
const num = (v) => (v === null || v === undefined || v === '' ? null : Number(v));
const TTL_MS = 5 * 60 * 1000;   // เมนู/สูตรแทบไม่เปลี่ยนระหว่างวัน — จำไว้ 5 นาที (ปุ่ม "ดึงใหม่" ล้างได้)

export const qcrdConfigured = () => !!(process.env.QCRD_DB_USER && process.env.QCRD_DB_PASSWORD);

const KEY = Symbol.for('humlai.qcrd.pool');
export async function qcrdPool() { return pool(); }
async function pool() {
  const cur = globalThis[KEY];
  if (cur && cur.connected) return cur;
  const p = new sql.ConnectionPool({
    server: process.env.QCRD_DB_HOST || 'inventory.dyndns.tv',
    port: Number(process.env.QCRD_DB_PORT) || 1433,
    database: process.env.QCRD_DB_NAME || 'InventoryNarai',
    user: process.env.QCRD_DB_USER, password: process.env.QCRD_DB_PASSWORD,
    connectionTimeout: 8000, requestTimeout: 20000,
    pool: { max: 3, min: 0, idleTimeoutMillis: 30000 },
    options: { encrypt: process.env.QCRD_DB_ENCRYPT === '1', trustServerCertificate: true, enableArithAbort: true }
  });
  p.on('error', () => { globalThis[KEY] = null; });
  await p.connect();
  globalThis[KEY] = p;
  return p;
}

let cache = { at: 0, data: null };
export const clearQcrdCache = () => { cache = { at: 0, data: null }; };

// หน่วยแสดงผล: หน่วยเล็ก (กรัม/มล.) เกิน 1,000 → กก./ลิตร
export function niceQty(qty, unit) {
  const u = str(unit);
  if (qty >= 1000 && /^(กรัม|g)$/i.test(u)) return { qty: qty / 1000, unit: 'กก.' };
  if (qty >= 1000 && /^(มล\.?|ml|ซีซี|cc)$/i.test(u)) return { qty: qty / 1000, unit: 'ลิตร' };
  return { qty, unit: u };
}

// ทุกเมนู + หมวด + สูตร (ครั้งเดียว แล้วจำไว้) — { groups, menus: Map(code -> menu) }
export async function loadQcrd({ fresh = false } = {}) {
  if (!qcrdConfigured()) throw new Error('ยังไม่ได้ตั้งค่าเชื่อม Office (QCRD_DB_USER / QCRD_DB_PASSWORD ในไฟล์ .env ของเครื่อง POS)');
  if (!fresh && cache.data && Date.now() - cache.at < TTL_MS) return cache.data;
  let p;
  try { p = await pool(); }
  catch (e) { throw new Error(`ต่อฐานข้อมูล Office ไม่ได้ (${e.code || e.message}) — ตรวจ QCRD_DB_HOST/PORT และบัญชีใน .env`); }
  const [g, m, b] = await Promise.all([
    p.request().query(`SELECT group_code, group_name, sort_order FROM dbo.qcrd_menu_group ORDER BY sort_order, group_code`),
    p.request().query(`SELECT menu_code, menu_name, group_code, cost, status, yield_qty, yield_unit, sort_order FROM dbo.qcrd_menu ORDER BY sort_order, menu_code`),
    p.request().query(`SELECT b.menu_code, b.seq, b.item_code, b.item_key, COALESCE(si.item_name, b.item_name) AS item_name, b.qty, b.converter,
                              b.unit_cost, b.line_cost, b.no_deduct, si.use_unit, si.unit
                         FROM dbo.qcrd_bom b LEFT JOIN dbo.stock_item si ON si.item_key = b.item_key
                        ORDER BY b.menu_code, b.seq`)
  ]);
  const groups = g.recordset.map(r => ({ code: str(r.group_code), name: str(r.group_name) }));
  const groupName = new Map(groups.map(x => [x.code, x.name]));
  const menus = new Map();
  for (const r of m.recordset) {
    menus.set(str(r.menu_code), {
      code: str(r.menu_code), name: str(r.menu_name), group: str(r.group_code), groupName: groupName.get(str(r.group_code)) || '',
      cost: num(r.cost), active: !/ปิด/.test(str(r.status)), yieldQty: num(r.yield_qty), yieldUnit: str(r.yield_unit), recipe: []
    });
  }
  for (const r of b.recordset) {
    const menu = menus.get(str(r.menu_code));
    if (!menu) continue;
    const qty = Number(r.qty) || 0;
    menu.recipe.push({
      code: str(r.item_code), name: str(r.item_name), qty,
      // หน่วยเล็กของสูตร (หน่วยใช้ในทะเบียน) · ไม่มี = เดาจากตัวแปลง (1000 = กรัม)
      unit: str(r.use_unit) || ((Number(r.converter) || 1000) === 1000 ? 'กรัม' : str(r.unit)),
      converter: Number(r.converter) || 1000, cost: num(r.line_cost), noDeduct: !!r.no_deduct,
      // ใช้ตอนดึงสูตรมาเป็น BOM ของ POS: รหัสที่ normalize แล้ว · ต้นทุนต่อหน่วยใช้ · หน่วยซื้อ
      key: str(r.item_key) || str(r.item_code).replace(/\.0+$/, '').replace(/^0+/, '').toLowerCase(),
      unitCost: num(r.unit_cost), purchaseUnit: str(r.unit)
    });
  }
  cache = { at: Date.now(), data: { groups, menus } };
  return cache.data;
}
