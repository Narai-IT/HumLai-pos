// หลังบ้าน > สต๊อก > รายการเตรียม (Prep)
// ตั้งว่าหน้า "บันทึกการเตรียม" ให้เลือกอะไรได้บ้าง: เพิ่มจากเมนู / จากวัตถุดิบ / สร้างรายการใหม่ · หน่วย หมวด ลำดับ เปิด/ปิด
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { PageHead, Notice } from './shared';
import { apiGet, apiPost, PREP_UNITS } from './util';

const SRC = { custom: ['สร้างเอง', 'violet'], menu: ['เมนู', 'low'], ingredient: ['วัตถุดิบ', 'ok'] };
const blank = { id: 0, name: '', category: '', unit: '', batchSize: '', description: '', sourceType: 'custom', sourceId: '', isActive: true };

function ItemForm({ value, categories, onClose, onSaved }) {
  const [f, setF] = useState(value);
  const [err, setErr] = useState('');
  const [saving, setSaving] = useState(false);
  const set = (k, v) => setF(x => ({ ...x, [k]: v }));
  const save = async () => {
    if (!f.name.trim()) { setErr('กรุณาใส่ชื่อรายการ'); return; }
    if (!f.unit.trim()) { setErr('กรุณาเลือกหน่วย'); return; }
    setSaving(true); setErr('');
    try { await apiPost('savePrepItem', { item: f }); onSaved(f.id ? `✅ บันทึก "${f.name}" แล้ว` : `✅ สร้าง "${f.name}" แล้ว`); }
    catch (e) { setErr(e.message); }
    setSaving(false);
  };
  const units = f.unit && !PREP_UNITS.includes(f.unit) ? [f.unit, ...PREP_UNITS] : PREP_UNITS;
  return (
    <div className="bo-modal-back" onClick={() => !saving && onClose()}>
      <div className="bo-modal" onClick={e => e.stopPropagation()} role="dialog" aria-label="รายการเตรียม">
        <h3>{f.id ? `✏️ แก้ไข "${value.name}"` : '✨ สร้างรายการเตรียมใหม่'}</h3>
        <div className="bo-form">
          <label className="full">ชื่อรายการ *<input className="bo-input" value={f.name} onChange={e => set('name', e.target.value)} autoFocus placeholder="เช่น น้ำซุปไก่" /></label>
          <label>หมวด<input className="bo-input" list="prep-cats" value={f.category} onChange={e => set('category', e.target.value)} placeholder="เลือกหรือพิมพ์ใหม่" />
            <datalist id="prep-cats">{categories.map(c => <option key={c} value={c} />)}</datalist></label>
          <label>หน่วย *<select className="bo-select" value={f.unit} onChange={e => set('unit', e.target.value)}>
            <option value="">— เลือกหน่วย —</option>{units.map(u => <option key={u}>{u}</option>)}</select></label>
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
    setSaving(true);
    try {
      const r = await apiPost('addPrepItems', { items: chosen.map(x => ({ name: x.name, unit: pick[x.id], category: x.category, sourceType: kind, sourceId: x.id })) });
      onAdded(`✅ เพิ่ม ${r.added} รายการ` + (r.skipped ? ` · ข้าม ${r.skipped} รายการที่มีอยู่แล้ว` : ''));
    } catch (e) { setErr(e.message); }
    setSaving(false);
  };
  return (
    <div className="bo-modal-back" onClick={() => !saving && onClose()}>
      <div className="bo-modal" style={{ width: 'min(640px, 100%)' }} onClick={e => e.stopPropagation()} role="dialog" aria-label="เลือกรายการ">
        <h3>{kind === 'menu' ? '＋ เพิ่มจากเมนู' : '＋ เพิ่มจากวัตถุดิบ'}</h3>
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
                  <select className="bo-select" value={pick[x.id]} onChange={e => setPick(p => ({ ...p, [x.id]: e.target.value }))} aria-label={`หน่วย ${x.name}`}>
                    <option value="">— หน่วย —</option>{[...new Set([x.unit, ...PREP_UNITS].filter(Boolean))].map(u => <option key={u}>{u}</option>)}
                  </select>)}</td>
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

export default function PrepItems({ menu = [] }) {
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
            <thead><tr><th style={{ width: 64 }}>ลำดับ</th><th>ชื่อรายการ</th><th>ที่มา</th><th>หน่วย</th><th>ขนาด/รอบ</th><th className="c">ใช้งาน</th><th></th></tr></thead>
            {groups.map(([cat, list]) => (
              <tbody key={cat}>
                <tr><td colSpan={7} style={{ background: '#f8fafc', fontWeight: 800, color: '#475569', fontSize: '0.8rem' }}>{cat} ({list.length})</td></tr>
                {list.map(i => (
                  <tr key={i.id} className={i.isActive ? '' : 'dim'}>
                    <td style={{ whiteSpace: 'nowrap' }}>
                      <button type="button" className="bo-btn ghost sm" onClick={() => move(i, -1)} aria-label={`เลื่อน ${i.name} ขึ้น`}>▲</button>{' '}
                      <button type="button" className="bo-btn ghost sm" onClick={() => move(i, 1)} aria-label={`เลื่อน ${i.name} ลง`}>▼</button>
                    </td>
                    <td><b>{i.name}</b>{i.description && <span className="bo-mut">{i.description}</span>}</td>
                    <td><span className={`bo-pill ${SRC[i.sourceType][1]}`}>{SRC[i.sourceType][0]}</span></td>
                    <td>{i.unit}</td><td>{i.batchSize || '-'}</td>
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
      <div className="bo-note">หน้าเตรียมแสดงตามลำดับในหน้านี้ (กด ▲▼ เพื่อเลื่อน) · ปิดใช้งาน = ซ่อนจากหน้าเตรียม · ลบรายการแล้วประวัติที่บันทึกไว้ไม่หาย · ดูยอดที่เตรียมได้ที่ "รายงานการเตรียม"</div>

      {edit && <ItemForm value={edit} categories={categories} onClose={() => setEdit(null)} onSaved={done} />}
      {picker && <Picker kind={picker.kind} source={picker.source} existing={new Set(all.map(i => i.name))} onClose={() => setPicker(null)} onAdded={done} />}
    </div>
  );
}
