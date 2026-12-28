// แพลนข้าวมันไก่จากยอดขาย — เปิดจากหน้าบันทึกการเตรียม (WasteRecord mode="prep")
//   view 'calc' = คำนวณแผนทั้งวัน แล้วลงเป็นแผนเตรียม · view 'last' = คิดรอบสุดท้ายของวันนี้จากของที่เหลือ
// ข้อมูลจาก getChickenPlan (api/_lib/chickenPlan.js) · สูตร: utils/chickenPlan.js (ชุดเดียวกับ Office) · จับคู่กับรายการเตรียม: utils/chickenPrep.js
import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { ChevronLeft, ChevronRight, RefreshCw } from 'lucide-react';
import { API_URL } from '../utils/api';
import { settingsFrom, weekdayOf, addDays, WEEKDAYS } from '../utils/chickenPlan';
import { matchPrepItems, planRows, spreadRounds, lastRound, weighed, menuSales } from '../utils/chickenPrep';
import './ChickenPlan.css';

const TH_DOW = ['อา.', 'จ.', 'อ.', 'พ.', 'พฤ.', 'ศ.', 'ส.'];
const TH_MON = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
const shortDay = (d) => `${Number(d.slice(8))} ${TH_MON[Number(d.slice(5, 7)) - 1]}`;
const thDay = (d) => `${TH_DOW[weekdayOf(d)]} ${shortDay(d)} ${Number(d.slice(0, 4)) + 543}`;
const fmt = (n, d = 1) => (Number(n) || 0).toLocaleString('en-US', { maximumFractionDigits: d });
const dash = (n) => (n > 0 ? fmt(n) : '–');
const PLAN_AHEAD_DAYS = 14;
const GROUPS = [
  ['วัตถุดิบหลัก', 'รวมเผื่อขาดแล้ว ปัดขึ้นทีละครึ่ง โดยหักของที่ปัดเกินจากรอบก่อน'],
  ['น้ำจิ้มและเครื่องเคียง', 'ทำตามจำนวนชุดที่คาดว่าขาย และเมนูที่ใช้น้ำจิ้มแต่ละตัว'],
  ['เครื่องดื่มและอื่น ๆ', 'ยังไม่มีสูตรต่อชุด ใช้อัตราที่สาขาเคยเตรียมจริง']
];
const MODES = [['auto', 'เฉลี่ยย้อนหลัง'], ['baht', 'ตั้งเป้ายอดขาย'], ['sets', 'ใส่จำนวนชุดเอง']];
const get = (qs) => fetch(`${API_URL}?${qs}`).then(r => r.json());

const Stepper = ({ label, qty, unit, note, tone, disabled, onChange }) => (
  <div className="cp-step">
    <button type="button" className="cp-sq" onClick={() => onChange(Math.max(0, qty - 0.5))} disabled={disabled || qty <= 0} aria-label={`ลด ${label}`}>−</button>
    <span className="cp-step-n"><b className={tone}>{fmt(qty)}</b> {unit}<small>{note}</small></span>
    <button type="button" className="cp-sq" onClick={() => onChange(qty + 0.5)} disabled={disabled} aria-label={`เพิ่ม ${label}`}>+</button>
  </div>
);
// ชื่อในแพลน + ชื่อรายการเตรียมจริงที่จะลงแผน
const ItemName = ({ r }) => <>{r.label}{r.item ? (r.item.name !== r.label && <small>ลงเป็น {r.item.name}</small>)
  : <small className="cp-warn">ไม่มีในรายการเตรียม{(r.key === 'rice' || r.key === 'soup') && ' (หน่วยหม้อ)'} เพิ่มที่ หลังบ้าน › รายการเตรียม</small>}</>;

