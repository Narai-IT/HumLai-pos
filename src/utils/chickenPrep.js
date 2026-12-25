// เชื่อมแพลนข้าวมันไก่ (chickenPlan.js — สูตรชุดเดียวกับออฟฟิศ) เข้ากับรายการเตรียมของ POS
// ใช้ร่วมกันทั้งหน้าเว็บ (components/ChickenPlan.jsx) และ API (api/_lib/chickenPlan.js) — ตัวคิดเลขล้วน ๆ
//
// "raw" ในไฟล์นี้ = หน่วยเดียวกับ needOf().raw ของสูตร (ไก่ต้ม/ไก่ทอด/ตับ = กก.ดิบ · ข้าว/ซุป = หม้อ · น้ำจิ้ม = หน่วยที่คีย์)
import { INGREDIENTS, SAUCES, buildPlan, extraPlan, needOf, prepOf, ceilStep, sauceQty } from './chickenPlan.js';

const num = (v) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
const STEP = 0.5;
const KEYS = [...INGREDIENTS, ...SAUCES].map(c => c.key);

/**
 * ชื่อ + หน่วยของรายการเตรียม → { key, raw } · raw = 1 หน่วยนั้นเท่ากับกี่ raw · ไม่เกี่ยวกับแพลน = null
 * ข้าว/ซุปที่ลงเป็นน้ำหนัก (เช่น ทิ้งข้าว 2 กก.) แปลงเป็นหม้อให้ แล้วบอก byWeight — สูตรของออฟฟิศนับการเตรียมข้าว/ซุปเป็นหม้อเท่านั้น
 */
export function planKeyOf(name, unit, settings) {
  const p = prepOf(unit ? `${name} (${unit})` : name, 1, settings);
  if (!p) return null;
  const sauce = p.key.startsWith('x:') && SAUCES.find(c => p.label.startsWith(c.prefix));
  const key = sauce ? sauce.key : p.key;
  if ((key === 'rice' || key === 'soup') && /กิโล|^กก|ลิตร/.test(unit || '')) {
    return { key, raw: 1 / (key === 'rice' ? settings.riceCookedKg : settings.soupPotL), byWeight: true };
  }
  return { key, raw: p.qty };
}

/** รายการเตรียมของ POS ที่ใช้ลงแผนของแต่ละแถว { key: { item, raw } } · ตรงหลายตัว = ตัวที่สาขาลงบ่อยสุด แล้วค่อยลำดับในหลังบ้าน */
export function matchPrepItems(prepItems, settings, uses = {}) {
  const out = {};
  for (const item of prepItems) {
    const k = planKeyOf(item.name, item.unit, settings);
    if (!k || !(k.raw > 0) || k.byWeight) continue;
    const n = uses[`${item.name}|${item.unit}`] || 0;
    if (!out[k.key] || n > out[k.key].uses) out[k.key] = { item, raw: k.raw, uses: n };
  }
  return out;
}

const fmt = (n) => num(n).toLocaleString('en-US', { maximumFractionDigits: 1 });

function howText(it, s) {
  const y = s.yields[it.key]; const up = `เผื่อ ${s.buffer}% = ${fmt(it.need)}`;
  const left = it.carry > 0 ? ` หักยกมา ${fmt(it.carry)}` : '';
  if (it.key === 'boiled') return `เสิร์ฟ ${fmt(it.cooked)} กก. ÷ ${y}% = ดิบ ${fmt(it.raw)} กก. ${up}${left} ÷ ${s.boiledBatchKg} กก./สูตร = ${fmt(Math.max(0, it.need - it.carry) / s.boiledBatchKg)}`;
  if (y) return `เสิร์ฟ ${fmt(it.cooked)} กก. ÷ ${y}% = ดิบ ${fmt(it.raw)} กก. ${up}${left}`;
  if (it.key === 'rice') return `เสิร์ฟ ${fmt(it.cooked)} กก. ÷ ${s.riceCookedKg} กก./หม้อ = ${fmt(it.raw)} ${up}${left}`;
  if (it.key === 'soup') return `เสิร์ฟ ${fmt(it.cooked)} ลิตร ÷ ${s.soupPotL} ลิตร/หม้อ = ${fmt(it.raw)} ${up}${left}`;
  if (it.unit === 'กก.') return `เสิร์ฟ ${fmt(it.cooked)} กก. ${up}${left}`;
  return `เสิร์ฟ ${fmt(it.cooked * 1000)} กรัม ÷ ${s.sauceG[it.key]} กรัม/${it.unit} = ${fmt(it.raw)} ${up}${left}`;
}

