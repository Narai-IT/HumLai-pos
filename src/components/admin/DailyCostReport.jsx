// รายงานสรุปรายวัน (เปิดจากตารางใบเบิกรายวันในแดชบอร์ด)
//   ยอดขาย/บิล/ช่องทางชำระ/บิลยกเลิก/WASTE ของวันนั้น + ต้นทุนใบเบิกวันนั้น แยกตามไอเทม
import React, { useEffect, useMemo } from 'react';
import { beforeVat } from '../../utils/salesCalc';
import { money, qtyFmt, downloadCSV, r2, withdrawByItem } from './backoffice/withdraw';

const TH_DAYS = ['อาทิตย์', 'จันทร์', 'อังคาร', 'พุธ', 'พฤหัสบดี', 'ศุกร์', 'เสาร์'];
const TH_MONTHS = ['มกราคม', 'กุมภาพันธ์', 'มีนาคม', 'เมษายน', 'พฤษภาคม', 'มิถุนายน', 'กรกฎาคม', 'สิงหาคม', 'กันยายน', 'ตุลาคม', 'พฤศจิกายน', 'ธันวาคม'];
const longDate = (ymd) => {
  const d = new Date(ymd + 'T00:00:00Z');
  return `${TH_DAYS[d.getUTCDay()]} ${d.getUTCDate()} ${TH_MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear() + 543}`;
};
const ddmm = (ymd) => `${ymd.slice(8, 10)}/${ymd.slice(5, 7)}`;
const addDays = (ymd, n) => { const d = new Date(ymd + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const esc = (v) => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export default function DailyCostReport({ date, sales, vatRate, lines, linked, code, branchName, rangePct, canPrev, canNext, onPrev, onNext, onClose }) {
  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const s = sales || { bills: 0, total: 0, cash: 0, transfer: 0, card: 0, voucher: 0, cancelBills: 0, cancelTotal: 0, menus: {}, waste: [] };
  const net = beforeVat(s.total, vatRate);
  const wdTotal = r2(lines.reduce((a, l) => a + l.amount, 0));
  const docs = useMemo(() => [...new Set(lines.map(l => l.invNo))], [lines]);
  const pct = net > 0 ? (wdTotal / net) * 100 : 0;
  const topMenus = Object.entries(s.menus || {}).sort((a, b) => b[1] - a[1]).slice(0, 5);
  const wasteQty = (s.waste || []).length;

  // ไอเทม (รวมบรรทัดสินค้าเดียวกันจากหลายใบ) เรียงตามมูลค่า
  const items = useMemo(() => withdrawByItem(lines).sort((a, b) => b.amount - a.amount), [lines]);
  // ใบเบิกของวันนี้: เลขใบ → { lines, total }
  const docRows = useMemo(() => docs.map(no => {
    const ls = lines.filter(l => l.invNo === no);
    return { no, docNo: ls[0] && ls[0].docNo, count: ls.length, total: r2(ls.reduce((a, l) => a + l.amount, 0)) };
  }), [docs, lines]);
  const itemPct = (v) => (net ? `${(v / net * 100).toFixed(2)}%` : '-');

  const exportCsv = () => {
    const rows = items.map(it => [date, it.code, it.name, it.qty, it.unit, it.avgPrice, it.amount, net ? (it.amount / net * 100).toFixed(2) : '']);
    downloadCSV(['วันที่', 'รหัส', 'สินค้า', 'จำนวน', 'หน่วย', 'ราคา/หน่วย', 'มูลค่า', '% ต่อยอดขายก่อน VAT'], rows, `สรุปรายวัน_${code || ''}_${date}`);
  };

  const print = () => {
    const w = window.open('', '_blank', 'width=900,height=900');
    if (!w) return;
    const row = (k, v) => `<tr><td>${esc(k)}</td><td class="r">${esc(v)}</td></tr>`;
    w.document.write(`<!DOCTYPE html><html lang="th"><head><meta charset="utf-8"><title>สรุปรายวัน ${esc(date)}</title>
<style>body{font-family:sans-serif;padding:18px;color:#0f172a}h2{margin:0}p{margin:2px 0 12px;color:#475569}
table{width:100%;border-collapse:collapse;font-size:13px;margin-bottom:14px}td,th{border-bottom:1px solid #e5e7eb;padding:5px 6px;text-align:left}
.r{text-align:right}th{background:#f1f5f9}tfoot td{font-weight:800}</style></head><body>
<h2>สรุปรายวัน · ${esc(longDate(date))}</h2><p>สาขา ${esc(branchName || '')}${code ? ` (${esc(code)})` : ''}</p>
<table>${row('ยอดขายก่อน VAT', '฿' + money(net))}${row('ยอดขายรวม VAT', '฿' + money(s.total))}${row('จำนวนบิล', s.bills)}
${row('เงินสด / โอน / บัตร / Voucher', `${money(s.cash)} / ${money(s.transfer)} / ${money(s.card)} / ${money(s.voucher)}`)}
${row('บิลยกเลิก', `${s.cancelBills} บิล · ฿${money(s.cancelTotal)}`)}
${linked ? row('ต้นทุนจากใบเบิก', `฿${money(wdTotal)} (${docs.length} ใบ)`) + row('% ต้นทุนเบิก', net ? pct.toFixed(1) + '%' : '-') : ''}</table>
${linked && items.length ? `<table><thead><tr><th>#</th><th>รหัส</th><th>สินค้า</th><th class="r">จำนวน</th><th>หน่วย</th><th class="r">ราคา/หน่วย</th><th class="r">มูลค่า</th><th class="r">%</th></tr></thead><tbody>
${items.map((it, i) => `<tr><td>${i + 1}</td><td>${esc(it.code)}</td><td>${esc(it.name)}</td><td class="r">${qtyFmt(it.qty)}</td><td>${esc(it.unit)}</td><td class="r">${money(it.avgPrice)}</td><td class="r">${money(it.amount)}</td><td class="r">${itemPct(it.amount)}</td></tr>`).join('')}
</tbody><tfoot><tr><td colspan="6">รวมต้นทุนจากใบเบิกวันนี้ (${items.length} ไอเทม)</td><td class="r">${money(wdTotal)}</td><td class="r">${itemPct(wdTotal)}</td></tr></tfoot></table>` : ''}
<script>window.onload=()=>{window.print()}</script></body></html>`);
    w.document.close();
  };

  return (
    <div className="bo-modal-back" onClick={onClose}>
      <div className="bo-modal cd-modal" onClick={e => e.stopPropagation()} role="dialog" aria-label={`สรุปรายวัน ${date}`}>
        <div className="cd-modal-head">
          <div>
            <h3>📅 สรุปรายวัน · {longDate(date)}</h3>
            <div className="bo-note" style={{ margin: '2px 0 0' }}>สาขา {branchName}{code ? ` (${code})` : ''} · ยอดขายจากหน้าร้าน POS · ต้นทุนจากใบเบิกของวันนี้</div>
          </div>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            <button type="button" className="bo-btn ghost sm" onClick={onPrev} disabled={!canPrev}>‹ {ddmm(addDays(date, -1))}</button>
            <button type="button" className="bo-btn ghost sm" onClick={onNext} disabled={!canNext}>{ddmm(addDays(date, 1))} ›</button>
            <button type="button" className="bo-btn green sm" onClick={exportCsv} disabled={!items.length}>⬇️ Excel</button>
            <button type="button" className="bo-btn sm" onClick={print}>🖨️ พิมพ์</button>
          </div>
        </div>

        <div className="bo-stats" style={{ marginTop: 12 }}>
          <div className="bo-stat"><span>💰 ยอดขายก่อน VAT</span><b>฿{money(net)}</b><span className="bo-mut">{s.bills} บิล{s.bills ? ` · เฉลี่ย ฿${money(s.total / s.bills)}/บิล` : ''}</span></div>
          <div className="bo-stat"><span>💵 เงินสด / 📱 โอน / 💳 บัตร</span><b style={{ fontSize: '0.95rem' }}>{money(s.cash)} / {money(s.transfer)} / {money(s.card)}</b><span className="bo-mut">ยกเลิก {s.cancelBills} บิล · ฿{money(s.cancelTotal)}{s.voucher ? ` · Voucher ฿${money(s.voucher)}` : ''}</span></div>
          <div className="bo-stat"><span>📦 ต้นทุนจากใบเบิก</span><b className="cd-red">{linked ? `฿${money(wdTotal)}` : '-'}</b><span className="bo-mut">{linked ? (docs.length ? `${docs.length} ใบ · ${docs.map(n => '#' + n).join(', ')}` : 'ไม่มีใบเบิกวันนี้') : 'ยังไม่เชื่อม'}</span></div>
          <div className="bo-stat"><span>📉 % ต้นทุนเบิก</span><b className="cd-amber">{linked && net && wdTotal ? `${pct.toFixed(1)}%` : '-'}</b><span className="bo-mut">{rangePct !== null && rangePct !== undefined ? `ทั้งช่วง ${rangePct.toFixed(1)}%` : ''}</span></div>
          <div className="bo-stat"><span>🗑️ ของเสีย (WASTE)</span><b>{wasteQty} รายการ</b><span className="bo-mut">บันทึกการทิ้งของวันนี้</span></div>
        </div>

        <div className="cd-modal-grid">
          <div className="bo-card">
            <div className="cd-h3">ใบเบิกวันนี้</div>
            {docRows.length ? docRows.map(d => <div className="cd-cat" key={d.no}><span>#{d.no}{d.docNo && String(d.docNo) !== String(d.no) ? <small className="cd-sub"> {d.docNo}</small> : null}<small className="cd-sub"> · {d.count} รายการ</small></span><b>฿{money(d.total)}</b><span className="pct">{itemPct(d.total)}</span></div>)
              : <div className="bo-empty" style={{ padding: 12 }}>{linked ? 'ไม่มีใบเบิกวันนี้' : 'ยังไม่เชื่อม'}</div>}
            <div className="cd-h3" style={{ marginTop: 14 }}>เมนูขายดี (วันนี้)</div>
            {topMenus.length ? topMenus.map(([name, q]) => <div className="cd-cat" key={name}><span>{name}</span><b>{q.toLocaleString()}</b><span /></div>)
              : <div className="bo-empty" style={{ padding: 12 }}>ไม่มียอดขาย</div>}
            {wasteQty > 0 && <>
              <div className="cd-h3" style={{ marginTop: 14 }}>WASTE (วันนี้)</div>
              {s.waste.slice(0, 8).map((w, i) => <div className="cd-cat" key={i}><span>{w.itemName}</span><b>{qtyFmt(w.qty)} {w.unit}</b><span /></div>)}
            </>}
          </div>
          <div className="bo-card" style={{ padding: 8 }}>
            <div className="cd-h3" style={{ padding: '6px 8px 0' }}>รายการเบิกวันนี้แยกไอเทม <small>{items.length ? `${items.length} ไอเทม · ` : ''}เรียงตามมูลค่า · ราคา/หน่วยตามระบบคลัง</small></div>
            {!linked ? <div className="bo-empty">ยังไม่เชื่อมฐานใบเบิกของ Office</div> : !items.length ? <div className="bo-empty">ไม่มีใบเบิกวันนี้</div> : (
              <div className="bo-table-wrap">
                <table className="bo-table cd-table" style={{ fontSize: '0.82rem' }}>
                  <thead><tr><th className="c">#</th><th>รหัส</th><th>สินค้า</th><th className="r">จำนวน</th><th>หน่วย</th><th className="r">ราคา/หน่วย</th><th className="r">มูลค่า</th><th className="r">%</th></tr></thead>
                  <tbody>
                    {items.map((it, i) => (
                      <tr key={it.key}>
                        <td className="c bo-mut">{i + 1}</td><td>{it.code}</td><td>{it.name}{it.times > 1 ? <small className="cd-sub"> · {it.times} ใบ</small> : null}</td>
                        <td className="r">{qtyFmt(it.qty)}</td><td>{it.unit}</td><td className="r">{money(it.avgPrice)}</td>
                        <td className="r"><b>{money(it.amount)}</b></td><td className="r bo-mut">{itemPct(it.amount)}</td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot><tr><td colSpan={6}>รวมต้นทุนจากใบเบิกวันนี้ ({items.length} ไอเทม)</td><td className="r cd-red">{money(wdTotal)}</td><td className="r">{itemPct(wdTotal)}</td></tr></tfoot>
                </table>
              </div>
            )}
          </div>
        </div>
        <div className="bo-modal-actions" style={{ marginTop: 12 }}><button type="button" className="bo-btn ghost" onClick={onClose}>ปิด</button></div>
      </div>
    </div>
  );
}
