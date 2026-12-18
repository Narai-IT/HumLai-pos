// หลังบ้าน > สต๊อก > รายการเตรียม (Prep)
// ตั้งว่าหน้า "บันทึกการเตรียม" ให้เลือกอะไรได้บ้าง: เพิ่มจากเมนู / จากวัตถุดิบ / สร้างรายการใหม่ · หน่วย หมวด ลำดับ เปิด/ปิด
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { PageHead, Notice } from './shared';
import { apiGet, apiPost, PREP_UNITS } from './util';

// ช่องหน่วย: พิมพ์เองได้ (เช่น ซอง/ม้วน) · มีรายการหน่วยที่ใช้บ่อยให้เลือก (datalist "prep-units")
const UNIT_LIST_ID = 'prep-units';
function UnitList({ extra = [] }) {
  const units = [...new Set([...PREP_UNITS, ...extra].map(u => String(u || '').trim()).filter(Boolean))];
  return <datalist id={UNIT_LIST_ID}>{units.map(u => <option key={u} value={u} />)}</datalist>;
}
const cleanUnit = (u) => String(u || '').trim().slice(0, 40);
// ช่องหน่วยในตาราง: พิมพ์แล้วกด Enter หรือคลิกออก = บันทึก (ว่าง = คืนค่าเดิม)
function UnitCell({ value, disabled, onSave, label }) {
  const [v, setV] = useState(value || '');
  const commit = () => { const u = cleanUnit(v); if (!u) { setV(value || ''); return; } if (u !== value) onSave(u); };
  return (
    <input className="bo-input bo-unit" list={UNIT_LIST_ID} value={v} disabled={disabled} placeholder="พิมพ์หรือเลือก"
      onChange={e => setV(e.target.value)} onBlur={commit} onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur(); }} aria-label={label} />
  );
}

// ช่องหน่วยหน้าทิ้ง (หน้าทิ้ง/โอน/เหลือ): หน่วย + อัตรา "1 หน่วยเตรียม = N หน่วยหน้าทิ้ง" · ว่าง = ใช้หน่วยเตรียม
// บันทึกเมื่อออกจากช่องทั้งคู่ (ย้ายจากช่องหน่วยไปช่องอัตรายังไม่บันทึก)
const fmtF = (n) => (n === null || n === undefined ? '' : String(+Number(n).toFixed(4)));
function WasteUnitCell({ item, disabled, onSave }) {
  const [u, setU] = useState(item.wasteUnit || '');
  const [f, setF] = useState(fmtF(item.wasteFactor));
  const unit = cleanUnit(u);
  const same = !unit || unit === item.unit;
  const commit = (e) => {
    if (e.currentTarget.contains(e.relatedTarget)) return;
    const fac = Number(f) > 0 ? Number(f) : null;
    if (same) { setU(''); setF(''); }
    if ((same ? '' : unit) === (item.wasteUnit || '') && (same ? null : fac) === (item.wasteFactor ?? null)) return;
    onSave(same ? '' : unit, same ? null : fac);
  };
  return (
    <div className="bo-wunit" onBlur={commit} data-testid={`waste-unit-${item.id}`}>
      <input className="bo-input bo-unit" list={UNIT_LIST_ID} value={u} disabled={disabled} placeholder="เหมือนเตรียม"
        onChange={e => setU(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur(); }} aria-label={`หน่วยหน้าทิ้ง ${item.name}`} />
      {!same && (
        <span className="bo-wunit-rate">1 {item.unit} =
          <input className={`bo-input bo-wunit-f${Number(f) > 0 ? '' : ' need'}`} type="number" min="0" step="any" inputMode="decimal" value={f} disabled={disabled}
            placeholder="?" onChange={e => setF(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur(); }} aria-label={`อัตราแปลง ${item.name}`} /> {unit}
        </span>
      )}
    </div>
  );
}
const wasteUnitMsg = (name, unit, fac, prepUnit) => (!unit ? `✅ "${name}" หน้าทิ้งใช้หน่วยเดียวกับหน้าเตรียม` : fac
  ? `✅ "${name}" หน้าทิ้งลงเป็น ${unit} (1 ${prepUnit} = ${fmtF(fac)} ${unit})`
  : `⚠️ "${name}" หน้าทิ้งลงเป็น ${unit} แล้ว — ใส่อัตราแปลงด้วย ไม่งั้นคิดมูลค่าของที่ทิ้งไม่ได้`);

