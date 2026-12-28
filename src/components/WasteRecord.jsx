import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { Trash2, RefreshCw, X, Save, ChevronLeft, ChevronRight, Clock, Building2, ChefHat, ClipboardList, CalendarDays, BarChart3 } from 'lucide-react';
import { API_URL } from '../utils/api';
import WasteBatchModal from './WasteBatchModal';
import InlineNums, { EditBtn } from './InlineNums';
import { postAction, editError } from '../utils/recordEdit';
import { WASTE_TYPES, WASTE_ACTIONS } from './wasteTypes';
import { printPrepSlip, prepPrintOn, setPrepPrintOn } from '../utils/prepSlipPrint';
import ChickenPlan, { DaySales, CardUse, CardRounds } from './ChickenPlan';
import { settingsFrom } from '../utils/chickenPlan';
import { matchPrepItems, stockRows } from '../utils/chickenPrep';
import './WasteRecord.css';

const WASTE_UNITS = ['จาน', 'แก้ว', 'ขวด', 'ชิ้น', 'ถ้วย', 'ที่', 'กรัม', 'กิโลกรัม', 'กก.', 'มล.', 'ลิตร', 'ถุง', 'แพ็ค', 'ฟอง', 'หม้อ', 'กระปุก', 'ตัว', 'แกลลอน', 'ถาด', 'กล่อง', 'รายการ'];
const BACKDATE_DAYS = 7;   // ลงย้อนหลังได้ไม่เกิน 7 วัน (เซิร์ฟเวอร์ตรวจซ้ำ)
const PLAN_AHEAD_DAYS = 14; // วางแผนเตรียมล่วงหน้าได้ไม่เกิน 14 วัน

// รอบเตรียมของแผนจากยอดขาย (plan.rounds = [เปิดร้าน, บ่าย, สุดท้าย]) — due = ต้องพร้อมก่อนกี่โมง
const ROUNDS = [{ name: 'เปิดร้าน', due: 11 }, { name: 'บ่าย', due: 14 }, { name: 'สุดท้าย', due: 17 }];
const LAST_ROUND_FROM = 13;   // เริ่มเสนอ "คิดรอบสุดท้าย" ตั้งแต่บ่ายโมง
const uptoRound = (plan, i) => Math.round(plan.rounds.slice(0, i + 1).reduce((s, x) => s + x, 0) * 1000) / 1000;

// ที่เตรียมแล้วทั้งวัน แบ่งเข้ารอบตามลำดับ (ครบรอบแรกก่อนค่อยไปรอบถัดไป) ส่วนที่ทำเกินแผนอยู่รอบสุดท้ายที่มีแผน
const madeByRound = (plan, total) => {
  let left = total; const out = plan.rounds.map(q => { const x = Math.min(q, left); left = Math.round((left - x) * 1000) / 1000; return x; });
  const last = [2, 1, 0].find(i => plan.rounds[i] > 0) ?? 2; out[last] = Math.round((out[last] + left) * 1000) / 1000;
  return out;
};

// หน้าเดียวใช้ 3 แบบ: บันทึกการทิ้ง (waste) / การเตรียม (prep) / การนับสต็อก (count) — ธีมขาว-ส้มเหมือนกันทั้งหมด
const MODES = {
  waste: { title: 'บันทึกการทิ้ง (Waste)', titleEn: 'Waste Record', verb: 'ทิ้ง', action: 'saveWasteRecord', newBtn: 'ทิ้งใหม่', notePh: 'เช่น หมดอายุ, ทำตก, ลูกค้าคืน' },
  prep:  { title: 'บันทึกการเตรียม (Prep)', titleEn: 'Prep Record', verb: 'เตรียม', action: 'savePrepRecord', newBtn: 'เตรียมใหม่', notePh: 'เช่น เตรียมรอบเช้า, ต้มน้ำซุป, หั่นไก่' },
  count: { title: 'บันทึกการนับสต็อก (Stock count)', titleEn: 'Stock Count', verb: 'นับ', action: 'saveStockCount', newBtn: 'นับใหม่', notePh: 'เช่น นับปิดร้าน, นับตู้เย็น 2' }
};

