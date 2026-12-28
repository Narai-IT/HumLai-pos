// เชื่อมแพลนข้าวมันไก่ (chickenPlan.js — สูตรชุดเดียวกับออฟฟิศ) เข้ากับรายการเตรียมของ POS
// ใช้ร่วมกันทั้งหน้าเว็บ (components/ChickenPlan.jsx) และ API (api/_lib/chickenPlan.js) — ตัวคิดเลขล้วน ๆ
//
// "raw" ในไฟล์นี้ = หน่วยเดียวกับ needOf().raw ของสูตร (ไก่ต้ม/ไก่ทอด/ตับ = กก.ดิบ · ข้าว/ซุป = หม้อ · น้ำจิ้ม = หน่วยที่คีย์)
import { INGREDIENTS, SAUCES, ROUNDS, buildPlan, extraPlan, needOf, prepOf, ceilStep, sauceQty } from './chickenPlan.js';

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
  // ยอดที่ต้องใช้สะสมถึงแต่ละรอบ (raw รวมเผื่อขาด ยังไม่ปัด) — ปัดครั้งเดียวในหน่วยของรายการเตรียม
  // เอายอดที่สูตรปัดเป็น กก.ดิบ แล้วมาแปลงหน่วยแล้วปัดอีกรอบไม่ได้ จะเกินจริง (ตับไก่ต้มลงเป็น กก.สุก)
  const up = 1 + num(settings.buffer) / 100; const scale = plan.sets / plan.avgSets / plan.base.list.length;
  const upto = {}; const needs = ROUNDS.map(r => {
    for (const d of plan.base.list) for (const [h, by] of Object.entries(d.hours)) {
      if (Number(h) >= r.from && Number(h) < r.to) for (const [k, q] of Object.entries(by)) upto[k] = (upto[k] || 0) + q * scale * up;
    }
    return needOf(upto, settings).raw;
  });
  const row = (it, group) => {
    const kg = it.key === 'boiled' ? num(settings.boiledBatchKg) || 1 : 1;
    const m = matched[it.key]; const per = m ? m.raw : kg;
    let made = 0;
    const rounds = needs.map(n => {
      const upto = Math.max(made, ceilStep(Math.max(0, n[it.key] - it.carry) / per, STEP)); const cook = upto - made;
      made = upto; return cook;
    });
    return { key: it.key, group, label: it.label, unit: m ? m.item.unit : it.batchUnit || it.unit, item: m ? m.item : null,
      calc: made, rounds, how: howText(it, settings) + (m && per !== kg ? ` → ลงเป็น ${fmt(Math.max(0, it.need - it.carry) / per)} ${m.item.unit}` : ''), canCarry: true, carryUnit: it.batchUnit && it.batchUnit !== 'หม้อ' ? 'กก.ดิบ' : it.batchUnit || it.unit };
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
 * ของที่ใช้ไปตามสูตรของวันหนึ่ง หน่วยของรายการเตรียมใน POS · day = สรุปของวันนั้นจาก summarizeDays (ไม่มียอด = null)
 *   left (ควรเหลือ) = brought (ยกมา) + have (เตรียมแล้ว) − used (ขายไป × สูตร) − waste (ทิ้ง/โอน) · ติดลบ = ใช้เกินที่บันทึกเตรียม
 *   usedBy = used แยกตามช่วงขายที่แต่ละรอบต้องรองรับ [ถึง 14:00, 14:00–17:00, หลัง 17:00] (ช่วงเดียวกับที่ใช้คิดแผน) รวมกัน = used
 */
export function stockRows({ day, settings, matched, waste = {}, carry = {} }) {
  const used = needOf(day ? day.menu : {}, settings).raw;
  const byRound = ROUNDS.map(r => {
    const menu = {};
    for (const [h, by] of Object.entries(day ? day.hours : {})) if (Number(h) >= r.from && Number(h) < r.to) for (const [k, q] of Object.entries(by)) menu[k] = (menu[k] || 0) + q;
    return needOf(menu, settings).raw;
  });
  return [...INGREDIENTS, ...SAUCES].map((it, i) => {
    const m = matched[it.key]; const group = i < INGREDIENTS.length ? 0 : 1;
    const per = m ? m.raw : it.key === 'boiled' ? num(settings.boiledBatchKg) || 1 : 1;
    const have = (!day ? 0 : group ? sauceQty(day, it) : num(day.prep[it.key])) / per;
    const brought = num(carry[it.key]) / per; const gone = num(waste[it.key]) / per; const u = used[it.key] / per;
    return { key: it.key, group, label: it.label, unit: m ? m.item.unit : it.batchUnit || it.unit, item: m ? m.item : null, per, have, brought, used: u, usedBy: byRound.map(x => x[it.key] / per), waste: gone, left: brought + have - u - gone };
  });
}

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

  const need = needOf(Object.fromEntries(Object.entries(rest).map(([m, q]) => [m, q * k])), settings).raw;
  const up = 1 + num(settings.buffer) / 100;
  const rows = stockRows({ day: today, settings, matched, waste, carry }).map(it => {
    const c = counted[it.key]; const isCounted = c !== undefined && c !== '' && Number.isFinite(Number(c));
    const stock = isCounted ? Math.max(0, Number(c)) : Math.max(0, it.left);
    const want = (need[it.key] / it.per) * up;
    return { ...it, isCounted, stock, want, calc: ceilStep(want - stock, STEP) };
  });
  return { plan, rows, sold, expected, restSets: restSets * k, restRevenue: restSets * k * plan.perSet, rest: Object.fromEntries(Object.entries(rest).map(([m, q]) => [m, q * k])), ratio, k };
}