const SRC = { custom: ['สร้างเอง', 'violet'], menu: ['เมนู', 'low'], ingredient: ['วัตถุดิบ', 'ok'] };
const blank = { id: 0, name: '', category: '', unit: '', batchSize: '', description: '', sourceType: 'custom', sourceId: '', isActive: true };

function ItemForm({ value, categories, onClose, onSaved }) {
  const [f, setF] = useState(value);
  const [err, setErr] = useState('');
  const [saving, setSaving] = useState(false);
  const set = (k, v) => setF(x => ({ ...x, [k]: v }));
  const save = async () => {
    if (!f.name.trim()) { setErr('กรุณาใส่ชื่อรายการ'); return; }
    if (!cleanUnit(f.unit)) { setErr('กรุณาใส่หน่วย'); return; }
    setSaving(true); setErr('');
    try { await apiPost('savePrepItem', { item: { ...f, unit: cleanUnit(f.unit) } }); onSaved(f.id ? `✅ บันทึก "${f.name}" แล้ว` : `✅ สร้าง "${f.name}" แล้ว`); }
    catch (e) { setErr(e.message); }
    setSaving(false);
  };
  const quick = PREP_UNITS.slice(0, 10);
  return (
    <div className="bo-modal-back" onClick={() => !saving && onClose()}>
      <div className="bo-modal" onClick={e => e.stopPropagation()} role="dialog" aria-label="รายการเตรียม">
        <h3>{f.id ? `✏️ แก้ไข "${value.name}"` : '✨ สร้างรายการเตรียมใหม่'}</h3>
        <div className="bo-form">
          <label className="full">ชื่อรายการ *<input className="bo-input" value={f.name} onChange={e => set('name', e.target.value)} autoFocus placeholder="เช่น น้ำซุปไก่" /></label>
          <label>หมวด<input className="bo-input" list="prep-cats" value={f.category} onChange={e => set('category', e.target.value)} placeholder="เลือกหรือพิมพ์ใหม่" />
            <datalist id="prep-cats">{categories.map(c => <option key={c} value={c} />)}</datalist></label>
          <label>หน่วย * <span className="bo-mut" style={{ display: 'inline', fontWeight: 500 }}>(พิมพ์เองได้)</span>
            <input className="bo-input" list={UNIT_LIST_ID} value={f.unit} onChange={e => set('unit', e.target.value)} placeholder="เช่น หม้อ / ซอง / ม้วน" maxLength={40} />
            <span className="bo-unit-chips">{quick.map(u => <button key={u} type="button" className={f.unit === u ? 'on' : ''} onClick={() => set('unit', u)}>{u}</button>)}</span>
          </label>
          <label>ขนาดต่อรอบ (ไม่บังคับ)<input className="bo-input" value={f.batchSize} onChange={e => set('batchSize', e.target.value)} placeholder="เช่น 20 ลิตร" /></label>
          <label>สถานะ<select className="bo-select" value={f.isActive ? '1' : '0'} onChange={e => set('isActive', e.target.value === '1')}>
            <option value="1">เปิดใช้</option><option value="0">ปิด (ซ่อนจากหน้าเตรียม)</option></select></label>
          <label className="full">คำอธิบาย<input className="bo-input" value={f.description} onChange={e => set('description', e.target.value)} placeholder="เช่น ต้มจากโครงไก่" /></label>
        </div>
        {err && <div className="bo-notice bad" style={{ marginTop: 10 }}>❌ {err}</div>}
        <div className="bo-modal-actions">
          <button type="button" className="bo-btn ghost" onClick={onClose} disabled={saving}>ยกเลิก</button>
          <button type="button" className="bo-btn green" onClick={save} disabled={saving}>💾 บันทึก</button>
        </div>
      </div>
    </div>
  );
}

