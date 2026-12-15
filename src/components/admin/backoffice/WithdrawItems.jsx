// หลังบ้าน › นับสต๊อกและขอเบิก › แท็บ "รายการเบิกแยกไอเทม"
// ใบเบิกที่คลังโอนให้สาขาจริง (ฐานเดียวกับหน้าต้นทุนใบเบิกของ Office) ในช่วงวันที่เบิกที่เลือก — รวมต่อสินค้า กดดูรายวันได้
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Notice } from './shared';
import { thaiToday, addDays } from './util';
import { CAT_COLORS, money, qtyFmt, ddmm, ddmmyyyy, loadWithdraw, withdrawByItem, downloadCSV } from './withdraw';
import '../costDash.css';

const monthStart = (ymd) => ymd.slice(0, 8) + '01';
const PRESETS = [
  { key: 'today', label: 'วันนี้', range: (t) => [t, t] },
  { key: 'yday', label: 'เมื่อวาน', range: (t) => [addDays(t, -1), addDays(t, -1)] },
  { key: '7d', label: '7 วัน', range: (t) => [addDays(t, -6), t] },
  { key: 'month', label: 'เดือนนี้', range: (t) => [monthStart(t), t] },
  { key: 'prev', label: 'เดือนก่อน', range: (t) => { const end = addDays(monthStart(t), -1); return [monthStart(end), end]; } },
];
const SORTS = {
  amount: (a, b) => b.amount - a.amount,
  qty: (a, b) => b.qty - a.qty,
  times: (a, b) => b.times - a.times,
  name: (a, b) => a.name.localeCompare(b.name, 'th'),
  code: (a, b) => a.code.localeCompare(b.code, 'en', { numeric: true }),
  last: (a, b) => (a.lastDate < b.lastDate ? 1 : a.lastDate > b.lastDate ? -1 : 0),
};

