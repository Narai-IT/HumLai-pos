// หลังบ้าน › นับสต๊อกและขอเบิก — "ยอดเบิกจริงจากใบเบิก" ในหน้าเดียวกับตารางนับสต๊อก
//   เลือกช่วงวันที่เบิก (ตามวันที่ในใบเบิก) → ดึงใบเบิกที่คลังโอนให้สาขาจริง (ฐานเดียวกับหน้าต้นทุนใบเบิกของ Office)
//   → คอลัมน์ "เบิกจริง" ต่อสินค้า (จับคู่ด้วยรหัสสินค้า) · กดตัวเลขดูว่าเบิกวันไหน ใบไหน
import React, { useMemo, useState } from 'react';
import { thaiToday, addDays } from './util';
import { money, qtyFmt, ddmm, ddmmyyyy, loadWithdraw, withdrawByItem, downloadCSV } from './withdraw';

const monthStart = (ymd) => ymd.slice(0, 8) + '01';
const PRESETS = [
  { key: 'today', label: 'วันนี้', range: (t) => [t, t] },
  { key: 'yday', label: 'เมื่อวาน', range: (t) => [addDays(t, -1), addDays(t, -1)] },
  { key: '7d', label: '7 วัน', range: (t) => [addDays(t, -6), t] },
  { key: 'month', label: 'เดือนนี้', range: (t) => [monthStart(t), t] },
  { key: 'prev', label: 'เดือนก่อน', range: (t) => { const end = addDays(monthStart(t), -1); return [monthStart(end), end]; } },
];

// รหัสสินค้าคนละที่เขียนไม่เหมือนกัน: ใบเบิก Office = 01000003 (8 หลัก) · รายการนับ = 1000003 (0 นำหน้าหาย)
// → จับคู่ด้วยรหัสที่ตัด 0 นำหน้า / .0 ท้าย / ช่องว่างออกก่อน
export const codeKey = (c) => String(c ?? '').trim().replace(/\.0+$/, '').replace(/^0+(?=.)/, '').toLowerCase();

// ต่อรหัสสินค้า: { units:[{unit, qty}], times, lastDate, amount, name, rows:[{date, invNo, qty, unit}] (เก่า → ใหม่) }
function groupByCode(lines) {
  const map = new Map();
  for (const it of withdrawByItem(lines)) {
    const k = codeKey(it.code);
    const g = map.get(k) || { code: it.code, name: it.name, units: [], docs: new Set(), lastDate: '', amount: 0, qty: 0, rows: [] };
    g.units.push({ unit: it.unit, qty: it.qty });
    it.docs.forEach(d => g.docs.add(d));
    if (it.lastDate > g.lastDate) g.lastDate = it.lastDate;
    g.amount += it.amount; g.qty += it.qty;
    it.rows.forEach(r => g.rows.push({ ...r, unit: it.unit }));
    map.set(k, g);
  }
  for (const g of map.values()) {
    g.times = g.docs.size;
    g.amount = Math.round(g.amount * 100) / 100;
    g.rows.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : String(a.invNo).localeCompare(String(b.invNo))));
  }
  return map;
}