// เลือกหลายรายการจากเมนู/วัตถุดิบ — หน่วยตั้งต้น: เมนู = จาน · วัตถุดิบ = หน่วยของวัตถุดิบ
function Picker({ kind, source, existing, onClose, onAdded }) {
  const [pick, setPick] = useState({});
  const [q, setQ] = useState('');
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState('');
  const list = source.filter(x => !q || x.name.toLowerCase().includes(q.toLowerCase()));
  const chosen = source.filter(x => pick[x.id]);
  const add = async () => {
    if (!chosen.length) { setErr('ยังไม่ได้เลือกรายการ'); return; }
    const noUnit = chosen.find(x => !cleanUnit(pick[x.id]));
    if (noUnit) { setErr(`กรุณาใส่หน่วยของ "${noUnit.name}"`); return; }
    setSaving(true);
    try {
      const r = await apiPost('addPrepItems', { items: chosen.map(x => ({ name: x.name, unit: cleanUnit(pick[x.id]), category: x.category, sourceType: kind, sourceId: x.id })) });
      onAdded(`✅ เพิ่ม ${r.added} รายการ` + (r.skipped ? ` · ข้าม ${r.skipped} รายการที่มีอยู่แล้ว` : ''));
    } catch (e) { setErr(e.message); }
    setSaving(false);
  };
  return (
    <div className="bo-modal-back" onClick={() => !saving && onClose()}>
      <div className="bo-modal" style={{ width: 'min(640px, 100%)' }} onClick={e => e.stopPropagation()} role="dialog" aria-label="เลือกรายการ">
        <h3>{kind === 'menu' ? '＋ เพิ่มจากเมนู' : '＋ เพิ่มจากวัตถุดิบ'}</h3>
        <UnitList extra={source.map(x => x.unit)} />
        <input className="bo-input" style={{ width: '100%', boxSizing: 'border-box', marginBottom: 8 }} value={q} onChange={e => setQ(e.target.value)} placeholder="🔍 ค้นหา" />
        <div style={{ maxHeight: '52vh', overflow: 'auto', border: '1px solid #e2e8f0', borderRadius: 10 }}>
          <table className="bo-table"><tbody>{list.map(x => {
            const has = existing.has(x.name);
            return (
              <tr key={x.id} className={has ? 'dim' : ''}>
                <td style={{ width: 30 }}><input type="checkbox" disabled={has} checked={!!pick[x.id]} aria-label={x.name}
                  onChange={e => setPick(p => { const n = { ...p }; if (e.target.checked) n[x.id] = x.unit || (kind === 'menu' ? 'จาน' : ''); else delete n[x.id]; return n; })} /></td>
                <td><b>{x.name}</b>{x.category && <span className="bo-mut">{x.category}</span>}</td>
                <td>{has ? <span className="bo-pill gray">มีแล้ว</span> : pick[x.id] !== undefined && (
                  <input className="bo-input bo-unit" list={UNIT_LIST_ID} value={pick[x.id]} placeholder="หน่วย" maxLength={40}
                    onChange={e => setPick(p => ({ ...p, [x.id]: e.target.value }))} aria-label={`หน่วย ${x.name}`} />)}</td>
              </tr>
            );
          })}</tbody></table>
        </div>
        {err && <div className="bo-notice bad" style={{ marginTop: 10 }}>❌ {err}</div>}
        <div className="bo-modal-actions">
          <span className="bo-label" style={{ marginRight: 'auto' }}>เลือก {chosen.length} รายการ</span>
          <button type="button" className="bo-btn ghost" onClick={onClose} disabled={saving}>ยกเลิก</button>
          <button type="button" className="bo-btn green" onClick={add} disabled={saving}>＋ เพิ่ม</button>
        </div>
      </div>
    </div>
  );
}

