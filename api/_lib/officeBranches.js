// ── ทะเบียนสาขาของ Office (InventoryNarai.dbo.hr_branch · HR › จัดการสาขา) ──
// ใช้กับหน้าบันทึกการทิ้ง › โอนไปสาขาอื่น: ให้เลือกปลายทางได้ทุกสาขาของบริษัท ไม่ใช่แค่สาขาที่ใช้ POS นี้
// อ่านอย่างเดียวผ่านการเชื่อม QCRD_DB_* ชุดเดียวกับเมนู/สูตร Office
//   สาขาที่ผูก POS แล้ว (pos_db_key = 'humlai:<BranchId>') → ใช้รหัสสาขาของ POS (โอนวัตถุดิบเข้าสต๊อกปลายทางได้)
//   สาขาอื่น → ใช้รหัสสาขาของ Office (บันทึกการโอนอย่างเดียว)
import { qcrdConfigured, qcrdPool } from './qcrd.js';

const str = (v) => (v === null || v === undefined ? '' : String(v).trim());
const INACTIVE = new Set(['ปิดการใช้งาน', 'ปิด', 'inactive', 'disabled', '0', 'false']);
const POS_KEY = 'humlai:';
const TTL_MS = 10 * 60 * 1000;

let cache = { at: 0, data: null };

// → { linked, branches: [{ id, code, name, pos }], error? } · id = ค่าที่บันทึกเป็นสาขาปลายทาง
export async function getOfficeBranches({ fresh = false } = {}) {
  if (!qcrdConfigured()) return { linked: false, branches: [] };
  if (!fresh && cache.data && Date.now() - cache.at < TTL_MS) return cache.data;
  try {
    const p = await qcrdPool();
    // คอลัมน์ pos_db_key/closed_at มีเฉพาะฐานที่รันสคีมาใหม่แล้ว — อ่าน * แล้วเลือกเอง
    const r = await p.request().query('SELECT * FROM dbo.hr_branch');
    const rows = r.recordset
      .filter(b => str(b.branch_code) && !INACTIVE.has(str(b.status).toLowerCase()) && !b.closed_at)
      .sort((a, b) => (Number(a.sort_order) || 0) - (Number(b.sort_order) || 0) || str(a.branch_code).localeCompare(str(b.branch_code)))
      .map(b => {
        const key = str(b.pos_db_key);
        const pos = key.toLowerCase().startsWith(POS_KEY) ? key.slice(POS_KEY.length).trim() : '';
        const code = str(b.branch_code).toUpperCase();
        return { id: pos || code, code, name: str(b.branch_name) || code, pos: !!pos };
      });
    const data = { linked: true, branches: rows };
    cache = { at: Date.now(), data };
    return data;
  } catch (e) {
    // ส่งข้อความจาก SQL มาด้วย (เช่น ไม่มีสิทธิ์ SELECT / ไม่มีตาราง) — แค่รหัส EREQUEST บอกสาเหตุไม่ได้
    const detail = [e.code, e.message].filter(Boolean).join(': ').slice(0, 300);
    const hint = /permission|denied/i.test(String(e.message)) ? ' — บัญชี QCRD_DB_USER ยังไม่มีสิทธิ์อ่านตาราง hr_branch' : '';
    return { linked: true, branches: [], error: `อ่านรายชื่อสาขาจาก Office ไม่ได้ (${detail})${hint}` };
  }
}

// สาขาปลายทางนี้อยู่ในทะเบียน Office ไหม (ไม่สนตัวพิมพ์)
export async function isOfficeBranch(id) {
  const k = str(id).toLowerCase();
  if (!k) return false;
  const { branches } = await getOfficeBranches();
  return branches.some(b => b.id.toLowerCase() === k || b.code.toLowerCase() === k);
}
