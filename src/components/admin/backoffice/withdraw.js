// จัดกลุ่มบรรทัดใบเบิกจาก getWithdrawCost — รายวัน / หมวด / ไอเทม (แดชบอร์ด + นับสต๊อก › รายการเบิกแยกไอเทม)
import { apiGet } from './util';

export const CAT_COLORS = { central: '#f97316', food: '#ef4444', veg: '#22c55e', drink: '#0ea5e9', supply: '#a855f7', consume: '#eab308', other: '#64748b' };
export const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
export const money = (n) => (Number(n) || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const qtyFmt = (n) => (Number(n) || 0).toLocaleString('en-US', { maximumFractionDigits: 3 });
export const ddmm = (ymd) => (ymd ? `${ymd.slice(8, 10)}/${ymd.slice(5, 7)}` : '');
export const ddmmyyyy = (ymd) => (ymd ? `${ymd.slice(8, 10)}/${ymd.slice(5, 7)}/${Number(ymd.slice(0, 4)) + 543}` : '');

export const loadWithdraw = (branch, from, to) => apiGet('getWithdrawCost', { branch, from, to });

// รายวัน: { ymd: { date, docs:[invNo], cats:{key: amount}, total } }
export function withdrawByDay(lines) {
  const out = {};
  for (const l of lines || []) {
    const d = out[l.date] || (out[l.date] = { date: l.date, docs: [], cats: {}, total: 0 });
    if (!d.docs.includes(l.invNo)) d.docs.push(l.invNo);
    d.cats[l.cat] = (d.cats[l.cat] || 0) + l.amount;
    d.total += l.amount;
  }
  Object.values(out).forEach(d => { d.total = r2(d.total); Object.keys(d.cats).forEach(k => { d.cats[k] = r2(d.cats[k]); }); });
  return out;
}

// รวมต่อหมวด: { key: amount }
export function withdrawByCat(lines) {
  const out = {};
  for (const l of lines || []) out[l.cat] = (out[l.cat] || 0) + l.amount;
  Object.keys(out).forEach(k => { out[k] = r2(out[k]); });
  return out;
}

// ต่อไอเทม (รหัส + หน่วย): { code, name, unit, cat, qty, amount, docs:Set→count, lastDate, rows:[{date, invNo, qty, price, amount}] }
export function withdrawByItem(lines) {
  const map = new Map();
  for (const l of lines || []) {
    const key = `${l.code}|${l.unit}`;
    let it = map.get(key);
    if (!it) { it = { key, code: l.code, name: l.name, unit: l.unit, cat: l.cat, qty: 0, amount: 0, docs: new Set(), lastDate: '', rows: [] }; map.set(key, it); }
    it.qty += l.qty; it.amount += l.amount; it.docs.add(l.invNo);
    if (l.date > it.lastDate) it.lastDate = l.date;
    it.rows.push({ date: l.date, invNo: l.invNo, qty: l.qty, price: l.price, amount: l.amount });
  }
  return [...map.values()].map(it => ({
    ...it, qty: Math.round(it.qty * 1000) / 1000, amount: r2(it.amount), times: it.docs.size,
    avgPrice: it.qty ? r2(it.amount / it.qty) : 0,
    rows: it.rows.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0)),
  }));
}

// ส่งออก CSV (Excel เปิดได้ ภาษาไทยไม่เพี้ยน)
const esc = (v) => { const s = String(v ?? ''); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
export function downloadCSV(headers, rows, filename) {
  const csv = '﻿' + [headers, ...rows].map(r => r.map(esc).join(',')).join('\r\n');
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8;' }));
  const a = document.createElement('a');
  a.href = url; a.download = filename + '.csv'; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