/**
 * แพลนทั้งวัน → แถวพร้อมลงแผน { key, group (0 หลัก / 1 น้ำจิ้ม / 2 อื่น ๆ), label, unit, item, calc, rounds: [เปิดร้าน, บ่าย, สุดท้าย], how }
 * จำนวนเป็นหน่วยของรายการเตรียมใน POS (ต่างจากหน่วยของสูตรได้ เช่น ไก่ต้มลงเป็น กก. → 4 สูตร = 32 กก.) · item = null คือ POS ไม่มีรายการนี้
 */
export function planRows({ days, planDate, excluded, settings, mode, target, carry, matched }) {
  const plan = buildPlan({ days, planDate, excluded, settings, mode, target, carry });
  if (!plan) return { plan: null, rows: [] };
  const row = (it, group) => {
    const kg = it.key === 'boiled' ? num(settings.boiledBatchKg) || 1 : 1;
    const m = matched[it.key]; const per = m ? m.raw : kg;
    let cum = 0; let made = 0;
    const rounds = plan.rounds.map(r => {
      cum += r.cook[it.key] * kg;
      const upto = ceilStep(cum / per, STEP); const cook = upto - made;
      made = upto; return cook;
    });
    return { key: it.key, group, label: it.label, unit: m ? m.item.unit : it.batchUnit || it.unit, item: m ? m.item : null,
      calc: made, rounds, how: howText(it, settings), canCarry: true, carryUnit: it.batchUnit && it.batchUnit !== 'หม้อ' ? 'กก.ดิบ' : it.batchUnit || it.unit };
  };
  const extra = extraPlan(days, planDate, excluded, plan.sets).map(e => {
    const m = matched[e.key];
    return { key: e.key, group: 2, label: e.label, unit: m ? m.item.unit : e.unit, item: m ? m.item : null, calc: e.batches, rounds: [e.batches, 0, 0],
      how: `ไม่มีสูตรต่อชุด ประมาณจากที่สาขาเคยเตรียมต่อชุดที่ขาย = ${fmt(e.est)} ${e.unit}`, canCarry: false, carryUnit: '' };
  });
  return { plan, rows: [...plan.items.map(i => row(i, 0)), ...plan.sauces.map(i => row(i, 1)), ...extra.filter(r => r.calc > 0)] };
}

/** ปรับยอดรวมเอง: ส่วนต่างลงรอบสุดท้ายก่อน ลดเกินรอบสุดท้ายค่อยไล่ลดรอบก่อนหน้า */
export function spreadRounds(rounds, diff) {
  const out = [...rounds];
  if (diff >= 0) { out[2] += diff; return out; }
  for (let i = 2; i >= 0 && diff < 0; i--) { const cut = Math.min(out[i], -diff); out[i] -= cut; diff += cut; }
  return out;
}

// ยอดขายวันนี้ต่างจากค่าเฉลี่ยมากช่วงเช้า ๆ (เพิ่งขายไม่กี่ชุด) ห้ามลากทั้งวันตาม: เริ่มปรับเมื่อถึงเวลานั้นปกติขายได้ 10 ชุด และปรับไม่เกิน 0.5–2 เท่า
const MIN_EXPECTED = 10;
const RATIO_MIN = 0.5; const RATIO_MAX = 2;

/**
 * คิดรอบสุดท้ายจากของที่เหลือ (จำนวนในแถวเป็นหน่วยของรายการเตรียมใน POS)
 *   ควรเหลือ = ยกมา + เตรียมแล้ววันนี้ − ใช้ตามสูตรจากยอดขายจริงวันนี้ − ทิ้ง/โอน  (นับจริง = ใช้ค่าที่นับแทน)
 *   ทำเพิ่ม  = ที่ต้องใช้ตั้งแต่ตอนนี้ถึงปิดร้าน (รวมเผื่อขาด) − ของที่เหลือ  ปัดขึ้นทีละครึ่ง
 * now = ชั่วโมงแบบทศนิยม (15.5 = 15:30) · today = สรุปของวันนี้จาก summarizeDays · waste/carry = { key: raw }
 */
