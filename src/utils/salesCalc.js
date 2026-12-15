// คำนวณยอดขายจาก getReportData (orders + payments + waste) — ใช้กับแดชบอร์ด / รายงานสรุปรายวัน
// กติกาเดียวกับหน้า "สรุปยอดขาย" (SalesSummaryModal):
//   นับบิลที่ไม่ยกเลิก และ (ครัวกดเสร็จ หรือมียอดชำระ) · แยกช่องทางจาก splitDetail ก่อน ไม่มีค่อยเดาจากชื่อวิธีชำระ
//   สาขาของบิล = BranchId (แถวเก่ามากที่ไม่มีใช้ RecordedBy)

// สาขาของแถวบิล
export const rowBranch = (r) => String(r.BranchId || (r.RecordedBy === 'Self-Order' ? '' : r.RecordedBy) || '').trim();
export const sameBranch = (r, b) => rowBranch(r).toLowerCase() === String(b || '').trim().toLowerCase();

const parseSplitDetail = (sd) => {
  if (!sd) return null;
  if (typeof sd === 'object') return sd;
  try { return JSON.parse(sd); } catch { return null; }
};

// "ข้าวมันไก่ x2" → { name, qty } (ข้อมูลเก่าที่ไม่มีคอลัม Quantity)
const parseItemQty = (detail) => {
  const s = String(detail).trim();
  const m = s.match(/(.*?)\s*[([]\s*x?\s*(\d+)\s*[)\]]$/i) || s.match(/(.*?)\s*[xX*×]\s*(\d+)$/);
  return m ? { name: m[1].trim(), qty: parseInt(m[2], 10) || 1 } : { name: s, qty: 1 };
};

const BKK = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Bangkok', year: 'numeric', month: '2-digit', day: '2-digit' });
// วันที่ตามเวลาไทย (YYYY-MM-DD) ของเวลาในบิล · แปลงไม่ได้ = ''
export const thaiDateOf = (ts) => {
  if (!ts) return '';
  const d = new Date(ts);
  return isNaN(d.getTime()) ? '' : BKK.format(d);
};

const payOf = (total, method, sd) => {
  const out = { cash: 0, transfer: 0, card: 0, voucher: 0 };
  if (sd && typeof sd === 'object') {
    out.cash = Number(sd.cash) || 0; out.transfer = Number(sd.transfer) || 0;
    out.card = Number(sd.card) || 0; out.voucher = Number(sd.voucher) || 0;
    return out;
  }
  const m = String(method || '').toLowerCase();
  if (m.includes('โอน') || m.includes('qr') || m === 'transfer') out.transfer = total;
  else if (m.includes('บัตร') || m === 'card') out.card = total;
  else if (m.includes('voucher')) out.voucher = total;
  else out.cash = total;
  return out;
};

/**
 * สรุปยอดขายรายวันของสาขา
 * @returns {{ [ymd]: { date, bills, total, cash, transfer, card, voucher, cancelBills, cancelTotal, menus: {name: qty}, waste: [] } }}
 */
export function salesByDay(data, branch) {
  const days = {};
  const dayOf = (d) => days[d] || (days[d] = { date: d, bills: 0, total: 0, cash: 0, transfer: 0, card: 0, voucher: 0, cancelBills: 0, cancelTotal: 0, menus: {}, waste: [] });
  if (!data) return days;
  const payMap = {};
  (data.payments || []).forEach(p => { payMap[p.orderNumber] = p; });

  const bills = {};
  const cancelled = {};
  (data.orders || []).forEach(r => {
    if (!r.OrderNumber) return;
    if (branch && !sameBranch(r, branch)) return;
    const isSub = String(r.ItemDetail || '').trim().startsWith('↳');
    if (r.Status === 'cancelled') {
      if (!isSub && !cancelled[r.OrderNumber]) cancelled[r.OrderNumber] = { ts: r.Timestamp, total: Number(r.TotalAmount) || 0 };
      return;
    }
    let b = bills[r.OrderNumber];
    if (!b) b = bills[r.OrderNumber] = { ts: r.Timestamp, total: Number(r.TotalAmount) || 0, status: r.Status, items: [] };
    if (isSub) return;
    let qty = 1;
    const q = parseInt(r.Quantity, 10);
    if (!isNaN(q) && q > 0) qty = q;
    const parsed = parseItemQty(r.ItemDetail);
    if (qty === 1 && parsed.qty > 1) qty = parsed.qty;
    if (parsed.name) b.items.push({ name: parsed.name, qty });
  });

  Object.entries(bills).forEach(([no, b]) => {
    const pay = payMap[no];
    if (String(b.status || '').toLowerCase() !== 'completed' && !pay) return;   // ยังไม่ขาย (บิล QR ที่ยังไม่จ่าย)
    const d = thaiDateOf(b.ts);
    if (!d) return;
    const x = dayOf(d);
    x.bills += 1; x.total += b.total;
    const p = payOf(b.total, pay && pay.paymentMethod, parseSplitDetail(pay && pay.splitDetail));
    x.cash += p.cash; x.transfer += p.transfer; x.card += p.card; x.voucher += p.voucher;
    b.items.forEach(it => { x.menus[it.name] = (x.menus[it.name] || 0) + it.qty; });
  });
  Object.values(cancelled).forEach(c => {
    const d = thaiDateOf(c.ts);
    if (!d) return;
    const x = dayOf(d);
    x.cancelBills += 1; x.cancelTotal += c.total;
  });
  (data.waste || []).forEach(w => {
    if (branch && String(w.branch || '').trim().toLowerCase() !== String(branch).trim().toLowerCase()) return;
    const d = thaiDateOf(w.timestamp);
    if (d) dayOf(d).waste.push(w);
  });
  return days;
}

/** ยอดก่อน VAT (ราคาขายรวม VAT แล้ว) */
export const beforeVat = (total, rate) => {
  const r = Number(rate) > 0 ? Number(rate) : 7;
  return Math.round(total * 100 / (100 + r) * 100) / 100;
};
