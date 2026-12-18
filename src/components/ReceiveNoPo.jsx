// หน้าขาย › เพิ่มเติม › รับของ (ไม่มี PO)
// รับวัตถุดิบเข้าโดยไม่มีใบเบิก/ใบสั่งซื้อ: เลือกวันที่ + เวลาที่ของเข้า → เลือกรายการจากวัตถุดิบ → กรอกจำนวนและราคาต่อหน่วย
// รายการวัตถุดิบชุดเดียวกับหน้าบันทึกการทิ้ง (คลังวัตถุดิบ POS หรือสินค้าระบบเบิกของ ถ้าเชื่อมไว้) · API: saveReceiveNoPo / getReceiveNoPo
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, RefreshCw, PackagePlus, X, Save, Plus, CalendarDays, Building2, Clock } from 'lucide-react';
import { API_URL } from '../utils/api';
import { Pick } from './WasteBatchModal';
import InlineNums, { EditBtn } from './InlineNums';
import { postAction, editError } from '../utils/recordEdit';
import './WasteRecord.css';

const BACKDATE_DAYS = 7;
const thaiNow = () => new Date(Date.now() + 7 * 3600e3);
const thaiToday = () => thaiNow().toISOString().slice(0, 10);
const thaiClock = () => thaiNow().toISOString().slice(11, 16);
const addDays = (ymd, n) => { const d = new Date(ymd + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const TH_DOW = ['อา.', 'จ.', 'อ.', 'พ.', 'พฤ.', 'ศ.', 'ส.'];
const TH_MON = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
const thDay = (ymd) => { const d = new Date(ymd + 'T00:00:00Z'); return `${TH_DOW[d.getUTCDay()]} ${d.getUTCDate()} ${TH_MON[d.getUTCMonth()]} ${d.getUTCFullYear() + 543}`; };
const fmt = (n) => Number(n || 0).toLocaleString('th-TH', { maximumFractionDigits: 2 });
const baht = (n) => `฿${Number(n || 0).toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
let seq = 1;
const blank = () => ({ key: seq++, item: null, qty: '', price: '' });

function ReceiveModal({ branch, setBranch, currentUser, defaultDate, onClose, onSaved }) {
  const [date, setDate] = useState(defaultDate && defaultDate <= thaiToday() ? defaultDate : thaiToday());
  const [time, setTime] = useState(thaiClock());
  const [supplier, setSupplier] = useState('');
  const [note, setNote] = useState('');
  const [lines, setLines] = useState(() => [blank()]);
  const [opt, setOpt] = useState(null);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState('');

  const loadOptions = (b) => {
    fetch(`${API_URL}?action=getWasteOptions&branch=${encodeURIComponent(String(b || '').trim())}`).then(r => r.json())
      .then(d => setOpt(d && d.success ? d : { ingredients: [], error: (d && d.error) || 'โหลดรายการวัตถุดิบไม่สำเร็จ' }))
      .catch(() => setOpt({ ingredients: [], error: 'โหลดรายการวัตถุดิบไม่สำเร็จ ตรวจสอบการเชื่อมต่อ' }));
  };
  useEffect(() => { loadOptions(branch); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const fromOrder = !!(opt && opt.ingredientSource === 'order');
  const groups = useMemo(() => {
    const m = new Map();
    for (const i of (opt && opt.ingredients) || []) {
      const g = i.category || 'วัตถุดิบ';
      if (!m.has(g)) m.set(g, []);
      m.get(g).push({ key: 'i' + i.id, id: i.id, code: i.id, label: i.name, unit: i.unit, cost: i.costPerUnit, stock: i.stock,
        sub: `${fromOrder ? `${i.id} · ` : ''}${i.unit}${i.costPerUnit != null ? ` · ล่าสุด ${baht(i.costPerUnit)}` : ''}` });
    }
    return [...m].sort((a, b) => a[0].localeCompare(b[0], 'th')).map(([g, l]) => [g, l.sort((a, b) => a.label.localeCompare(b.label, 'th'))]);
  }, [opt, fromOrder]);

  const setLine = (key, patch) => setLines(ls => ls.map(l => (l.key === key ? { ...l, ...patch } : l)));
  const removeLine = (key) => setLines(ls => (ls.length > 1 ? ls.filter(l => l.key !== key) : [blank()]));
  const lineTotal = (l) => (Number(l.qty) > 0 && l.price !== '' ? Number(l.qty) * Number(l.price) : null);
  const ready = lines.filter(l => l.item && Number(l.qty) > 0);
  const missingPrice = ready.filter(l => l.price === '').length;
  const total = ready.reduce((s, l) => s + (lineTotal(l) || 0), 0);

  const save = async () => {
    if (!String(branch || '').trim()) { setMsg('กรุณากรอกสาขา'); return; }
    if (!ready.length) { setMsg('กรุณาเลือกรายการและกรอกจำนวนอย่างน้อย 1 รายการ'); return; }
    if (missingPrice) { setMsg(`กรุณากรอกราคาต่อหน่วยให้ครบ (ขาด ${missingPrice} รายการ)`); return; }
    if (!date || !time) { setMsg('กรุณาเลือกวันที่และเวลาที่รับของ'); return; }
    if (date > thaiToday() || date < addDays(thaiToday(), -BACKDATE_DAYS)) { setMsg(`เลือกวันที่ได้ไม่เกิน ${BACKDATE_DAYS} วันย้อนหลัง`); return; }
    if (date === thaiToday() && time > thaiClock()) { setMsg('เวลาที่เลือกยังไม่ถึง'); return; }
    setSaving(true); setMsg('');
    try {
      try { localStorage.setItem('waste_branch', String(branch).trim()); } catch { /* ignore */ }
      const body = {
        action: 'saveReceiveNoPo', branch: String(branch).trim(), date, time, supplier: supplier.trim(), note: note.trim(), staff: currentUser?.username || 'ไม่ระบุ',
        items: ready.map(l => ({ id: l.item.id, name: l.item.label, qty: Number(l.qty), price: Number(l.price) }))
      };
      const json = await fetch(API_URL, { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: JSON.stringify(body) }).then(r => r.json()).catch(() => null);
      if (!json || json.success !== true) {
        setMsg(json && /Unknown action/i.test(json.error || '') ? '❌ API ยังเป็นรุ่นเก่า — รัน update-api.bat ที่เครื่อง SQL ก่อน'
          : `❌ บันทึกไม่สำเร็จ${json && json.error ? `: ${json.error}` : ''}`);
        setSaving(false); return;
      }
      setMsg(`✅ รับของเข้า ${json.saved} รายการ · ${baht(json.total)}`);
      onSaved(date);
      setTimeout(onClose, 900);
    } catch { setMsg('❌ บันทึกไม่สำเร็จ ตรวจสอบการเชื่อมต่อ'); }
    setSaving(false);
  };

  return (
    <div className="wr-back-drop" onClick={() => !saving && onClose()}>
      <div className="wr-modal wb-modal rn-modal" onClick={e => e.stopPropagation()} role="dialog" aria-label="รับของ (ไม่มี PO)">
        <div className="wr-modal-head">
          <h2><PackagePlus size={20} /> รับของ (ไม่มี PO) {ready.length > 0 && <span className="wb-count">{ready.length} รายการ</span>}</h2>
          <button type="button" onClick={onClose} aria-label="ปิด"><X size={22} /></button>
        </div>

        <div className="wb-top">
          <div>
            <label className="wr-lbl">📅 วันที่ · เวลาที่ของเข้า *</label>
            <div className="wb-date">
              <div className="wr-quick">
                {[['วันนี้', thaiToday()], ['เมื่อวาน', addDays(thaiToday(), -1)]].map(([l, d]) => (
                  <button key={l} type="button" className={date === d ? 'on' : ''} onClick={() => setDate(d)}>{l}</button>
                ))}
              </div>
              <input type="date" className="wr-input" value={date} min={addDays(thaiToday(), -BACKDATE_DAYS)} max={thaiToday()} onChange={e => setDate(e.target.value)} aria-label="วันที่" />
              <input type="time" className="wr-input wb-time" value={time} onChange={e => setTime(e.target.value)} aria-label="เวลา" data-testid="rn-time" />
            </div>
          </div>
          <div>
            <label className="wr-lbl">ร้าน / ผู้ขาย (ถ้ามี)</label>
            <input className="wr-input" value={supplier} onChange={e => setSupplier(e.target.value)} placeholder="เช่น ตลาดสด, แม็คโคร" aria-label="ผู้ขาย" />
          </div>
          <div>
            <label className="wr-lbl">สาขา *</label>
            <input className="wr-input" value={branch} onChange={e => setBranch(e.target.value)} onBlur={() => loadOptions(branch)} placeholder="รหัสสาขา เช่น UHC" aria-label="สาขา" />
          </div>
        </div>
        {opt && opt.error && <div className="wr-msg">{opt.error}</div>}
        {opt && opt.ingredientError && <div className="wr-msg">วัตถุดิบ: {opt.ingredientError}</div>}

        <label className="wr-lbl">รายการที่รับเข้า *</label>
        <div className="rn-head"><span>รายการวัตถุดิบ</span><span>จำนวน</span><span>หน่วย</span><span>ราคา/หน่วย (บาท)</span><span className="r">รวม</span><span /></div>
        {lines.map((l, idx) => {
          const v = lineTotal(l);
          return (
            <div key={l.key} className="rn-line" data-testid={`rn-line-${idx}`}>
              {opt ? (
                <Pick groups={groups} value={l.item} placeholder="— เลือกวัตถุดิบ —" testId={`rn-pick-${idx}`}
                  onPick={(o) => setLine(l.key, { item: o, price: l.price !== '' ? l.price : (o.cost != null ? String(Math.round(o.cost * 100) / 100) : '') })} />
              ) : <div className="wr-input wb-ph">กำลังโหลดวัตถุดิบ…</div>}
              <input type="number" min="0" step="any" inputMode="decimal" className="wr-input" placeholder="จำนวน" value={l.qty}
                onChange={e => setLine(l.key, { qty: e.target.value })} aria-label="จำนวน" />
              <span className="rn-unit">{l.item ? l.item.unit : '—'}</span>
              <input type="number" min="0" step="any" inputMode="decimal" className="wr-input" placeholder="ราคา/หน่วย" value={l.price}
                onChange={e => setLine(l.key, { price: e.target.value })} aria-label="ราคาต่อหน่วย" />
              <span className={`rn-sum${v == null ? ' none' : ''}`}>{v == null ? '—' : baht(v)}</span>
              <button type="button" className="wb-del" onClick={() => removeLine(l.key)} aria-label="ลบบรรทัด"><X size={16} /></button>
              {l.item && Number(l.qty) > 0 && (
                <div className="wb-info">
                  {l.item.cost != null && l.price !== '' && Number(l.price) !== Math.round(l.item.cost * 100) / 100
                    ? <>ราคาล่าสุด {baht(l.item.cost)}/{l.item.unit} → <b className="add">ครั้งนี้ {baht(l.price)}/{l.item.unit}</b> · </> : ''}
                  {!fromOrder && l.item.stock != null ? <>คงเหลือ {fmt(l.item.stock)} {l.item.unit} → <b className="add">{fmt(Number(l.item.stock) + Number(l.qty))} {l.item.unit}</b></>
                    : fromOrder ? 'เก็บเป็นประวัติการรับของ (ยอดคงเหลือมาจากการนับ)' : ''}
                </div>
              )}
            </div>
          );
        })}
        <div className="wb-add"><button type="button" onClick={() => setLines(ls => [...ls, blank()])}><Plus size={15} /> เพิ่มรายการ</button></div>

        <div className="wb-total rn-total">📥 รวมรับเข้า {ready.length} รายการ{missingPrice ? ` (ยังไม่ใส่ราคา ${missingPrice})` : ''}<span>{baht(total)}</span></div>
        <label className="wr-lbl">หมายเหตุ (ถ้ามี)</label>
        <input className="wr-input" value={note} onChange={e => setNote(e.target.value)} placeholder="เช่น เลขที่ใบเสร็จ, ซื้อเพิ่มด่วนช่วงเที่ยง" />
        <p className="wr-hint">พนักงาน: <b className="wr-staff">{currentUser?.username || 'ไม่ระบุ'}</b> · {fromOrder
          ? `วัตถุดิบ = สินค้าในระบบเบิกของ${opt && opt.shopCode ? ` (${opt.shopCode})` : ''} · เก็บเป็นประวัติการรับของพร้อมราคา`
          : 'ของเข้าสต๊อกสาขาทันที · จำนวน/ราคาเป็นหน่วยนับ (หน่วยซื้อ) · ราคาที่กรอกเป็นต้นทุนล่าสุดของวัตถุดิบ'}</p>

        {msg && <div className={`wr-msg${msg.startsWith('✅') ? ' ok' : ''}`}>{msg}</div>}
        <button type="button" className="wr-btn wr-save rn-save" onClick={save} disabled={saving || !ready.length}>
          <Save size={18} /> {saving ? 'กำลังบันทึก...' : `บันทึกรับของ ${ready.length} รายการ · ${baht(total)}`}
        </button>
      </div>
    </div>
  );
}

export default function ReceiveNoPo({ currentUser, branch: loginBranch = '', onBack }) {
  const [branch, setBranch] = useState(() => { try { return localStorage.getItem('waste_branch') || loginBranch || ''; } catch { return loginBranch || ''; } });
  const [day, setDay] = useState(thaiToday());
  const [records, setRecords] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [modal, setModal] = useState(false);
  const [editId, setEditId] = useState(null);   // แถวที่กำลังแก้จำนวน/ราคา

  const load = useCallback(async () => {
    setLoading(true); setError('');
    try {
      const d = await fetch(`${API_URL}?action=getReceiveNoPo&branch=${encodeURIComponent(branch.trim())}&from=${day}&to=${day}`).then(r => r.json());
      if (d && d.success) setRecords(d.records || []);
      else setError(d && /Unknown/i.test(d.error || '') ? 'API ยังเป็นรุ่นเก่า — รัน update-api.bat ที่เครื่อง SQL ก่อน' : (d && d.error) || 'โหลดไม่สำเร็จ');
    } catch { setError('โหลดไม่สำเร็จ ตรวจสอบการเชื่อมต่อ'); }
    setLoading(false);
  }, [branch, day]);
  useEffect(() => { const t = setTimeout(load, 0); return () => clearTimeout(t); }, [load]);

  // แก้ได้ย้อนหลังไม่เกิน BACKDATE_DAYS วัน (เซิร์ฟเวอร์ตรวจซ้ำ) · ยอดสต๊อกคิดจากแถวนี้ จึงตามจำนวนใหม่เอง
  const canEdit = day >= addDays(thaiToday(), -BACKDATE_DAYS);
  const saveEdit = async (r, v) => {
    const json = await postAction({ action: 'updateReceiveNoPo', id: r.id, qty: v.qty, price: v.price, staff: currentUser?.username || 'ไม่ระบุ' });
    if (!json || json.success !== true) return editError(json);
    setEditId(null); await load(); return '';
  };
  const dayTotal = records.reduce((s, r) => s + (Number(r.total) || 0), 0);
  const isToday = day === thaiToday();

  return (
    <div className="wr-page">
      <header className="wr-top">
        <button type="button" className="wr-back" onClick={onBack}><ChevronLeft size={20} /> กลับ</button>
        <h1 className="wr-title"><PackagePlus size={24} /> รับของ (ไม่มี PO)</h1>
        <button type="button" className="wr-btn ghost" onClick={load} disabled={loading}><RefreshCw size={15} className={loading ? 'wr-spin' : ''} /> รีเฟรช</button>
        <button type="button" className="wr-btn rn-new" onClick={() => setModal(true)}><PackagePlus size={17} /> รับของใหม่</button>
      </header>

      <main className="wr-body">
        <section className="wr-card wr-flat">
          <div className="wr-row" style={{ padding: '12px 14px 4px' }}>
            <div className="wr-day">
              <button type="button" className="wr-nav" onClick={() => setDay(addDays(day, -1))} aria-label="วันก่อนหน้า"><ChevronLeft size={18} /></button>
              <CalendarDays size={18} /> {isToday ? 'วันนี้ · ' : ''}{thDay(day)}
              <button type="button" className="wr-nav" onClick={() => setDay(addDays(day, 1))} disabled={isToday} aria-label="วันถัดไป"><ChevronRight size={18} /></button>
              {!isToday && <button type="button" className="wr-btn ghost sm" onClick={() => setDay(thaiToday())}>กลับวันนี้</button>}
            </div>
            <div className="wr-branch">
              <Building2 size={16} />
              <input value={branch} onChange={e => setBranch(e.target.value)} placeholder="สาขาของเครื่องนี้" aria-label="สาขา"
                onBlur={() => { if (branch.trim()) localStorage.setItem('waste_branch', branch.trim()); }} />
            </div>
            <span className="wr-count"><b>{records.length}</b> รายการ · รวม <b>{baht(dayTotal)}</b></span>
          </div>
          <div className="wr-head"><Clock size={15} /> ประวัติรับของ (ไม่มี PO) {isToday ? 'วันนี้' : thDay(day)} ({records.length})</div>
          {error ? <div className="wr-msg" style={{ margin: 12 }}>{error}</div>
            : loading && !records.length ? <div className="wr-empty small"><RefreshCw size={22} className="wr-spin" /></div>
              : !records.length ? <div className="wr-empty small">ยังไม่มีการรับของ{isToday ? 'วันนี้' : 'ในวันนี้'} · กด "รับของใหม่"</div> : (
                <div className="wr-table-wrap">
                  <table className="wr-table">
                    <thead><tr><th>เวลา</th><th>รายการ</th><th>จำนวน</th><th>ราคา/หน่วย</th><th>รวม</th><th>ผู้ขาย / หมายเหตุ</th><th>พนักงาน</th></tr></thead>
                    <tbody>{records.map(r => (
                      <tr key={r.id}>
                        <td>{String(r.at).slice(11, 16)}</td>
                        <td><b>{r.name}</b></td>
                        {editId === r.id ? (
                          <td colSpan={2}><InlineNums fields={[{ key: 'qty', label: 'จำนวน', value: r.qty, suffix: r.unit }, { key: 'price', label: 'ราคา/หน่วย', value: r.price, suffix: '฿', positive: false }]}
                            onCancel={() => setEditId(null)} onSave={(v) => saveEdit(r, v)} /></td>
                        ) : <>
                          <td><span className="wr-pill rn-pill">{fmt(r.qty)} {r.unit}</span>{canEdit && <EditBtn onClick={() => setEditId(r.id)} title="แก้จำนวน / ราคา" />}</td>
                          <td>{baht(r.price)}</td>
                        </>}
                        <td><b>{baht(r.total)}</b></td>
                        <td>{r.note || '—'}</td>
                        <td className="wr-staff">{r.staff || '—'}</td>
                      </tr>
                    ))}</tbody>
                  </table>
                </div>
              )}
        </section>
      </main>

      {modal && (
        <ReceiveModal branch={branch} setBranch={setBranch} currentUser={currentUser} defaultDate={day}
          onClose={() => setModal(false)} onSaved={(d) => { if (d !== day) setDay(d); else load(); }} />
      )}
    </div>
  );
}