export function useWithdrawQty(branch, items) {
  const today = thaiToday();
  const [preset, setPreset] = useState('month');
  const [from, setFrom] = useState(monthStart(today));
  const [to, setTo] = useState(today);
  const [data, setData] = useState(null);   // ผล getWithdrawCost ล่าสุดที่ดึง
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState('');
  const [open, setOpen] = useState('');     // รหัสสินค้าที่กางดูรายวัน

  const load = async (f = from, t = to) => {
    if (!f || !t || f > t) { setErr('เลือกช่วงวันที่ให้ถูกต้อง'); return; }
    setLoading(true); setErr('');
    try { setData(await loadWithdraw(branch, f, t)); setOpen(''); }
    catch (e) { setErr(e.message); }
    setLoading(false);
  };
  const pick = (p) => { const [f, t] = p.range(today); setPreset(p.key); setFrom(f); setTo(t); load(f, t); };

  const linked = !!(data && data.linked);
  const lines = useMemo(() => (linked ? data.lines : []), [data, linked]);
  const byCode = useMemo(() => groupByCode(lines), [lines]);
  const listCodes = useMemo(() => new Set(items.map(i => codeKey(i.code))), [items]);
  const inList = useMemo(() => [...byCode.keys()].filter(c => listCodes.has(c)).length, [byCode, listCodes]);
  const notInList = byCode.size - inList;
  const docCount = useMemo(() => new Set(lines.map(l => l.invNo)).size, [lines]);
  const total = useMemo(() => [...byCode.values()].reduce((s, g) => s + g.amount, 0), [byCode]);
  const lastDate = useMemo(() => lines.reduce((m, l) => (l.date > m ? l.date : m), ''), [lines]);

  const exportCsv = () => {
    const rows = withdrawByItem(lines).sort((a, b) => b.amount - a.amount)
      .map(it => [it.code, it.name, it.unit, it.qty, it.times, it.avgPrice, it.amount, it.lastDate, listCodes.has(codeKey(it.code)) ? 'มี' : 'ไม่มี']);
    downloadCSV(['รหัส', 'สินค้า', 'หน่วย', 'จำนวนเบิก', 'จำนวนครั้ง', 'ราคาเฉลี่ย/หน่วย', 'มูลค่า', 'เบิกล่าสุด', 'อยู่ในรายการนับ'], rows,
      `ยอดเบิกจริง_${data.code || ''}_${data.from}_${data.to}`);
  };

  const bar = (
    <div className="bo-card bo-wdbar">
      <div className="bo-row">
        <span className="bo-label">📦 ยอดเบิกจริงจากใบเบิก · วันที่เบิก</span>
        <input type="date" className="bo-input" value={from} max={to} onChange={e => { setPreset(''); setFrom(e.target.value); }} aria-label="ตั้งแต่วันที่เบิก" />
        ถึง
        <input type="date" className="bo-input" value={to} min={from} max={today} onChange={e => { setPreset(''); setTo(e.target.value); }} aria-label="ถึงวันที่เบิก" />
        <div className="bo-tabs">{PRESETS.map(p => <button key={p.key} type="button" className={preset === p.key ? 'on' : ''} onClick={() => pick(p)} disabled={loading}>{p.label}</button>)}</div>
        <button type="button" className="bo-btn blue" onClick={() => load()} disabled={loading}>{loading ? 'กำลังดึง…' : '⬇ ดึงยอดเบิก'}</button>
        <span style={{ flex: 1 }} />
        <button type="button" className="bo-btn green" onClick={exportCsv} disabled={!lines.length}>⬇️ Excel</button>
      </div>
      {err && <div className="bo-wdsum" style={{ color: '#b91c1c' }}>❌ {err}</div>}
      {!err && data && !linked && <div className="bo-wdsum" style={{ color: '#b45309' }}>ℹ️ {data.reason}</div>}
      {!err && linked && (
        <div className="bo-wdsum">
          <span>{ddmmyyyy(data.from)} – {ddmmyyyy(data.to)}</span>
          <span>ใบเบิก <b>{docCount} ใบ</b></span>
          <span>สินค้าที่เบิก <b>{byCode.size} รายการ</b></span>
          <span>มูลค่ารวม <b style={{ color: '#e11d48' }}>฿{money(total)}</b></span>
          <span>เบิกล่าสุด <b>{lastDate ? ddmmyyyy(lastDate) : '-'}</b></span>
          {notInList > 0 && <span style={{ color: '#b45309' }}>⚠️ {notInList} รายการที่เบิกแต่ไม่อยู่ในรายการนับ (ดูใน Excel)</span>}
        </div>
      )}
      {!err && !data && <div className="bo-wdsum bo-mut">เลือกช่วงวันที่แล้วกด "ดึงยอดเบิก" — คอลัมน์ "เบิกจริง" ในตารางจะแสดงจำนวนที่เบิกของแต่ละสินค้า</div>}
    </div>
  );

  const toggle = (code) => { const k = codeKey(code); setOpen(o => (o === k ? '' : k)); };
  const head = (
    <>
      <th className="r bo-wdcol">📦 เบิกจริง{linked && <small>{ddmm(data.from)} – {ddmm(data.to)}</small>}</th>
      <th className="r bo-usecol">🧾 สรุปใช้<small>เบิก − คงเหลือ</small></th>
    </>
  );
  // ยอดเบิกในหน่วยเดียวกับรายการนับ (ใบเบิกคนละหน่วย = ลบกันไม่ได้)
  const wdQtyOf = (item) => {
    const g = byCode.get(codeKey(item.code));
    if (!g) return 0;
    const u = g.units.find(x => x.unit === item.unit) || (g.units.length === 1 && !item.unit ? g.units[0] : null);
    return u ? u.qty : null;
  };
  // ช่อง "สรุปใช้" = ยอดเบิกในช่วงที่ดึง − คงเหลือปัจจุบัน (กรอกวันนี้ · ไม่กรอก = นับครั้งก่อน)
  const useCell = (item, have, haveLabel) => {
    if (!linked || have === null || have === undefined) return <td className="r bo-usecol"><span className="bo-mut">-</span></td>;
    const w = wdQtyOf(item);
    if (w === null) return <td className="r bo-usecol"><span className="bo-mut" title="หน่วยในใบเบิกไม่ตรงกับหน่วยที่นับ">หน่วยไม่ตรง</span></td>;
    const v = Math.round((w - have) * 1000) / 1000;
    return (
      <td className="r bo-usecol">
        <b className={v < 0 ? 'neg' : ''}>{qtyFmt(v)}</b>
        <small>เบิก {qtyFmt(w)} − {qtyFmt(have)} {haveLabel}</small>
      </td>
    );
  };
  const cell = (item) => {
    const g = byCode.get(codeKey(item.code));
    if (!linked) return <td className="r bo-wdcol"><span className="bo-mut">-</span></td>;
    if (!g) return <td className="r bo-wdcol"><span className="bo-mut" style={{ color: '#cbd5e1' }}>ไม่มีเบิก</span></td>;
    return (
      <td className="r bo-wdcol">
        <button type="button" className="bo-wdbtn" onClick={() => toggle(g.code)} aria-expanded={open === codeKey(g.code)} title="ดูว่าเบิกวันไหน ใบไหน">
          {g.units.map((u, n) => <span key={u.unit + n} className="q">{n === 0 && open === codeKey(g.code) ? '▾ ' : ''}<b>{qtyFmt(u.qty)}</b> {u.unit}</span>)}
          <small>{g.times} ครั้ง · ล่าสุด {ddmm(g.lastDate)}</small>
        </button>
      </td>
    );
  };
  // แถวกางรายวัน (ใต้แถวสินค้า) — before = จำนวนคอลัมน์ก่อนคอลัมน์ "เบิกจริง", after = จำนวนคอลัมน์หลัง
  const subRow = (item, before, after) => {
    const g = linked && open === codeKey(item.code) ? byCode.get(codeKey(item.code)) : null;
    if (!g) return null;
    const multiUnit = g.units.length > 1;
    return (
      <tr className="bo-wdsub">
        <td /><td colSpan={before - 1}>↳ เบิกจริงตามใบเบิก ({ddmm(data.from)} – {ddmm(data.to)}) · มูลค่า ฿{money(g.amount)}</td>
        <td colSpan={after + 2}>
          {g.rows.map((r, n) => <span key={n} className="bo-wdchip">{ddmm(r.date)} · #{r.invNo} <b>{qtyFmt(r.qty)}</b>{multiUnit ? ` ${r.unit}` : ''}</span>)}
        </td>
      </tr>
    );
  };

  // ส่งออก Excel ตารางนับสต๊อก: คอลัมน์ "เบิกจริง" + "สรุปใช้" (ยังไม่ดึงยอดเบิก = ว่าง)
  const exportHead = linked ? [`เบิกจริง ${ddmm(data.from)}-${ddmm(data.to)}`, 'หน่วยเบิก', 'สรุปใช้ (เบิก − คงเหลือ)'] : ['เบิกจริง', 'หน่วยเบิก', 'สรุปใช้ (เบิก − คงเหลือ)'];
  const exportCols = (item, have) => {
    if (!linked) return ['', '', ''];
    const g = byCode.get(codeKey(item.code));
    const w = wdQtyOf(item);
    const qty = !g ? 0 : w !== null ? w : g.units.map(u => `${qtyFmt(u.qty)} ${u.unit}`).join(' / ');
    const unit = !g ? '' : w !== null ? item.unit : 'หน่วยไม่ตรง';
    const use = have === null || have === undefined || w === null ? '' : Math.round((w - have) * 1000) / 1000;
    return [qty, unit, use];
  };

  return { bar, head, cell, useCell, exportHead, exportCols, subRow, linked, has: (code) => byCode.has(codeKey(code)), countInList: inList };
}
