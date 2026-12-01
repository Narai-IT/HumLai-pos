// หลังบ้าน > สต๊อก > รายงานการเตรียม
// ยอดที่เตรียมตามรายการ (แยกหน่วย) รายวันในช่วงที่เลือก · ใครเตรียมเท่าไร · รายการบันทึกทั้งหมด
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { PageHead, Notice } from './shared';
import { apiGet, fmt, baht, thaiToday, addDays, thDate } from './util';

const DOW = ['อา.', 'จ.', 'อ.', 'พ.', 'พฤ.', 'ศ.', 'ส.'];
const daysOf = (from, to) => { const out = []; for (let d = from; d <= to && out.length < 62; d = addDays(d, 1)) out.push(d); return out; };

export default function PrepReport() {
  const today = thaiToday();
  const [from, setFrom] = useState(addDays(today, -6));
  const [to, setTo] = useState(today);
  const [branch, setBranch] = useState('');
  const [data, setData] = useState(null);
  const [msg, setMsg] = useState('');

  const load = useCallback(async () => {
    setData(null);
    try { setData(await apiGet('getPrepReport', { from, to, branch })); } catch (e) { setMsg('❌ ' + e.message); }
  }, [from, to, branch]);
  useEffect(() => { const t = setTimeout(load, 0); return () => clearTimeout(t); }, [load]);

  const quick = (f, t) => { setFrom(f); setTo(t); };
  const days = useMemo(() => daysOf(from, to), [from, to]);
  const showDays = days.length <= 14;
  const recs = useMemo(() => (data ? data.records : []), [data]);

  // รวมตามรายการ+หน่วย (หน่วยต่างกันไม่รวมกัน)
  const summary = useMemo(() => {
    const m = new Map();
    for (const r of recs) {
      const k = r.name + '|' + r.unit;
      if (!m.has(k)) m.set(k, { name: r.name, unit: r.unit, category: r.category, total: 0, times: 0, byDay: {}, value: null });
      const s = m.get(k); const d = r.at.slice(0, 10);
      s.total += r.qty; s.times += 1; s.byDay[d] = (s.byDay[d] || 0) + r.qty;
      if (r.value !== null && r.value !== undefined) s.value = (s.value || 0) + r.value;
    }
    // แผนที่ยังไม่มีการเตรียมเลยก็ต้องขึ้น (เตรียม 0 จากแผน)
    for (const pl of (data && data.plans) || []) {
      const k = pl.name + '|' + pl.unit;
      if (!m.has(k)) m.set(k, { name: pl.name, unit: pl.unit, category: '', total: 0, times: 0, byDay: {}, value: null });
      m.get(k).plan = pl.qty;
    }
    return [...m.values()].sort((a, b) => (a.category || '').localeCompare(b.category || '', 'th') || a.name.localeCompare(b.name, 'th'));
  }, [recs, data]);
  const hasPlan = summary.some(s => s.plan);
  const hasValue = summary.some(s => s.value !== null);
  const totalValue = summary.reduce((a, s) => a + (s.value || 0), 0);
  const byStaff = useMemo(() => {
    const m = new Map();
    for (const r of recs) m.set(r.staff || '-', (m.get(r.staff || '-') || 0) + 1);
    return [...m].sort((a, b) => b[1] - a[1]);
  }, [recs]);
  const perDay = useMemo(() => {
    const m = {}; for (const r of recs) { const d = r.at.slice(0, 10); m[d] = (m[d] || 0) + 1; } return m;
  }, [recs]);

  const exportCsv = () => {
    const head = ['วันเวลา', 'สาขา', 'รายการ', 'หมวด', 'จำนวน', 'หน่วย', 'หมายเหตุ', 'พนักงาน'];
    const rows = recs.map(r => [r.at, r.branch, r.name, r.category, r.qty, r.unit, r.note, r.staff]);
    const csv = '﻿' + [head, ...rows].map(row => row.map(v => `"${String(v ?? '').replace(/"/g, '""')}"`).join(',')).join('\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    a.download = `รายงานการเตรียม-${from}-${to}.csv`; a.click();
  };

  return (
    <div className="bo-page">
      <PageHead icon="📊" title="รายงานการเตรียม" sub={`${thDate(from)} – ${thDate(to)} · ${branch || 'ทุกสาขา'}`}>
        <button type="button" className="bo-btn green" onClick={exportCsv} disabled={!recs.length}>⬇️ ดาวน์โหลด Excel (CSV)</button>
      </PageHead>
      <Notice msg={msg} onClose={() => setMsg('')} />
      <div className="bo-card bo-row">
        <span className="bo-tabs">
          <button type="button" className={from === today && to === today ? 'on' : ''} onClick={() => quick(today, today)}>วันนี้</button>
          <button type="button" className={from === addDays(today, -1) && to === addDays(today, -1) ? 'on' : ''} onClick={() => quick(addDays(today, -1), addDays(today, -1))}>เมื่อวาน</button>
          <button type="button" className={from === addDays(today, -6) && to === today ? 'on' : ''} onClick={() => quick(addDays(today, -6), today)}>7 วัน</button>
          <button type="button" className={from === today.slice(0, 8) + '01' && to === today ? 'on' : ''} onClick={() => quick(today.slice(0, 8) + '01', today)}>เดือนนี้</button>
        </span>
        <input type="date" className="bo-input" value={from} max={to} onChange={e => e.target.value && setFrom(e.target.value)} aria-label="ตั้งแต่" />
        <span>ถึง</span>
        <input type="date" className="bo-input" value={to} min={from} max={today} onChange={e => e.target.value && setTo(e.target.value)} aria-label="ถึง" />
        <select className="bo-select" value={branch} onChange={e => setBranch(e.target.value)} aria-label="สาขา">
          <option value="">ทุกสาขา</option>{(data ? data.branches : []).map(b => <option key={b}>{b}</option>)}
        </select>
      </div>

      {data && <div className="bo-stats">
        <div className="bo-stat"><span>บันทึกการเตรียม</span><b>{fmt(recs.length, 0)} ครั้ง</b></div>
        <div className="bo-stat"><span>รายการที่เตรียม</span><b>{fmt(new Set(recs.map(r => r.name)).size, 0)} รายการ</b></div>
        <div className="bo-stat"><span>พนักงานที่บันทึก</span><b>{byStaff.length ? byStaff.map(([s, n]) => `${s} ${n}`).join(' · ') : '-'}</b></div>
      </div>}

      <div className="bo-card" style={{ padding: 6 }}>
        <div className="bo-row" style={{ padding: '6px 8px' }}><b>สรุปยอดเตรียมตามรายการ</b>{!showDays && <span className="bo-mut">ช่วงเกิน 14 วัน แสดงเฉพาะยอดรวม</span>}</div>
        {!data ? <div className="bo-empty">กำลังโหลด…</div> : !summary.length ? <div className="bo-empty">ไม่มีบันทึกการเตรียมในช่วงนี้</div> : (
          <div className="bo-table-wrap"><table className="bo-table">
            <thead><tr><th>รายการ</th><th>หมวด</th><th>หน่วย</th>
              {showDays && days.map(d => <th key={d} className="r">{DOW[new Date(d + 'T00:00:00Z').getUTCDay()]} {Number(d.slice(8))}</th>)}
              <th className="r">รวม</th>{hasPlan && <><th className="r">แผน</th><th className="r">% ตามแผน</th></>}<th className="r">ครั้ง</th><th className="r">เฉลี่ย/วัน</th>{hasValue && <th className="r">มูลค่า</th>}</tr></thead>
            <tbody>{summary.map(s => (
              <tr key={s.name + s.unit}>
                <td><b>{s.name}</b></td><td>{s.category || '-'}</td><td>{s.unit}</td>
                {showDays && days.map(d => <td key={d} className="r" style={{ color: s.byDay[d] ? undefined : '#cbd5e1' }}>{s.byDay[d] ? fmt(s.byDay[d]) : '·'}</td>)}
                <td className="r"><b>{fmt(s.total)}</b></td>
                {hasPlan && <><td className="r">{s.plan ? fmt(s.plan) : '-'}</td>
                  <td className="r" style={{ fontWeight: 800, color: !s.plan ? undefined : s.total >= s.plan ? '#15803d' : '#b45309' }}>{s.plan ? `${Math.round(s.total / s.plan * 100)}%` : '-'}</td></>}
                <td className="r">{s.times}</td><td className="r">{fmt(s.total / days.length)}</td>
                {hasValue && <td className="r">{s.value === null ? '-' : baht(s.value)}</td>}
              </tr>
            ))}</tbody>
            {showDays && <tfoot><tr><td colSpan={3}>บันทึกต่อวัน (ครั้ง)</td>{days.map(d => <td key={d} className="r">{perDay[d] || 0}</td>)}<td className="r">{recs.length}</td>{hasPlan && <><td></td><td></td></>}<td></td><td></td>{hasValue && <td className="r">{baht(totalValue)}</td>}</tr></tfoot>}
          </table></div>
        )}
      </div>

      {data && data.ingredients && data.ingredients.length > 0 && (
        <div className="bo-card" style={{ padding: 6 }}>
          <div className="bo-row" style={{ padding: '6px 8px' }}><b>วัตถุดิบที่ใช้เตรียม (ตามสูตร Office)</b><span className="bo-mut">จำนวนที่เตรียม × สูตร · รวมมูลค่า {baht(data.ingredients.reduce((a, x) => a + x.cost, 0))}</span></div>
          <div className="bo-table-wrap"><table className="bo-table">
            <thead><tr><th>รหัส</th><th>วัตถุดิบ</th><th>ใช้ในรายการ</th><th className="r">รวมที่ใช้</th><th className="r">มูลค่า</th></tr></thead>
            <tbody>{data.ingredients.map(x => (
              <tr key={x.code + x.unit}><td>{x.code}</td><td><b>{x.name}</b></td><td>{x.usedIn.join(' · ')}</td><td className="r"><b>{fmt(x.qty)} {x.unit}</b></td><td className="r">{baht(x.cost)}</td></tr>
            ))}</tbody>
          </table></div>
        </div>
      )}

      <div className="bo-card" style={{ padding: 6 }}>
        <div className="bo-row" style={{ padding: '6px 8px' }}><b>รายการบันทึกทั้งหมด ({recs.length})</b></div>
        {recs.length > 0 && (
          <div className="bo-table-wrap" style={{ maxHeight: 420, overflow: 'auto' }}><table className="bo-table">
            <thead><tr><th>วันเวลา</th><th>สาขา</th><th>รายการ</th><th className="r">จำนวน</th><th>หมายเหตุ</th><th>พนักงาน</th></tr></thead>
            <tbody>{recs.slice().reverse().map(r => (
              <tr key={r.id}><td>{r.at}</td><td>{r.branch || '-'}</td><td>{r.name}</td><td className="r">{fmt(r.qty)} {r.unit}</td><td>{r.note || '-'}</td><td>{r.staff || '-'}</td></tr>
            ))}</tbody>
          </table></div>
        )}
      </div>
    </div>
  );
}