const ChickenPlan = ({ view, branch, day: startDay, prepItems, currentUser, onBack, onSaved }) => {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');

  const load = useCallback(async () => {
    setLoading(true); setError('');
    try {
      const d = await get(`action=getChickenPlan&branch=${encodeURIComponent(branch)}`);
      // พนักงานที่ผูกสาขาเดียวได้ยอดขายของสาขาตัวเองเสมอ — ช่องสาขาในหน้าเตรียมเป็นสาขาอื่น = แผนจะลงผิดสาขา
      const same = d && d.success && [d.branch, d.branchName].some(b => String(b || '').toLowerCase() === branch.toLowerCase());
      if (same) setData(d);
      else if (d && d.success) setError(`ช่องสาขาในหน้าบันทึกการเตรียมเป็น "${branch}" แต่ผู้ใช้นี้อยู่สาขา ${d.branch} กลับไปแก้ช่องสาขาก่อน`);
      else setError(/Unknown action/i.test((d && d.error) || '') ? 'API ยังเป็นรุ่นเก่า รัน update-api.bat ที่เครื่อง SQL ก่อน' : (d && d.error) || 'โหลดข้อมูลไม่สำเร็จ');
    } catch { setError('โหลดข้อมูลไม่สำเร็จ ตรวจสอบการเชื่อมต่อ'); }
    setLoading(false);
  }, [branch]);
  useEffect(() => { const t = setTimeout(load, 0); return () => clearTimeout(t); }, [load]);

  const settings = useMemo(() => settingsFrom(data ? data.office.settings : {}), [data]);
  const matched = useMemo(() => matchPrepItems(prepItems, settings, data ? data.uses : {}), [prepItems, settings, data]);

  const save = async (body, day, message) => {
    setSaving(true); setSaveError('');
    try {
      const json = await fetch(API_URL, { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: JSON.stringify({ action: 'savePrepPlans', branch, date: day, staff: currentUser?.username || 'ไม่ระบุ', ...body }) }).then(r => r.json());
      if (json && json.success) { onSaved(day, message); return; }
      setSaveError(`ลงแผนไม่สำเร็จ${json && json.error ? `: ${json.error}` : ''}`);
    } catch { setSaveError('ลงแผนไม่สำเร็จ ตรวจสอบการเชื่อมต่อ'); }
    setSaving(false);
  };
  const itemBody = (r) => ({ itemName: r.item.name, unit: r.item.unit, category: r.item.category || '', sourceCode: r.item.sourceType === 'qcrd' ? r.item.sourceId : '' });
  const shared = { data, settings, matched, branch, save, saving, saveError, itemBody };

  return (
    <div className="wr-page cp-page">
      <header className="wr-top">
        <button type="button" className="wr-back" onClick={onBack}><ChevronLeft size={20} /> กลับ</button>
        <h1 className="wr-title">{view === 'last' ? 'คิดรอบสุดท้ายจากของที่เหลือ' : 'แพลนเตรียมข้าวมันไก่'} · {branch}</h1>
        <button type="button" className="wr-btn ghost" onClick={load} disabled={loading}><RefreshCw size={15} className={loading ? 'wr-spin' : ''} /> รีเฟรช</button>
      </header>
      {error && <div className="cp-body"><p className="cp-alert" role="alert">{error}</p></div>}
      {!data && loading && <div className="wr-empty"><RefreshCw size={26} className="wr-spin" /><p>กำลังโหลดยอดขาย…</p></div>}
      {data && !error && (view === 'last' ? <LastRound {...shared} /> : <DayPlan {...shared} startDay={startDay} />)}
    </div>
  );
};

const OfficeNote = ({ data }) => (data.office.error
  ? <p className="cp-alert">ใช้สูตรค่าตั้งต้นอยู่ เพราะ{data.office.error} ถ้าเคยแก้สูตรใน Office ตัวเลขจะไม่ตรงกัน</p> : null);

const SaveBar = ({ title, sub, edited, onReset, error, disabled, saving, text, onSave }) => (
  <div className="cp-bar"><div>
    <div className="cp-bar-t"><b>{title}</b><span>{sub}</span>{error && <span className="cp-err" role="alert">{error}</span>}</div>
    {edited && <button type="button" className="cp-btn" onClick={onReset}>กลับไปใช้ค่าที่คำนวณ</button>}
    <button type="button" className="cp-btn main" onClick={onSave} disabled={disabled || saving}>{saving ? 'กำลังบันทึก…' : text}</button>
  </div></div>
);

// ── ยอดขายที่คำนวณได้ แยกเมนู ──
const USES = [['boiled', 'ไก่ต้ม', 'กก.สุก'], ['fried', 'ไก่ทอด', 'กก.สุก'], ['liver', 'ตับ', 'กก.สุก'], ['rice', 'ข้าว', 'กก.สุก'], ['soup', 'ซุป', 'ลิตร']];
const part = (n) => (n > 0 ? (n < 0.05 ? '<0.1' : fmt(n)) : '–');
const NARROW = window.matchMedia('(max-width: 820px)').matches;   // มือถือ: พับไว้ก่อน แตะหัวข้อเพื่อเปิด
const Sales = ({ title, sub, children }) => (
  <details className="wr-card cp-sales" open={!NARROW}><summary><span className="cp-h">{title}</span></summary><p className="cp-sub">{sub}</p>{children}</details>
);
const OtherRows = ({ s, cols }) => [['other', 'เครื่องดื่มและเมนูอื่น', s.other], ['adjust', 'ส่วนลดและปรับยอดบิล', s.adjust]].filter(([, , v]) => Math.abs(v) >= 0.5)
  .map(([k, label, v]) => <tr key={k}><td className="w l">{label}</td><td /><td><span className="lb">บาท</span>{fmt(v, 0)}</td>{Array.from({ length: cols }, (_, i) => <td key={i} />)}</tr>);