export default function WithdrawItems({ branch }) {
  const today = thaiToday();
  const [preset, setPreset] = useState('month');
  const [from, setFrom] = useState(monthStart(today));
  const [to, setTo] = useState(today);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [msg, setMsg] = useState('');
  const [search, setSearch] = useState('');
  const [cat, setCat] = useState('');
  const [sort, setSort] = useState('amount');
  const [open, setOpen] = useState('');

  const load = useCallback(async (f = from, t = to) => {
    if (!f || !t || f > t) { setMsg('❌ เลือกช่วงวันที่ให้ถูกต้อง'); return; }
    setLoading(true); setMsg('');
    try { setData(await loadWithdraw(branch, f, t)); setOpen(''); }
    catch (e) { setData(null); setMsg('❌ ' + e.message); }
    setLoading(false);
  }, [branch, from, to]);
  // โหลดครั้งแรก + เปลี่ยนสาขา (เปลี่ยนวันที่แล้วกด "ดึงข้อมูล" เอง)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { const t = setTimeout(() => load(), 0); return () => clearTimeout(t); }, [branch]);

  const pick = (p) => { const [f, t] = p.range(today); setPreset(p.key); setFrom(f); setTo(t); load(f, t); };

  const linked = !!(data && data.linked);
  const cats = (data && data.cats) || [];
  const catLabel = Object.fromEntries(cats.map(c => [c.key, c.label]));
  const items = useMemo(() => (linked ? withdrawByItem(data.lines) : []), [data, linked]);
  const catCount = useMemo(() => { const m = {}; items.forEach(i => { m[i.cat] = (m[i.cat] || 0) + 1; }); return m; }, [items]);
  const shown = useMemo(() => items
    .filter(i => (!cat || i.cat === cat) && (!search || (i.code + ' ' + i.name).toLowerCase().includes(search.toLowerCase())))
    .sort(SORTS[sort] || SORTS.amount), [items, cat, search, sort]);
  const total = items.reduce((a, i) => a + i.amount, 0);
  const shownTotal = shown.reduce((a, i) => a + i.amount, 0);
  const docCount = linked ? new Set(data.lines.map(l => l.invNo)).size : 0;
  const lastDate = linked ? data.lines.reduce((m, l) => (l.date > m ? l.date : m), '') : '';

  const exportCsv = () => {
    const rows = [];
    shown.forEach(i => i.rows.forEach(r => rows.push([r.date, r.invNo, i.code, i.name, catLabel[i.cat] || i.cat, i.unit, r.qty, r.price, r.amount])));
    downloadCSV(['วันที่เบิก', 'เลขที่ใบเบิก', 'รหัส', 'สินค้า', 'หมวด', 'หน่วย', 'จำนวน', 'ราคา/หน่วย', 'มูลค่า'], rows, `รายการเบิกแยกไอเทม_${data.code || ''}_${data.from}_${data.to}`);
  };
  const th = (key, label, cls = '') => (
    <th className={cls} style={{ cursor: 'pointer' }} onClick={() => setSort(key)} aria-sort={sort === key ? 'descending' : 'none'}>{label}{sort === key ? ' ▾' : ''}</th>
  );

  return (
    <>
      <Notice msg={msg} onClose={() => setMsg('')} />
      <div className="bo-card">
        <div className="bo-row">
          <span className="bo-label">📅 วันที่เบิก</span>
          <input type="date" className="bo-input" value={from} max={to} onChange={e => { setPreset(''); setFrom(e.target.value); }} aria-label="ตั้งแต่วันที่เบิก" />
          ถึง
          <input type="date" className="bo-input" value={to} min={from} max={today} onChange={e => { setPreset(''); setTo(e.target.value); }} aria-label="ถึงวันที่เบิก" />
          <div className="bo-tabs">{PRESETS.map(p => <button key={p.key} type="button" className={preset === p.key ? 'on' : ''} onClick={() => pick(p)}>{p.label}</button>)}</div>
          <button type="button" className="bo-btn blue" onClick={() => load()} disabled={loading}>{loading ? 'กำลังดึง…' : '⬇ ดึงข้อมูล'}</button>
          <span style={{ flex: 1 }} />
          <input className="bo-input" placeholder="🔍 ค้นหารหัส / ชื่อสินค้า" value={search} onChange={e => setSearch(e.target.value)} style={{ width: 230 }} aria-label="ค้นหาสินค้า" />
          <button type="button" className="bo-btn green" onClick={exportCsv} disabled={!shown.length}>⬇️ Excel</button>
        </div>
        {linked && (
          <div className="bo-tabs" style={{ marginTop: 10 }}>
            <button type="button" className={!cat ? 'on' : ''} onClick={() => setCat('')}>ทั้งหมด {items.length}</button>
            {cats.filter(c => catCount[c.key]).map(c => <button key={c.key} type="button" className={cat === c.key ? 'on' : ''} onClick={() => setCat(c.key)}>{c.label} {catCount[c.key]}</button>)}
          </div>
        )}
      </div>

      {data && !data.linked && <div className="bo-notice bad">ℹ️ {data.reason}</div>}

      {linked && <>
        <div className="bo-stats">
          <div className="bo-stat"><span>ใบเบิกในช่วงนี้</span><b>{docCount} ใบ</b></div>
          <div className="bo-stat"><span>รายการสินค้า</span><b>{items.length} รายการ</b></div>
          <div className="bo-stat"><span>มูลค่ารวม</span><b className="cd-red">฿{money(total)}</b></div>
          <div className="bo-stat"><span>เบิกล่าสุด</span><b>{lastDate ? ddmmyyyy(lastDate) : '-'}</b></div>
        </div>
        <div className="bo-card" style={{ padding: 6 }}>
          {!shown.length ? <div className="bo-empty">{items.length ? 'ไม่พบสินค้าที่ค้นหา' : 'ไม่มีใบเบิกในช่วงวันที่นี้'}</div> : (
            <div className="bo-table-wrap">
              <table className="bo-table cd-table">
                <thead><tr>
                  {th('code', 'รหัส')}{th('name', 'ชื่อสินค้า')}<th>หมวด</th><th className="c">หน่วย</th>
                  {th('times', 'เบิก', 'c')}{th('qty', 'จำนวนรวม', 'r')}<th className="r">ราคาเฉลี่ย/หน่วย</th>{th('amount', 'มูลค่ารวม', 'r')}
                  <th className="r">% ของทั้งหมด</th>{th('last', 'เบิกล่าสุด')}<th />
                </tr></thead>
                <tbody>
                  {shown.map(i => (
                    <React.Fragment key={i.key}>
                      <tr className={open === i.key ? 'sel' : ''}>
                        <td>{i.code}</td><td><b>{i.name}</b></td>
                        <td><span className="cd-dot" style={{ background: CAT_COLORS[i.cat] }} />{catLabel[i.cat] || i.cat}</td>
                        <td className="c">{i.unit}</td><td className="c">{i.times} ครั้ง</td>
                        <td className="r"><b>{qtyFmt(i.qty)}</b></td><td className="r">{money(i.avgPrice)}</td>
                        <td className="r"><b>{money(i.amount)}</b></td><td className="r">{total ? (i.amount / total * 100).toFixed(1) : 0}%</td>
                        <td>{ddmm(i.lastDate)}</td>
                        <td className="r"><button type="button" className="bo-btn ghost sm" onClick={() => setOpen(open === i.key ? '' : i.key)} aria-expanded={open === i.key}>{open === i.key ? '▾' : '▸'} รายวัน</button></td>
                      </tr>
                      {open === i.key && i.rows.map((r, n) => (
                        <tr key={n} className="sub">
                          <td /><td colSpan={4}>↳ {ddmmyyyy(r.date)} · ใบเบิก #{r.invNo}</td>
                          <td className="r">{qtyFmt(r.qty)}</td><td className="r">{money(r.price)}</td><td className="r">{money(r.amount)}</td><td colSpan={3} />
                        </tr>
                      ))}
                    </React.Fragment>
                  ))}
                </tbody>
                <tfoot><tr>
                  <td colSpan={7}>รวม {shown.length} รายการ{shown.length !== items.length ? ` (จากทั้งหมด ${items.length})` : ''}</td>
                  <td className="r cd-red">{money(shownTotal)}</td><td className="r">{total ? (shownTotal / total * 100).toFixed(1) : 0}%</td><td colSpan={2} />
                </tr></tfoot>
              </table>
            </div>
          )}
        </div>
        <div className="bo-note">ข้อมูลจากใบเบิกที่คลังโอนให้สาขาจริง (ตามวันที่ในใบเบิก · ฐานเดียวกับหน้าต้นทุนใบเบิกของ Office) · กดหัวคอลัมน์เพื่อเรียง · กด "รายวัน" ดูว่าเบิกวันไหน ใบไหน เท่าไร</div>
      </>}
    </>
  );
}
