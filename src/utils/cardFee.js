// ค่าธรรมเนียมรูดบัตรเครดิต/เดบิต (หลังบ้าน › ตั้งค่าร้าน › รับบัตรเครดิต)
//   settings.cardFee = { enabled, rate } · ปิด = ไม่มีปุ่มบัตรในหน้าชำระเงิน · rate 0 = รับบัตรแต่ไม่ชาร์จ
//   คิดจากยอดสุทธิ (หลังส่วนลด/เซอร์วิส/VAT) ปัดเป็นสตางค์ · บิลที่จ่ายบัตรเก็บ splitDetail = { card, cardFee, cardFeeRate }
//   ยอดบิล = ยอดที่รูดจริง (รวมค่าธรรมเนียม) ให้ตรงกับใบเสร็จ/ใบกำกับภาษี และสลิป EDC

export const DEFAULT_CARD_FEE = { enabled: false, rate: 2.5 };

/** อัตรา % ที่ใช้ หรือ null = ไม่รับบัตร */
export const cardFeeRate = (settings) => {
  const c = settings && settings.cardFee;
  if (!c || !c.enabled) return null;
  const r = Number(c.rate);
  return Number.isFinite(r) && r > 0 ? Math.min(r, 20) : 0;
};

export const cardFeeOf = (amount, rate) => Math.round((Number(amount) || 0) * (Number(rate) || 0)) / 100;

export const fmtRate = (rate) => `${+Number(rate || 0).toFixed(2)}%`;

/** ค่าธรรมเนียมบัตรของบิลจาก splitDetail (object หรือ JSON string) */
export const billCardFee = (sd) => {
  let d = sd;
  if (typeof d === 'string') { try { d = JSON.parse(d); } catch { return 0; } }
  return d && typeof d === 'object' ? Number(d.cardFee) || 0 : 0;
};

const m2 = (n) => (Number(n) || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/**
 * บรรทัดสรุปของใบแจ้งยอด (บัตร) ที่ส่งให้ Print Server
 * base = บรรทัดยอดเดิม (ยอดอาหาร/ส่วนลด/เซอร์วิส/VAT) · grand = ยอดก่อนค่าธรรมเนียม
 */
export const cardBillSummary = (base, grand, fee, rate) => [
  ...base,
  { label: base.length ? 'รวม' : 'ยอดอาหาร', value: m2(grand) },
  { label: `ค่าธรรมเนียมบัตร ${fmtRate(rate)}`, value: m2(fee) },
  { label: 'ชำระโดย', value: 'บัตรเครดิต/เดบิต', group: 'pay' },
  { label: 'จ่ายโอน/เงินสด ไม่มีค่าธรรมเนียม', value: `฿${m2(grand)}`, group: 'pay' }
];