// เมนู × จำนวน × กรัมต่อเสิร์ฟ (รวม = ยอดเสิร์ฟที่เอาไปคิดวัตถุดิบ)
const MenuTable = ({ sales, sets, head }) => (
  <table className="cp-t">
    <thead><tr><th scope="col" className="l" style={{ width: '27%' }}>เมนู</th><th scope="col">{head}<br />(จาน)</th><th scope="col">ยอดขาย<br />(บาท)</th>{USES.map(([k, l, u]) => <th key={k} scope="col">{l}<br />({u})</th>)}</tr></thead>
    <tbody>
      {sales.menus.map(m => (
        <tr key={m.key}><td className="w l cp-name">{m.label}</td><td><span className="lb">{head}</span><b>{fmt(m.qty)}</b></td><td><span className="lb">บาท</span>{fmt(m.baht, 0)}</td>
          {USES.map(([k, l, u]) => <td key={k} className={m.uses[k] > 0 ? '' : 'nil'}><span className="lb">{l} ({u})</span>{part(m.uses[k])}</td>)}</tr>
      ))}
      <OtherRows s={sales} cols={USES.length} />
      <tr className="sum"><td className="w l">รวม</td><td><span className="lb">เฉพาะชุด</span>{fmt(sets, 0)} ชุด</td><td><span className="lb">บาท</span>{fmt(sales.total, 0)}</td>
        {USES.map(([k, l, u]) => <td key={k}><span className="lb">{l} ({u})</span>{part(sales.uses[k])}</td>)}</tr>
      <tr className="sum batch"><td className="w l">คิดเป็นสูตร<small>จากยอดขาย ยังไม่รวมเผื่อขาด</small></td><td /><td />
        {USES.map(([k, l]) => { const b = sales.batches[k]; return <td key={k}><span className="lb">{l}</span>{b.n > 0 ? <>{part(b.n)} {b.unit}<small>{b.per}</small></> : '–'}</td>; })}</tr>
    </tbody>
  </table>
);

// ── ยอดขายของวันในหน้าบันทึกการเตรียม (WasteRecord) · data = getChickenPlan&day= ──
export const DaySales = ({ data, settings, isToday, dayText }) => {
  const day = data.sale; const sales = menuSales({ qty: day ? day.menu : {}, baht: [data.baht], settings });
  return (
    <details className="cp-day">
      <summary><span>{isToday ? `ยอดขายวันนี้ ถึง ${data.now.slice(11)} น.` : `ยอดขาย ${dayText}`}</span><b>{fmt(day ? day.sets : 0, 0)}</b> ชุด <b>{fmt(sales.total, 0)}</b> บาท
        <em>{data.openTables > 0 && `รวม ${data.openTables} โต๊ะที่ยังไม่ปิดบิล · `}แตะดูแยกเมนู</em></summary>
      {sales.menus.length ? <MenuTable sales={sales} sets={day.sets} head="ขายแล้ว" /> : <p className="cp-sub">ยังไม่มียอดขายของเมนูข้าวมันไก่</p>}
      <p className="cp-foot">ตัดตามสูตรข้าวมันไก่ของ Office: จำนวนจานคูณกรัมต่อเสิร์ฟ แล้วหารด้วย yield หรือขนาดสูตร{data.office.error ? ` · ตอนนี้ใช้ค่าตั้งต้น เพราะ${data.office.error}` : ''}</p>
    </details>
  );
};
// บนการ์ดที่มีแผนแยกรอบ: แผน / ทำแล้ว / ขายใช้ไป ของแต่ละรอบ · made = ที่เตรียมแล้วนับเข้ารอบตามลำดับ (วันล่วงหน้า = ไม่มี)
export const CardRounds = ({ names, plan, made, usedBy, late, pct }) => (
  <span className="wr-r3"><span />{names.map(n => <span key={n} className="hd">{n}</span>)}
    <span />{plan.map((q, i) => <span key={i} className={`wr-bar${q > 0 ? '' : ' zero'}`}><i style={{ width: `${pct[i]}%` }} /></span>)}
    <span>แผน</span>{plan.map((q, i) => <b key={i}>{dash(q)}</b>)}
    {made && <><span>ทำแล้ว</span>{made.map((q, i) => <b key={i} className={plan[i] <= 0 && !q ? 'nil' : q >= plan[i] ? 'ok' : i <= late ? 'miss' : 'todo'}>{plan[i] > 0 || q ? fmt(q, 2) : '–'}</b>)}</>}
    {made && usedBy && <><span>ขายใช้ไป</span>{usedBy.map((q, i) => <b key={i} className="use">{part(q)}</b>)}</>}</span>
);
// บนการ์ดรายการเตรียม: ขายไปแล้วใช้ไปเท่าไหร่ ควรเหลือเท่าไหร่ (r = แถวจาก stockRows)
export const CardUse = ({ r }) => (
  <span className="cp-use"><span>ขายใช้ไปรวม<b>{fmt(r.used)}</b></span>
    {r.left < -0.05 ? <span className="over">เกินที่เตรียม<b>{fmt(-r.left)}</b></span> : <span>ควรเหลือ<b>{fmt(Math.max(0, r.left))}</b></span>}
    {(r.brought >= 0.05 || r.waste >= 0.05) && <small>{[r.brought >= 0.05 && `รวมยกมา ${fmt(r.brought)}`, r.waste >= 0.05 && `หักทิ้ง/โอน ${fmt(r.waste)}`].filter(Boolean).join(' · ')}</small>}</span>
);