function CustomPrep({ menu = [], sourcePanel = null }) {
  const [items, setItems] = useState(null);
  const [msg, setMsg] = useState('');
  const [tab, setTab] = useState('all');
  const [q, setQ] = useState('');
  const [edit, setEdit] = useState(null);
  const [picker, setPicker] = useState(null);   // { kind, source }

  const load = useCallback(async () => {
    try { setItems((await apiGet('getPrepItems', { all: 1 })).items); } catch (e) { setMsg('❌ ' + e.message); }
  }, []);
  useEffect(() => { const t = setTimeout(load, 0); return () => clearTimeout(t); }, [load]);

  const all = useMemo(() => items || [], [items]);
  const categories = useMemo(() => [...new Set(all.map(i => i.category).filter(Boolean))], [all]);
  const usedUnits = useMemo(() => all.flatMap(i => [i.unit, i.wasteUnit]), [all]);
  const shown = all.filter(i => (tab === 'all' || (tab === 'on' ? i.isActive : !i.isActive)) && (!q || i.name.toLowerCase().includes(q.toLowerCase())));
  const groups = useMemo(() => {
    const m = new Map();
    for (const i of shown) { const c = i.category || 'อื่น ๆ'; if (!m.has(c)) m.set(c, []); m.get(c).push(i); }
    return [...m];
  }, [shown]);
  const done = (text) => { setEdit(null); setPicker(null); setMsg(text); load(); };

  const toggle = async (i) => {
    try { await apiPost('savePrepItem', { item: { ...i, isActive: !i.isActive } }); load(); } catch (e) { setMsg('❌ ' + e.message); }
  };
  const saveUnit = async (i, unit) => {
    try { await apiPost('savePrepItem', { item: { ...i, unit } }); done(`✅ เปลี่ยนหน่วยของ "${i.name}" เป็น ${unit} แล้ว`); } catch (e) { setMsg('❌ ' + e.message); load(); }
  };
  const saveWasteUnit = async (i, wasteUnit, wasteFactor) => {
    try { await apiPost('savePrepWasteUnit', { id: i.id, wasteUnit, wasteFactor }); done(wasteUnitMsg(i.name, wasteUnit, wasteFactor, i.unit)); } catch (e) { setMsg('❌ ' + e.message); load(); }
  };
  const remove = async (i) => {
    if (!window.confirm(`ลบ "${i.name}" ออกจากรายการเตรียม? (ประวัติที่บันทึกไว้ไม่หาย)`)) return;
    try { await apiPost('deletePrepItem', { id: i.id }); done(`✅ ลบ "${i.name}" แล้ว`); } catch (e) { setMsg('❌ ' + e.message); }
  };
  // เลื่อนขึ้น/ลงภายในลำดับทั้งหมด
  const move = async (i, dir) => {
    const ids = all.map(x => x.id);
    const at = ids.indexOf(i.id); const to = at + dir;
    if (to < 0 || to >= ids.length) return;
    [ids[at], ids[to]] = [ids[to], ids[at]];
    setItems(ids.map(id => all.find(x => x.id === id)));
    try { await apiPost('sortPrepItems', { ids }); } catch (e) { setMsg('❌ ' + e.message); load(); }
  };
  const openMenu = () => setPicker({
    kind: 'menu',
    source: [...new Map(menu.filter(m => m && m.name).map(m => [String(m.name).trim(), { id: String(m.id), name: String(m.name).trim(), category: m.category || '', unit: 'จาน' }])).values()]
      .sort((a, b) => a.name.localeCompare(b.name, 'th'))
  });
  const openIng = async () => {
    try {
      const r = await apiGet('getIngredients');
      setPicker({ kind: 'ingredient', source: (r.ingredients || []).map(x => ({ id: x.id, name: x.name, category: x.category, unit: x.unit })) });
    } catch (e) { setMsg('❌ ' + e.message); }
  };
  const active = all.filter(i => i.isActive).length;

  return (
    <div className="bo-page">
      <PageHead icon="🧑‍🍳" title="รายการเตรียม (Prep)" sub={`รายการที่พนักงานเลือกได้ในหน้า "บันทึกการเตรียม" · เปิดใช้ ${active} รายการ`}>
        <button type="button" className="bo-btn green" onClick={openMenu}>＋ เพิ่มจากเมนู</button>
        <button type="button" className="bo-btn blue" onClick={openIng}>＋ เพิ่มจากวัตถุดิบ</button>
        <button type="button" className="bo-btn" onClick={() => setEdit({ ...blank })}>✨ สร้างรายการใหม่</button>
      </PageHead>
      <Notice msg={msg} onClose={() => setMsg('')} />
      {sourcePanel}
      <div className="bo-card bo-row">
        <input className="bo-input" value={q} onChange={e => setQ(e.target.value)} placeholder="🔍 ค้นหารายการ" />
        <span className="bo-tabs">
          <button type="button" className={tab === 'all' ? 'on' : ''} onClick={() => setTab('all')}>ทั้งหมด {all.length}</button>
          <button type="button" className={tab === 'on' ? 'on' : ''} onClick={() => setTab('on')}>เปิดใช้ {active}</button>
          <button type="button" className={tab === 'off' ? 'on' : ''} onClick={() => setTab('off')}>ปิดอยู่ {all.length - active}</button>
        </span>
        <span className="bo-label" style={{ marginLeft: 'auto', fontWeight: 600 }}>ยังไม่มีรายการที่เปิดใช้ = หน้าเตรียมแสดงทุกเมนูและวัตถุดิบเหมือนเดิม</span>
      </div>
      <div className="bo-card" style={{ padding: 6 }}>
        {!items ? <div className="bo-empty">กำลังโหลด…</div> : !shown.length ? <div className="bo-empty">ยังไม่มีรายการ — กด "สร้างรายการใหม่" หรือเพิ่มจากเมนู/วัตถุดิบ</div> : (
          <div className="bo-table-wrap"><table className="bo-table">
            <thead><tr><th style={{ width: 64 }}>ลำดับ</th><th>ชื่อรายการ</th><th>ที่มา</th><th>หน่วย</th><th>หน่วยหน้าทิ้ง</th><th>ขนาด/รอบ</th><th className="c">ใช้งาน</th><th></th></tr></thead>
            {groups.map(([cat, list]) => (
              <tbody key={cat}>
                <tr><td colSpan={8} style={{ background: '#f8fafc', fontWeight: 800, color: '#475569', fontSize: '0.8rem' }}>{cat} ({list.length})</td></tr>
                {list.map(i => (
                  <tr key={i.id} className={i.isActive ? '' : 'dim'}>
                    <td style={{ whiteSpace: 'nowrap' }}>
                      <button type="button" className="bo-btn ghost sm" onClick={() => move(i, -1)} aria-label={`เลื่อน ${i.name} ขึ้น`}>▲</button>{' '}
                      <button type="button" className="bo-btn ghost sm" onClick={() => move(i, 1)} aria-label={`เลื่อน ${i.name} ลง`}>▼</button>
                    </td>
                    <td><b>{i.name}</b>{i.description && <span className="bo-mut">{i.description}</span>}</td>
                    <td><span className={`bo-pill ${SRC[i.sourceType][1]}`}>{SRC[i.sourceType][0]}</span></td>
                    <td><UnitCell key={i.id + i.unit} value={i.unit} label={`หน่วย ${i.name}`} onSave={u => saveUnit(i, u)} /></td>
                    <td><WasteUnitCell key={`${i.id}|${i.unit}|${i.wasteUnit}|${i.wasteFactor}`} item={i} onSave={(u, f) => saveWasteUnit(i, u, f)} /></td>
                    <td>{i.batchSize || '-'}</td>
                    <td className="c"><button type="button" className={`bo-btn sm ${i.isActive ? 'green' : 'ghost'}`} onClick={() => toggle(i)}>{i.isActive ? 'เปิด' : 'ปิด'}</button></td>
                    <td className="r" style={{ whiteSpace: 'nowrap' }}>
                      <button type="button" className="bo-btn ghost sm" onClick={() => setEdit({ ...i })}>✏️ แก้ไข</button>{' '}
                      <button type="button" className="bo-btn ghost sm" onClick={() => remove(i)} aria-label={`ลบ ${i.name}`}>🗑️</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            ))}
          </table></div>
        )}
      </div>
      <div className="bo-note">หน้าเตรียมแสดงตามลำดับในหน้านี้ (กด ▲▼ เพื่อเลื่อน) · ปิดใช้งาน = ซ่อนจากหน้าเตรียม · หน่วยหน้าทิ้ง = หน่วยที่ใช้ในหน้าทิ้ง/โอน/เหลือ (ว่าง = เหมือนหน้าเตรียม · ใส่อัตราแปลงเพื่อคิดมูลค่า) · ลบรายการแล้วประวัติที่บันทึกไว้ไม่หาย · ดูยอดที่เตรียมได้ที่ "รายงานการเตรียม"</div>

      <UnitList extra={usedUnits} />
      {edit && <ItemForm value={edit} categories={categories} onClose={() => setEdit(null)} onSaved={done} />}
      {picker && <Picker kind={picker.kind} source={picker.source} existing={new Set(all.map(i => i.name))} onClose={() => setPicker(null)} onAdded={done} />}
    </div>
  );
}

// ── แหล่งรายการ: ตั้งเอง / ดึงจาก Office (QC/RD › เมนู) ──
const fmt2 = (n) => (n === null || n === undefined ? '-' : Number(n).toLocaleString('th-TH', { maximumFractionDigits: 2 }));
const baht = (n) => (n === null || n === undefined ? '-' : '฿' + Number(n).toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
const nice = (q, u) => (q >= 1000 && /^(กรัม|g)$/i.test(u) ? `${fmt2(q / 1000)} กก.` : q >= 1000 && /^(มล\.?|ml)$/i.test(u) ? `${fmt2(q / 1000)} ลิตร` : `${fmt2(q)} ${u}`);
// หน่วยที่พนักงานลงตั้งต้น: น้ำซุป/ข้าว = หม้อ · อื่น ๆ = ชุด (1 หน่วย = 1 สูตร · แก้ได้)
const defaultUnit = (m) => (/ซุป|ข้าว|น้ำซุป/.test(m.name) || /ลิตร/.test(m.yieldUnit || '') ? 'หม้อ' : 'ชุด');
const OFFICE_EXTRA = ['สูตร', 'ชุด'];

function SourcePanel({ source, configured, onPick, busy }) {
  return (
    <div className="bo-card">
      <div className="bo-row" style={{ alignItems: 'stretch' }}>
        {[['custom', 'ตั้งเองในหน้านี้', 'สร้างเอง / เพิ่มจากเมนู POS / วัตถุดิบ'],
          ['office', 'ดึงจาก Office › QC/RD › เมนู', configured ? 'ชื่อ ผลผลิต ต้นทุน และสูตร ตาม Office เสมอ (แก้ที่ Office ที่เดียว)' : 'ยังไม่ได้ตั้งค่าเชื่อม Office (QCRD_DB_USER/PASSWORD ใน .env)']].map(([k, t, d]) => (
          <button key={k} type="button" disabled={busy || (k === 'office' && !configured)} onClick={() => onPick(k)}
            style={{ flex: 1, textAlign: 'left', borderRadius: 12, padding: '10px 12px', cursor: 'pointer', font: 'inherit', background: source === k ? '#fff7ed' : '#fff', border: `2px solid ${source === k ? '#f97316' : '#e2e8f0'}`, opacity: k === 'office' && !configured ? 0.6 : 1 }}>
            <b>{source === k ? '●' : '○'} {t}</b><span className="bo-mut" style={{ fontSize: '0.78rem' }}>{d}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

function RecipeModal({ menu, onClose }) {
  return (
    <div className="bo-modal-back" onClick={onClose}>
      <div className="bo-modal" style={{ width: 'min(680px, 100%)' }} onClick={e => e.stopPropagation()} role="dialog" aria-label={`สูตร ${menu.name}`}>
        <h3>📋 สูตร {menu.name} <span className="bo-mut" style={{ display: 'inline' }}>({menu.code}{menu.yield ? ` · 1 สูตร = ${menu.yield}` : ''})</span></h3>
        {!menu.recipe.length ? <div className="bo-empty">เมนูนี้ยังไม่มีสูตรใน Office</div> : (
          <table className="bo-table"><thead><tr><th>วัตถุดิบ</th><th className="r">ต่อ 1 สูตร</th><th className="r">ต้นทุน</th></tr></thead>
            <tbody>{menu.recipe.map((l, i) => <tr key={i}><td>{l.name}<span className="bo-mut">{l.code}</span></td><td className="r">{nice(l.qty, l.unit)}</td><td className="r">{baht(l.cost)}</td></tr>)}</tbody>
            <tfoot><tr><td colSpan={2}>ต้นทุนต่อสูตร</td><td className="r">{baht(menu.cost)}</td></tr></tfoot>
          </table>
        )}
        <div className="bo-modal-actions"><button type="button" className="bo-btn ghost" onClick={onClose}>ปิด</button></div>
      </div>
    </div>
  );
}

function OfficePrep({ data, reload, sourcePanel }) {
  const [msg, setMsg] = useState('');
  const [tab, setTab] = useState('all');
  const [q, setQ] = useState('');
  const [recipe, setRecipe] = useState(null);
  const [busy, setBusy] = useState(false);
  const menus = data.menus;
  const isPrepCode = (m) => /^HL/i.test(m.code);
  const on = (m) => !!(m.item && m.item.isActive);
  const shown = menus.filter(m => (tab === 'all' || (tab === 'on' ? on(m) : tab === 'hl' ? isPrepCode(m) : !isPrepCode(m)))
    && (!q || (m.code + m.name).toLowerCase().includes(q.toLowerCase())));
  const groupName = (data.groups.find(g => g.code === data.group) || {}).name || '';
  const asItem = (m, extra = {}) => ({ name: m.name, unit: defaultUnit(m), category: groupName, batchSize: m.yield, sourceType: 'qcrd', sourceId: m.code, ...extra });

  const run = async (fn, okText) => {
    setBusy(true);
    try { await fn(); if (okText) setMsg(okText); await reload(); } catch (e) { setMsg('❌ ' + e.message); }
    setBusy(false);
  };
  const toggle = (m) => run(() => (m.item
    ? apiPost('savePrepItem', { item: { ...m.item, isActive: !m.item.isActive } })
    : apiPost('addPrepItems', { items: [asItem(m)] })));
  const pickAllHL = () => run(async () => {
    const add = menus.filter(m => isPrepCode(m) && m.active && !m.item);
    const reopen = menus.filter(m => isPrepCode(m) && m.item && !m.item.isActive);
    if (add.length) await apiPost('addPrepItems', { items: add.map(m => asItem(m)) });
    for (const m of reopen) await apiPost('savePrepItem', { item: { ...m.item, isActive: true } });
  }, '✅ เลือกสูตรเตรียม (รหัส HL) ทั้งหมดแล้ว');
  const setField = (m, k, v) => run(() => apiPost('savePrepItem', { item: { ...m.item, [k]: v } }));
  const setWasteUnit = (m, u, f) => run(() => apiPost('savePrepWasteUnit', { id: m.item.id, wasteUnit: u, wasteFactor: f }), wasteUnitMsg(m.name, u, f, m.item.unit));
  const pickGroup = (g) => run(() => apiPost('savePrepSource', { source: 'office', group: g }));

  return (
    <div className="bo-page">
      <PageHead icon="🧑‍🍳" title="รายการเตรียม (Prep)" sub={`ดึงจาก Office › QC/RD › เมนู · เลือกแสดง ${menus.filter(on).length} รายการ`}>
        <button type="button" className="bo-btn ghost" onClick={() => run(() => reload(true), '✅ ดึงข้อมูลจาก Office ใหม่แล้ว')} disabled={busy}>🔄 ดึงข้อมูลจาก Office ใหม่</button>
        <button type="button" className="bo-btn" onClick={pickAllHL} disabled={busy}>✔ เลือกสูตรเตรียม (HL) ทั้งหมด</button>
      </PageHead>
      <Notice msg={msg} onClose={() => setMsg('')} />
      {sourcePanel}
      <div className="bo-card bo-row">
        <span className="bo-label">หมวดเมนูใน Office</span>
        <select className="bo-select" value={data.group} onChange={e => pickGroup(e.target.value)} disabled={busy}>
          <option value="">— ทุกหมวด —</option>{data.groups.map(g => <option key={g.code} value={g.code}>{g.name}</option>)}
        </select>
        <input className="bo-input" value={q} onChange={e => setQ(e.target.value)} placeholder="🔍 ค้นหา" />
        <span className="bo-tabs">
          <button type="button" className={tab === 'all' ? 'on' : ''} onClick={() => setTab('all')}>ทั้งหมด {menus.length}</button>
          <button type="button" className={tab === 'on' ? 'on' : ''} onClick={() => setTab('on')}>เลือกแล้ว {menus.filter(on).length}</button>
          <button type="button" className={tab === 'hl' ? 'on' : ''} onClick={() => setTab('hl')}>สูตรเตรียม (HL) {menus.filter(isPrepCode).length}</button>
          <button type="button" className={tab === 'other' ? 'on' : ''} onClick={() => setTab('other')}>อื่น ๆ {menus.filter(m => !isPrepCode(m)).length}</button>
        </span>
      </div>
      <div className="bo-card" style={{ padding: 6 }}>
        {!shown.length ? <div className="bo-empty">ไม่มีเมนูในหมวดนี้</div> : (
          <div className="bo-table-wrap"><table className="bo-table">
            <thead><tr><th style={{ width: 50 }}>แสดง</th><th>รหัส (Office)</th><th>ชื่อเมนู</th><th>ผลผลิต/สูตร</th><th className="r">ต้นทุน/สูตร</th><th>ลงเป็น (1 = 1 สูตร)</th><th>หน่วยหน้าทิ้ง</th><th>หมวดในหน้าเตรียม</th><th className="c">Office</th><th></th></tr></thead>
            <tbody>{shown.map(m => (
              <tr key={m.code} className={on(m) ? '' : 'dim'}>
                <td className="c"><input type="checkbox" checked={on(m)} disabled={busy || (!m.active && !m.item)} onChange={() => toggle(m)} aria-label={`แสดง ${m.name}`} /></td>
                <td style={{ fontFamily: 'monospace', fontSize: '0.8rem' }}>{m.code}</td>
                <td><b>{m.name}</b></td><td>{m.yield || '-'}</td><td className="r">{baht(m.cost)}</td>
                <td>{m.item ? (
                  <UnitCell key={m.code + m.item.unit} value={m.item.unit} disabled={busy} label={`หน่วย ${m.name}`} onSave={u => setField(m, 'unit', u)} />
                ) : <span className="bo-mut">{defaultUnit(m)}</span>}</td>
                <td>{m.item ? <WasteUnitCell key={`${m.code}|${m.item.unit}|${m.item.wasteUnit}|${m.item.wasteFactor}`} item={m.item} disabled={busy} onSave={(u, f) => setWasteUnit(m, u, f)} /> : '-'}</td>
                <td>{m.item ? <input className="bo-input" style={{ width: 150 }} defaultValue={m.item.category} disabled={busy}
                  onBlur={e => { if (e.target.value !== m.item.category) setField(m, 'category', e.target.value); }} aria-label={`หมวด ${m.name}`} /> : '-'}</td>
                <td className="c">{m.active ? <span className="bo-pill ok">ใช้งาน</span> : <span className="bo-pill gray">ปิด</span>}</td>
                <td className="r"><button type="button" className="bo-btn ghost sm" onClick={() => setRecipe(m)}>📋 สูตร ({m.recipe.length})</button></td>
              </tr>
            ))}</tbody>
          </table></div>
        )}
      </div>
      <div className="bo-note">ชื่อ ผลผลิต ต้นทุน และสูตรอ่านจาก Office ทุกครั้ง (จำไว้ 5 นาที · กด "ดึงข้อมูลใหม่" เพื่ออัปเดตทันที) · ที่นี่ตั้งแค่ เลือกแสดง · หน่วยที่พนักงานลง (1 หน่วย = 1 สูตร · พิมพ์เองได้ กด Enter หรือคลิกออกเพื่อบันทึก) · หน่วยหน้าทิ้ง (หน้าทิ้ง/โอน/เหลือ · ว่าง = เหมือนหน้าเตรียม · ใส่อัตราแปลงเพื่อคิดมูลค่า) · หมวด · เมนูที่ปิดใน Office จะไม่ขึ้นในหน้าเตรียม</div>
      <UnitList extra={[...OFFICE_EXTRA, ...menus.map(m => m.item && m.item.unit), ...menus.map(m => m.item && m.item.wasteUnit)]} />
      {recipe && <RecipeModal menu={recipe} onClose={() => setRecipe(null)} />}
    </div>
  );
}

export default function PrepItems({ menu = [] }) {
  const [office, setOffice] = useState(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const load = useCallback(async (fresh = false) => {
    try { setOffice(await apiGet('getPrepOffice', fresh ? { fresh: 1 } : {})); setErr(''); }
    catch (e) { setErr(e.message); setOffice(o => o || { configured: true, source: 'office', groups: [], menus: [], group: '' }); }
  }, []);
  useEffect(() => { const t = setTimeout(() => load(), 0); return () => clearTimeout(t); }, [load]);
  if (!office) return <div className="bo-page"><div className="bo-empty">กำลังโหลด…</div></div>;
  const pick = async (source) => {
    setBusy(true);
    try { await apiPost('savePrepSource', { source }); await load(); } catch (e) { setErr(e.message); }
    setBusy(false);
  };
  const source = office.configured ? office.source : 'custom';
  const panel = (<>
    <SourcePanel source={source} configured={!!office.configured} onPick={pick} busy={busy} />
    {err && <div className="bo-notice bad">❌ {err}</div>}
  </>);
  return source === 'office'
    ? <OfficePrep data={office} reload={load} sourcePanel={panel} />
    : <CustomPrep menu={menu} sourcePanel={panel} />;
}
