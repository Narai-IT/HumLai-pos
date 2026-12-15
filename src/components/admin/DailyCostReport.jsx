// รายงานสรุปรายวัน (เปิดจากตารางใบเบิกรายวันในแดชบอร์ด)
//   ยอดขาย/บิล/ช่องทางชำระ/บิลยกเลิก/WASTE ของวันนั้น + ต้นทุนใบเบิกวันนั้น แยกหมวด และรายการในใบเบิก
import React, { useEffect, useMemo } from 'react';
import { beforeVat } from '../../utils/salesCalc';
import { CAT_COLORS, money, qtyFmt, downloadCSV, r2 } from './backoffice/withdraw';

const TH_DAYS = ['อาทิตย์', 'จันทร์', 'อังคาร', 'พุธ', 'พฤหัสบดี', 'ศุกร์', 'เสาร์'];
const TH_MONTHS = ['มกราคม', 'กุมภาพันธ์', 'มีนาคม', 'เมษายน', 'พฤษภาคม', 'มิถุนายน', 'กรกฎาคม', 'สิงหาคม', 'กันยายน', 'ตุลาคม', 'พฤศจิกายน', 'ธันวาคม'];
const longDate = (ymd) => {
  const d = new Date(ymd + 'T00:00:00Z');
  return `${TH_DAYS[d.getUTCDay()]} ${d.getUTCDate()} ${TH_MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear() + 543}`;
};
const ddmm = (ymd) => `${ymd.slice(8, 10)}/${ymd.slice(5, 7)}`;
const addDays = (ymd, n) => { const d = new Date(ymd + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const esc = (v) => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export default function DailyCostReport({ date, sales, vatRate, lines, cats, linked, code, branchName, rangePct, canPrev, canNext, onPrev, onNext, onClose }) {
  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const s = sales || { bills: 0, total: 0, cash: 0, transfer: 0, card: 0, voucher: 0, cancelBills: 0, cancelTotal: 0, menus: {}, waste: [] };
  const net = beforeVat(s.total, vatRate);
  const wdTotal = r2(lines.reduce((a, l) => a + l.amount, 0));
  const docs = [...new Set(lines.map(l => l.invNo))];
  const pct = net > 0 ? (wdTotal / net) * 100 : 0;
  const topMenus = Object.entries(s.menus || {}).sort((a, b) => b[1] - a[1]).slice(0, 5);
  const wasteQty = (s.waste || []).length;

  // กลุ่มตามหมวด → รายการ (รวมบรรทัดสินค้าเดียวกันจากหลายใบเข้าด้วยกัน)
  const groups = useMemo(() => cats.map(c => {
    const map = new Map();
    lines.filter(l => l.cat === c.key).forEach(l => {
      const k = `${l.code}|${l.unit}`;
      const it = map.get(k) || { code: l.code, name: l.name, unit: l.unit, qty: 0, amount: 0 };
      it.qty += l.qty; it.amount += l.amount; map.set(k, it);
    });
    const items = [...map.values()].map(it => ({ ...it, amount: r2(it.amount), price: it.qty ? r2(it.amount / it.qty) : 0 })).sort((a, b) => b.amount - a.amount);
    return { ...c, items, total: r2(items.reduce((a, it) => a + it.amount, 0)) };
  }).filter(g => g.items.length), [cats, lines]);

  const exportCsv = () => {
    const rows = [];
    groups.forEach(g => g.items.forEach(it => rows.push([date, g.label, it.code, it.name, it.qty, it.unit, it.price, it.amount])));
    downloadCSV(['วันที่', 'หมวด', 'รหัส', 'สินค้า', 'จำนวน', 'หน่วย', 'ราคา/หน่วย', 'มูลค่า'], rows, `สรุปรายวัน_${code || ''}_${date}`);
  };

  const print = () => {
    const w = window.open('', '_blank', 'width=900,height=900');
    if (!w) return;
    const row = (k, v) => `<tr><td>${esc(k)}</td><td class="r">${esc(v)}</td></tr>`;
    w.document.write(`<!DOCTYPE html><html lang="th"><head><meta charset="utf-8"><title>สรุปรายวัน ${esc(date)}</title>
<style>body{font-family:sans-serif;padding:18px;color:#0f172a}h2{margin:0}p{margin:2px 0 12px;color:#475569}
table{width:100%;border-collapse:collapse;font-size:13px;margin-bottom:14px}td,th{border-bottom:1px solid #e5e7eb;padding:5px 6px;text-align:left}
.r{text-align:right}th{background:#f1f5f9}.g td{background:#f8fafc;font-weight:700}tfoot td{font-weight:800}</style></head><body>
<h2>สรุปรายวัน · ${esc(longDate(date))}</h2><p>สาขา ${esc(branchName || '')}${code ? ` (${esc(code)})` : ''}</p>
<table>${row('ยอดขายก่อน VAT', '฿' + money(net))}${row('ยอดขายรวม VAT', '฿' + money(s.total))}${row('จำนวนบิล', s.bills)}
${row('เงินสด / โอน / บัตร / Voucher', `${money(s.cash)} / ${money(s.transfer)} / ${money(s.card)} / ${money(s.voucher)}`)}
${row('บิลยกเลิก', `${s.cancelBills} บิล · ฿${money(s.cancelTotal)}`)}
${linked ? row('ต้นทุนจากใบเบิก', `฿${money(wdTotal)} (${docs.length} ใบ)`) + row('% ต้นทุนเบิก', net ? pct.toFixed(1) + '%' : '-') : ''}</table>
${linked && groups.length ? `<table><thead><tr><th>รหัส</th><th>สินค้า</th><th class="r">จำนวน</th><th>หน่วย</th><th class="r">ราคา/หน่วย</th><th class="r">มูลค่า</th></tr></thead><tbody>
${groups.map(g => `<tr class="g"><td colspan="5">${esc(g.label)}</td><td class="r">${money(g.total)}</td></tr>` + g.items.map(it => `<tr><td>${esc(it.code)}</td><td>${esc(it.name)}</td><td class="r">${qtyFmt(it.qty)}</td><td>${esc(it.unit)}</td><td class="r">${money(it.price)}</td><td class="r">${money(it.amount)}</td></tr>`).join('')).join('')}
</tbody><tfoot><tr><td colspan="5">รวมต้นทุนจากใบเบิกวันนี้</td><td class="r">${money(wdTotal)}</td></tr></tfoot></table>` : ''}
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
            <button type="button" className="bo-btn green sm" onClick={exportCsv} disabled={!groups.length}>⬇️ Excel</button>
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
            <div className="cd-h3">แยกหมวด (วันนี้)</div>
            {cats.map(c => {
              const v = (groups.find(g => g.key === c.key) || {}).total || 0;
              return <div className="cd-cat" key={c.key}><span><span className="cd-dot" style={{ background: CAT_COLORS[c.key] }} />{c.label}</span><b>฿{money(v)}</b><span className="pct">{net ? `${(v / net * 100).toFixed(1)}%` : '-'}</span></div>;
            })}
            {!cats.length && <div className="bo-empty">ไม่มีข้อมูลใบเบิก</div>}
            <div className="cd-h3" style={{ marginTop: 14 }}>เมนูขายดี (วันนี้)</div>
            {topMenus.length ? topMenus.map(([name, q]) => <div className="cd-cat" key={name}><span>{name}</span><b>{q.toLocaleString()}</b><span /></div>)
              : <div className="bo-empty" style={{ padding: 12 }}>ไม่มียอดขาย</div>}
            {wasteQty > 0 && <>
              <div className="cd-h3" style={{ marginTop: 14 }}>WASTE (วันนี้)</div>
              {s.waste.slice(0, 8).map((w, i) => <div className="cd-cat" key={i}><span>{w.itemName}</span><b>{qtyFmt(w.qty)} {w.unit}</b><span /></div>)}
            </>}
          </div>
          <div className="bo-card" style={{ padding: 8 }}>
            <div className="cd-h3" style={{ padding: '6px 8px 0' }}>รายการในใบเบิกวันนี้ <small>ราคา/หน่วยตามระบบคลัง</small></div>
            {!linked ? <div className="bo-empty">ยังไม่เชื่อมฐานใบเบิกของ Office</div> : !groups.length ? <div className="bo-empty">ไม่มีใบเบิกวันนี้</div> : (
              <div className="bo-table-wrap">
                <table className="bo-table cd-table" style={{ fontSize: '0.82rem' }}>
                  <thead><tr><th>รหัส</th><th>สินค้า</th><th className="r">จำนวน</th><th>หน่วย</th><th className="r">ราคา/หน่วย</th><th className="r">มูลค่า</th></tr></thead>
                  <tbody>
                    {groups.map(g => (
                      <React.Fragment key={g.key}>
                        <tr className="group"><td colSpan={5}><span className="cd-dot" style={{ background: CAT_COLORS[g.key] }} /><b>{g.label}</b> · {g.items.length} รายการ</td><td className="r"><b>{money(g.total)}</b></td></tr>
                        {g.items.map(it => (
                          <tr key={it.code + it.unit}><td>{it.code}</td><td>{it.name}</td><td className="r">{qtyFmt(it.qty)}</td><td>{it.unit}</td><td className="r">{money(it.price)}</td><td className="r">{money(it.amount)}</td></tr>
                        ))}
                      </React.Fragment>
                    ))}
                  </tbody>
                  <tfoot><tr><td colSpan={5}>รวมต้นทุนจากใบเบิกวันนี้</td><td className="r cd-red">{money(wdTotal)}</td></tr></tfoot>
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