// ── คำนวณแผนทั้งวัน ──
function DayPlan({ data, settings, matched, branch, save, saving, saveError, itemBody, startDay }) {
  const today = data.now.slice(0, 10);
  const [day, setDay] = useState(startDay < today ? today : startDay);
  const [mode, setMode] = useState('auto');
  const [target, setTarget] = useState('');
  const [excluded, setExcluded] = useState(data.office.excluded);
  const [carryIn, setCarryIn] = useState({});   // ค่าที่พิมพ์เอง (ทับของเหลือที่ลงไว้ในหน้าทิ้ง)
  const [edit, setEdit] = useState({});
  const [off, setOff] = useState({});
  const [had, setHad] = useState({ day: '', plans: [] });

  useEffect(() => {
    let live = true;
    get(`action=getPrepPlans&from=${day}&to=${day}&branch=${encodeURIComponent(branch)}`)
      .then(d => { if (live) setHad({ day, plans: (d && d.plans) || [] }); }).catch(() => {});
    return () => { live = false; };
  }, [day, branch]);

  const leftover = data.leftover[addDays(day, -1)] || {};
  const carry = { ...Object.fromEntries(Object.entries(leftover).map(([k, v]) => [k, Math.round(v * 100) / 100])), ...carryIn };
  const { plan, rows } = planRows({ days: data.days, planDate: day, excluded, settings, mode, target, carry, matched });
  const sales = plan && menuSales({ qty: plan.menu, baht: plan.base.list.map(d => data.baht?.[d.date]), scale: plan.sets / plan.avgSets / plan.base.list.length, settings });
  const oldOf = (r) => (r.item && had.day === day ? had.plans.find(p => p.name === r.item.name && p.unit === r.item.unit) : null);
  const list = rows.map(r => { const qty = edit[r.key] ?? r.calc; return { ...r, qty, on: !!r.item && !off[r.key], old: oldOf(r), rounds: spreadRounds(r.rounds, qty - r.calc) }; });
  const picked = list.filter(r => r.on && r.qty > 0);
  const over = picked.filter(r => r.old).length;

  const go = (n) => { setDay(addDays(day, n)); setEdit({}); setOff({}); setCarryIn({}); setTarget(''); };
  const wd = WEEKDAYS[weekdayOf(day)];
  const same = Object.values(data.days).filter(d => d.sets > 0 && d.date < day && weekdayOf(d.date) === weekdayOf(day)).sort((a, b) => a.date.localeCompare(b.date));
  const basis = plan ? plan.base.basis : 'none';
  const chips = basis === 'same' || basis === 'none' || !same.every(d => excluded.includes(d.date)) ? same : [...same, ...plan.base.list];
  const note = !plan ? 'ไม่มีวันให้เฉลี่ย เอาวันที่ตัดออกกลับเข้ามาอย่างน้อย 1 วัน หรือรอให้มียอดขายก่อน'
    : basis !== 'same' ? `ไม่มีวัน${wd}ให้เฉลี่ย ใช้ค่าเฉลี่ย${basis === 'weekend' ? 'เสาร์และอาทิตย์' : basis === 'weekday' ? 'จันทร์ถึงศุกร์' : 'ทุกวัน'}แทน`
      : plan.base.list.length === 1 ? 'มีข้อมูลแค่ 1 วัน ตัวเลขอาจแกว่ง ควรดูร่วมกับหน้างาน' : '';
  const word = day === today ? 'วันนี้' : day === addDays(today, 1) ? 'พรุ่งนี้' : 'ล่วงหน้า';
  const fromLog = Object.keys(leftover).some(k => leftover[k] > 0);

  return (
    <>
      <main className="cp-body">
        <OfficeNote data={data} />
        <section className="wr-card cp-head">
          <div className="cp-line">
            <div className="cp-dayp">
              <button type="button" className="cp-sq" onClick={() => go(-1)} disabled={day <= today} aria-label="วันก่อนหน้า"><ChevronLeft size={20} /></button>
              <div><small>เตรียมสำหรับ{word}</small><b>{thDay(day)}</b></div>
              <button type="button" className="cp-sq" onClick={() => go(1)} disabled={day >= addDays(today, PLAN_AHEAD_DAYS)} aria-label="วันถัดไป"><ChevronRight size={20} /></button>
            </div>
            <div className="cp-big"><small>คาดว่าขาย</small><div><b>{plan ? fmt(plan.sets, 0) : '–'}</b> ชุด <span>ประมาณ {plan ? fmt(plan.revenue, 0) : '–'} บาท</span></div></div>
            <div className="cp-modes">
              {MODES.map(([k, label]) => <button key={k} type="button" className={`cp-btn${mode === k ? ' on' : ''}`} aria-pressed={mode === k} onClick={() => { setMode(k); setTarget(''); setEdit({}); }}>{label}</button>)}
              {mode !== 'auto' && <label className="cp-target"><input type="number" min="0" inputMode="decimal" value={target} onChange={e => { setTarget(e.target.value); setEdit({}); }}
                placeholder={plan ? String(Math.round(mode === 'baht' ? plan.avgRevenue : plan.avgSets)) : ''} aria-label={mode === 'baht' ? 'เป้ายอดขาย บาท' : 'จำนวนชุด'} />{mode === 'baht' ? 'บาท' : 'ชุด'}</label>}
            </div>
          </div>
          {chips.length > 0 && <div className="cp-chips"><span>เฉลี่ยจากวัน{wd}ที่ผ่านมา แตะเพื่อตัดวันพิเศษออก</span>
            {chips.map(d => { const on = !excluded.includes(d.date); return (
              <button key={d.date} type="button" className={`cp-btn chip${on ? '' : ' no'}`} aria-pressed={on} onClick={() => { setExcluded(on ? [...excluded, d.date] : excluded.filter(x => x !== d.date)); setEdit({}); }}>
                {shortDay(d.date)} {fmt(d.sets, 0)} ชุด · {fmt(d.revenue, 0)} บาท{!on && data.office.excluded.includes(d.date) ? ' (Office ตัดออก)' : ''}</button>
            ); })}</div>}
          {note && <p className="cp-note">{note}</p>}
          {fromLog && <p className="cp-note ok">ช่องเหลือยกมาใส่ให้จากของเหลือที่ลงไว้เมื่อ {shortDay(addDays(day, -1))} แก้ได้</p>}
        </section>
        {sales && (
          <Sales title={`ยอดขายที่คำนวณได้ ${fmt(sales.total, 0)} บาท`} sub="จำนวนนี้คูณกรัมต่อเสิร์ฟของแต่ละเมนู ได้เป็นยอดเสิร์ฟที่ใช้คิดวัตถุดิบด้านล่าง">
            <MenuTable sales={sales} sets={plan.sets} head="คาดว่าขาย" />
          </Sales>
        )}
        {GROUPS.map(([title, sub], g) => {
          const rs = list.filter(r => r.group === g);
          return rs.length > 0 && (
            <section key={title} className="wr-card">
              <h2 className="cp-h">{title}</h2><p className="cp-sub">{sub}</p>
              <table className="cp-t">
                <thead><tr><th scope="col" className="l" style={{ width: '23%' }}>รายการ</th><th scope="col" className="l" style={{ width: '24%' }}>ที่มาของตัวเลข</th><th scope="col" style={{ width: '13%' }}>เหลือยกมา</th>
                  <th scope="col">เปิดร้าน<br />ก่อน 11:00</th><th scope="col">บ่าย<br />ก่อน 14:00</th><th scope="col">สุดท้าย<br />ก่อน 17:00</th><th scope="col" style={{ width: '19%' }}>ลงแผนทั้งวัน</th></tr></thead>
                <tbody>{rs.map(r => (
                  <tr key={r.key} className={r.on ? '' : 'off'}>
                    <td className="w l keep"><label className="cp-pick"><input type="checkbox" checked={r.on} disabled={!r.item} onChange={() => setOff({ ...off, [r.key]: !off[r.key] })} />
                      <span><ItemName r={r} />{r.old && <small className="cp-old">มีแผนเดิม {fmt(r.old.qty)} {r.old.unit}</small>}</span></label></td>
                    <td className="w l cp-how">{r.how}</td>
                    <td className="w h">{r.canCarry && <><span className="lb">เหลือยกมา</span><label className="cp-in"><input type="number" min="0" step="0.5" inputMode="decimal" value={carry[r.key] ?? ''} placeholder="0"
                      onChange={e => { setCarryIn({ ...carryIn, [r.key]: e.target.value }); setEdit({ ...edit, [r.key]: undefined }); }} aria-label={`${r.label} เหลือยกมา ${r.carryUnit}`} />{r.carryUnit}</label></>}</td>
                    <td><span className="lb">เปิดร้าน</span><b>{dash(r.rounds[0])}</b></td><td><span className="lb">บ่าย</span><b>{dash(r.rounds[1])}</b></td><td><span className="lb">สุดท้าย</span><b>{dash(r.rounds[2])}</b></td>
                    <td className="w h"><span className="lb">ลงแผนทั้งวัน</span><Stepper label={r.label} qty={r.qty} unit={r.unit} disabled={!r.on} note={r.qty !== r.calc ? `คำนวณได้ ${fmt(r.calc)}` : ''} onChange={v => setEdit({ ...edit, [r.key]: v })} /></td>
                  </tr>
                ))}</tbody>
              </table>
            </section>
          );
        })}
        <p className="cp-foot">กรัมต่อเสิร์ฟ yield และเผื่อขาด {settings.buffer}% ใช้สูตรเดียวกับ Office › QC/RD › แพลนเตรียมข้าวมันไก่ แก้สูตรที่ Office · วันที่ตัดออกในหน้านี้มีผลเฉพาะการคำนวณครั้งนี้</p>
      </main>
      {plan && <SaveBar title={`จะลงแผน ${picked.length} จาก ${list.length} รายการ`} sub={over ? `มีแผนเดิมอยู่ ${over} รายการ จะถูกแทนด้วยตัวเลขใหม่` : 'พนักงานเห็นแผนนี้ในหน้าบันทึกการเตรียมทันที'}
        edited={Object.values(edit).some(v => v !== undefined)} onReset={() => setEdit({})} error={saveError} saving={saving} disabled={!picked.length} text={`ลงแผน${word === 'ล่วงหน้า' ? `วันที่ ${shortDay(day)}` : word}`}
        onSave={() => save({ mode: 'day', items: picked.map(r => ({ ...itemBody(r), qty: r.qty, rounds: r.rounds })) }, day, `ลงแผน ${picked.length} รายการ สำหรับ ${thDay(day)} แล้ว`)} />}
    </>
  );
}

