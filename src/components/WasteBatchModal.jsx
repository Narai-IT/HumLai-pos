// หน้าบันทึกการทิ้ง: ทิ้งหลายรายการในรอบเดียว
// แต่ละบรรทัดเลือกประเภท (เมนูขาย / เมนูเตรียม / วัตถุดิบในสต๊อก) แล้วเลือกรายการจาก dropdown ที่พิมพ์ค้นหาได้
// มูลค่า: เมนูขาย = ต้นทุนตามสูตร POS · เมนูเตรียม = ต้นทุนสูตร Office · วัตถุดิบ = ต้นทุน/หน่วย (ตัดสต๊อกเฉพาะวัตถุดิบ)
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Trash2, X, Save, Plus, ChevronDown, Search } from 'lucide-react';
import { API_URL } from '../utils/api';
import { WASTE_REASONS, WASTE_TYPES, WASTE_ACTIONS } from './wasteTypes';

const MENU_UNITS = ['จาน', 'แก้ว', 'ชิ้น', 'ถ้วย', 'ที่', 'ขวด', 'ถุง', 'กล่อง'];
const BACKDATE_DAYS = 7;

const thaiNow = () => new Date(Date.now() + 7 * 3600e3);
const thaiToday = () => thaiNow().toISOString().slice(0, 10);
const thaiClock = () => thaiNow().toISOString().slice(11, 16);
const addDays = (ymd, n) => { const d = new Date(ymd + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const fmt = (n, d = 2) => Number(n || 0).toLocaleString('th-TH', { maximumFractionDigits: d });
const baht = (n) => `฿${Number(n || 0).toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
let lineSeq = 1;
const blank = (type = 'menu') => ({ key: lineSeq++, type, item: null, qty: '', unit: type === 'menu' ? 'จาน' : '', reason: '' });
const isPromo = (c) => /โปรโม|promo/i.test(`${c.name || ''} ${c.nameEn || ''} ${c.slug || ''}`);

// dropdown ที่พิมพ์ค้นหาได้ — groups: [[หมวด, [{ key, label, sub }]]]
export function Pick({ groups, value, placeholder, onPick, testId }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const [hi, setHi] = useState(0);
  const box = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    const close = (e) => { if (box.current && !box.current.contains(e.target)) setOpen(false); };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [open]);
  const shown = useMemo(() => {
    const s = q.trim().toLowerCase();
    return groups.map(([g, list]) => [g, s ? list.filter(o => `${o.label} ${o.code || ''}`.toLowerCase().includes(s)) : list]).filter(([, l]) => l.length);
  }, [groups, q]);
  const flat = shown.flatMap(([, l]) => l);
  const choose = (o) => { onPick(o); setOpen(false); setQ(''); };
  const key = (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setHi(h => Math.min(flat.length - 1, h + 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setHi(h => Math.max(0, h - 1)); }
    else if (e.key === 'Enter') { e.preventDefault(); if (flat[hi]) choose(flat[hi]); }
    else if (e.key === 'Escape') setOpen(false);
  };
  return (
    <div className="wb-pick" ref={box}>
      <button type="button" className={`wr-input wb-pick-btn${open ? ' open' : ''}`} data-testid={testId} onClick={() => { setOpen(o => !o); setHi(0); }}>
        {value ? <span className="wb-pick-val">{value.label}</span> : <span className="wb-ph">{placeholder}</span>}
        {value && value.sub && <small>{value.sub}</small>}
        <ChevronDown size={16} />
      </button>
      {open && (
        <div className="wb-drop">
          <div className="wb-search"><Search size={15} />
            <input autoFocus value={q} placeholder="พิมพ์ค้นหา…" onChange={e => { setQ(e.target.value); setHi(0); }} onKeyDown={key} aria-label="ค้นหา" />
          </div>
          <div className="wb-list">
            {!flat.length ? <div className="wb-none">ไม่พบรายการ</div> : shown.map(([g, list]) => (
              <div key={g}>
                <div className="wb-g">{g}</div>
                {list.map(o => {
                  const i = flat.indexOf(o);
                  return (
                    <button type="button" key={o.key} className={`wb-o${i === hi ? ' hl' : ''}${value && value.key === o.key ? ' on' : ''}`}
                      onMouseEnter={() => setHi(i)} onClick={() => choose(o)}>
                      <span>{o.label}</span>{o.sub && <small>{o.sub}</small>}
                    </button>
                  );
                })}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

export default function WasteBatchModal({ menu = [], categories = [], branches = [], branch, setBranch, currentUser, defaultDate, defaultAction = 'waste', onClose, onSaved }) {
  // ทิ้ง / โอนไปสาขาอื่น / เหลือ — ใช้กับทุกบรรทัดในรอบนี้
  const [action, setAction] = useState(WASTE_ACTIONS[defaultAction] ? defaultAction : 'waste');
  const [toBranch, setToBranch] = useState('');
  const A = WASTE_ACTIONS[action];
  const [date, setDate] = useState(defaultDate && defaultDate <= thaiToday() ? defaultDate : thaiToday());
  const [time, setTime] = useState('');
  const [reason, setReason] = useState(WASTE_REASONS[0]);
  const [note, setNote] = useState('');
  const [lines, setLines] = useState(() => [blank('menu')]);
  const [opt, setOpt] = useState(null);
  // สาขาปลายทางที่โอนไปได้ = ทุกสาขาในทะเบียน Office (getWasteOptions ส่งมา) · ยังไม่เชื่อม Office = รายการสาขาของ POS
  // ไม่รวมสาขาของเครื่องนี้
  const officeBranches = opt && Array.isArray(opt.transferBranches) && opt.transferBranches.length ? opt.transferBranches : null;
  const otherBranches = useMemo(() => (officeBranches || branches || [])
    .map(b => ({ id: String(b.id || '').trim(), code: String(b.code || b.id || '').trim(), name: String(b.name || b.id || '').trim() }))
    .filter(b => b.id && ![b.id, b.code].some(v => v.toLowerCase() === String(branch || '').trim().toLowerCase())), [officeBranches, branches, branch]);
  // ปลายทางที่ไม่ได้ใช้ POS นี้ (มีแค่ใน Office) = ไม่มีสต๊อกให้รับเข้า
  const toReceives = !officeBranches || !!(officeBranches.find(b => b.id === toBranch) || {}).pos;
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState('');

  const loadOptions = (b) => {
    fetch(`${API_URL}?action=getWasteOptions&branch=${encodeURIComponent(String(b || '').trim())}`).then(r => r.json())
      .then(d => setOpt(d && d.success ? d : { menuCost: {}, prep: [], ingredients: [], error: (d && d.error) || 'โหลดรายการไม่สำเร็จ' }))
      .catch(() => setOpt({ menuCost: {}, prep: [], ingredients: [], error: 'โหลดรายการไม่สำเร็จ ตรวจสอบการเชื่อมต่อ' }));
  };
  useEffect(() => { loadOptions(branch); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // ตัวเลือกแต่ละประเภท จัดกลุ่มตามหมวด
  const groups = useMemo(() => {
    const menuCost = (opt && opt.menuCost) || {};
    const promo = new Set(categories.filter(isPromo).map(c => c.slug));
    const catName = new Map(categories.map(c => [c.slug, c.name || c.slug]));
    const g = { menu: new Map(), prep: new Map(), ingredient: new Map() };
    const put = (m, k, o) => { if (!m.has(k)) m.set(k, []); m.get(k).push(o); };
    const seen = new Set();
    for (const m of menu || []) {
      const name = String(m.name || '').trim();
      const cats = [m.category || '', ...(Array.isArray(m.categories) ? m.categories : [])];
      if (!name || seen.has(name) || cats.some(c => promo.has(c))) continue;
      seen.add(name);
      const c = menuCost[String(m.id)];
      put(g.menu, catName.get(m.category) || m.category || 'อื่น ๆ', { key: 'm' + m.id, id: String(m.id), label: name, category: catName.get(m.category) || '',
        cost: c ? c.cost : null, lines: c ? c.lines : [], sub: c ? `ทุน ${baht(c.cost)}` : 'ยังไม่ตั้งสูตร' });
    }
    for (const p of (opt && opt.prep) || []) {
      put(g.prep, p.category || 'อื่น ๆ', { key: 'p' + p.id, id: p.id, label: p.name, category: p.category, unit: p.unit, cost: p.cost, recipe: p.recipe,
        wasteUnit: p.wasteUnit && p.wasteUnit !== p.unit ? p.wasteUnit : '', wasteFactor: p.wasteFactor > 0 ? Number(p.wasteFactor) : null,
        sub: `${p.wasteUnit && p.wasteUnit !== p.unit ? `${p.wasteUnit} · ` : ''}${p.unit}${p.cost != null ? ` · ทุน ${baht(p.cost)}` : ''}` });
    }
    const fromOrder = opt && opt.ingredientSource === 'order';
    for (const i of (opt && opt.ingredients) || []) {
      put(g.ingredient, i.category || 'วัตถุดิบ', { key: 'i' + i.id, id: i.id, code: i.id, label: i.name, category: i.category, unit: i.unit, useUnit: i.useUnit,
        factor: i.factor, stock: i.stock, stockAt: i.stockAt || '', cost: i.costPerUnit,
        sub: `${fromOrder ? `${i.id} · ` : ''}${i.unit}${i.stock != null ? ` · ${fromOrder ? 'นับล่าสุด' : 'คงเหลือ'} ${fmt(i.stock)}` : ''}` });
    }
    const sorted = (m) => [...m].sort((a, b) => a[0].localeCompare(b[0], 'th')).map(([k, l]) => [k, l.sort((a, b) => a.label.localeCompare(b.label, 'th'))]);
    return { menu: sorted(g.menu), prep: sorted(g.prep), ingredient: sorted(g.ingredient) };
  }, [menu, categories, opt]);

  const unitsOf = (l) => {
    if (l.type === 'menu') return l.unit && !MENU_UNITS.includes(l.unit) ? [l.unit, ...MENU_UNITS] : MENU_UNITS;
    if (!l.item) return [];
    // เมนูเตรียม: หน่วยหน้าทิ้ง (ตั้งในหลังบ้าน › เมนูเตรียม) ก่อน แล้วหน่วยเตรียม
    if (l.type === 'prep') return [...new Set([l.item.wasteUnit, l.item.unit].filter(Boolean))];
    return [...new Set([l.item.unit, l.item.useUnit].filter(Boolean))];
  };
  // มูลค่าของบรรทัด (null = ไม่มีต้นทุน)
  const valueOf = (l) => {
    const q = Number(l.qty);
    if (!l.item || !(q > 0) || l.item.cost == null) return null;
    if (l.type === 'ingredient' && l.unit === l.item.useUnit && l.unit !== l.item.unit) return q * l.item.cost / (l.item.factor || 1);
    if (inWasteUnit(l)) return l.item.wasteFactor ? q * l.item.cost / l.item.wasteFactor : null;
    return q * l.item.cost;
  };
  // ลงเมนูเตรียมเป็นหน่วยหน้าทิ้ง → จำนวนในหน่วยเตรียม (ไม่มีอัตรา = null)
  const inWasteUnit = (l) => l.type === 'prep' && !!l.item && !!l.item.wasteUnit && l.unit === l.item.wasteUnit;
  const prepQty = (l) => (!inWasteUnit(l) ? Number(l.qty) : l.item.wasteFactor ? Number(l.qty) / l.item.wasteFactor : null);
  const fromOrder = !!(opt && opt.ingredientSource === 'order');
  const ready = lines.filter(l => l.item && Number(l.qty) > 0);
  const total = ready.reduce((s, l) => s + (valueOf(l) || 0), 0);
  const pending = lines.length - ready.length;

  const setLine = (key, patch) => setLines(ls => ls.map(l => (l.key === key ? { ...l, ...patch } : l)));
  const addLine = (type) => setLines(ls => [...ls, blank(type)]);
  const removeLine = (key) => setLines(ls => (ls.length > 1 ? ls.filter(l => l.key !== key) : [blank(ls[0].type)]));

  const save = async () => {
    if (!String(branch || '').trim()) { setMsg('กรุณากรอกสาขา'); return; }
    if (!ready.length) { setMsg('กรุณาเลือกรายการและกรอกจำนวนอย่างน้อย 1 รายการ'); return; }
    if (action === 'transfer' && !toBranch) { setMsg('กรุณาเลือกสาขาที่โอนไป'); return; }
    const minDay = addDays(thaiToday(), -BACKDATE_DAYS);
    if (!date || date > thaiToday() || date < minDay) { setMsg(`เลือกวันที่ได้ไม่เกิน ${BACKDATE_DAYS} วันย้อนหลัง`); return; }
    const isToday = date === thaiToday();
    const t = time || (isToday ? thaiClock() : '12:00');
    if (isToday && t > thaiClock()) { setMsg('เวลาที่เลือกยังไม่ถึง'); return; }
    const timestamp = `${date}T${t}:00+07:00`;
    setSaving(true); setMsg('');
    try {
      try { localStorage.setItem('waste_branch', String(branch).trim()); } catch { /* ignore */ }
      const body = {
        action: 'saveWasteBatch', branch: String(branch).trim(), timestamp, note: note.trim(), staff: currentUser?.username || 'ไม่ระบุ',
        // ประเภทการบันทึก — ชื่อคีย์ action ใช้แล้ว (ชื่อคำสั่ง API) จึงส่งเป็น wasteAction แล้วฝั่ง API อ่านเป็น action
        wasteAction: action, toBranch: action === 'transfer' ? toBranch : '',
        items: ready.map(l => ({ itemType: l.type, id: l.item.id, name: l.item.label, category: l.item.category || '', qty: Number(l.qty), unit: l.unit, reason: l.reason || reason }))
      };
      const json = await fetch(API_URL, { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: JSON.stringify(body) }).then(r => r.json()).catch(() => null);
      if (!json || json.success !== true) {
        setMsg(json && /Unknown action/i.test(json.error || '') ? '❌ API ยังเป็นรุ่นเก่า — รัน update-api.bat ที่เครื่อง SQL ก่อน'
          : `❌ บันทึกไม่สำเร็จ${json && json.error ? `: ${json.error}` : ''}`);
        setSaving(false); return;
      }
      setMsg(`✅ ${A.save} ${json.saved} รายการ${action === 'transfer' ? ` → ${toBranch}` : ''}${json.stockDeducted ? ` · ตัดสต๊อก ${json.stockDeducted} รายการ` : ''}${json.stockReceived ? ` · ${toBranch} รับเข้าสต๊อก ${json.stockReceived} รายการ` : ''}`);
      onSaved(date);
      setTimeout(onClose, 900);
    } catch { setMsg('❌ บันทึกไม่สำเร็จ ตรวจสอบการเชื่อมต่อ'); }
    setSaving(false);
  };

  const PH = { menu: '— เลือกเมนูขาย —', prep: '— เลือกเมนูเตรียม —', ingredient: '— เลือกวัตถุดิบ —' };
  return (
    <div className="wr-back-drop" onClick={() => !saving && onClose()}>
      <div className="wr-modal wb-modal" onClick={e => e.stopPropagation()} role="dialog" aria-label={A.title}>
        <div className="wr-modal-head">
          <h2><Trash2 size={20} /> {A.title} {ready.length > 0 && <span className="wb-count">{ready.length} รายการ</span>}</h2>
          <button type="button" onClick={onClose} aria-label="ปิด"><X size={22} /></button>
        </div>

        <div className="wb-actions" role="tablist" aria-label="ประเภทการบันทึก">
          {Object.entries(WASTE_ACTIONS).map(([k, a]) => (
            <button key={k} type="button" role="tab" aria-selected={action === k} data-testid={`waste-action-${k}`}
              className={`wb-action ${k}${action === k ? ' on' : ''}`} onClick={() => { setAction(k); setMsg(''); }}>
              <b>{a.label}</b><small>{a.hint}</small>
            </button>
          ))}
        </div>

        <div className="wb-top">
          <div>
            <label className="wr-lbl">📅 วันที่{action === 'leftover' ? 'นับของเหลือ' : action === 'transfer' ? 'โอน' : 'ทิ้ง'} *</label>
            <div className="wb-date">
              <div className="wr-quick">
                {[['วันนี้', thaiToday()], ['เมื่อวาน', addDays(thaiToday(), -1)]].map(([l, d]) => (
                  <button key={l} type="button" className={date === d ? 'on' : ''} onClick={() => setDate(d)}>{l}</button>
                ))}
              </div>
              <input type="date" className="wr-input" value={date} min={addDays(thaiToday(), -BACKDATE_DAYS)} max={thaiToday()} onChange={e => setDate(e.target.value)} aria-label="วันที่" />
              <input type="time" className="wr-input wb-time" value={time} onChange={e => setTime(e.target.value)} aria-label="เวลา" />
            </div>
          </div>
          {action === 'waste' && (
            <div>
              <label className="wr-lbl">สาเหตุ (ใช้กับทุกรายการ · แก้รายบรรทัดได้)</label>
              <select className="wr-input" value={reason} onChange={e => setReason(e.target.value)} aria-label="สาเหตุหลัก">
                {WASTE_REASONS.map(r => <option key={r}>{r}</option>)}
              </select>
            </div>
          )}
          {action === 'transfer' && (
            <div>
              <label className="wr-lbl">🔁 โอนไปสาขา *</label>
              <select className="wr-input wb-to" value={toBranch} onChange={e => setToBranch(e.target.value)} aria-label="โอนไปสาขา" data-testid="waste-to-branch">
                <option value="">— เลือกสาขาปลายทาง —</option>
                {otherBranches.map(b => <option key={b.id} value={b.id}>{b.name === b.code ? b.code : `${b.name} (${b.code})`}</option>)}
              </select>
              <div className="wb-to-src" data-testid="waste-to-src">{officeBranches ? `🏢 รายชื่อสาขาจาก Office · ${otherBranches.length} สาขา` : (opt && opt.transferBranchesError) || 'รายชื่อสาขาของ POS'}</div>
            </div>
          )}
          {action === 'leftover' && (
            <div>
              <label className="wr-lbl">📦 ของเหลือ</label>
              <div className="wr-input wb-note-box">ใส่จำนวนที่ยังเหลืออยู่ · ไม่ตัดสต๊อก</div>
            </div>
          )}
          <div>
            <label className="wr-lbl">สาขา *</label>
            <input className="wr-input" value={branch} onChange={e => setBranch(e.target.value)} onBlur={() => loadOptions(branch)} placeholder="รหัสสาขา เช่น UHC" aria-label="สาขา" />
          </div>
        </div>
        {opt && opt.error && <div className="wr-msg">{opt.error}</div>}
        {opt && opt.ingredientError && lines.some(l => l.type === 'ingredient') && <div className="wr-msg">วัตถุดิบ: {opt.ingredientError}</div>}
        {opt && !opt.error && !fromOrder && opt.branchKnown === false && lines.some(l => l.type === 'ingredient') && (
          <div className="wr-msg">สาขา "{branch}" ไม่มีในรายการสาขา — ทิ้งวัตถุดิบ (ตัดสต๊อก) ไม่ได้ แก้ช่องสาขาให้ตรงรหัสสาขา</div>
        )}

        <label className="wr-lbl">รายการที่{action === 'leftover' ? 'เหลือ' : action === 'transfer' ? 'โอน' : 'ทิ้ง'} *</label>
        <div className="wb-head"><span>ประเภท</span><span>รายการ</span><span>{action === 'leftover' ? 'เหลือ' : 'จำนวน'}</span><span>หน่วย</span><span>{action === 'waste' ? 'สาเหตุ' : action === 'transfer' ? 'โอนไป' : ''}</span><span className="r">มูลค่า</span><span /></div>
        {lines.map((l, idx) => {
          const v = valueOf(l);
          const it = l.item;
          return (
            <div key={l.key} className="wb-line" data-testid={`waste-line-${idx}`}>
              <select className="wr-input wb-type" value={l.type} aria-label="ประเภท"
                onChange={e => setLine(l.key, { type: e.target.value, item: null, unit: e.target.value === 'menu' ? 'จาน' : '' })}>
                {Object.entries(WASTE_TYPES).map(([k, lab]) => <option key={k} value={k}>{lab}</option>)}
              </select>
              {opt ? (
                <Pick groups={groups[l.type]} value={it} placeholder={PH[l.type]} testId={`waste-pick-${idx}`}
                  onPick={(o) => setLine(l.key, { item: o, unit: l.type === 'menu' ? l.unit || 'จาน' : l.type === 'prep' ? o.wasteUnit || o.unit : o.unit })} />
              ) : <div className="wr-input wb-ph">กำลังโหลดรายการ…</div>}
              <input type="number" min="0" step="any" inputMode="decimal" className="wr-input wb-qty" placeholder="0" value={l.qty}
                onChange={e => setLine(l.key, { qty: e.target.value })} aria-label="จำนวน" />
              <select className="wr-input wb-unit" value={l.unit} onChange={e => setLine(l.key, { unit: e.target.value })} aria-label="หน่วย" disabled={!unitsOf(l).length}>
                {!unitsOf(l).length && <option value="">—</option>}
                {unitsOf(l).map(u => <option key={u}>{u}</option>)}
              </select>
              {action === 'waste' ? (
                <select className="wr-input wb-reason" value={l.reason || reason} onChange={e => setLine(l.key, { reason: e.target.value === reason ? '' : e.target.value })} aria-label="สาเหตุ">
                  {WASTE_REASONS.map(r => <option key={r}>{r}</option>)}
                </select>
              ) : (
                <span className={`wb-reason wb-tag ${action}`}>{action === 'transfer' ? `→ ${toBranch || 'เลือกสาขา'}` : '📦 เหลือ'}</span>
              )}
              <span className={`wb-val${v == null ? ' none' : ''}`}>{v == null ? '—' : baht(v)}</span>
              <button type="button" className="wb-del" onClick={() => removeLine(l.key)} aria-label="ลบบรรทัด"><X size={16} /></button>
              {it && l.type === 'ingredient' && fromOrder && (
                <div className="wb-info">
                  {it.cost != null ? `ราคา ${baht(it.cost)}/${it.unit} · ` : 'ไม่มีราคาในระบบเบิกของ · '}{it.stock != null ? `นับล่าสุด ${fmt(it.stock)} ${it.unit}${it.stockAt ? ` (${it.stockAt})` : ''} · ` : ''}ไม่ตัดสต๊อก (ยอดคงเหลือมาจากการนับ)
                </div>
              )}
              {it && l.type === 'ingredient' && !fromOrder && it.stock != null && Number(l.qty) > 0 && action !== 'leftover' && (
                <div className="wb-info">
                  คงเหลือ {fmt(it.stock)} {it.unit} · <b className="cut">ตัดสต๊อก −{fmt(l.unit === it.useUnit && it.useUnit !== it.unit ? Number(l.qty) / (it.factor || 1) : Number(l.qty))} {it.unit}</b>
                  {action === 'transfer' && toBranch && toReceives && <> · <b className="add">{toBranch} รับเข้า +{fmt(l.unit === it.useUnit && it.useUnit !== it.unit ? Number(l.qty) / (it.factor || 1) : Number(l.qty))} {it.unit}</b></>}
                </div>
              )}
              {it && l.type === 'ingredient' && !fromOrder && it.stock != null && Number(l.qty) > 0 && action === 'leftover' && (
                <div className="wb-info">ในระบบคงเหลือ {fmt(it.stock)} {it.unit} · นับได้ {fmt(Number(l.qty))} {l.unit} · ไม่ตัดสต๊อก</div>
              )}
              {it && l.type === 'menu' && it.cost == null && <div className="wb-info">เมนูนี้ยังไม่ได้ตั้งสูตร (BOM) — บันทึกได้แต่ไม่มีมูลค่า</div>}
              {it && inWasteUnit(l) && (
                <div className="wb-info" data-testid="waste-prep-rate">{it.wasteFactor
                  ? <>1 {it.unit} = {fmt(it.wasteFactor)} {it.wasteUnit}{it.cost != null ? ` · ทุน ${baht(it.cost)}/${it.unit} = ${baht(it.cost / it.wasteFactor)}/${it.wasteUnit}` : ''}{Number(l.qty) > 0 ? ` · คิดเป็น ${fmt(prepQty(l))} ${it.unit}` : ''}</>
                  : <>ยังไม่ได้ตั้งอัตราแปลง {it.wasteUnit} → {it.unit} (หลังบ้าน › เมนูเตรียม) — บันทึกได้แต่ไม่มีมูลค่า</>}</div>
              )}
              {it && l.type !== 'ingredient' && Number(l.qty) > 0 && (l.type === 'menu' || prepQty(l) != null) && ((l.type === 'menu' ? it.lines : it.recipe) || []).length > 0 && (
                <div className="wb-info">สูตร: {(l.type === 'menu' ? it.lines : it.recipe).map(x => `${x.name} ${fmt(x.qty * (l.type === 'menu' ? Number(l.qty) : prepQty(l)))} ${x.unit}`).join(' · ')}</div>
              )}
            </div>
          );
        })}
        <div className="wb-add">
          {Object.entries(WASTE_TYPES).map(([k, lab]) => (
            <button key={k} type="button" onClick={() => addLine(k)}><Plus size={15} /> เพิ่ม{lab.replace(/^\S+\s/, '')}</button>
          ))}
        </div>

        <div className={`wb-total ${action}`}>💸 {A.total} {ready.length} รายการ{pending > 0 && ready.length > 0 ? ` (ยังไม่ครบ ${pending})` : ''}<span>{baht(total)}</span></div>
        <label className="wr-lbl">หมายเหตุ (ถ้ามี)</label>
        <input className="wr-input" value={note} onChange={e => setNote(e.target.value)} placeholder="เช่น ไฟดับช่วงบ่าย ตู้เย็นไม่เย็น" />
        <p className="wr-hint">พนักงาน: <b className="wr-staff">{currentUser?.username || 'ไม่ระบุ'}</b> · {action === 'leftover' ? 'ของเหลือเก็บเป็นจำนวน/มูลค่าที่เหลือ ไม่ตัดสต๊อก ไม่นับเป็นของเสีย'
          : action === 'transfer' ? (fromOrder ? 'โอนวัตถุดิบ = บันทึกการโอน ไม่ตัดสต๊อก (ยอดคงเหลือมาจากการนับ)' : 'โอนวัตถุดิบ: ตัดสต๊อกสาขานี้ แล้วรับเข้าสต๊อกสาขาปลายทาง · เมนูขาย/เมนูเตรียมเก็บเป็นบันทึกการโอน · ไม่นับเป็นของเสีย')
          : fromOrder ? `วัตถุดิบ = สินค้าในระบบเบิกของ${opt.shopCode ? ` (${opt.shopCode})` : ''} · บันทึกเป็นมูลค่าที่เสีย ไม่ตัดสต๊อก` : 'ตัดสต๊อกเฉพาะบรรทัดวัตถุดิบ · เมนูขาย/เมนูเตรียมเก็บเป็นมูลค่าที่เสีย'}</p>

        {msg && <div className={`wr-msg${msg.startsWith('✅') ? ' ok' : ''}`}>{msg}</div>}
        <button type="button" className="wr-btn wr-save" onClick={save} disabled={saving || !ready.length}>
          <Save size={18} /> {saving ? 'กำลังบันทึก...' : `${A.save} ${ready.length} รายการ${action === 'transfer' && toBranch ? ` → ${toBranch}` : ''} · ${baht(total)}`}
        </button>
      </div>
    </div>
  );
}
