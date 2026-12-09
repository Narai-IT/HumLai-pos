// หลังบ้าน > ภาพรวม > รายงานสลิปโอนเงิน
// สลิปที่ลูกค้าแนบผ่านหน้าสั่งอาหาร (ระบบตรวจกับธนาคารอัตโนมัติ) ในช่วงวันที่เลือก · เลขอ้างอิงสลิปทุกใบ
// กดเลขที่บิลดูรายการอาหาร + สลิปของบิลนั้น · ดาวน์โหลด Excel (.xlsx) — เลขอ้างอิงเป็นข้อความ ไม่กลายเป็น 1.5E+20
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { PageHead, Notice } from './shared';
import { apiGet, baht, thaiToday, addDays, thDate } from './util';
import { downloadXlsx } from '../../../utils/xlsx';

const PAGE = 100;
const KIND = {
  passed: { label: '✅ ผ่าน', xl: 'ผ่าน', cls: 'ok' },
  failed: { label: '❌ ไม่ผ่าน', xl: 'ไม่ผ่าน', cls: 'out' },
  error: { label: '⚠️ ตรวจไม่ได้', xl: 'ตรวจไม่ได้', cls: 'low' },
  waiting: { label: '⏳ รอธนาคาร', xl: 'รอธนาคารยืนยัน', cls: 'blue' },
};
const FILTERS = [
  ['', 'ทั้งหมด'], ['passed', 'ผ่าน'], ['failed', 'ไม่ผ่าน'], ['duplicate', 'สลิปซ้ำ'], ['error', 'ตรวจไม่ได้'], ['waiting', 'รอธนาคาร'],
];
const DOW = ['วันอาทิตย์', 'วันจันทร์', 'วันอังคาร', 'วันพุธ', 'วันพฤหัสบดี', 'วันศุกร์', 'วันเสาร์'];
const hhmm = (iso) => (iso ? String(iso).slice(11, 16) : '');
const money = (n) => (n === null || n === undefined ? '-' : Number(n).toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
const beDate = (ymd) => (ymd ? `${ymd.slice(8, 10)}/${ymd.slice(5, 7)}/${Number(ymd.slice(0, 4)) + 543}` : '');
const who = (s) => [s.senderName, s.senderBank].filter(Boolean).join(' · ');
const billByText = (by) => (by === 'auto' ? 'ระบบตรวจสลิปอัตโนมัติ' : by ? `พนักงาน ${by} (ยืนยันรับเงินเอง)` : '-');
const mismatch = (s) => s.amount !== null && s.expected !== null && Math.abs(s.amount - s.expected) > 0.005;

async function copyText(t) {
  try { await navigator.clipboard.writeText(t); return true; } catch {
    const ta = document.createElement('textarea'); ta.value = t; document.body.appendChild(ta); ta.select();
    let ok = false; try { ok = document.execCommand('copy'); } catch { /* ignore */ }
    ta.remove(); return ok;
  }
}

export default function SlipReport() {
  const today = thaiToday();
  const [from, setFrom] = useState(today);
  const [to, setTo] = useState(today);
  const [branch, setBranch] = useState('');
  const [kind, setKind] = useState('');
  const [q, setQ] = useState('');
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [msg, setMsg] = useState('');
  const [page, setPage] = useState(0);
  const [bill, setBill] = useState(null);   // { slip, data, error }
  const [img, setImg] = useState(null);     // { title, url, error }
  const [copied, setCopied] = useState('');

  const load = useCallback(async () => {
    setLoading(true); setMsg('');
    try { setData(await apiGet('getSlipReport', { from, to, branch })); } catch (e) { setData(null); setMsg('❌ ' + e.message); }
    setLoading(false);
  }, [from, to, branch]);
  useEffect(() => { const t = setTimeout(load, 0); return () => clearTimeout(t); }, [load]);
  useEffect(() => { setPage(0); }, [from, to, branch, kind, q]);

  const all = useMemo(() => (data ? data.slips : []), [data]);
  const branchName = useMemo(() => Object.fromEntries(((data && data.branches) || []).map(b => [b.id, b.name])), [data]);
  const shown = useMemo(() => {
    const s = q.trim().toLowerCase();
    return all.filter(r => {
      if (kind === 'duplicate' ? !r.duplicate : kind && r.kind !== kind) return false;
      if (!s) return true;
      return [r.transRef, r.orderNumber, r.senderName, r.tableNo, r.branchId].some(v => String(v || '').toLowerCase().includes(s));
    });
  }, [all, kind, q]);

  const stats = useMemo(() => {
    const st = { total: all.length, passed: 0, passedSum: 0, failed: 0, mismatch: 0, old: 0, dup: 0, error: 0, waiting: 0, staffBills: 0 };
    for (const r of all) {
      if (r.kind === 'passed') { st.passed++; st.passedSum += r.amount || 0; }
      else if (r.kind === 'failed') {
        st.failed++;
        if (r.duplicate) st.dup++;
        else if (/ยอดไม่ตรง|ยอด/.test(r.reason)) st.mismatch++;
        else if (/เก่าเกิน/.test(r.reason)) st.old++;
      } else if (r.kind === 'error') st.error++;
      else if (r.kind === 'waiting') st.waiting++;
      if (r.kind !== 'passed' && r.orderNumber && r.billBy && r.billBy !== 'auto') st.staffBills++;
    }
    return st;
  }, [all]);

  // หัวแถวรายวัน (จำนวนสลิป + ยอดที่ผ่าน) ของรายการที่กรองแล้ว
  const dayInfo = useMemo(() => {
    const m = {};
    for (const r of shown) {
      const d = r.at.slice(0, 10);
      const x = m[d] || (m[d] = { n: 0, sum: 0 });
      x.n++; if (r.kind === 'passed') x.sum += r.amount || 0;
    }
    return m;
  }, [shown]);
  const pages = Math.max(1, Math.ceil(shown.length / PAGE));
  const pageRows = shown.slice(page * PAGE, page * PAGE + PAGE);

  const quick = (f, t) => { setFrom(f); setTo(t); };
  const doCopy = async (t) => { if (await copyText(t)) { setCopied(t); setTimeout(() => setCopied(c => (c === t ? '' : c)), 1500); } };

  const openBill = async (s) => {
    setBill({ slip: s, data: null, error: '' });
    try { const r = await apiGet('getSlipBill', { id: s.id }); setBill(b => b && b.slip.id === s.id ? { ...b, data: r } : b); } catch (e) { setBill(b => b && { ...b, error: e.message }); }
  };
  const openImage = async (s) => {
    setImg({ title: `${s.branchId} · โต๊ะ ${s.tableNo || '-'} · ${hhmm(s.at)}`, url: '', error: '' });
    try { const r = await apiGet('getSlipImage', { id: s.id }); setImg(v => v && { ...v, url: r.dataUrl }); } catch (e) { setImg(v => v && { ...v, error: e.message }); }
  };

  const exportXlsx = () => {
    const rows = shown.map(r => [
      beDate(r.at.slice(0, 10)), hhmm(r.at), r.slipAt ? `${beDate(r.slipAt.slice(0, 10))} ${hhmm(r.slipAt)}` : '',
      r.branchId, branchName[r.branchId] || '', r.tableNo, r.orderNumber, r.orderNumber ? billByText(r.billBy) : '', r.transRef,
      r.expected, r.amount, r.senderName, r.senderBank, r.receiver, KIND[r.kind] ? KIND[r.kind].xl : r.kind, r.reason,
    ]);
    const passedSum = shown.filter(r => r.kind === 'passed').reduce((a, r) => a + (r.amount || 0), 0);
    const byDay = {}; const byBranch = {};
    const add = (m, k) => (m[k] || (m[k] = { n: 0, passed: 0, sum: 0, failed: 0, dup: 0, error: 0 }));
    for (const r of shown) {
      for (const x of [add(byDay, r.at.slice(0, 10)), add(byBranch, r.branchId || '-')]) {
        x.n++;
        if (r.kind === 'passed') { x.passed++; x.sum += r.amount || 0; } else if (r.kind === 'failed') { x.failed++; if (r.duplicate) x.dup++; } else x.error++;
      }
    }
    const sumRow = (o) => [o.n, o.passed, o.sum, o.failed, o.dup, o.error];
    const total = sumRow(Object.values(byDay).reduce((a, x) => ({ n: a.n + x.n, passed: a.passed + x.passed, sum: a.sum + x.sum, failed: a.failed + x.failed, dup: a.dup + x.dup, error: a.error + x.error }), { n: 0, passed: 0, sum: 0, failed: 0, dup: 0, error: 0 }));
    downloadXlsx([
      { name: 'รายการสลิป',
        headers: ['วันที่แนบ', 'เวลาแนบ', 'วันเวลาโอนตามสลิป', 'สาขา', 'ชื่อสาขา', 'โต๊ะ', 'เลขที่บิล', 'ออกบิลโดย', 'เลขอ้างอิงสลิป', 'ยอดบิล', 'ยอดสลิป', 'ผู้โอน', 'ธนาคารผู้โอน', 'ผู้รับในสลิป', 'ผลตรวจ', 'เหตุผล'],
        widths: [12, 8, 18, 8, 22, 7, 18, 30, 26, 11, 11, 20, 16, 24, 14, 44], money: [9, 10], rows,
        total: ['รวมยอดสลิปที่ผ่าน', '', '', '', '', '', '', '', '', '', passedSum, '', '', '', '', ''] },
      { name: 'สรุปรายวัน',
        headers: ['วันที่', 'สลิปทั้งหมด', 'ผ่าน', 'ยอดที่ผ่าน', 'ไม่ผ่าน', 'สลิปซ้ำ', 'ตรวจไม่ได้/รอธนาคาร'],
        widths: [14, 12, 8, 14, 9, 9, 20], money: [3],
        rows: Object.keys(byDay).sort().map(d => [beDate(d), ...sumRow(byDay[d])]), total: ['รวม', ...total] },
      { name: 'สรุปตามสาขา',
        headers: ['สาขา', 'ชื่อสาขา', 'สลิปทั้งหมด', 'ผ่าน', 'ยอดที่ผ่าน', 'ไม่ผ่าน', 'สลิปซ้ำ', 'ตรวจไม่ได้/รอธนาคาร'],
        widths: [10, 24, 12, 8, 14, 9, 9, 20], money: [4],
        rows: Object.keys(byBranch).sort().map(b => [b, branchName[b] || '', ...sumRow(byBranch[b])]), total: ['รวม', '', ...total] },
    ], `slip-report_${from}_${to}${branch ? '_' + branch : ''}`);
  };

  let lastDay = '';
  return (
    <div className="bo-page" data-testid="slip-report">
      <PageHead icon="💸" title="รายงานสลิปโอนเงิน" sub={`สลิปที่ลูกค้าแนบผ่านหน้าสั่งอาหาร และระบบตรวจกับธนาคารอัตโนมัติ · ${thDate(from)}${from !== to ? ' – ' + thDate(to) : ''}`}>
        <button type="button" className="bo-btn green" onClick={exportXlsx} disabled={!shown.length} data-testid="slip-xlsx">⬇️ ดาวน์โหลด Excel (.xlsx)</button>
      </PageHead>
      <Notice msg={msg} onClose={() => setMsg('')} />

      <div className="bo-card bo-row">
        <span className="bo-tabs">
          <button type="button" className={from === today && to === today ? 'on' : ''} onClick={() => quick(today, today)}>วันนี้</button>
          <button type="button" className={from === addDays(today, -1) && to === addDays(today, -1) ? 'on' : ''} onClick={() => quick(addDays(today, -1), addDays(today, -1))}>เมื่อวาน</button>
          <button type="button" className={from === addDays(today, -6) && to === today ? 'on' : ''} onClick={() => quick(addDays(today, -6), today)}>7 วัน</button>
          <button type="button" className={from === today.slice(0, 8) + '01' && to === today ? 'on' : ''} onClick={() => quick(today.slice(0, 8) + '01', today)}>เดือนนี้</button>
        </span>
        <input type="date" className="bo-input" value={from} max={to} onChange={e => e.target.value && setFrom(e.target.value)} aria-label="ตั้งแต่วันที่" />
        <span>ถึง</span>
        <input type="date" className="bo-input" value={to} min={from} max={today} onChange={e => e.target.value && setTo(e.target.value)} aria-label="ถึงวันที่" />
        {data && data.branches.length > 1 && (
          <select className="bo-select" value={branch} onChange={e => setBranch(e.target.value)} aria-label="สาขา">
            <option value="">ทุกสาขา</option>{data.branches.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}
          </select>
        )}
        <select className="bo-select" value={kind} onChange={e => setKind(e.target.value)} aria-label="ผลตรวจ">
          {FILTERS.map(([v, l]) => <option key={v} value={v}>{v ? l : 'ผลตรวจ: ทั้งหมด'}</option>)}
        </select>
        <input className="bo-input" style={{ flex: '1 1 220px', minWidth: 180 }} value={q} onChange={e => setQ(e.target.value)}
          placeholder="🔍 เลขอ้างอิงสลิป / เลขที่บิล / ผู้โอน / โต๊ะ" aria-label="ค้นหา" data-testid="slip-search" />
        <button type="button" className="bo-btn ghost" onClick={load} disabled={loading}>{loading ? 'กำลังโหลด…' : '↻ โหลดใหม่'}</button>
      </div>

      {data && <div className="bo-stats">
        <div className="bo-stat"><span>สลิปทั้งหมด</span><b>{stats.total.toLocaleString('th-TH')}</b></div>
        <div className="bo-stat"><span>ผ่าน (ออกบิลอัตโนมัติ)</span><b style={{ color: '#15803d' }}>{stats.passed.toLocaleString('th-TH')}</b><span>ยอดรวม {baht(stats.passedSum)}</span></div>
        <div className="bo-stat"><span>ไม่ผ่าน</span><b style={{ color: '#b91c1c' }}>{stats.failed.toLocaleString('th-TH')}</b>
          <span>ยอดไม่ตรง {stats.mismatch} · สลิปเก่า {stats.old} · อื่น ๆ {Math.max(0, stats.failed - stats.mismatch - stats.old - stats.dup)}</span></div>
        <div className="bo-stat"><span>สลิปซ้ำที่กันไว้ได้</span><b style={{ color: '#6d28d9' }}>{stats.dup}</b><span>เลขอ้างอิงเคยใช้กับบิลอื่นแล้ว</span></div>
        <div className="bo-stat"><span>ตรวจไม่ได้{stats.waiting ? ' / รอธนาคาร' : ''}</span><b style={{ color: '#b45309' }}>{stats.error}{stats.waiting ? ` / ${stats.waiting}` : ''}</b><span>พนักงานยืนยันรับเงินเอง {stats.staffBills} บิล</span></div>
      </div>}
      {data && data.truncated && <div className="bo-card" style={{ color: '#b45309', fontWeight: 700 }}>⚠️ ช่วงนี้มีสลิปมากเกินไป แสดงเฉพาะ 20,000 ใบล่าสุด — เลือกช่วงวันที่ให้สั้นลง</div>}

      <div className="bo-card" style={{ padding: 6 }}>
        {!data ? <div className="bo-empty">{loading ? 'กำลังโหลด…' : '-'}</div>
          : !shown.length ? <div className="bo-empty">{all.length ? 'ไม่พบสลิปที่ตรงกับตัวกรอง' : 'ไม่มีสลิปในช่วงนี้'}</div> : (<>
            <div className="bo-table-wrap"><table className="bo-table" data-testid="slip-table">
              <thead><tr>
                <th>เวลาแนบ</th><th>เวลาโอน</th><th>สาขา</th><th>โต๊ะ</th><th>เลขที่บิล</th><th>เลขอ้างอิงสลิป</th>
                <th className="r">ยอดบิล</th><th className="r">ยอดสลิป</th><th>ผู้โอน · ธนาคาร</th><th>ผล</th><th></th>
              </tr></thead>
              <tbody>{pageRows.map(r => {
                const d = r.at.slice(0, 10);
                const head = d !== lastDay; lastDay = d;
                const k = KIND[r.kind] || { label: r.kind, cls: 'gray' };
                return (
                  <React.Fragment key={r.id}>
                    {head && <tr><td colSpan={11} style={{ background: '#f8fafc', fontWeight: 800, color: '#334155' }}>
                      {DOW[new Date(d + 'T00:00:00Z').getUTCDay()]} {thDate(d)} · {dayInfo[d].n} สลิป · ผ่าน {baht(dayInfo[d].sum)}</td></tr>}
                    <tr data-testid="slip-row">
                      <td style={{ whiteSpace: 'nowrap' }}>{hhmm(r.at)}</td>
                      <td style={{ whiteSpace: 'nowrap' }}>{r.slipAt ? (r.slipAt.slice(0, 10) !== d ? `${thDate(r.slipAt.slice(0, 10), false)} ` : '') + hhmm(r.slipAt) : '-'}</td>
                      <td title={branchName[r.branchId] || ''}>{r.branchId || '-'}</td>
                      <td>{r.tableNo || '-'}</td>
                      <td style={{ whiteSpace: 'nowrap' }}>{r.orderNumber
                        ? <button type="button" onClick={() => openBill(r)} data-testid="slip-bill-link"
                          style={{ background: 'none', border: 'none', padding: 0, font: 'inherit', fontWeight: 800, color: '#c2410c', textDecoration: 'underline', textUnderlineOffset: 3, cursor: 'pointer' }}>
                          🧾 {r.orderNumber}</button>
                        : '-'}
                        {r.orderNumber && r.kind !== 'passed' && r.billBy && r.billBy !== 'auto' && <span className="bo-mut">พนักงานรับเงินเอง</span>}</td>
                      <td style={{ whiteSpace: 'nowrap', fontFamily: 'ui-monospace, Menlo, Consolas, monospace', fontSize: '0.8rem', color: '#1e3a8a', fontWeight: 700 }}>
                        {r.transRef ? <>{r.transRef} <button type="button" onClick={() => doCopy(r.transRef)} title="คัดลอกเลขอ้างอิง"
                          style={{ border: '1px solid #cbd5e1', background: '#fff', borderRadius: 6, padding: '0 5px', cursor: 'pointer', fontSize: '0.72rem', color: '#64748b' }}>
                          {copied === r.transRef ? '✓' : 'คัดลอก'}</button></> : '-'}</td>
                      <td className="r">{money(r.expected)}</td>
                      <td className="r" style={mismatch(r) ? { color: '#b91c1c', fontWeight: 800 } : undefined}>{money(r.amount)}</td>
                      <td>{who(r) || '-'}{r.reason && r.kind !== 'passed' && <span className="bo-mut" style={{ color: '#b91c1c' }}>{r.reason}</span>}</td>
                      <td><span className={`bo-pill ${r.duplicate ? 'violet' : k.cls}`}>{r.duplicate ? '🚫 สลิปซ้ำ' : k.label}</span></td>
                      <td>{r.hasImage && <button type="button" className="bo-btn ghost sm" onClick={() => openImage(r)}>🖼 รูป</button>}</td>
                    </tr>
                  </React.Fragment>
                );
              })}</tbody>
            </table></div>
            <div className="bo-row" style={{ justifyContent: 'space-between', padding: '8px 8px 2px', fontWeight: 600, color: '#64748b' }}>
              <span>แสดง {(page * PAGE + 1).toLocaleString('th-TH')}–{Math.min(shown.length, page * PAGE + PAGE).toLocaleString('th-TH')} จาก {shown.length.toLocaleString('th-TH')} รายการ</span>
              {pages > 1 && <span className="bo-row">
                <button type="button" className="bo-btn ghost sm" disabled={page === 0} onClick={() => setPage(p => p - 1)}>‹ ก่อนหน้า</button>
                <span>หน้า {page + 1} / {pages}</span>
                <button type="button" className="bo-btn ghost sm" disabled={page >= pages - 1} onClick={() => setPage(p => p + 1)}>ถัดไป ›</button>
              </span>}
            </div>
          </>)}
      </div>

      {bill && <BillModal bill={bill} branchName={branchName} onClose={() => setBill(null)} onImage={openImage} onCopy={doCopy} copied={copied} />}

      {img && (
        <div className="bo-modal-back" style={{ zIndex: 2100 }} onClick={() => setImg(null)} role="dialog" aria-modal="true" aria-label="รูปสลิป">
          <div className="bo-modal" style={{ width: 'min(420px, 100%)' }} onClick={e => e.stopPropagation()}>
            <div style={{ display: 'flex', justifyContent: 'space-between', fontWeight: 800, marginBottom: 8 }}><span>สลิป · {img.title}</span>
              <button type="button" className="bo-btn ghost sm" onClick={() => setImg(null)}>✕</button></div>
            {img.url ? <img src={img.url} alt="สลิปโอนเงิน" style={{ width: '100%', maxHeight: '78vh', objectFit: 'contain', borderRadius: 8 }} />
              : <div className="bo-empty" style={{ color: img.error ? '#b91c1c' : undefined }}>{img.error || 'กำลังโหลดรูป…'}</div>}
          </div>
        </div>
      )}
    </div>
  );
}

function BillModal({ bill, branchName, onClose, onImage, onCopy, copied }) {
  const d = bill.data;
  const b = d && d.bill;
  const itemsSum = b ? b.items.reduce((a, i) => a + i.amount, 0) : 0;
  const adjust = b && b.total !== null ? Math.round((b.total - itemsSum) * 100) / 100 : 0;
  const at = b && b.at ? String(b.at) : '';
  const atText = /^\d{4}-\d{2}-\d{2}/.test(at) ? `${beDate(at.slice(0, 10))} ${at.slice(11, 16)}` : at;
  return (
    <div className="bo-modal-back" onClick={onClose} role="dialog" aria-modal="true" aria-label="รายละเอียดบิล">
      <div className="bo-modal" style={{ width: 'min(580px, 100%)', padding: 0 }} onClick={e => e.stopPropagation()} data-testid="slip-bill-modal">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '14px 18px', borderBottom: '1px solid #e2e8f0' }}>
          <b style={{ fontSize: '1.1rem' }}>🧾 บิล {bill.slip.orderNumber}</b>
          <button type="button" className="bo-btn ghost sm" onClick={onClose} aria-label="ปิด">✕</button>
        </div>
        {bill.error ? <div className="bo-empty" style={{ color: '#b91c1c' }}>❌ {bill.error}</div>
          : !b ? <div className="bo-empty">กำลังโหลดบิล…</div> : (<>
            {b.cancelled && <div style={{ background: '#fef2f2', color: '#b91c1c', fontWeight: 800, padding: '8px 18px' }}>บิลนี้ถูกยกเลิกแล้ว</div>}
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px 16px', padding: '12px 18px', background: '#f8fafc', borderBottom: '1px solid #e2e8f0', fontSize: '0.86rem' }}>
              <div><span className="bo-mut" style={{ fontSize: '0.76rem' }}>วันเวลา</span><b>{atText || '-'}</b></div>
              <div><span className="bo-mut" style={{ fontSize: '0.76rem' }}>สาขา · โต๊ะ</span>
                <b>{[branchName[b.branchId] || b.branchId, b.tableNo && `โต๊ะ ${b.tableNo}`, b.dining].filter(Boolean).join(' · ') || '-'}</b></div>
              <div><span className="bo-mut" style={{ fontSize: '0.76rem' }}>ชำระด้วย</span><b>{b.paymentMethod || '-'}</b></div>
              <div><span className="bo-mut" style={{ fontSize: '0.76rem' }}>ออกบิลโดย</span><b>{billByText(b.by)}</b></div>
            </div>
            {!b.found ? <div className="bo-empty">ไม่พบรายการอาหารของบิลนี้ (อาจถูกลบจากรายงานแล้ว)</div> : (
              <table className="bo-table" style={{ margin: '2px 0' }}>
                <thead><tr><th style={{ paddingLeft: 18, background: '#fff' }}>รายการ</th><th className="r" style={{ background: '#fff' }}>จำนวน</th><th className="r" style={{ paddingRight: 18, background: '#fff' }}>ยอดเงิน</th></tr></thead>
                <tbody>
                  {b.items.map((i, n) => (
                    <tr key={n}><td style={{ paddingLeft: 18 }}>{i.name}{i.options.length > 0 && <span className="bo-mut" style={{ fontSize: '0.76rem' }}>↳ {i.options.join(' · ')}</span>}</td>
                      <td className="r">{i.qty}</td><td className="r" style={{ paddingRight: 18 }}>{money(i.amount)}</td></tr>
                  ))}
                  {Math.abs(adjust) >= 0.01 && <tr><td style={{ paddingLeft: 18 }}>{adjust < 0 ? (b.discountName ? `ส่วนลด: ${b.discountName}` : 'ส่วนลด') : 'ค่าบริการ / ปรับยอด'}</td><td></td>
                    <td className="r" style={{ paddingRight: 18, color: adjust < 0 ? '#b91c1c' : undefined }}>{money(adjust)}</td></tr>}
                  <tr><td style={{ paddingLeft: 18, fontWeight: 800, borderBottom: 'none' }}>ยอดรวม</td><td style={{ borderBottom: 'none' }}></td>
                    <td className="r" style={{ paddingRight: 18, fontWeight: 800, fontSize: '1.05rem', borderBottom: 'none' }}>{b.total === null ? '-' : baht(b.total)}</td></tr>
                </tbody>
              </table>
            )}
            <div style={{ padding: '0 18px 6px', fontWeight: 800, fontSize: '0.86rem' }}>สลิปที่ลูกค้าแนบให้บิลนี้ ({d.slips.length})</div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8, padding: '0 18px 16px' }}>
              {d.slips.map(s => {
                const k = KIND[s.kind] || KIND.error;
                const ok = s.kind === 'passed';
                return (
                  <div key={s.id} style={{ border: `1.5px solid ${ok ? '#86efac' : '#e2e8f0'}`, background: ok ? '#f0fdf4' : '#fff', borderRadius: 12, padding: '9px 12px', fontSize: '0.84rem', lineHeight: 1.6,
                    outline: s.id === bill.slip.id ? '2px solid #f59e0b' : 'none', outlineOffset: 1 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                      <span><span className={`bo-pill ${k.cls}`}>{k.label}</span> <span className="bo-mut" style={{ display: 'inline' }}>แนบ {hhmm(s.at)}</span></span>
                      {s.hasImage && <button type="button" className="bo-btn ghost sm" onClick={() => onImage({ ...s, branchId: b.branchId, tableNo: b.tableNo })}>🖼 ดูรูปสลิป</button>}
                    </div>
                    {s.transRef && <div>เลขอ้างอิง <b style={{ fontFamily: 'ui-monospace, Menlo, Consolas, monospace', color: '#1e3a8a' }}>{s.transRef}</b>{' '}
                      <button type="button" onClick={() => onCopy(s.transRef)} style={{ border: '1px solid #cbd5e1', background: '#fff', borderRadius: 6, padding: '0 5px', cursor: 'pointer', fontSize: '0.72rem', color: '#64748b' }}>{copied === s.transRef ? '✓' : 'คัดลอก'}</button></div>}
                    <div>{[s.slipAt && `โอน ${hhmm(s.slipAt)} น.`, s.amount !== null && baht(s.amount), who(s)].filter(Boolean).join(' · ') || '-'}</div>
                    {!ok && s.reason && <div style={{ color: '#b91c1c' }}>{s.reason}</div>}
                  </div>
                );
              })}
            </div>
          </>)}
        <div className="bo-modal-actions" style={{ padding: '0 18px 16px', marginTop: 0 }}>
          <button type="button" className="bo-btn" style={{ background: '#0f172a' }} onClick={onClose}>ปิด</button>
        </div>
      </div>
    </div>
  );
}