/**
 * ยอดขายแยกเมนูที่เอาไปแตกเป็นวัตถุดิบ
 * qty = { key: จำนวน } · baht = [ยอดเงินรายเมนูของแต่ละวัน] (จาก API) · scale = ตัวคูณให้เป็นยอดเดียวกับ qty
 * → { menus: [{ key, label, set, qty, baht, uses: { boiled, fried, liver (กก.สุก), rice (กก.สุก), soup (ลิตร) } }], other, adjust, total, uses, batches (uses คิดเป็นสูตร) }
 * other = เมนูที่ไม่มีในสูตร (เครื่องดื่ม …) · adjust = ส่วนลด/ค่าธรรมเนียมที่บิล · รวมทุกบรรทัด = ยอดขายที่จ่ายจริง
 */
export function menuSales({ qty, baht = [], scale = 1, settings }) {
  const money = (k) => baht.reduce((t, d) => t + num(d && d[k]), 0) * scale;
  const pick = (c) => Object.fromEntries(INGREDIENTS.map(i => [i.key, c[i.key]]));
  const menus = settings.menus.filter(m => num(qty[m.key]) > 0).map(m => ({
    key: m.key, label: m.label, set: !!m.set, qty: qty[m.key], baht: money(m.key), uses: pick(needOf({ [m.key]: qty[m.key] }, settings).cooked)
  })).sort((a, b) => Number(b.set) - Number(a.set) || b.qty - a.qty);
  // น้ำหนักเสิร์ฟรวม → จำนวนสูตร (ยังไม่เผื่อขาด ไม่ปัด) · ไก่ทอด/ตับไม่มีขนาดสูตร = กก.ดิบ
  const all = needOf(qty, settings); const kg = num(settings.boiledBatchKg) || 1;
  const batches = {
    boiled: { n: all.raw.boiled / kg, unit: 'สูตร', per: `สูตรละ ${fmt(kg)} กก.ดิบ` }, fried: { n: all.raw.fried, unit: 'กก.ดิบ', per: `yield ${settings.yields.fried}%` },
    liver: { n: all.raw.liver, unit: 'กก.ดิบ', per: `yield ${settings.yields.liver}%` }, rice: { n: all.raw.rice, unit: 'สูตร', per: `สูตรละ ${fmt(settings.riceCookedKg)} กก.สุก` },
    soup: { n: all.raw.soup, unit: 'สูตร', per: `สูตรละ ${fmt(settings.soupPotL)} ลิตร` }
  };
  const other = money('other'); const adjust = money('adjust');
  return { menus, other, adjust, total: menus.reduce((t, m) => t + m.baht, 0) + other + adjust, uses: pick(all.cooked), batches };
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
