// หลังบ้าน › แดชบอร์ด — ยอดขาย + ต้นทุนใบเบิกของสาขาตัวเอง (ชุดเดียวกับหน้า "ต้นทุนใบเบิกสาขา" ของ NARAI OFFICE)
//   ยอดขาย: getReportData (กติกาเดียวกับหน้าสรุปยอดขาย) · ต้นทุนใบเบิก: getWithdrawCost (ใบเบิกที่คลังโอนให้สาขาจริง + ราคา)
//   ตารางรายวัน → กด "สรุปวันนี้" เปิดรายงานสรุปรายวัน (DailyCostReport)
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { API_URL } from '../../utils/api';
import { getReceiptHeader } from '../../utils/printServer';
import { salesByDay, beforeVat } from '../../utils/salesCalc';
import { PageHead } from './backoffice/shared';
import { useBranch, thaiToday, addDays } from './backoffice/util';
import { money, qtyFmt, ddmm, ddmmyyyy, loadWithdraw, withdrawByDay, withdrawByItem, downloadCSV } from './backoffice/withdraw';
import DailyCostReport from './DailyCostReport';
import './costDash.css';

const DOW = ['อา.', 'จ.', 'อ.', 'พ.', 'พฤ.', 'ศ.', 'ส.'];
const dowOf = (ymd) => DOW[new Date(ymd + 'T00:00:00Z').getUTCDay()];
const monthStart = (ymd) => ymd.slice(0, 8) + '01';
const PRESETS = [
  { key: 'today', label: 'วันนี้', range: (t) => [t, t] },
  { key: '7d', label: '7 วัน', range: (t) => [addDays(t, -6), t] },
  { key: 'month', label: 'เดือนนี้', range: (t) => [monthStart(t), t] },
  { key: 'prev', label: 'เดือนก่อน', range: (t) => { const end = addDays(monthStart(t), -1); return [monthStart(end), end]; } },
];
const TOP_N = 15;
const daysOf = (from, to) => {
  const out = [];
  for (let d = from; d <= to && out.length < 120; d = addDays(d, 1)) out.push(d);
  return out;
};

