// ── รายการเตรียม (หน้า "บันทึกการเตรียม" เลือกได้เฉพาะรายการเหล่านี้) และรายงานการเตรียม ──
// บันทึกการเตรียมเองยังอยู่ตาราง Waste (kind = 'prep') เหมือนเดิม · itemType 'prep' = เลือกจากรายการเตรียม
import { query, withTransaction } from './db.js';

const str = (v) => (v === null || v === undefined ? '' : String(v).trim());
const fail = (error) => ({ success: false, error });
const TYPES = ['custom', 'menu', 'ingredient'];

const shape = (r) => ({
  id: r.Id, name: r.Name, category: r.Category || '', unit: r.Unit, batchSize: r.BatchSize || '', description: r.Description || '',
  sourceType: r.SourceType || 'custom', sourceId: r.SourceId || '', sort: r.Sort, isActive: !!r.IsActive
});

// all=1 (หลังบ้าน) = รวมที่ปิดอยู่ · หน้าเตรียม = เฉพาะที่เปิดใช้
export async function getPrepItems(params = {}) {
  try {
    const res = await query(`SELECT * FROM dbo.PrepItems ${params.all ? '' : 'WHERE IsActive = 1'} ORDER BY Sort, Id`);
    return { success: true, items: res.recordset.map(shape) };
  } catch {
    return { success: true, items: [] };   // ยังไม่ได้รัน sql:init — หน้าเตรียมใช้แบบเดิม
  }
}

function clean(it) {
  const name = str(it.name).slice(0, 200);
  const unit = str(it.unit).slice(0, 40);
  if (!name) return { error: 'กรุณาใส่ชื่อรายการ' };
  if (!unit) return { error: `กรุณาเลือกหน่วยของ "${name}"` };
  return {
    name, unit, category: str(it.category).slice(0, 100) || null, batchSize: str(it.batchSize).slice(0, 60) || null,
    description: str(it.description).slice(0, 300) || null,
    sourceType: TYPES.includes(it.sourceType) ? it.sourceType : 'custom', sourceId: str(it.sourceId).slice(0, 60) || null,
    isActive: it.isActive === false ? 0 : 1
  };
}

// เพิ่ม/แก้ทีละรายการ (id = แก้)
export async function savePrepItem(data) {
  const c = clean(data.item || {});
  if (c.error) return fail(c.error);
  const id = Number(data.item && data.item.id) || 0;
  const dup = await query(`SELECT TOP (1) Id FROM dbo.PrepItems WHERE Name = @name AND Id <> @id`, { name: c.name, id });
  if (dup.recordset.length) return fail(`มีรายการชื่อ "${c.name}" อยู่แล้ว`);
  if (id) {
    const res = await query(`UPDATE dbo.PrepItems SET Name=@name, Category=@category, Unit=@unit, BatchSize=@batchSize, Description=@description,
      SourceType=@sourceType, SourceId=@sourceId, IsActive=@isActive WHERE Id=@id`, { ...c, id });
    return res.rowsAffected[0] ? { success: true, id } : fail('ไม่พบรายการนี้');
  }
  const res = await query(`INSERT INTO dbo.PrepItems (Name, Category, Unit, BatchSize, Description, SourceType, SourceId, IsActive, Sort)
    OUTPUT INSERTED.Id VALUES (@name, @category, @unit, @batchSize, @description, @sourceType, @sourceId, @isActive,
      (SELECT ISNULL(MAX(Sort), 0) + 10 FROM dbo.PrepItems))`, c);
  return { success: true, id: res.recordset[0].Id };
}

// เพิ่มหลายรายการจากเมนู/วัตถุดิบ — ชื่อที่มีอยู่แล้วข้าม
export async function addPrepItems(data) {
  const list = (Array.isArray(data.items) ? data.items : []).map(clean);
  const bad = list.find(x => x.error);
  if (bad) return fail(bad.error);
  let added = 0; let skipped = 0;
  await withTransaction(async (run) => {
    for (const c of list) {
      const dup = await run(`SELECT TOP (1) Id FROM dbo.PrepItems WHERE Name = @name`, { name: c.name });
      if (dup.recordset.length) { skipped++; continue; }
      await run(`INSERT INTO dbo.PrepItems (Name, Category, Unit, BatchSize, Description, SourceType, SourceId, IsActive, Sort)
        VALUES (@name, @category, @unit, @batchSize, @description, @sourceType, @sourceId, 1, (SELECT ISNULL(MAX(Sort), 0) + 10 FROM dbo.PrepItems))`, c);
      added++;
    }
  }, { isolation: 'READ_COMMITTED' });
  return { success: true, added, skipped };
}

export async function deletePrepItem(data) {
  const res = await query(`DELETE FROM dbo.PrepItems WHERE Id = @id`, { id: Number(data.id) || 0 });
  return res.rowsAffected[0] ? { success: true } : fail('ไม่พบรายการนี้');
}

// เรียงลำดับใหม่ทั้งชุด — ids ตามลำดับที่ต้องการ
export async function sortPrepItems(data) {
  const ids = (Array.isArray(data.ids) ? data.ids : []).map(Number).filter(Boolean);
  await withTransaction(async (run) => {
    for (let i = 0; i < ids.length; i++) await run(`UPDATE dbo.PrepItems SET Sort = @s WHERE Id = @id`, { s: (i + 1) * 10, id: ids[i] });
  }, { isolation: 'READ_COMMITTED' });
  return { success: true };
}

// ── รายงานการเตรียม: ช่วงวัน (เวลาไทย) · สาขา (ว่าง = ทุกสาขา) ──
const YMD = /^\d{4}-\d{2}-\d{2}$/;
export async function getPrepReport(params = {}) {
  const today = new Date(Date.now() + 7 * 3600e3).toISOString().slice(0, 10);
  const from = YMD.test(str(params.from)) ? str(params.from) : today;
  const to = YMD.test(str(params.to)) ? str(params.to) : from;
  if (to < from) return fail('ช่วงวันที่ไม่ถูกต้อง');
  const branch = str(params.branch);
  const p = { from: new Date(`${from}T00:00:00Z`), to: new Date(`${to}T23:59:59.999Z`), branch };
  let rows = [];
  try {
    const res = await query(
      `SELECT RowId, TsLocal, [timestamp], branch, itemName, category, qty, unit, note, staff, itemType FROM dbo.Waste
        WHERE kind = 'prep' AND TsLocal BETWEEN @from AND @to ${branch ? 'AND branch = @branch' : ''} ORDER BY TsLocal, RowId`, p);
    rows = res.recordset;
  } catch {
    return { success: true, from, to, branches: [], records: [] };
  }
  const br = await query(`SELECT DISTINCT branch FROM dbo.Waste WHERE kind = 'prep' AND ISNULL(branch, '') <> '' ORDER BY branch`).catch(() => ({ recordset: [] }));
  return {
    success: true, from, to, branch,
    branches: br.recordset.map(r => r.branch),
    records: rows.map(r => ({
      id: r.RowId, at: r.TsLocal instanceof Date ? r.TsLocal.toISOString().slice(0, 16).replace('T', ' ') : str(r.timestamp).slice(0, 16).replace('T', ' '),
      branch: r.branch || '', name: r.itemName || '', category: r.category || '', qty: Number(r.qty) || 0, unit: r.unit || '',
      note: r.note || '', staff: r.staff || '', itemType: r.itemType || ''
    }))
  };
}
