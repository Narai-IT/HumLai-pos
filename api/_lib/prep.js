// ── รายการเตรียม (หน้า "บันทึกการเตรียม" เลือกได้เฉพาะรายการเหล่านี้) และรายงานการเตรียม ──
// บันทึกการเตรียมเองยังอยู่ตาราง Waste (kind = 'prep') เหมือนเดิม · itemType 'prep' = เลือกจากรายการเตรียม
import { query, withTransaction } from './db.js';
import { loadQcrd, clearQcrdCache, qcrdConfigured, niceQty } from './qcrd.js';

const str = (v) => (v === null || v === undefined ? '' : String(v).trim());
const fail = (error) => ({ success: false, error });
const TYPES = ['custom', 'menu', 'ingredient', 'qcrd'];   // qcrd = เมนูจาก Office (QC/RD) · SourceId = รหัสเมนู

const shape = (r) => ({
  id: r.Id, name: r.Name, category: r.Category || '', unit: r.Unit, batchSize: r.BatchSize || '', description: r.Description || '',
  sourceType: r.SourceType || 'custom', sourceId: r.SourceId || '', sort: r.Sort, isActive: !!r.IsActive
});

// ── แหล่งรายการเตรียม: custom (ตั้งเองในหลังบ้าน) / office (เมนู QC/RD หมวดที่เลือก) ──
async function readSetting(key, def = '') {
  try { const r = await query(`SELECT [value] FROM dbo.Settings WHERE [key] = @key`, { key }); return r.recordset.length ? str(r.recordset[0].value) : def; }
  catch { return def; }
}
async function writeSetting(key, value) {
  const r = await query(`UPDATE dbo.Settings SET [value] = @value WHERE [key] = @key`, { key, value });
  if (!r.rowsAffected[0]) await query(`INSERT INTO dbo.Settings ([key], [value]) VALUES (@key, @value)`, { key, value });
}
export async function prepSource() {
  // ยังไม่เคยเลือก + ตั้งค่าเชื่อม Office ไว้แล้ว = ใช้รายการจาก Office
  const saved = await readSetting('prep_source', '');
  return { source: (saved || (qcrdConfigured() ? 'office' : 'custom')) === 'office' ? 'office' : 'custom', group: await readSetting('prep_qcrd_group', '') };
}
const yieldText = (m) => (m && m.yieldQty ? `${+m.yieldQty.toFixed(3)} ${m.yieldUnit}`.trim() : '');

// แถว qcrd + ข้อมูลล่าสุดจาก Office (ชื่อ ผลผลิต ต้นทุน สูตร) · Office ต่อไม่ได้ = ใช้ชื่อที่จำไว้ ไม่มีสูตร
function withOffice(item, menu) {
  if (!menu) return { ...item, office: null };
  return {
    ...item, name: menu.name, batchSize: yieldText(menu), cost: menu.cost, officeActive: menu.active,
    recipe: menu.recipe.map(l => ({ code: l.code, name: l.name, qty: l.qty, unit: l.unit, cost: l.cost }))
  };
}

// all=1 (หลังบ้าน) = รวมที่ปิดอยู่ · หน้าเตรียม = เฉพาะที่เปิดใช้ (และยังใช้งานใน Office)
export async function getPrepItems(params = {}) {
  let rows;
  try {
    rows = (await query(`SELECT * FROM dbo.PrepItems ${params.all ? '' : 'WHERE IsActive = 1'} ORDER BY Sort, Id`)).recordset.map(shape);
  } catch {
    return { success: true, items: [] };   // ยังไม่ได้รัน sql:init — หน้าเตรียมใช้แบบเดิม
  }
  const src = await prepSource();
  if (src.source !== 'office') return { success: true, source: 'custom', items: rows.filter(r => r.sourceType !== 'qcrd') };
  let office = null; let officeError = '';
  try { office = await loadQcrd(); } catch (e) { officeError = e.message; }
  const items = rows.filter(r => r.sourceType === 'qcrd')
    .map(r => withOffice(r, office && office.menus.get(r.sourceId)))
    .filter(r => params.all || !office || r.officeActive !== false);
  return { success: true, source: 'office', group: src.group, officeError, items };
}

// หลังบ้าน: หมวดเมนูของ Office + เมนูในหมวดที่เลือก พร้อมสถานะว่าเลือกไว้หรือยัง
export async function getPrepOffice(params = {}) {
  if (!qcrdConfigured()) return { success: true, configured: false, groups: [], menus: [] };
  const src = await prepSource();
  const group = str(params.group) || src.group;
  let office;
  try { office = await loadQcrd({ fresh: !!params.fresh }); } catch (e) { return fail(e.message); }
  const picked = new Map((await query(`SELECT * FROM dbo.PrepItems WHERE SourceType = 'qcrd'`)).recordset.map(r => [r.SourceId, shape(r)]));
  const menus = [...office.menus.values()].filter(m => !group || m.group === group).map(m => ({
    code: m.code, name: m.name, yield: yieldText(m), yieldUnit: m.yieldUnit, cost: m.cost, active: m.active,
    recipe: m.recipe.map(l => ({ code: l.code, name: l.name, qty: l.qty, unit: l.unit, cost: l.cost })),
    item: picked.get(m.code) || null
  }));
  return { success: true, configured: true, source: src.source, group, groups: office.groups, menus };
}