// ── คิดรอบสุดท้ายจากของที่เหลือ ──
function LastRound({ data, settings, matched, branch, save, saving, saveError, itemBody }) {
  const today = data.now.slice(0, 10); const clock = data.now.slice(11, 16);
  const [counted, setCounted] = useState({});
  const [fix, setFix] = useState({});
  const [pace, setPace] = useState(true);
  const [plans, setPlans] = useState([]);
  useEffect(() => {
    let live = true;
    get(`action=getPrepPlans&from=${today}&to=${today}&branch=${encodeURIComponent(branch)}`).then(d => { if (live) setPlans((d && d.plans) || []); }).catch(() => {});
    return () => { live = false; };
  }, [today, branch]);

  const r = lastRound({ days: data.days, planDate: today, excluded: data.office.excluded, settings, matched, today: data.today, waste: data.waste,
    carry: data.leftover[addDays(today, -1)] || {}, counted, pace, now: Number(clock.slice(0, 2)) + Number(clock.slice(3)) / 60 });
  if (!r) return <main className="cp-body"><p className="cp-alert">ยังไม่มียอดขายย้อนหลังให้เฉลี่ย คิดรอบสุดท้ายไม่ได้</p></main>;

  const sold = data.today ? data.today.menu : {};
  const sales = menuSales({ qty: sold, baht: [data.baht?.[today]], settings });
  const list = r.rows.map(x => {
    const p = x.item && plans.find(q => q.name === x.item.name && q.unit === x.item.unit);
    const was = p && p.rounds ? p.rounds[2] : null;
    return { ...x, was, cook: fix[x.key] ?? x.calc, short: x.left < -0.05 && !x.isCounted };
  });
  const usable = list.filter(x => x.item);
  const doing = usable.filter(x => x.cook > 0).length; const short = list.filter(x => x.short).length;
  const known = usable.filter(x => x.was !== null); const more = known.filter(x => x.cook > x.was).length; const less = known.filter(x => x.cook < x.was).length;
  const pct = r.ratio === null ? 0 : Math.round((r.ratio - 1) * 100);

  return (
    <>
      <main className="cp-body">
        <OfficeNote data={data} />
        <section className="wr-card cp-line">
          <div className="cp-big"><small>วันนี้ ขายไปแล้วถึง {clock} น.</small><div><b>{fmt(r.sold, 0)}</b> ชุด <span>{fmt(data.today ? data.today.revenue : 0, 0)} บาท</span></div>
            <small>ปกติถึงเวลานี้ {fmt(r.expected, 0)} ชุด {r.ratio === null ? 'ยังเร็วไปที่จะเทียบ' : pct ? `ขาย${pct > 0 ? 'ดี' : 'ต่ำ'}กว่าปกติ ${Math.abs(pct)}%` : 'ขายตามปกติ'}{data.openTables ? ` · รวม ${data.openTables} โต๊ะที่ยังไม่ปิดบิล` : ''}</small></div>
          <div className="cp-big v"><small>คาดว่าขายต่อจนปิดร้าน</small><div><b>{fmt(r.restSets, 0)}</b> ชุด <span>ประมาณ {fmt(r.restRevenue, 0)} บาท</span></div>
            <small>{r.plan.base.basis === 'same' ? `เฉลี่ยจากวัน${WEEKDAYS[weekdayOf(today)]}ที่ผ่านมา` : 'เฉลี่ยจากวันที่มีข้อมูล'}</small></div>
          <div className="cp-modes">
            {[[true, 'ปรับตามยอดขายวันนี้'], [false, 'ใช้ค่าเฉลี่ยเดิม']].map(([v, label]) => <button key={label} type="button" className={`cp-btn${pace === v ? ' on' : ''}`} aria-pressed={pace === v} onClick={() => { setPace(v); setFix({}); }}>{label}</button>)}
          </div>
        </section>
        <Sales title={`ยอดขายวันนี้ ${fmt(sales.total, 0)} บาท`} sub="ขายแล้ว ใช้คิดของที่ใช้ไปตามสูตร · คาดว่าขายต่อ ใช้คิดของที่ต้องใช้ถึงปิดร้าน">
          <table className="cp-t">
            <thead><tr><th scope="col" className="l" style={{ width: '34%' }}>เมนู</th><th scope="col">ขายแล้ว<br />(จาน)</th><th scope="col">ยอดขาย<br />(บาท)</th><th scope="col">คาดว่าขายต่อ<br />(จาน)</th></tr></thead>
            <tbody>
              {settings.menus.filter(m => sold[m.key] > 0 || r.rest[m.key] >= 0.05).map(m => { const s = sales.menus.find(x => x.key === m.key); return (
                <tr key={m.key}><td className="w l cp-name">{m.label}</td><td><span className="lb">ขายแล้ว</span><b>{dash(sold[m.key])}</b></td><td><span className="lb">บาท</span>{s ? fmt(s.baht, 0) : '–'}</td><td><span className="lb">คาดว่าขายต่อ</span>{part(r.rest[m.key])}</td></tr>
              ); })}
              <OtherRows s={sales} cols={1} />
              <tr className="sum"><td className="w l">รวม</td><td><span className="lb">เฉพาะชุด</span>{fmt(r.sold, 0)} ชุด</td><td><span className="lb">บาท</span>{fmt(sales.total, 0)}</td><td><span className="lb">คาดว่าขายต่อ</span>{fmt(r.restSets, 0)} ชุด</td></tr>
            </tbody>
          </table>
        </Sales>
        {GROUPS.slice(0, 2).map(([title], g) => (
          <section key={title} className="wr-card">
            <h2 className="cp-h">{title}</h2>
            <table className="cp-t">
              <thead><tr><th scope="col" className="l" style={{ width: '20%' }}>รายการ</th><th scope="col">เตรียมแล้ว</th><th scope="col">ใช้ไป<br />ตามสูตร</th><th scope="col" style={{ width: '16%' }}>ควรเหลือ</th>
                <th scope="col" style={{ width: '15%' }}>นับจริง<br />(ถ้ามี)</th><th scope="col">ต้องใช้<br />ถึงปิดร้าน</th><th scope="col" style={{ width: '19%' }}>ทำเพิ่มรอบนี้</th></tr></thead>
              <tbody>{list.filter(x => x.group === g).map(x => {
                const left = Math.max(0, x.left); const diff = x.stock - left;
                const cookNote = x.cook !== x.calc ? `คำนวณได้ ${fmt(x.calc)}` : !x.cook ? 'ของพอแล้ว' : x.was === null ? '' : x.cook !== x.was ? `แผนเดิม ${dash(x.was)}` : 'ตรงแผนเดิม';
                return (
                  <tr key={x.key}>
                    <td className="w l cp-name"><ItemName r={x} /></td>
                    <td><span className="lb">เตรียมแล้ว</span>{fmt(x.have)}{x.brought > 0 && <small>ยกมา {fmt(x.brought)}</small>}</td>
                    <td><span className="lb">ใช้ไปตามสูตร</span>{fmt(x.used)}{x.waste >= 0.05 && <small>ทิ้ง/โอน {fmt(x.waste)}</small>}</td>
                    <td><span className="lb">ควรเหลือ</span><b className="cp-left">{fmt(left)}</b>{x.left < -0.05 ? <small className="cp-warn">ใช้เกินที่บันทึกเตรียม ควรนับจริง</small> : <small>{weighed(x.key, left * x.per, settings)}</small>}</td>
                    <td className="w h"><span className="lb">นับจริง (ถ้ามี)</span><label className="cp-in"><input type="number" min="0" step="0.1" inputMode="decimal" value={counted[x.key] ?? ''} placeholder={fmt(left)}
                      onChange={e => { setCounted({ ...counted, [x.key]: e.target.value }); setFix({ ...fix, [x.key]: undefined }); }} aria-label={`${x.label} นับจริงเหลือ ${x.unit}`} />{x.unit}
                      {x.isCounted && Math.abs(diff) >= 0.05 && <small className="cp-diff">{diff > 0 ? 'มากกว่า' : 'น้อยกว่า'}สูตร {fmt(Math.abs(diff))}</small>}</label></td>
                    <td className="w h"><span className="lb">ต้องใช้ถึงปิดร้าน</span><span>{fmt(x.want)}</span></td>
                    <td className="w h"><span className="lb">ทำเพิ่มรอบนี้</span><Stepper label={x.label} qty={x.cook} unit={x.unit} tone={x.cook > 0 ? '' : 'ok'} disabled={!x.item} note={cookNote} onChange={v => setFix({ ...fix, [x.key]: v })} /></td>
                  </tr>
                );
              })}</tbody>
            </table>
          </section>
        ))}
        <p className="cp-foot">ควรเหลือ = ยกมา + เตรียมแล้ววันนี้ − ใช้ไปตามสูตร − ทิ้ง/โอน · ถ้านับจริงได้ไม่ตรง ใส่ตัวเลขที่นับ ระบบใช้ตัวนั้นแทน · ทำเพิ่ม = ต้องใช้ถึงปิดร้าน (รวมเผื่อขาด {settings.buffer}%) − ของที่เหลือ ปัดขึ้นทีละครึ่ง</p>
      </main>
      <SaveBar title={`รอบสุดท้ายทำ ${doing} รายการ อีก ${usable.length - doing} รายการของพอแล้ว`}
        sub={short ? `มี ${short} รายการที่ใช้เกินที่บันทึกเตรียม นับของจริงก่อนลงแผนจะแม่นกว่า` : more || less ? `เทียบแผนเดิม: เพิ่ม ${more} รายการ ลด ${less} รายการ` : known.length ? 'ตรงกับแผนเดิมทุกรายการ' : 'วันนี้ยังไม่มีแผนแยกรอบ'}
        edited={Object.values(fix).some(v => v !== undefined)} onReset={() => setFix({})} error={saveError} saving={saving} disabled={!usable.length} text="ใช้เป็นแผนรอบสุดท้าย"
        onSave={() => save({ mode: 'last', items: usable.map(x => ({ ...itemBody(x), cook: x.cook })) }, today, `ปรับแผนรอบสุดท้ายแล้ว ทำ ${doing} รายการ`)} />
    </>
  );
}

export default ChickenPlan;