export function lastRound({ days, planDate, excluded, settings, matched, today, waste = {}, carry = {}, counted = {}, now, pace = true }) {
  const plan = buildPlan({ days, planDate, excluded, settings });
  if (!plan) return null;
  // ส่วนของชั่วโมงนั้นที่ผ่านไปแล้ว (0–1)
  const past = (h) => Math.min(1, Math.max(0, now - h));
  const n = plan.base.list.length;
  const rest = {};
  for (const d of plan.base.list) for (const [h, by] of Object.entries(d.hours)) {
    const left = 1 - past(Number(h));
    if (left > 0) for (const [k, q] of Object.entries(by)) rest[k] = (rest[k] || 0) + (q / n) * left;
  }
  const expected = plan.hourly.reduce((t, h) => t + h.sets * past(h.hour), 0);
  const restSets = plan.hourly.reduce((t, h) => t + h.sets * (1 - past(h.hour)), 0);
  const sold = today ? today.sets : 0;
  const ratio = expected >= MIN_EXPECTED ? sold / expected : null;
  const k = pace && ratio !== null ? Math.min(RATIO_MAX, Math.max(RATIO_MIN, ratio)) : 1;

  const used = needOf(today ? today.menu : {}, settings).raw;
  const need = needOf(Object.fromEntries(Object.entries(rest).map(([m, q]) => [m, q * k])), settings).raw;
  const up = 1 + num(settings.buffer) / 100;
  const rows = [...plan.items, ...plan.sauces].map((it, i) => {
    const m = matched[it.key];
    const per = m ? m.raw : it.key === 'boiled' ? num(settings.boiledBatchKg) || 1 : 1;
    const madeRaw = !today ? 0 : i < plan.items.length ? num(today.prep[it.key]) : sauceQty(today, it);
    const have = madeRaw / per; const brought = num(carry[it.key]) / per; const gone = num(waste[it.key]) / per; const u = used[it.key] / per;
    const left = brought + have - u - gone;
    const c = counted[it.key]; const isCounted = c !== undefined && c !== '' && Number.isFinite(Number(c));
    const stock = isCounted ? Math.max(0, Number(c)) : Math.max(0, left);
    const want = (need[it.key] / per) * up;
    return { key: it.key, group: i < plan.items.length ? 0 : 1, label: it.label, unit: m ? m.item.unit : it.batchUnit || it.unit, item: m ? m.item : null, per,
      have, brought, used: u, waste: gone, left, isCounted, stock, want, calc: ceilStep(want - stock, STEP) };
  });
  return { plan, rows, sold, expected, restSets: restSets * k, ratio, k };
}

/** น้ำหนักที่ชั่งได้จริงหน้าร้านของจำนวน raw */
export function weighed(key, raw, s) {
  if (key === 'boiled' || key === 'liver') return `${fmt(raw * s.yields[key] / 100)} กก.สุก`;
  if (key === 'rice') return `${fmt(raw * s.riceCookedKg)} กก.สุก`;
  if (key === 'soup') return `${fmt(raw * s.soupPotL)} ลิตร`;
  return '';
}

/** แปลงแถวบันทึก (ทิ้ง/โอน/เหลือ) เป็น { key: raw } · items = รายการเตรียม (ไว้แปลงหน่วยหน้าทิ้ง) · menuKey = ชื่อเมนูขาย → key ในสูตร */
export function rawOfLogs(logs, items, settings, menuKey) {
  const out = {}; const menus = {};
  const byName = new Map(items.map(i => [i.name, i]));
  for (const r of logs) {
    let q = num(r.qty);
    if (r.itemType === 'ingredient') continue;            // วัตถุดิบดิบในคลัง ไม่ใช่ของที่เตรียมแล้ว
    if (r.itemType === 'menu' && menuKey) {
      const k = menuKey(r.itemName);
      if (k) { menus[k] = (menus[k] || 0) + q; continue; }
    }
    const it = byName.get(r.itemName); let unit = r.unit;
    if (it && it.wasteUnit && unit === it.wasteUnit && unit !== it.unit) {
      if (!(it.wasteFactor > 0)) continue;                 // ไม่รู้อัตราแปลง
      q /= it.wasteFactor; unit = it.unit;
    }
    const k = planKeyOf(r.itemName, unit, settings);
    if (k && KEYS.includes(k.key)) out[k.key] = (out[k.key] || 0) + q * k.raw;
  }
  const byMenu = needOf(menus, settings).raw;
  for (const k of KEYS) if (byMenu[k] > 0) out[k] = (out[k] || 0) + byMenu[k];
  return out;
}
