// ── รายการเตรียม (หน้า "บันทึกการเตรียม" เลือกได้เฉพาะรายการเหล่านี้) และรายงานการเตรียม ──
// บันทึกการเตรียมเองยังอยู่ตาราง Waste (kind = 'prep') เหมือนเดิม · itemType 'prep' = เลือกจากรายการเตรียม
import { query, withTransaction, lockKey } from './db.js';
import { loadQcrd, clearQcrdCache, qcrdConfigured, niceQty } from './qcrd.js';

const str = (v) => (v === null || v === undefined ? '' : String(v).trim());
const fail = (error) => ({ success: false, error });
const TYPES = ['custom', 'menu', 'ingredient', 'qcrd'];   // qcrd = เมนูจาก Office (QC/RD) · SourceId = รหัสเมนู

const shape = (r) => ({
  id: r.Id, name: r.Name, category: r.Category || '', unit: r.Unit, batchSize: r.BatchSize || '', description: r.Description || '',
  sourceType: r.SourceType || 'custom', sourceId: r.SourceId || '', sort: r.Sort, isActive: !!r.IsActive,
  // หน่วยหน้าทิ้ง (ว่าง = ใช้หน่วยเตรียม) · wasteFactor = 1 หน่วยเตรียม เท่ากับกี่หน่วยหน้าทิ้ง
  wasteUnit: r.WasteUnit || '', wasteFactor: r.WasteFactor !== null && r.WasteFactor !== undefined && Number(r.WasteFactor) > 0 ? Number(r.WasteFactor) : null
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

// หลังบ้าน › เมนูเตรียม: หน่วยหน้าทิ้ง + อัตราแปลง (ไม่ยุ่งกับหน่วยเตรียม/หน้าเตรียม)
export async function savePrepWasteUnit(data) {
  const id = Number(data.id) || 0;
  if (!id) return fail('ไม่พบรายการนี้');
  let wasteUnit = str(data.wasteUnit).slice(0, 40);
  const f = Number(data.wasteFactor);
  let wasteFactor = Number.isFinite(f) && f > 0 ? Math.round(f * 10000) / 10000 : null;
  try {
    const cur = (await query(`SELECT Unit FROM dbo.PrepItems WHERE Id = @id`, { id })).recordset[0];
    if (!cur) return fail('ไม่พบรายการนี้');
    if (!wasteUnit || wasteUnit === str(cur.Unit)) { wasteUnit = null; wasteFactor = null; }   // เหมือนหน้าเตรียม
    await query(`UPDATE dbo.PrepItems SET WasteUnit = @wasteUnit, WasteFactor = @wasteFactor WHERE Id = @id`, { id, wasteUnit, wasteFactor });
  } catch (e) {
    if (/Invalid column name/i.test(String(e && e.message))) return fail('ฐานข้อมูลยังไม่มีช่องหน่วยหน้าทิ้ง — รัน update-api.bat ที่เครื่อง SQL ก่อน');
    throw e;
  }
  return { success: true, id, wasteUnit: wasteUnit || '', wasteFactor };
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
    ingredients, officeLinked: !!office,
    // แผนเตรียมในช่วงเดียวกัน (เทียบแผนกับที่เตรียมจริงในรายงาน)
    plans: await query(`SELECT ItemName, Unit, SUM(Qty) AS q FROM dbo.PrepPlans WHERE PlanDate BETWEEN @f AND @t ${branch ? 'AND Branch = @branch' : ''} GROUP BY ItemName, Unit`,
      { f: new Date(`${from}T00:00:00Z`), t: new Date(`${to}T00:00:00Z`), branch })
      .then(r => r.recordset.map(x => ({ name: x.ItemName, unit: x.Unit, qty: Number(x.q) || 0 }))).catch(() => [])
  };
}

// ── แผนเตรียมล่วงหน้า ──
const PLAN_AHEAD_DAYS = 14;
const thaiToday = () => new Date(Date.now() + 7 * 3600e3).toISOString().slice(0, 10);
const addDaysYmd = (ymd, n) => { const d = new Date(`${ymd}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const ymdOut = (v) => (v instanceof Date ? v.toISOString().slice(0, 10) : str(v).slice(0, 10));
// แยกตามรอบ [เปิดร้าน, บ่าย, สุดท้าย] — ใช้ได้เฉพาะเมื่อรวมกันเท่ายอดของแผน (ไม่งั้นถือว่าไม่แยกรอบ)
const round3 = (n) => Math.round((Number(n) || 0) * 1000) / 1000;
function cleanRounds(v, qty) {
  let a = v;
  if (typeof v === 'string') { try { a = JSON.parse(v); } catch { return null; } }
  if (!Array.isArray(a) || a.length !== 3) return null;
  const r = a.map(round3);
  return r.every(x => x >= 0) && Math.abs(r[0] + r[1] + r[2] - qty) < 0.002 ? r : null;
}
// ยังไม่ได้รัน sql:init = ไม่มีคอลัมน์ Rounds → แผนยังใช้ได้ แค่ไม่แยกรอบ
let roundsCol = false;
async function hasRounds() {
  if (!roundsCol) roundsCol = !!(await query(`SELECT COL_LENGTH('dbo.PrepPlans', 'Rounds') AS n`)).recordset[0].n;
  return roundsCol;
}
const shapePlan = (r) => ({
  id: r.Id, branch: r.Branch || '', date: ymdOut(r.PlanDate), name: r.ItemName, unit: r.Unit, category: r.Category || '',
  sourceCode: r.SourceCode || '', qty: Number(r.Qty) || 0, rounds: cleanRounds(r.Rounds, Number(r.Qty) || 0), note: r.Note || '', createdBy: r.CreatedBy || '',
  doneAt: r.DoneAt instanceof Date ? new Date(r.DoneAt.getTime() + 7 * 3600e3).toISOString().slice(0, 16).replace('T', ' ') : '', doneBy: r.DoneBy || ''
});

// แผนของช่วงวัน (from..to) · branch ว่าง = ทุกสาขา
export async function getPrepPlans(params = {}) {
  const from = YMD.test(str(params.from)) ? str(params.from) : thaiToday();
  const to = YMD.test(str(params.to)) ? str(params.to) : from;
  const branch = str(params.branch);
  try {
    const res = await query(`SELECT * FROM dbo.PrepPlans WHERE PlanDate BETWEEN @from AND @to ${branch ? 'AND Branch = @branch' : ''} ORDER BY PlanDate, Id`,
      { from: new Date(`${from}T00:00:00Z`), to: new Date(`${to}T00:00:00Z`), branch });
    return { success: true, plans: res.recordset.map(shapePlan) };
  } catch {
    return { success: true, plans: [] };   // ยังไม่ได้รัน sql:init
  }
}

// วาง/แก้แผน (สาขา × วัน × รายการ × หน่วย เดิม = ทับ) · qty 0 = ลบแผน
// หน่วยของรายการเตรียมล็อกตามที่ตั้งในหลังบ้าน (PrepItems) — หน้าเตรียมเปลี่ยนหน่วยเองไม่ได้
// ไม่มีในรายการ (รายการเก่า/ยังไม่ได้รัน sql:init) = ใช้หน่วยที่ส่งมาเหมือนเดิม
export async function lockedPrepUnit(name, unit) {
  const n = str(name);
  if (!n) return str(unit);
  try {
    const r = (await query(`SELECT TOP 1 Unit FROM dbo.PrepItems WHERE IsActive = 1 AND Name = @n ORDER BY Sort, Id`, { n })).recordset[0];
    return r && str(r.Unit) ? str(r.Unit) : str(unit);
  } catch { return str(unit); }
}

export async function savePrepPlan(data) {
  const date = str(data.date);
  const today = thaiToday();
  if (!YMD.test(date) || date < today || date > addDaysYmd(today, PLAN_AHEAD_DAYS)) return fail(`วางแผนได้ตั้งแต่วันนี้ถึงล่วงหน้า ${PLAN_AHEAD_DAYS} วัน`);
  const name = str(data.itemName).slice(0, 200); const unit = (await lockedPrepUnit(name, data.unit)).slice(0, 40);
  if (!name || !unit) return fail('กรุณาเลือกรายการและหน่วย');
  const qty = Math.round((Number(data.qty) || 0) * 1000) / 1000;
  const p = { branch: str(data.branch).slice(0, 120), date: new Date(`${date}T00:00:00Z`), name, unit };
  if (!(qty > 0)) {
    await query(`DELETE FROM dbo.PrepPlans WHERE Branch = @branch AND PlanDate = @date AND ItemName = @name AND Unit = @unit`, p);
    return { success: true, removed: true };
  }
  const v = { ...p, qty, category: str(data.category).slice(0, 100) || null, code: str(data.sourceCode).slice(0, 60) || null,
    note: str(data.note).slice(0, 300) || null, by: str(data.staff).slice(0, 120) || null };
  // แก้ยอดเองทีละรายการ = ไม่แยกรอบแล้ว (ยอดรอบเดิมไม่ตรงกับยอดใหม่)
  const upd = await query(`UPDATE dbo.PrepPlans SET ${await hasRounds() ? 'Rounds = NULL, ' : ''}Qty = @qty, Category = @category, SourceCode = @code, Note = @note, CreatedBy = @by, UpdatedAt = SYSUTCDATETIME(), DoneAt = NULL, DoneBy = NULL
    WHERE Branch = @branch AND PlanDate = @date AND ItemName = @name AND Unit = @unit`, v);
  if (!upd.rowsAffected[0]) await query(`INSERT INTO dbo.PrepPlans (Branch, PlanDate, ItemName, Unit, Category, SourceCode, Qty, Note, CreatedBy)
    VALUES (@branch, @date, @name, @unit, @category, @code, @qty, @note, @by)`, v);
  return { success: true };
}

// ลงแผนหลายรายการพร้อมกัน (หน้าแพลนข้าวมันไก่จากยอดขาย) — สำเร็จทั้งชุดหรือไม่ลงเลย
//   mode 'day'  = แผนทั้งวัน: items [{ itemName, unit, category, sourceCode, qty, rounds: [เปิดร้าน, บ่าย, สุดท้าย] }] ทับแผนเดิมของรายการนั้น
//   mode 'last' = รอบสุดท้ายของวันนี้: items [{ …, cook }] → แผนใหม่ = ที่เตรียมไปแล้ววันนี้ (นับจากฐาน) + cook
export async function savePrepPlans(data) {
  const last = data.mode === 'last';
  const today = thaiToday(); const date = last ? today : str(data.date);
  if (!YMD.test(date) || date < today || date > addDaysYmd(today, PLAN_AHEAD_DAYS)) return fail(`วางแผนได้ตั้งแต่วันนี้ถึงล่วงหน้า ${PLAN_AHEAD_DAYS} วัน`);
  if (last && data.date && str(data.date) !== today) return fail('ข้ามวันแล้ว เปิดหน้านี้ใหม่อีกครั้ง');
  const branch = str(data.branch).slice(0, 120);
  if (!branch) return fail('กรุณากรอกสาขา');
  const list = (Array.isArray(data.items) ? data.items : []).slice(0, 60).map(i => ({
    name: str(i.itemName).slice(0, 200), unit: str(i.unit).slice(0, 40), category: str(i.category).slice(0, 100) || null,
    code: str(i.sourceCode).slice(0, 60) || null, qty: round3(last ? i.cook : i.qty), rounds: i.rounds
  }));
  if (!list.length) return fail('ไม่มีรายการให้ลงแผน');
  for (const i of list) {
    if (!i.name || !i.unit || !(i.qty >= 0) || i.qty > 100000 || (!last && !(i.qty > 0))) return fail(`จำนวนของ "${i.name}" ไม่ถูกต้อง`);
    // หน่วยในหลังบ้านเปลี่ยนไประหว่างเปิดหน้านี้ = จำนวนที่คำนวณไว้ผิดหน่วย ห้ามลง
    if (await lockedPrepUnit(i.name, i.unit) !== i.unit) return fail(`หน่วยของ "${i.name}" ในหลังบ้านเปลี่ยนไป กดรีเฟรชแล้วลงแผนใหม่`);
  }
  const by = str(data.staff).slice(0, 120) || null; const withRounds = await hasRounds();
  const day = new Date(`${date}T00:00:00Z`);
  let saved = 0;
  await withTransaction(async (run) => {
    saved = 0;
    await lockKey(run, `prep-plan:${branch}:${date}`);
    for (const i of list) {
      const p = { branch, date: day, name: i.name, unit: i.unit };
      const where = 'Branch = @branch AND PlanDate = @date AND ItemName = @name AND Unit = @unit';
      const old = (await run(`SELECT * FROM dbo.PrepPlans WHERE ${where}`, p)).recordset[0];
      let qty = i.qty; let rounds = i.rounds;
      if (last) {
        if (!old && !(i.qty > 0)) continue;
        const have = round3((await run(`SELECT ISNULL(SUM(qty), 0) AS q FROM dbo.Waste WHERE kind = 'prep' AND branch = @branch AND itemName = @name AND unit = @unit
          AND TsLocal >= @date AND TsLocal < DATEADD(day, 1, @date)`, p)).recordset[0].q);
        const before = old ? cleanRounds(old.Rounds, Number(old.Qty) || 0) : null;
        const first = before ? Math.min(before[0], have) : have;
        qty = round3(have + i.qty); rounds = [first, round3(have - first), i.qty];
        if (!(qty > 0)) { await run(`DELETE FROM dbo.PrepPlans WHERE ${where}`, p); saved++; continue; }
      }
      const clean = cleanRounds(rounds, qty);
      const v = { ...p, qty, category: i.category, code: i.code, by, ...(withRounds ? { rounds: clean ? JSON.stringify(clean) : null } : {}) };
      if (old) await run(`UPDATE dbo.PrepPlans SET Qty = @qty, Category = @category, SourceCode = @code, CreatedBy = @by${withRounds ? ', Rounds = @rounds' : ''},
        UpdatedAt = SYSUTCDATETIME(), DoneAt = NULL, DoneBy = NULL WHERE ${where}`, v);
      else await run(`INSERT INTO dbo.PrepPlans (Branch, PlanDate, ItemName, Unit, Category, SourceCode, Qty, CreatedBy${withRounds ? ', Rounds' : ''})
        VALUES (@branch, @date, @name, @unit, @category, @code, @qty, @by${withRounds ? ', @rounds' : ''})`, v);
      saved++;
    }
  }, { isolation: 'READ_COMMITTED' });
  return { success: true, saved };
}

// "เตรียมเสร็จแล้ว": บันทึกส่วนที่ยังขาดจากแผนเป็นการเตรียม แล้วปิดแผน (เฉพาะวันนี้หรือย้อนหลัง 7 วัน)
// round (0–2) = เฉพาะให้ครบถึงรอบนั้น แผนยังไม่ปิดจนกว่าจะครบทั้งวัน
export async function completePrepPlan(data) {
  const id = Number(data.id) || 0;
  const staff = str(data.staff).slice(0, 120) || 'ไม่ระบุ';
  const plan = (await query(`SELECT * FROM dbo.PrepPlans WHERE Id = @id`, { id })).recordset[0];
  if (!plan) return fail('ไม่พบแผนนี้');
  const pl = shapePlan(plan);
  const today = thaiToday();
  if (pl.date > today) return fail('ยังไม่ถึงวันที่แพลน');
  if (pl.date < addDaysYmd(today, -7)) return fail('ปิดแผนย้อนหลังได้ไม่เกิน 7 วัน');
  if (pl.doneAt) return { success: true, already: true, added: 0 };
  const done = await query(`SELECT ISNULL(SUM(qty), 0) AS q FROM dbo.Waste WHERE kind = 'prep' AND branch = @branch AND itemName = @name AND unit = @unit
      AND TsLocal >= @from AND TsLocal < DATEADD(day, 1, @from)`, { branch: pl.branch, name: pl.name, unit: pl.unit, from: new Date(`${pl.date}T00:00:00Z`) });
  const upto = pl.rounds && [0, 1, 2].includes(data.round) ? round3(pl.rounds.slice(0, data.round + 1).reduce((s, x) => s + x, 0)) : pl.qty;
  const remaining = round3(upto - Number(done.recordset[0].q || 0));
  const nowLocal = new Date(Date.now() + 7 * 3600e3).toISOString();
  const ts = pl.date === today ? nowLocal.slice(0, 19) + '+07:00' : `${pl.date}T12:00:00+07:00`;
  let daySeq;
  if (remaining > 0) {
    const { savePrepRecord } = await import('./write.js');
    const r = await savePrepRecord({ timestamp: ts, branch: pl.branch, itemName: pl.name, category: pl.category, qty: remaining, unit: pl.unit,
      note: 'เตรียมเสร็จตามแผน', staff, itemType: 'prep', sourceCode: pl.sourceCode });
    if (!r || r.success === false) return fail((r && r.error) || 'บันทึกการเตรียมไม่สำเร็จ');
    daySeq = r.daySeq;
  }
  if (upto >= pl.qty) await query(`UPDATE dbo.PrepPlans SET DoneAt = SYSUTCDATETIME(), DoneBy = @staff WHERE Id = @id`, { id, staff });
  return { success: true, added: Math.max(0, remaining), ...(daySeq ? { daySeq } : {}) };
}