export async function savePrepSource(data) {
  const source = data.source === 'office' ? 'office' : 'custom';
  await writeSetting('prep_source', source);
  if (data.group !== undefined) await writeSetting('prep_qcrd_group', str(data.group).slice(0, 50));
  clearQcrdCache();
  return { success: true, source };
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
  // ชื่อซ้ำดูเฉพาะแหล่งเดียวกัน (รายการจาก Office ซ้ำกันด้วยรหัสเมนูแทน)
  const dup = c.sourceType === 'qcrd'
    ? await query(`SELECT TOP (1) Id FROM dbo.PrepItems WHERE SourceType = 'qcrd' AND SourceId = @sourceId AND Id <> @id`, { sourceId: c.sourceId, id })
    : await query(`SELECT TOP (1) Id FROM dbo.PrepItems WHERE Name = @name AND SourceType <> 'qcrd' AND Id <> @id`, { name: c.name, id });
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
      const dup = c.sourceType === 'qcrd'
        ? await run(`SELECT TOP (1) Id FROM dbo.PrepItems WHERE SourceType = 'qcrd' AND SourceId = @sourceId`, { sourceId: c.sourceId })
        : await run(`SELECT TOP (1) Id FROM dbo.PrepItems WHERE Name = @name AND SourceType <> 'qcrd'`, { name: c.name });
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
      `SELECT RowId, TsLocal, [timestamp], branch, itemName, category, qty, unit, note, staff, itemType, SourceCode FROM dbo.Waste
        WHERE kind = 'prep' AND TsLocal BETWEEN @from AND @to ${branch ? 'AND branch = @branch' : ''} ORDER BY TsLocal, RowId`, p)
      .catch(() => query(`SELECT RowId, TsLocal, [timestamp], branch, itemName, category, qty, unit, note, staff, itemType FROM dbo.Waste
        WHERE kind = 'prep' AND TsLocal BETWEEN @from AND @to ${branch ? 'AND branch = @branch' : ''} ORDER BY TsLocal, RowId`, p));
    rows = res.recordset;
  } catch {
    return { success: true, from, to, branches: [], records: [] };
  }
  // วัตถุดิบที่ใช้เตรียม (รายการจาก Office): จำนวนที่ลง × สูตร (1 หน่วยที่ลง = 1 สูตร) · มูลค่า = จำนวน × ต้นทุนต่อสูตร
  let office = null;
  if (rows.some(r => r.SourceCode)) { try { office = await loadQcrd(); } catch { office = null; } }
  const ing = new Map(); const valueBy = {};
  if (office) {
    for (const r of rows) {
      const m = r.SourceCode && office.menus.get(r.SourceCode);
      if (!m) continue;
      const n = Number(r.qty) || 0;
      if (m.cost !== null) valueBy[r.RowId] = Math.round(n * m.cost * 100) / 100;
      for (const l of m.recipe) {
        const k = l.code + '|' + l.unit;
        if (!ing.has(k)) ing.set(k, { code: l.code, name: l.name, unit: l.unit, qty: 0, cost: 0, usedIn: new Set() });
        const x = ing.get(k); x.qty += l.qty * n; x.cost += (l.cost || 0) * n; x.usedIn.add(m.name);
      }
    }
  }
  const ingredients = [...ing.values()].map(x => { const v = niceQty(x.qty, x.unit); return { code: x.code, name: x.name, qty: Math.round(v.qty * 1000) / 1000, unit: v.unit, cost: Math.round(x.cost * 100) / 100, usedIn: [...x.usedIn] }; })
    .sort((a, b) => b.cost - a.cost);
  const br = await query(`SELECT DISTINCT branch FROM dbo.Waste WHERE kind = 'prep' AND ISNULL(branch, '') <> '' ORDER BY branch`).catch(() => ({ recordset: [] }));
  return {
    success: true, from, to, branch,
    branches: br.recordset.map(r => r.branch),
    records: rows.map(r => ({
      id: r.RowId, at: r.TsLocal instanceof Date ? r.TsLocal.toISOString().slice(0, 16).replace('T', ' ') : str(r.timestamp).slice(0, 16).replace('T', ' '),
      branch: r.branch || '', name: r.itemName || '', category: r.category || '', qty: Number(r.qty) || 0, unit: r.unit || '',
      note: r.note || '', staff: r.staff || '', itemType: r.itemType || '', sourceCode: r.SourceCode || '',
      value: valueBy[r.RowId] ?? null
    })),
    ingredients, officeLinked: !!office
  };
}