export default function Dashboard({ branchId = '', branches = [], canPickBranch = false }) {
  const { branch, branchName, picker } = useBranch(branchId, branches, canPickBranch);
  const today = thaiToday();
  const [preset, setPreset] = useState('month');
  const [from, setFrom] = useState(monthStart(today));
  const [to, setTo] = useState(today);
  const [sales, setSales] = useState(null);
  const [wd, setWd] = useState(null);         // ผล getWithdrawCost
  const [wdErr, setWdErr] = useState('');
  const [salesErr, setSalesErr] = useState('');
  const [loading, setLoading] = useState(false);
  const [openDay, setOpenDay] = useState('');
  const [allItems, setAllItems] = useState(false);
  const vatRate = (getReceiptHeader() || {}).vatRate;

  const load = useCallback(async () => {
    if (!from || !to || from > to) return;
    setLoading(true); setSalesErr(''); setWdErr('');
    const [s, w] = await Promise.allSettled([
      fetch(`${API_URL}?action=getReportData&from=${from}&to=${to}`).then(r => r.json()),
      loadWithdraw(branch, from, to),
    ]);
    if (s.status === 'fulfilled' && s.value && s.value.success !== false) setSales(s.value);
    else { setSales(null); setSalesErr((s.value && s.value.error) || (s.reason && s.reason.message) || 'โหลดยอดขายไม่สำเร็จ'); }
    if (w.status === 'fulfilled') setWd(w.value);
    else { setWd(null); setWdErr(w.reason.message); }
    setLoading(false);
  }, [branch, from, to]);
  useEffect(() => { const t = setTimeout(load, 0); return () => clearTimeout(t); }, [load]);

  const pick = (p) => { const [f, t] = p.range(today); setPreset(p.key); setFrom(f); setTo(t); };

  const salesDays = useMemo(() => salesByDay(sales, branch), [sales, branch]);
  const linked = !!(wd && wd.linked);
  const lines = useMemo(() => (linked ? wd.lines : []), [wd, linked]);
  const wdDays = useMemo(() => withdrawByDay(lines), [lines]);
  const items = useMemo(() => withdrawByItem(lines).sort((a, b) => b.amount - a.amount), [lines]);
  const days = useMemo(() => daysOf(from, to), [from, to]);

  const salesNet = (d) => beforeVat((salesDays[d] && salesDays[d].total) || 0, vatRate);
  const totalSales = days.reduce((s, d) => s + ((salesDays[d] && salesDays[d].total) || 0), 0);
  const totalBills = days.reduce((s, d) => s + ((salesDays[d] && salesDays[d].bills) || 0), 0);
  const totalNet = beforeVat(totalSales, vatRate);
  const totalWd = items.reduce((s, i) => s + i.amount, 0);
  const topAmount = items.length ? items[0].amount : 0;
  const shownItems = allItems ? items : items.slice(0, TOP_N);
  const docCount = new Set(lines.map(l => l.invNo)).size;
  const wdDayCount = Object.keys(wdDays).length;
  const lastDay = Object.keys(wdDays).sort().pop() || '';
  const pct = (a, b) => (b > 0 ? (a / b) * 100 : 0);
  const pctCls = (p) => (p > 70 ? 'cd-hi' : p > 0 && p < 50 ? 'cd-ok' : '');

  const exportDaily = () => {
    const rows = days.map(d => {
      const w = wdDays[d]; const n = salesNet(d);
      return [d, w ? w.docs.length : 0, w ? w.itemCount : 0, w ? w.total : 0, n, w && n ? (w.total / n * 100).toFixed(2) : ''];
    });
    downloadCSV(['วันที่', 'ใบเบิก', 'จำนวนไอเทม', 'รวมเบิก', 'ยอดขายก่อน VAT', '% ต้นทุนเบิก'], rows, `ต้นทุนใบเบิกรายวัน_${wd && wd.code ? wd.code : branch}_${from}_${to}`);
  };

  return (
    <div className="bo-page">
      <PageHead icon="📊" title="ภาพรวมแดชบอร์ด" sub={`สาขา: ${branchName || '-'}${linked ? ` · ต้นทุนใบเบิกดึงจากระบบเบิกของ (Office) ในนาม ${wd.code}` : ''}`}>
        {picker}
        <div className="bo-tabs">{PRESETS.map(p => <button key={p.key} type="button" className={preset === p.key ? 'on' : ''} onClick={() => pick(p)}>{p.label}</button>)}</div>
        <div className="cd-range">
          <input type="date" className="bo-input" value={from} max={to} onChange={e => { setPreset(''); setFrom(e.target.value); }} aria-label="ตั้งแต่วันที่" />
          –
          <input type="date" className="bo-input" value={to} min={from} max={today} onChange={e => { setPreset(''); setTo(e.target.value); }} aria-label="ถึงวันที่" />
        </div>
        <button type="button" className="bo-btn ghost" onClick={load} disabled={loading}>🔄 {loading ? 'กำลังโหลด…' : 'อัปเดต'}</button>
      </PageHead>

      {linked && <div className="bo-notice good">🔗 เชื่อมระบบเบิกของแล้ว · สาขานี้ = {wd.code} · แสดงเฉพาะใบเบิกของสาขานี้ (ตัวเลขชุดเดียวกับหน้า "ต้นทุนใบเบิกสาขา" ของ NARAI OFFICE)</div>}
      {wd && !wd.linked && <div className="bo-notice bad">ℹ️ ยังไม่แสดงต้นทุนใบเบิก — {wd.reason}</div>}
      {wdErr && <div className="bo-notice bad">❌ ต้นทุนใบเบิก: {wdErr}</div>}
      {salesErr && <div className="bo-notice bad">❌ ยอดขาย: {salesErr}</div>}

      <div className="bo-stats">
        <div className="bo-stat cd-stat"><span>💰 ยอดขายก่อน VAT</span><b>฿{money(totalNet)}</b><span className="bo-mut">{ddmmyyyy(from)} – {ddmmyyyy(to)} · {totalBills.toLocaleString()} บิล</span></div>
        <div className="bo-stat cd-stat"><span>📦 ต้นทุนจากใบเบิก</span><b className="cd-red">{linked ? `฿${money(totalWd)}` : '-'}</b><span className="bo-mut">{linked ? `${docCount} ใบเบิก · ${wdDayCount} วันที่มีเบิก` : 'ยังไม่เชื่อม'}</span></div>
        <div className="bo-stat cd-stat"><span>📉 % ต้นทุนเบิกต่อยอดขาย</span><b className="cd-amber">{linked && totalNet ? `${pct(totalWd, totalNet).toFixed(2)}%` : '-'}</b><span className="bo-mut">{linked ? `เฉลี่ยต่อวัน ฿${money(totalWd / Math.max(1, days.length))}` : ''}</span></div>
        <div className="bo-stat cd-stat"><span>🧾 เบิกล่าสุด</span><b>{lastDay ? ddmmyyyy(lastDay) : '-'}</b><span className="bo-mut">{lastDay ? `${wdDays[lastDay].docs.map(n => '#' + n).join(', ')} · ฿${money(wdDays[lastDay].total)}` : ''}</span></div>
      </div>

      <div className="cd-grid">
        <div className="bo-card">
          <div className="cd-h3">ต้นทุนใบเบิกแยกไอเทม <small>{linked && items.length ? `${items.length} รายการ · ` : ''}% เทียบยอดขายก่อน VAT</small></div>
          {!linked || !items.length ? <div className="bo-empty">{loading ? 'กำลังโหลด…' : 'ยังไม่มีข้อมูลใบเบิก'}</div> : <>
            {shownItems.map((it, i) => (
              <div className="cd-cat" key={it.key}>
                <span className="cd-item"><span className="cd-rank">{i + 1}</span>{it.name}<small>{qtyFmt(it.qty)} {it.unit}</small></span>
                <b>฿{money(it.amount)}</b><span className="pct">{pct(it.amount, totalNet).toFixed(2)}%</span>
                <div className="cd-bar"><i style={{ width: `${topAmount ? (it.amount / topAmount) * 100 : 0}%` }} /></div>
              </div>
            ))}
            {items.length > TOP_N && (
              <button type="button" className="bo-btn ghost sm" style={{ marginTop: 8, width: '100%' }} onClick={() => setAllItems(v => !v)}>
                {allItems ? `แสดงแค่ ${TOP_N} อันดับแรก ▲` : `ดูทั้งหมด ${items.length} รายการ ▼`}
              </button>
            )}
            <div className="cd-cat total"><b>รวมต้นทุนจากใบเบิก</b><b className="cd-red">฿{money(totalWd)}</b><b style={{ textAlign: 'right' }}>{pct(totalWd, totalNet).toFixed(2)}%</b></div>
            <div className="bo-note">เรียงตามมูลค่าที่เบิก · ดูรายวันของแต่ละไอเทมได้ที่ นับสต๊อกและขอเบิก › รายการเบิกแยกไอเทม</div>
          </>}
        </div>

        <div className="bo-card" style={{ padding: 8 }}>
          <div className="cd-h3" style={{ padding: '6px 8px 0' }}>
            ใบเบิกรายวัน
            <span style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
              <small>กด "สรุปวันนี้" เพื่อดูรายงานสรุปรายวัน</small>
              <button type="button" className="bo-btn green sm" onClick={exportDaily} disabled={!days.length}>⬇️ Excel</button>
            </span>
          </div>
          <div className="bo-table-wrap">
            <table className="bo-table cd-table">
              <thead><tr><th>วันที่</th><th className="c">ใบ</th><th className="c">ไอเทม</th><th className="r">รวมเบิก</th><th className="r">ยอดขาย</th><th className="r">%</th><th /></tr></thead>
              <tbody>
                {days.map(d => {
                  const w = wdDays[d]; const n = salesNet(d); const p = w ? pct(w.total, n) : 0;
                  return (
                    <tr key={d} className={w ? (openDay === d ? 'sel' : '') : 'dim'}>
                      <td><b>{ddmm(d)}</b><span className="cd-dow">{dowOf(d)}</span></td>
                      <td className="c">{w ? w.docs.length : '-'}</td>
                      <td className="c">{w ? w.itemCount : '-'}</td>
                      <td className="r"><b>{w ? money(w.total) : '-'}</b></td>
                      <td className="r">{n ? money(n) : '-'}</td>
                      <td className={`r ${w && n ? pctCls(p) : ''}`}>{w && n ? `${p.toFixed(1)}%` : '-'}</td>
                      <td className="r"><button type="button" className="bo-btn ghost sm" onClick={() => setOpenDay(d)}>สรุปวันนี้ ›</button></td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot><tr>
                <td>รวม</td><td className="c">{linked ? docCount : '-'}</td>
                <td className="c">{linked ? items.length : '-'}</td>
                <td className="r cd-red">{money(totalWd)}</td><td className="r">{money(totalNet)}</td>
                <td className="r">{linked && totalNet ? `${pct(totalWd, totalNet).toFixed(1)}%` : '-'}</td><td />
              </tr></tfoot>
            </table>
          </div>
        </div>
      </div>
      <div className="bo-note">* ยอดขายเป็นยอดก่อน VAT · % รายวันแกว่งได้ เพราะของที่เบิกวันหนึ่งใช้ขายหลายวัน ดูทั้งช่วงจะใกล้ความจริงกว่า</div>

      {openDay && (
        <DailyCostReport
          date={openDay}
          sales={salesDays[openDay]}
          vatRate={vatRate}
          lines={lines.filter(l => l.date === openDay)}
          linked={linked}
          code={wd && wd.code}
          branchName={branchName}
          rangePct={linked && totalNet ? pct(totalWd, totalNet) : null}
          canPrev={openDay > from}
          canNext={openDay < to}
          onPrev={() => setOpenDay(addDays(openDay, -1))}
          onNext={() => setOpenDay(addDays(openDay, 1))}
          onClose={() => setOpenDay('')}
        />
      )}
    </div>
  );
}