// วันเวลาตามเวลาไทย (ไม่ขึ้นกับเขตเวลาของเครื่อง)
const thaiNow = () => new Date(Date.now() + 7 * 3600e3);
const thaiToday = () => thaiNow().toISOString().slice(0, 10);
const thaiClock = () => thaiNow().toISOString().slice(11, 16);
const addDays = (ymd, n) => { const d = new Date(ymd + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
// timestamp ที่เก็บ = 2026-12-01T07:50:00+07:00 → วันที่/เวลาไทยอ่านจากข้อความตรง ๆ (แถวเก่าบางแถวเป็น UTC 'Z' → แปลงก่อน)
const localParts = (ts) => {
  const s = String(ts || '');
  if (/[+-]07:00$/.test(s)) return { day: s.slice(0, 10), time: s.slice(11, 16) };
  const d = new Date(s);
  if (isNaN(d)) return { day: '', time: '' };
  const t = new Date(d.getTime() + 7 * 3600e3).toISOString();
  return { day: t.slice(0, 10), time: t.slice(11, 16) };
};
const TH_DOW = ['อา.', 'จ.', 'อ.', 'พ.', 'พฤ.', 'ศ.', 'ส.'];
const TH_MON = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
const thDay = (ymd) => { const d = new Date(ymd + 'T00:00:00Z'); return `${TH_DOW[d.getUTCDay()]} ${d.getUTCDate()} ${TH_MON[d.getUTCMonth()]} ${d.getUTCFullYear() + 543}`; };
const fmtQty = (n) => Number(n || 0).toLocaleString('th-TH', { maximumFractionDigits: 2 });
// ปริมาณในสูตร: กรัม/มล. เกิน 1,000 → กก./ลิตร
const niceQty = (q, u) => (q >= 1000 && /^(กรัม|g)$/i.test(u) ? `${fmtQty(q / 1000)} กก.` : q >= 1000 && /^(มล\.?|ml)$/i.test(u) ? `${fmtQty(q / 1000)} ลิตร` : `${fmtQty(q)} ${u || ''}`);
// "12 ลิตร" × 2 → "24 ลิตร"
const yieldTimes = (text, n) => { const m = String(text).match(/^([\d.]+)\s*(.*)$/); return m ? `${fmtQty(Number(m[1]) * n)} ${m[2]}` : text; };

// ตรวจว่าเป็น "หมวดโปรโมชั่น" หรือไม่ (จะถูกตัดออกจากตัวเลือกไอเทม)
const isPromoCategory = (c) => {
  const n = String(c.name || '').toLowerCase();
  const ne = String(c.nameEn || '').toLowerCase();
  const s = String(c.slug || '').toLowerCase();
  return n.includes('โปรโม') || ne.includes('promotion') || ne.includes('promo') || s.includes('promo');
};

const WasteRecord = ({ currentUser, lang = 'th', branch: loginBranch = '', onBack, menu = [], categories = [], branches = [], mode = 'waste' }) => {
  const M = MODES[mode] || MODES.waste;
  const Icon = mode === 'prep' ? ChefHat : mode === 'count' ? ClipboardList : Trash2;
  const th = lang === 'th';

  const [ingredients, setIngredients] = useState(null);
  const [records, setRecords] = useState([]);
  const [loading, setLoading] = useState(true);
  const [modal, setModal] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveMsg, setSaveMsg] = useState('');
  const [day, setDay] = useState(thaiToday());   // วันที่กำลังดูด้านบน
  const [plans, setPlans] = useState([]);         // แผนเตรียมของวันที่กำลังดู (หน้าเตรียมเท่านั้น)
  const [planMode, setPlanMode] = useState(false); // หน้าต่าง = วางแผนล่วงหน้า (ไม่ใช่บันทึกที่เตรียมแล้ว)
  const [completing, setCompleting] = useState('');
  const [chicken, setChicken] = useState('');       // แพลนข้าวมันไก่จากยอดขาย: 'calc' ทั้งวัน / 'last' รอบสุดท้าย
  const [clock, setClock] = useState(thaiClock);    // เวลาปัจจุบัน (ดูว่ารอบไหนเลยเวลาแล้ว)
  useEffect(() => { if (mode !== 'prep') return undefined; const t = setInterval(() => setClock(thaiClock()), 60e3); return () => clearInterval(t); }, [mode]);
  const [editId, setEditId] = useState(null);       // แถวประวัติที่กำลังแก้จำนวน (หน้าทิ้งเท่านั้น)
  // สาขา = ใช้สาขาของผู้ใช้ที่ล็อกอิน ถ้ามี ไม่งั้น fallback เป็นค่าล่าสุดที่จำไว้ของเครื่องนี้
  const [branch, setBranch] = useState(() => loginBranch || localStorage.getItem('waste_branch') || '');
  const [form, setForm] = useState({ itemType: 'menu', itemName: '', category: '', qty: '', unit: 'จาน', note: '', date: thaiToday(), time: '', sourceCode: '' });

  const fetchRecords = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`${API_URL}?action=getWasteRecords${mode !== 'waste' ? `&kind=${mode}` : ''}`);
      const data = await res.json();
      if (data.success) setRecords(data.records || []);
    } catch { /* เน็ตสะดุด — คงรายการเดิมไว้ */ }
    setLoading(false);
  }, [mode]);
  useEffect(() => { const t = setTimeout(fetchRecords, 0); return () => clearTimeout(t); }, [fetchRecords]);

  // หน้าเตรียม: รายการที่ตั้งในหลังบ้าน > รายการเตรียม (ยังไม่ได้ตั้ง = เลือกจากเมนู/วัตถุดิบแบบเดิม)
  const [prepItems, setPrepItems] = useState([]);
  const [printSlip, setPrintSlip] = useState(prepPrintOn);
  const [printMsg, setPrintMsg] = useState('');
  const branchLabel = (id) => { const b = branches.find(x => x.id === id || x.name === id); return b ? b.name : id; };
  // ใบเตรียม → เครื่องใบเสร็จแคชเชียร์ (ไม่รอ · พิมพ์ไม่ออกก็ไม่กระทบการบันทึก)
  // แท็กหม้อ: เป็นหม้อ (หน่วย) ที่เท่าไหร่ของวันนั้น — นับจากเซิร์ฟเวอร์ (daySeq) · API รุ่นเก่า = นับจากรายการที่โหลดไว้ในเครื่อง
  const potTag = (r, seq) => {
    const n = Number(r.qty) || 0;
    let total, count;
    if (seq && Number.isFinite(Number(seq.total)) && Number(seq.total) > 0) { total = Number(seq.total); count = Number(seq.count) || 1; }
    else {
      const p = localParts(r.timestamp); const at = new Date(r.timestamp).getTime();
      const same = records.filter(x => x.itemName === r.itemName && x.unit === r.unit && (!x.branch || !r.branch || x.branch === r.branch)
        && localParts(x.timestamp).day === p.day && new Date(x.timestamp).getTime() <= at);
      total = same.reduce((sum, x) => sum + (Number(x.qty) || 0), 0) + n; count = same.length + 1;
    }
    const whole = Number.isInteger(n) && Number.isInteger(total) && n >= 1;
    const from = total - n + 1;
    const label = whole ? `${r.unit}ที่ ${from === total ? total : `${from}-${total}`}` : `ครั้งที่ ${count}`;
    return { label };
  };
  const sendPrepSlip = (r, extra = {}, seq = null) => {
    if (mode !== 'prep' || !printSlip) return;
    const tag = potTag(r, seq);
    const it = prepItems.find(i => i.name === r.itemName && i.unit === r.unit) || prepItems.find(i => i.name === r.itemName);
    const n = Number(r.qty) || 0;
    const recipe = it && Array.isArray(it.recipe) ? it.recipe.map(l => ({ name: l.name, need: niceQty(l.qty * n, l.unit) })) : [];
    printPrepSlip({ itemName: r.itemName, qty: fmtQty(n), unit: r.unit, category: r.category || (it && it.category) || '',
      yieldText: it && it.batchSize ? yieldTimes(it.batchSize, n) : '', recipe, note: r.note || '', staff: r.staff,
      branchLabel: branchLabel(r.branch), at: r.timestamp, tag, ...extra })
      .then(res => { if (!res || !res.success) { setPrintMsg(`🖨️ ใบเตรียมไม่ออก: ${(res && res.error) || 'พิมพ์ไม่สำเร็จ'}`); setTimeout(() => setPrintMsg(''), 8000); } })
      .catch(() => {});
  };
  useEffect(() => {
    if (mode !== 'prep') return;
    fetch(`${API_URL}?action=getPrepItems`).then(r => r.json())
      .then(d => setPrepItems(d && d.success && Array.isArray(d.items) ? d.items : []))
      .catch(() => setPrepItems([]));
  }, [mode]);
  const usePrepList = mode === 'prep' && prepItems.length > 0;
  const loadPlans = useCallback(async () => {
    if (mode !== 'prep') return;
    try {
      const d = await fetch(`${API_URL}?action=getPrepPlans&from=${day}&to=${day}&branch=${encodeURIComponent(branch.trim())}`).then(r => r.json());
      setPlans(d && d.success && Array.isArray(d.plans) ? d.plans : []);
    } catch { setPlans([]); }
  }, [mode, day, branch]);
  useEffect(() => { const t = setTimeout(loadPlans, 0); return () => clearTimeout(t); }, [loadPlans]);
  // ยอดขายของวันที่ดู + ตัดตามสูตรว่าใช้ของไปเท่าไหร่ (โหลดใหม่เมื่อมีการบันทึก และทุก 5 นาทีถ้าเป็นวันนี้)
  const [sale, setSale] = useState(null);
  useEffect(() => {
    const b = branch.trim();
    if (!usePrepList || !b || day > thaiToday()) return undefined;
    let live = true;
    const load = async () => {
      try {
        const d = await fetch(`${API_URL}?action=getChickenPlan&day=${day}&branch=${encodeURIComponent(b)}`).then(r => r.json());
        // พนักงานที่ผูกสาขาเดียวได้ยอดของสาขาตัวเองเสมอ — ช่องสาขาเป็นสาขาอื่น = ไม่แสดง
        const same = d && d.success && d.day === day && [d.branch, d.branchName].some(x => String(x || '').toLowerCase() === b.toLowerCase());
        if (live) setSale(same ? { ...d, key: `${b}|${day}` } : null);
      } catch { /* ต่อไม่ได้ชั่วคราว: คงตัวเลขเดิมไว้ (มีเวลากำกับ) */ }
    };
    const t = setTimeout(load, 400); const every = day === thaiToday() ? setInterval(load, 5 * 60e3) : null;
    return () => { live = false; clearTimeout(t); clearInterval(every); };
  }, [usePrepList, branch, day, records]);
  const daySale = sale && sale.key === `${branch.trim()}|${day}` ? sale : null;
  const saleSettings = useMemo(() => settingsFrom(daySale ? daySale.office.settings : {}), [daySale]);
  const useOf = useMemo(() => {
    const out = new Map();
    if (!daySale || !daySale.sale) return out;
    for (const r of stockRows({ day: daySale.sale, settings: saleSettings, matched: matchPrepItems(prepItems, saleSettings, daySale.uses), waste: daySale.waste, carry: daySale.carry })) {
      if (r.item) out.set(`${r.item.name}|${r.item.unit}`, r);
    }
    return out;
  }, [daySale, saleSettings, prepItems]);
  const selPrep = usePrepList ? prepItems.find(i => i.name === form.itemName) : null;
  const prepGroups = useMemo(() => {
    const m = new Map();
    for (const it of prepItems) { const c = it.category || 'อื่น ๆ'; if (!m.has(c)) m.set(c, []); m.get(c).push(it); }
    return [...m];
  }, [prepItems]);

  // ตัวเลือกไอเทม จัดกลุ่มตามหมวด — ทุกหมวด "ยกเว้นหมวดโปรโมชั่น"
  const itemGroups = useMemo(() => {
    const promoSlugs = new Set(categories.filter(isPromoCategory).map(c => c.slug));
    const inCats = (m) => [m.category || '', ...(Array.isArray(m.categories) ? m.categories : [])];
    const seen = new Set();
    const groups = [];
    categories.filter(c => !isPromoCategory(c)).forEach(cat => {
      const items = (menu || [])
        .filter(m => !inCats(m).some(s => promoSlugs.has(s)) && inCats(m).includes(cat.slug))
        .map(m => String(m.name || '').trim()).filter(Boolean);
      const unique = [...new Set(items)].filter(n => (seen.has(n) ? false : (seen.add(n), true))).sort((a, b) => a.localeCompare(b, 'th'));
      if (unique.length) groups.push({ catName: (th ? cat.name : cat.nameEn) || cat.name || cat.slug, slug: cat.slug, items: unique });
    });
    return groups;
  }, [menu, categories, th]);

  const ingredientGroups = useMemo(() => {
    const map = new Map();
    (ingredients || []).forEach(ing => {
      const cat = ing.category || (th ? 'วัตถุดิบ' : 'Ingredients');
      if (!map.has(cat)) map.set(cat, []);
      map.get(cat).push(ing);
    });
    return [...map.entries()].map(([catName, items]) => ({ catName, slug: `ing-${catName}`, items }));
  }, [ingredients, th]);

  const loadIngredients = async () => {
    if (ingredients !== null) return;
    try {
      const res = await fetch(`${API_URL}?action=getIngredientNames`);
      const data = await res.json();
      setIngredients(data && data.success && Array.isArray(data.ingredients) ? data.ingredients : []);
    } catch { setIngredients([]); }
  };

  const findCategoryName = (itemName, itemType = form.itemType) => {
    if (itemType === 'prep') return (prepItems.find(i => i.name === itemName) || {}).category || '';
    if (itemType === 'ingredient') {
      const ing = (ingredients || []).find(i => i.name === itemName);
      return ing ? (ing.category || 'วัตถุดิบ') : 'วัตถุดิบ';
    }
    for (const g of itemGroups) if (g.items.includes(itemName)) return g.catName;
    return '';
  };

  // เปิดหน้าต่างบันทึก — preset = รายการเตรียมที่แตะจากการ์ดด้านบน · วันที่ตั้งต้น = วันที่กำลังดู
  const openModal = (preset = null, asPlan = false) => {
    const planDate = day >= thaiToday() ? day : thaiToday();
    const existing = asPlan && preset ? plans.find(pl => pl.name === preset.name && pl.unit === preset.unit && pl.date === planDate) : null;
    setPlanMode(asPlan);
    setForm({
      itemType: usePrepList ? 'prep' : 'menu', itemName: preset ? preset.name : '', category: preset ? preset.category || '' : '',
      qty: existing ? String(existing.qty) : '', unit: preset ? preset.unit : (usePrepList ? '' : 'จาน'), note: '', date: asPlan ? planDate : (day > thaiToday() ? thaiToday() : day), time: '',
      sourceCode: preset && preset.sourceType === 'qcrd' ? preset.sourceId : ''
    });
    setSaveMsg('');
    setModal(true);
    loadIngredients();
  };

  const minDay = addDays(thaiToday(), -BACKDATE_DAYS);
  const maxPlanDay = addDays(thaiToday(), PLAN_AHEAD_DAYS);
  const savePlan = async () => {
    if (!form.itemName.trim() || form.qty === '') { setSaveMsg('กรุณาเลือกรายการและกรอกจำนวน (0 = ลบแผน)'); return; }
    if (!form.unit) { setSaveMsg('กรุณาเลือกหน่วย'); return; }
    if (!form.date || form.date < thaiToday() || form.date > maxPlanDay) { setSaveMsg(`วางแผนได้ตั้งแต่วันนี้ถึง ${thDay(maxPlanDay)}`); return; }
    setSaving(true); setSaveMsg('');
    try {
      const res = await fetch(API_URL, { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: JSON.stringify({
        action: 'savePrepPlan', branch: branch.trim(), date: form.date, itemName: form.itemName.trim(), unit: (selPrep && selPrep.unit) || form.unit,
        category: findCategoryName(form.itemName), sourceCode: form.sourceCode || undefined, qty: Number(form.qty), note: form.note.trim(),
        staff: currentUser?.username || 'ไม่ระบุ' }) });
      const json = await res.json().catch(() => null);
      if (!json || json.success !== true) { setSaveMsg(`❌ บันทึกแผนไม่สำเร็จ${json && json.error ? `: ${json.error}` : ''}`); setSaving(false); return; }
      setSaveMsg(json.removed ? '✅ ลบแผนแล้ว' : '✅ บันทึกแผนแล้ว');
      if (day === form.date) loadPlans(); else setDay(form.date);
      setTimeout(() => { setModal(false); setSaveMsg(''); }, 800);
    } catch { setSaveMsg('❌ บันทึกไม่สำเร็จ ตรวจสอบการเชื่อมต่อ'); }
    setSaving(false);
  };
  // "เตรียมเสร็จแล้ว": ระบบบันทึกส่วนที่ยังขาดจากแผนเป็นการเตรียม แล้วปิดแผน
  // แผนแยกรอบ: round = บันทึกให้ครบถึงรอบนั้น (แผนปิดเองเมื่อครบทั้งวัน)
  const completePlan = async (c, round) => {
    const part = round !== undefined && uptoRound(c.plan, round) < c.plan.qty;
    const left = Math.max(0, (part ? uptoRound(c.plan, round) : c.plan.qty) - c.total);
    if (!window.confirm(part ? `${c.name}: บันทึกเตรียมเพิ่ม ${fmtQty(left)} ${c.unit} (รอบ${ROUNDS[round].name})?` : left > 0 ? `${c.name}: บันทึกเตรียมเพิ่ม ${fmtQty(left)} ${c.unit} ให้ครบแผน ${fmtQty(c.plan.qty)} ${c.unit} แล้วปิดแผน?` : `ปิดแผน ${c.name} (เตรียมครบแล้ว)?`)) return;
    setCompleting(c.plan.id);
    try {
      const json = await fetch(API_URL, { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: JSON.stringify({ action: 'completePrepPlan', id: c.plan.id, ...(part ? { round } : {}), staff: currentUser?.username || 'ไม่ระบุ' }) }).then(r => r.json()).catch(() => null);
      if (!json || json.success !== true) window.alert(`ปิดแผนไม่สำเร็จ${json && json.error ? `: ${json.error}` : ''}`);
      else if (Number(json.added) > 0) sendPrepSlip({ itemName: c.name, unit: c.unit, qty: json.added, category: c.category, branch: branch.trim(),
        staff: currentUser?.username || 'ไม่ระบุ', timestamp: !c.plan.date || c.plan.date === thaiToday() ? `${thaiToday()}T${thaiClock()}:00+07:00` : `${c.plan.date}T12:00:00+07:00` }, { fromPlan: true }, json.daySeq);
      await Promise.all([fetchRecords(), loadPlans()]);
    } finally { setCompleting(''); }
  };

  const handleSave = async () => {
    if (planMode) return savePlan();
    if (!branch.trim()) { setSaveMsg('กรุณากรอกชื่อสาขา'); return; }
    if (!form.itemName.trim() || !form.qty) { setSaveMsg('กรุณาเลือกไอเทมและกรอกจำนวน'); return; }
    if (!form.unit) { setSaveMsg('กรุณาเลือกหน่วย'); return; }
    if (!form.date || form.date > thaiToday() || form.date < minDay) { setSaveMsg(`เลือกวันที่ได้ตั้งแต่ ${thDay(minDay)} ถึงวันนี้`); return; }
    const isToday = form.date === thaiToday();
    const time = form.time || (isToday ? thaiClock() : '12:00');
    if (isToday && time > thaiClock()) { setSaveMsg('เวลาที่เลือกยังไม่ถึง'); return; }
    const timestamp = `${form.date}T${time}:00+07:00`;
    const category = findCategoryName(form.itemName);
    localStorage.setItem('waste_branch', branch.trim());

    setSaving(true);
    setSaveMsg('');
    try {
      const body = {
        action: M.action, itemType: form.itemType, timestamp, branch: branch.trim(), itemName: form.itemName.trim(), category, sourceCode: form.sourceCode || undefined,
        qty: Number(form.qty), unit: (selPrep && selPrep.unit) || form.unit, note: form.note.trim(), staff: currentUser?.username || 'ไม่ระบุ'
      };
      const res = await fetch(API_URL, { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: JSON.stringify(body) });
      const json = await res.json().catch(() => null);
      if (!json || json.success !== true) {
        setSaveMsg(json && /Unknown action/i.test(json.error || '')
          ? '❌ API ยังเป็นรุ่นเก่า — รัน update-api.bat ที่เครื่อง SQL ก่อน'
          : `❌ บันทึกไม่สำเร็จ${json && json.error ? `: ${json.error}` : ''}`);
        setSaving(false);
        return;
      }
      setRecords(prev => [...prev, { ...body, createdAt: new Date().toISOString() }]);
      sendPrepSlip(body, { backdated: Math.abs(Date.now() - new Date(timestamp).getTime()) > 3600e3 }, json.daySeq);
      setDay(form.date);
      setSaveMsg('✅ บันทึกสำเร็จ');
      setTimeout(() => { setModal(false); setSaveMsg(''); }, 900);
    } catch {
      setSaveMsg('❌ บันทึกไม่สำเร็จ ตรวจสอบการเชื่อมต่อ');
    }
    setSaving(false);
  };

  // ── สรุปของวันที่เลือก ──
  const dayRecords = useMemo(() => records
    .map(r => ({ ...r, ...localParts(r.timestamp) }))
    .filter(r => r.day === day && (!branch.trim() || !r.branch || r.branch === branch.trim()))
    .sort((a, b) => (b.time || '').localeCompare(a.time || '')), [records, day, branch]);
  // ลงย้อนหลัง = เวลาที่กดบันทึกห่างจากเวลาที่เลือกเกิน 1 ชั่วโมง
  const backdated = (r) => {
    if (!r.createdAt) return '';
    const saved = new Date(r.createdAt).getTime(); const at = new Date(r.timestamp).getTime();
    if (!Number.isFinite(saved) || !Number.isFinite(at) || saved - at < 3600e3) return '';
    const p = localParts(r.createdAt);
    return `ลงย้อนหลัง · บันทึก ${thDay(p.day).split(' ').slice(1, 3).join(' ')} ${p.time}`;
  };
  // แก้จำนวนในประวัติ (หน้าทิ้ง): ย้อนหลังได้ไม่เกิน BACKDATE_DAYS วัน · วัตถุดิบคลัง POS ที่ตัดสต๊อกแล้วแก้ไม่ได้ (เซิร์ฟเวอร์ตรวจซ้ำ)
  const editState = (r) => {
    if (mode !== 'waste' || !r.id || r.day < addDays(thaiToday(), -BACKDATE_DAYS)) return '';
    if (r.itemType === 'ingredient' && !r.sourceCode && (r.kind || 'waste') !== 'leftover') return 'stock';
    return 'ok';
  };
  const saveQty = async (r, v) => {
    const json = await postAction({ action: 'updateWasteRecord', id: r.id, qty: v.qty, staff: currentUser?.username || 'ไม่ระบุ' });
    if (!json || json.success !== true) return editError(json);
    setEditId(null); await fetchRecords(); return '';
  };
  const cards = useMemo(() => {
    const m = new Map();
    const key = (name, unit) => name + '|' + unit;
    // หน้าเตรียม: ทุกรายการที่ตั้งไว้ (ยังไม่ได้เตรียม = การ์ดเส้นประ)
    if (usePrepList) for (const it of prepItems) m.set(key(it.name, it.unit), { name: it.name, unit: it.unit, category: it.category || 'อื่น ๆ', total: 0, times: 0, last: null, item: it });
    for (const r of [...dayRecords].reverse()) {
      // หน้าทิ้ง: โอนไปสาขาอื่น / ของเหลือ แยกกลุ่มของตัวเอง (โอนแยกตามสาขาปลายทาง) · ทิ้งจัดกลุ่มตามประเภทรายการเหมือนเดิม
      const kind = mode === 'waste' && WASTE_ACTIONS[r.kind] ? r.kind : 'waste';
      const k = (kind === 'waste' ? '' : kind + (r.toBranch || '') + '|') + key(r.itemName, r.unit);
      const cat = mode !== 'waste' ? (r.category || 'อื่น ๆ')
        : kind === 'transfer' ? `${WASTE_ACTIONS.transfer.label}${r.toBranch ? ` → ${r.toBranch}` : ''}`
          : kind === 'leftover' ? WASTE_ACTIONS.leftover.label : (WASTE_TYPES[r.itemType] || WASTE_TYPES.menu);
      if (!m.has(k)) m.set(k, { name: r.itemName, unit: r.unit, category: cat, total: 0, times: 0, last: null, item: null, value: null });
      const c = m.get(k); c.total += Number(r.qty) || 0; c.times += 1; c.last = r;
      if (r.value !== null && r.value !== undefined) c.value = (c.value || 0) + Number(r.value);
    }
    for (const pl of plans) {
      const k = key(pl.name, pl.unit);
      if (!m.has(k)) m.set(k, { name: pl.name, unit: pl.unit, category: pl.category || 'อื่น ๆ', total: 0, times: 0, last: null, item: prepItems.find(i => i.name === pl.name) || null });
      m.get(k).plan = pl;
    }
    const groups = new Map();
    for (const c of m.values()) { if (!groups.has(c.category)) groups.set(c.category, []); groups.get(c.category).push(c); }
    if (mode === 'waste') {
      // ทิ้ง (ตามประเภทรายการ) ก่อน → โอนไปสาขาอื่น → ของเหลือ
      const rank = (g) => { const i = Object.values(WASTE_TYPES).indexOf(g); return i >= 0 ? i : g.startsWith(WASTE_ACTIONS.transfer.label) ? 10 : 20; };
      return [...groups].sort((a, b) => rank(a[0]) - rank(b[0]) || a[0].localeCompare(b[0], 'th'));
    }
    return [...groups];
  }, [dayRecords, prepItems, usePrepList, plans, mode]);
  // มูลค่าที่ทิ้ง = เฉพาะการทิ้ง (โอน/ของเหลือไม่ใช่ของเสีย)
  const dayValue = dayRecords.filter(r => !r.kind || r.kind === 'waste').reduce((s, r) => s + (Number(r.value) || 0), 0);
  const future = day > thaiToday();
  const canComplete = !future && day >= addDays(thaiToday(), -BACKDATE_DAYS);
  const planDone = (c) => !!(c.plan && (c.plan.doneAt || c.total >= c.plan.qty));
  const doneCount = cards.reduce((s, [, list]) => s + list.filter(c => c.times > 0).length, 0);
  const allCount = cards.reduce((s, [, list]) => s + list.length, 0);
  const isToday = day === thaiToday();
  // สรุปรายรอบของแผนที่แยกรอบ: ขาดกี่รายการ เลยเวลาหรือยัง
  const hour = Number(clock.slice(0, 2)) + Number(clock.slice(3)) / 60;
  const roundCards = cards.flatMap(([, l]) => l).filter(c => c.plan && c.plan.rounds);
  const lateRound = (c) => (isToday && c.plan && c.plan.rounds && !planDone(c) ? ([2, 1, 0].find(i => hour >= ROUNDS[i].due && c.plan.rounds[i] > 0 && c.total < uptoRound(c.plan, i)) ?? -1) : -1);
  const nextRound = (c) => (c.plan.rounds ? [0, 1, 2].find(i => uptoRound(c.plan, i) > c.total) : undefined);

  if (mode === 'prep' && chicken) return (
    <ChickenPlan view={chicken} branch={branch.trim()} day={day} prepItems={prepItems} currentUser={currentUser} onBack={() => setChicken('')}
      onSaved={(d, msg) => { setChicken(''); setPrintMsg(msg); setTimeout(() => setPrintMsg(''), 5000); if (d === day) loadPlans(); else setDay(d); }} />
  );

  return (
    <div className="wr-page">
      {printMsg && <div className="wr-print-msg" role="status">{printMsg}</div>}
      <header className="wr-top">
        <button type="button" className="wr-back" onClick={onBack}><ChevronLeft size={20} /> {th ? 'กลับ' : 'Back'}</button>
        <h1 className="wr-title"><Icon size={24} /> {th ? M.title : M.titleEn}</h1>
        <button type="button" className="wr-btn ghost" onClick={fetchRecords} disabled={loading}><RefreshCw size={15} className={loading ? 'wr-spin' : ''} /> {th ? 'รีเฟรช' : 'Refresh'}</button>
        {usePrepList && <button type="button" className="wr-btn plan" onClick={() => setChicken('calc')} disabled={!branch.trim()}><BarChart3 size={17} /> แพลนข้าวมันไก่จากยอดขาย</button>}
        {mode === 'prep' && <button type="button" className="wr-btn ghost" onClick={() => openModal(null, true)}><CalendarDays size={17} /> วางแผนเตรียม</button>}
        <button type="button" className="wr-btn" onClick={() => openModal()}><Icon size={17} /> {th ? M.newBtn : 'New'}</button>
      </header>

      <main className="wr-body">
        <section className="wr-card">
          <div className="wr-row">
            <div className="wr-day">
              <button type="button" className="wr-nav" onClick={() => setDay(addDays(day, -1))} aria-label="วันก่อนหน้า"><ChevronLeft size={18} /></button>
              <CalendarDays size={18} /> {isToday ? 'วันนี้ · ' : ''}{thDay(day)}
              <button type="button" className="wr-nav" onClick={() => setDay(addDays(day, 1))} disabled={mode === 'prep' ? day >= maxPlanDay : isToday} aria-label="วันถัดไป"><ChevronRight size={18} /></button>
              {future && <span className="wr-planpill">วันที่ยังไม่ถึง · แสดงแผน</span>}
              {!isToday && <button type="button" className="wr-btn ghost sm" onClick={() => setDay(thaiToday())}>กลับวันนี้</button>}
            </div>
            <div className="wr-branch">
              <Building2 size={16} />
              <input value={branch} onChange={e => setBranch(e.target.value)} placeholder={th ? 'สาขาของเครื่องนี้' : 'Branch'}
                onBlur={() => { if (branch.trim()) localStorage.setItem('waste_branch', branch.trim()); }} aria-label="สาขา" />
            </div>
            <span className="wr-count">
              {plans.length ? <>{future ? 'แผน' : 'ตามแผน'} <b>{future ? plans.length : cards.reduce((s, [, l]) => s + l.filter(planDone).length, 0)}</b>{future ? ' รายการ' : ` / ${plans.length} รายการ`}</>
                : usePrepList ? <>{M.verb}แล้ว <b>{doneCount}</b> / {allCount} รายการ</> : <><b>{doneCount}</b> รายการ</>} · {dayRecords.length} ครั้ง
              {mode === 'waste' && dayValue > 0 && <> · มูลค่าที่ทิ้ง <b>฿{fmtQty(dayValue)}</b></>}
            </span>
          </div>
          {daySale && <DaySales data={daySale} settings={saleSettings} isToday={isToday} dayText={thDay(day)} />}
          {isToday && roundCards.length > 0 && (
            <div className="wr-rounds">{ROUNDS.map((r, i) => {
              const miss = roundCards.filter(c => c.plan.rounds[i] > 0 && !c.plan.doneAt && c.total < uptoRound(c.plan, i)).length; const late = hour >= r.due;
              return <div key={r.name} className={`wr-round${!miss ? ' ok' : late ? ' late' : ''}`}>รอบ{r.name} ก่อน {r.due}:00<b>{!miss ? 'ครบแล้ว' : `${late ? 'ขาด' : 'เหลือทำ'} ${miss} รายการ`}</b></div>;
            })}</div>
          )}
          {isToday && usePrepList && hour >= LAST_ROUND_FROM && branch.trim() && (
            <div className="wr-lastcta"><p><b>ก่อนเริ่มรอบสุดท้าย เช็กของที่เหลือก่อน</b>หักยอดขายจริงของวันนี้ตามสูตร แล้วคิดว่าต้องทำเพิ่มเท่าไหร่</p>
              <button type="button" className="wr-btn plan" onClick={() => setChicken('last')}>คิดรอบสุดท้าย</button></div>
          )}
          {loading && !records.length ? <div className="wr-empty"><RefreshCw size={26} className="wr-spin" /><p>กำลังโหลด…</p></div>
            : !allCount ? <div className="wr-empty"><Icon size={38} /><p>{`ยังไม่มีการ${M.verb}${isToday ? 'วันนี้' : 'ในวันนี้'}`}</p></div>
              : cards.map(([cat, list]) => (
                <div key={cat}>
                  <div className="wr-cat">{cat}</div>
                  <div className={`wr-grid${roundCards.length ? ' by-round' : ''}`}>
                    {list.map(c => {
                      const preset = c.item || { name: c.name, unit: c.unit, category: c.category, sourceType: c.plan && c.plan.sourceCode ? 'qcrd' : '', sourceId: c.plan ? c.plan.sourceCode : '' };
                      const done = planDone(c);
                      const cls = c.plan ? (future ? ' plan' : done ? ' done' : lateRound(c) >= 0 ? ' late' : '') : (c.times ? '' : ' none');
                      const open = () => openModal(preset, future);
                      const late = lateRound(c); const next = c.plan && !done ? nextRound(c) : undefined;
                      const use = !future && useOf.get(`${c.name}|${c.unit}`);
                      const made = c.plan && c.plan.rounds && madeByRound(c.plan, c.total);
                      const rounds = made && <CardRounds names={ROUNDS.map(r => r.name)} plan={c.plan.rounds} made={future ? null : made} usedBy={use ? use.usedBy : null} late={late}
                        pct={c.plan.rounds.map((q, i) => (!(q > 0) ? 0 : future ? 100 : Math.min(100, made[i] / q * 100)))} />;
                      return (
                        <div key={c.name + c.unit} role="button" tabIndex={0} className={`wr-item${cls}`} onClick={open} onKeyDown={e => { if (e.key === 'Enter') open(); }}>
                          <b>{c.name}</b>
                          {c.plan ? (future
                            ? <><span className="wr-q">แผน {fmtQty(c.plan.qty)} <small>{c.unit}</small></span>{rounds}<span className="wr-m">วางแผนโดย {c.plan.createdBy || '-'}{c.plan.note ? ` · ${c.plan.note}` : ''}</span></>
                            : <>
                              <span className="wr-q">{fmtQty(c.total)} / {fmtQty(c.plan.qty)} <small>{c.unit}</small></span>
                              {rounds || <span className="wr-bar"><i style={{ width: `${Math.min(100, c.plan.qty ? c.total / c.plan.qty * 100 : 0)}%` }} /></span>}
                              {use && <CardUse r={use} />}
                              <span className="wr-m">{done ? `ครบตามแผน ✔${c.plan.doneAt ? ` · ${c.plan.doneBy}` : ''}` : late >= 0 ? `รอบ${ROUNDS[late].name}ยังขาด ${fmtQty(uptoRound(c.plan, late) - c.total)} ${c.unit} เลยเวลา ${ROUNDS[late].due}:00 แล้ว` : `เหลืออีก ${fmtQty(c.plan.qty - c.total)} ${c.unit}`}{c.last ? ` · ล่าสุด ${c.last.time}` : ''}</span>
                              {!done && canComplete && (
                                <button type="button" className="wr-done-btn" disabled={completing === c.plan.id}
                                  onClick={e => { e.stopPropagation(); completePlan(c, next); }}>{next === undefined ? '✔ เตรียมเสร็จแล้ว' : `✔ เตรียมแล้ว +${fmtQty(uptoRound(c.plan, next) - c.total)} ${c.unit} (รอบ${ROUNDS[next].name})`}</button>
                              )}
                            </>)
                            : <>
                              <span className="wr-q">{c.times ? fmtQty(c.total) : '—'} <small>{c.unit}</small></span>
                              {use && <CardUse r={use} />}
                              {c.value != null && <span className="wr-val">฿{fmtQty(c.value)}</span>}
                              <span className="wr-m">{c.times ? `${c.times} ครั้ง · ล่าสุด ${c.last.time} ${c.last.staff || ''}${plans.length ? ' · นอกแผน' : ''}` : `ยังไม่ได้${M.verb}`}</span>
                            </>}
                        </div>
                      );
                    })}
                  </div>
                </div>
              ))}
          {allCount > 0 && <p className="wr-note">{usePrepList ? 'การ์ดเส้นประ = ยังไม่ได้เตรียม · ' : ''}กด ‹ › ดูวันอื่น · แตะการ์ดเพื่อ{M.verb}รายการนั้นเพิ่ม{!future && roundCards.length > 0 && useOf.size > 0 ? ' · ขายใช้ไปของรอบเปิดร้าน = ขายถึง 14:00 · บ่าย = 14:00–17:00 · สุดท้าย = หลัง 17:00' : ''}</p>}
        </section>

        <section className="wr-card wr-flat">
          <div className="wr-head"><Clock size={15} /> {`ประวัติการ${M.verb}`}{isToday ? 'วันนี้' : ` ${thDay(day)}`} ({dayRecords.length})</div>
          {dayRecords.length === 0 ? <div className="wr-empty small">{`ยังไม่มีการ${M.verb}`}</div> : (
            <div className="wr-table-wrap">
              <table className="wr-table">
                <thead><tr><th>เวลา</th>{mode === 'waste' && <th>ประเภท</th>}<th>รายการ</th><th>จำนวน</th>{mode === 'waste' && <th>มูลค่า</th>}<th>หมายเหตุ</th><th>พนักงาน</th><th>สาขา</th></tr></thead>
                <tbody>{dayRecords.map((r, i) => {
                  const back = backdated(r);
                  const ed = editState(r);
                  return (
                    <tr key={r.id || i}>
                      <td>{r.time}</td>
                      {mode === 'waste' && (() => { const k = WASTE_ACTIONS[r.kind] ? r.kind : 'waste'; return (
                        <td><span className={`wr-kind ${k}`}>{WASTE_ACTIONS[k].label}{k === 'transfer' && r.toBranch ? ` → ${r.toBranch}` : ''}</span></td>
                      ); })()}
                      <td><b>{r.itemName}</b>{back && <span className="wr-tag">{back}</span>}</td>
                      <td>{editId && editId === r.id
                        ? <InlineNums fields={[{ key: 'qty', label: 'จำนวน', value: r.qty, suffix: r.unit }]} onCancel={() => setEditId(null)} onSave={(v) => saveQty(r, v)} />
                        : <><span className="wr-pill">{fmtQty(r.qty)} {r.unit}</span>
                          {ed === 'ok' && <EditBtn onClick={() => setEditId(r.id)} title="แก้จำนวน" />}
                          {ed === 'stock' && <span className="wr-lock" title="วัตถุดิบนี้ตัดสต๊อกไปแล้ว แก้จำนวนไม่ได้ — ให้บันทึกเพิ่ม หรือแจ้งแอดมินปรับสต๊อก">🔒</span>}</>}</td>
                      {mode === 'waste' && <td>{r.value != null ? `฿${fmtQty(r.value)}` : '—'}</td>}
                      <td>{r.note || '—'}</td><td className="wr-staff">{r.staff || '—'}</td><td>{r.branch || '—'}</td>
                    </tr>
                  );
                })}</tbody>
              </table>
            </div>
          )}
        </section>
      </main>

      {modal && mode === 'waste' && (
        <WasteBatchModal menu={menu} categories={categories} branches={branches} branch={branch} setBranch={setBranch} currentUser={currentUser} defaultDate={day}
          onClose={() => setModal(false)} onSaved={(d) => { setDay(d); fetchRecords(); }} />
      )}
      {modal && mode !== 'waste' && (
        <div className="wr-back-drop" onClick={() => !saving && setModal(false)}>
          <div className="wr-modal" onClick={e => e.stopPropagation()} role="dialog" aria-label={`บันทึกการ${M.verb}`}>
            <div className="wr-modal-head">
              <h2>{planMode ? <><CalendarDays size={20} /> วางแผนเตรียม</> : <><Icon size={20} /> {th ? `บันทึกการ${M.verb}` : 'New record'}</>}</h2>
              <button type="button" onClick={() => setModal(false)} aria-label="ปิด"><X size={22} /></button>
            </div>

            {mode === 'prep' && (
              <div className="wr-mode">
                <button type="button" className={!planMode ? 'on' : ''} onClick={() => { setPlanMode(false); setForm(f => ({ ...f, date: f.date > thaiToday() ? thaiToday() : f.date })); }}>
                  🧑‍🍳 บันทึกที่เตรียมแล้ว<small>วันนี้หรือย้อนหลัง {BACKDATE_DAYS} วัน</small></button>
                <button type="button" className={planMode ? 'on plan' : ''} onClick={() => { setPlanMode(true); setForm(f => ({ ...f, date: f.date < thaiToday() ? thaiToday() : f.date })); }}>
                  📅 แผนเตรียมล่วงหน้า<small>วันนี้ถึงล่วงหน้า {PLAN_AHEAD_DAYS} วัน</small></button>
              </div>
            )}
            <label className="wr-lbl">📅 {planMode ? 'วันที่แพลน' : `วันที่${M.verb}`} *</label>
            <div className={`wr-quick${planMode ? ' plan' : ''}`}>
              {(planMode ? [['วันนี้', thaiToday()], ['พรุ่งนี้', addDays(thaiToday(), 1)], ['มะรืน', addDays(thaiToday(), 2)]]
                : [['วันนี้', thaiToday()], ['เมื่อวาน', addDays(thaiToday(), -1)]]).map(([l, d]) => (
                <button key={l} type="button" className={form.date === d ? 'on' : ''} onClick={() => setForm(f => ({ ...f, date: d }))}>{l}</button>
              ))}
            </div>
            <div className="wr-two">
              <input type="date" className="wr-input" value={form.date} min={planMode ? thaiToday() : minDay} max={planMode ? maxPlanDay : thaiToday()} onChange={e => setForm(f => ({ ...f, date: e.target.value }))} aria-label="วันที่" />
              {!planMode && <input type="time" className="wr-input wr-time" value={form.time} onChange={e => setForm(f => ({ ...f, time: e.target.value }))} aria-label="เวลา" />}
            </div>
            <p className="wr-hint">{planMode ? `แผนไม่นับเป็นยอดเตรียมและไม่ตัดสต๊อก · วางรายการเดิมวันเดิมซ้ำ = แก้แผน · ใส่ 0 = ลบแผน`
              : `ลงย้อนหลังได้ไม่เกิน ${BACKDATE_DAYS} วัน · ไม่ใส่เวลา = ${form.date === thaiToday() ? 'เวลาปัจจุบัน' : '12:00'}`}</p>

            <label className="wr-lbl">{th ? 'สาขา *' : 'Branch *'}</label>
            <input className="wr-input" value={branch} onChange={e => setBranch(e.target.value)} placeholder="ชื่อสาขา" />

            <label className="wr-lbl">{`เลือกรายการที่${M.verb} *`}</label>
            {usePrepList ? (
              <div className="wr-chips-box">
                {prepGroups.map(([cat, list]) => (
                  <div key={cat}>
                    <div className="wr-chip-cat">{cat}</div>
                    {list.map(it => (
                      <button key={it.id} type="button" className={`wr-chip${form.itemName === it.name ? ' on' : ''}`}
                        onClick={() => setForm(f => ({ ...f, itemType: 'prep', itemName: it.name, category: it.category || '', unit: it.unit, sourceCode: it.sourceType === 'qcrd' ? it.sourceId : '' }))}>
                        {it.name}<small>{it.unit}{it.batchSize ? ` · ${it.batchSize}` : ''}</small>
                      </button>
                    ))}
                  </div>
                ))}
              </div>
            ) : (<>
              <div className="wr-quick">
                {[['menu', '🍽️ เมนู'], ['ingredient', '🥬 วัตถุดิบ']].map(([key, label]) => (
                  <button key={key} type="button" className={form.itemType === key ? 'on' : ''}
                    onClick={() => setForm(f => ({ ...f, itemType: key, itemName: '', category: '', unit: key === 'menu' ? 'จาน' : f.unit }))}>{label}</button>
                ))}
              </div>
              {form.itemType === 'menu' ? (
                <select className="wr-input" value={form.itemName} onChange={e => setForm(f => ({ ...f, itemName: e.target.value, category: findCategoryName(e.target.value, 'menu') }))}>
                  <option value="">— เลือกเมนู —</option>
                  {itemGroups.map(g => <optgroup key={g.slug} label={g.catName}>{g.items.map(n => <option key={g.slug + n} value={n}>{n}</option>)}</optgroup>)}
                </select>
              ) : (
                <select className="wr-input" value={form.itemName} onChange={e => {
                  const ing = (ingredients || []).find(i => i.name === e.target.value);
                  setForm(f => ({ ...f, itemName: e.target.value, category: findCategoryName(e.target.value, 'ingredient'), unit: (ing && ing.unit) || f.unit }));
                }}>
                  <option value="">{ingredients === null ? 'กำลังโหลดวัตถุดิบ...' : '— เลือกวัตถุดิบ —'}</option>
                  {ingredientGroups.map(g => <optgroup key={g.slug} label={g.catName}>{g.items.map(ing => <option key={ing.id} value={ing.name}>{ing.name}{ing.unit ? ` (${ing.unit})` : ''}</option>)}</optgroup>)}
                </select>
              )}
              {form.itemType === 'ingredient' && ingredients !== null && ingredients.length === 0 && <p className="wr-hint">ยังไม่มีวัตถุดิบ — เพิ่มได้ที่ หลังบ้าน &gt; สต็อก</p>}
            </>)}

            <label className="wr-lbl">{mode === 'count' ? 'จำนวนที่นับได้ (คงเหลือ) *' : `จำนวนที่${M.verb} *`}</label>
            <div className="wr-two">
              <input type="number" min="0" step="any" className="wr-input" placeholder="0" value={form.qty} onChange={e => setForm(f => ({ ...f, qty: e.target.value }))} aria-label="จำนวน" />
              {usePrepList ? (
                // หน่วยของรายการเตรียมล็อกตามหลังบ้าน › รายการเตรียม — เปลี่ยนที่นี่ไม่ได้
                <div className="wr-input wr-time" data-testid="prep-unit-locked" title="หน่วยล็อกตามที่ตั้งในหลังบ้าน › รายการเตรียม"
                  style={{ display: 'flex', alignItems: 'center', gap: 6, background: '#f1f5f9', color: form.unit ? '#0f172a' : '#94a3b8', fontWeight: 700, cursor: 'not-allowed' }}>
                  <span aria-hidden="true">🔒</span>{form.unit || 'หน่วย'}
                </div>
              ) : (
                <select className="wr-input wr-time" value={form.unit} onChange={e => setForm(f => ({ ...f, unit: e.target.value }))} aria-label="หน่วย">
                  <option value="">— หน่วย —</option>
                  {(form.unit && !WASTE_UNITS.includes(form.unit) ? [form.unit, ...WASTE_UNITS] : WASTE_UNITS).map(u => <option key={u} value={u}>{u}</option>)}
                </select>
              )}
            </div>
            {usePrepList && <p className="wr-hint">🔒 หน่วยล็อกตามรายการเตรียม · ต้องการเปลี่ยนหน่วย ให้แก้ที่ หลังบ้าน › รายการเตรียม</p>}

            {selPrep && (selPrep.batchSize || selPrep.cost != null) && (
              <p className="wr-yield">
                {Number(form.qty) > 0 ? `${fmtQty(form.qty)} ${form.unit || selPrep.unit}` : `1 ${selPrep.unit}`}
                {selPrep.batchSize ? ` = ผลผลิต ${yieldTimes(selPrep.batchSize, Number(form.qty) > 0 ? Number(form.qty) : 1)}` : ''}
                {selPrep.cost != null ? ` · ต้นทุน ฿${fmtQty((Number(form.qty) > 0 ? Number(form.qty) : 1) * selPrep.cost)}` : ''}
              </p>
            )}
            {selPrep && Array.isArray(selPrep.recipe) && selPrep.recipe.length > 0 && (
              <div className="wr-recipe">
                <div className="wr-recipe-head">📋 สูตร {selPrep.name}{selPrep.batchSize ? ` · 1 สูตร = ${selPrep.batchSize}` : ''}<span>×{fmtQty(Number(form.qty) > 0 ? Number(form.qty) : 1)}</span></div>
                <table>
                  <thead><tr><th>วัตถุดิบ</th><th className="r">ต่อ 1 สูตร</th><th className="r">ต้องใช้</th><th className="r">ต้นทุน</th></tr></thead>
                  <tbody>{selPrep.recipe.map((l, i) => {
                    const n = Number(form.qty) > 0 ? Number(form.qty) : 1;
                    return (
                      <tr key={i}><td>{l.name}<small>{l.code}</small></td><td className="r">{niceQty(l.qty, l.unit)}</td>
                        <td className="r wr-need">{niceQty(l.qty * n, l.unit)}</td><td className="r">{l.cost != null ? `฿${fmtQty(l.cost * n)}` : '-'}</td></tr>
                    );
                  })}</tbody>
                  {selPrep.cost != null && <tfoot><tr><td colSpan={3}>รวมต้นทุนวัตถุดิบ</td><td className="r">฿{fmtQty((Number(form.qty) > 0 ? Number(form.qty) : 1) * selPrep.cost)}</td></tr></tfoot>}
                </table>
                <p className="wr-hint">สูตรจาก Office › QC/RD · ต้องใช้ = ต่อ 1 สูตร × จำนวนที่เตรียม (1 {selPrep.unit} = 1 สูตร)</p>
              </div>
            )}

            {planMode && plans.some(pl => pl.rounds && pl.date === form.date && pl.name === form.itemName) && <p className="wr-hint">รายการนี้มีแผนแยกรอบอยู่ ถ้าแก้ยอดเองตรงนี้ จะเหลือเป็นยอดรวมทั้งวัน ไม่แยกรอบ</p>}

            <label className="wr-lbl">{th ? 'หมายเหตุ / สาเหตุ' : 'Note'}</label>
            <input className="wr-input" placeholder={M.notePh} value={form.note} onChange={e => setForm(f => ({ ...f, note: e.target.value }))} />
            <p className="wr-hint">พนักงาน: <b className="wr-staff">{currentUser?.username || 'ไม่ระบุ'}</b></p>
            {mode === 'prep' && !planMode && (
              <label className="wr-print-toggle">
                <input type="checkbox" checked={printSlip} onChange={e => { setPrintSlip(e.target.checked); setPrepPrintOn(e.target.checked); }} />
                🖨️ พิมพ์ใบเตรียมที่เครื่องแคชเชียร์
              </label>
            )}

            {saveMsg && <div className={`wr-msg${saveMsg.startsWith('✅') ? ' ok' : ''}`}>{saveMsg}</div>}
            <button type="button" className={`wr-btn wr-save${planMode ? ' plan' : ''}`} onClick={handleSave} disabled={saving}>
              <Save size={18} /> {saving ? 'กำลังบันทึก...' : planMode ? 'บันทึกแผน' : `บันทึกการ${M.verb}`}
            </button>
          </div>
        </div>
      )}
    </div>
  );
};

export default WasteRecord;
