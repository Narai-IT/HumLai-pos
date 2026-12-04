import React, { useState, useEffect, useRef, useCallback } from 'react';
import { API_URL } from '../utils/api';
import { printKitchenOrder, getPrinterByType } from '../utils/printerRouting';
import { runAutoPrintNow, getKitchenAutoPrintStatus, sendPrintJob } from '../utils/printServer';

// ── ลูกค้าสแกน QR สั่งอาหาร → เด้งการ์ดที่หน้าขายของสาขานั้น ตั้งแต่ลูกค้าเปิดหน้า QR ชำระเงิน ──
// awaiting = ลูกค้าเปิด QR แล้ว ยังไม่กดแจ้งโอน (การ์ดสีฟ้า) · pending = ลูกค้ากด "ฉันโอนเงินแล้ว" (การ์ดสีส้ม/แดง)
// ทั้งสองแบบกดยืนยันได้ทันทีที่เห็นเงินเข้า ลูกค้าย้อนกลับไปแก้ตะกร้า = การ์ดหายเอง
// หลายโต๊ะพร้อมกัน = การ์ดซ้อนกัน รอนานสุดอยู่บน · การ์ดเต็ม 2 ใบแรก ที่เหลือย่อเป็นแถบ (กดเพื่อขยาย)
// ทุกเครื่องหน้าขายของสาขาเดียวกันเห็นชุดเดียวกัน ใครกดก่อน เครื่องอื่นหายเองในรอบดึงถัดไป
// เสียงเตือนดังต่อเนื่องจนกว่าจะไม่เหลือรายการรอยืนยัน

const POLL_MS = 5000;
// เสียงหนึ่งชุดยาว ~1 วินาที → เริ่มชุดใหม่ทุก 1.25 วินาที = ดังต่อเนื่อง
const RING_EVERY_MS = 1250;
const FULL_CARDS = 2;

const money = (n) => (Number(n) || 0).toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const minutesAgo = (iso) => {
  const t = new Date(iso).getTime();
  if (!Number.isFinite(t)) return '';
  const m = Math.floor((Date.now() - t) / 60000);
  return m <= 0 ? 'เมื่อสักครู่' : `รอมา ${m} นาที`;
};
const clock = (iso) => {
  try { return new Date(iso).toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Bangkok' }) + ' น.'; }
  catch { return ''; }
};
const tableLabel = (p) => {
  const t = String(p.tableNo || '').trim();
  if (!t || t === p.dining || /^(takehome|ทานที่ร้าน|ห่อกลับบ้าน)$/i.test(t)) return p.dining || 'สั่งเอง';
  return /^\d+$/.test(t) ? `โต๊ะ ${t}` : t;
};

// ── เสียงเตือน (สร้างจากเบราว์เซอร์ ไม่ต้องมีไฟล์เสียง) ──
// "ติ๊ง-ต่อง-ติ๊ง" 2 รอบ เสียงแหลมช่วง 1–2 kHz ที่ลำโพงแท็บเล็ต/มือถือเล่นได้ดังที่สุด
// ผ่านตัวบีบเสียง (compressor) ให้ดังเต็มที่โดยไม่แตก
let audioCtx = null;
let master = null;
const getCtx = () => {
  if (!audioCtx) {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    audioCtx = new AC();
    const comp = audioCtx.createDynamicsCompressor();
    comp.threshold.value = -18;
    comp.knee.value = 6;
    comp.ratio.value = 8;
    comp.attack.value = 0.002;
    comp.release.value = 0.15;
    master = audioCtx.createGain();
    master.gain.value = 1;
    // ชดเชยความดังหลังบีบเสียง ให้ยอดเสียงเกือบเต็มสเกล (~0.9) แต่ไม่แตก
    const boost = audioCtx.createGain();
    boost.gain.value = 1.7;
    master.connect(comp).connect(boost).connect(audioCtx.destination);
  }
  return audioCtx;
};
// เบราว์เซอร์ไม่ให้เล่นเสียงจนกว่าจะมีคนแตะจอสักครั้ง — แตะตรงไหนก็ได้ = ปลดล็อก
const unlockAudio = () => {
  const ctx = getCtx();
  if (ctx && ctx.state !== 'running') ctx.resume().catch(() => {});
};
const soundReady = () => !!audioCtx && audioCtx.state === 'running';

const NOTES = [1568, 1175, 1568]; // G6 – D6 – G6
const tone = (ctx, freq, at, len) => {
  // 2 เสียงซ้อน (square + triangle คู่แปด) = ชัดและแหลมกว่า sine เดิมมาก
  [['square', freq, 0.22], ['triangle', freq * 2, 0.35]].forEach(([type, f, vol]) => {
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = type;
    osc.frequency.value = f;
    g.gain.setValueAtTime(0.0001, at);
    g.gain.exponentialRampToValueAtTime(vol, at + 0.01);
    g.gain.setValueAtTime(vol, at + len * 0.6);
    g.gain.exponentialRampToValueAtTime(0.0001, at + len);
    osc.connect(g).connect(master);
    osc.start(at);
    osc.stop(at + len + 0.02);
  });
};
const alarm = () => {
  try {
    const ctx = getCtx();
    if (!ctx) return;
    if (ctx.state !== 'running') ctx.resume().catch(() => {});
    const t0 = ctx.currentTime + 0.05;
    [0, 0.85].forEach(round => NOTES.forEach((f, i) => tone(ctx, f, t0 + round + i * 0.22, 0.18)));
    if (navigator.vibrate) navigator.vibrate([200, 100, 200]);
  } catch { /* เบราว์เซอร์ไม่ให้เล่นเสียง */ }
};

// ใบครัวของบิลที่เพิ่งยืนยัน — ปกติ Print Server (พิมพ์อัตโนมัติ) พิมพ์เอง สั่งให้ดึงเดี๋ยวนี้เลยจะได้ไม่ต้องรอรอบ
// Print Server ยังไม่ได้ตั้งพิมพ์อัตโนมัติ (ไม่มี URL API) หรือเพิ่งเริ่มรอบแรก → เครื่องนี้สั่งพิมพ์เองแทน
// ห้ามสั่งพิมพ์เองถ้ามี Print Server พิมพ์อัตโนมัติอยู่ — ไม่งั้นใบครัวออก 2 ใบ (ใบจากเครื่องนี้ + ใบที่ Print Server ดึงไปพิมพ์เองรอบถัดไป)
const printKitchen = async (payment, allMenu) => {
  const r = await runAutoPrintNow().catch(() => null);
  const res = r && r.result;
  // ติดต่อ Print Server ได้และเปิดพิมพ์อัตโนมัติอยู่ = Print Server พิมพ์ให้ (รอบนี้ไม่สำเร็จ เช่นเน็ตสะดุด ก็ลองเองรอบถัดไป)
  if (res && !('baseline' in res) && !(res.skipped && /URL/.test(res.skipped))) return { success: true };
  // เครื่องนี้ติดต่อ Print Server ตรงไม่ได้ (แท็บเล็ต/มือถือ/หน้าเว็บ https) — ถามระบบว่ามี Print Server ดึงใบครัวสาขานี้อยู่ไหม
  if (!res) {
    const st = await getKitchenAutoPrintStatus();
    if (st && st.active) return { success: true, auto: true };
  }
  const table = String(payment.tableNo || '');
  return printKitchenOrder({
    id: payment.orderNumber,
    orderNumber: payment.orderNumber,
    dining: payment.dining || '',
    customerDetails: { name: `โต๊ะ ${table}`, address: `โต๊ะ ${table}` },
    items: (payment.items || []).map(it => ({
      isFlattened: true,
      name: it.qty > 1 ? `${it.name} (x${it.qty})` : it.name,
      subItems: it.options ? String(it.options).split(', ').filter(Boolean) : []
    }))
  }, allMenu);
};

// ใบเสร็จที่แคชเชียร์ของบิลที่สลิปผ่านอัตโนมัติ — จ่ายด้วยการโอน ไม่เปิดลิ้นชัก (noDrawer)
const money2 = (n) => (Number(n) || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const printSlipReceipt = async (payment) => {
  const printer = getPrinterByType('receipt');
  if (!printer || !printer.ip) return { success: false, error: 'ยังไม่ได้ตั้งเครื่องพิมพ์ใบเสร็จ' };
  const table = String(payment.tableNo || '');
  const orderData = {
    id: payment.orderNumber,
    orderNumber: payment.orderNumber,
    dining: payment.dining || '',
    noDrawer: true,
    paid: true,
    customerDetails: { name: table ? `โต๊ะ ${table}` : (payment.dining || '') },
    items: (payment.items || []).map(it => ({
      isFlattened: true,
      name: it.qty > 1 ? `${it.name} (x${it.qty})` : it.name,
      amount: Number(it.amount) || 0,
      subItems: it.options ? String(it.options).split(', ').filter(Boolean) : []
    })),
    summary: [{ label: 'ชำระโดย', value: 'เงินโอน (ตรวจสลิปอัตโนมัติ)', group: 'pay' }],
    total: money2(payment.total)
  };
  return sendPrintJob({ ip: printer.ip, printerType: 'receipt', orderData }).catch(e => ({ success: false, error: e.message }));
};

// เซิร์ฟเวอร์ตรวจแล้วว่าราคาที่ลูกค้าส่งมาไม่ตรงเมนู (api/_lib/kioskPricing.js)
const isAwaiting = (p) => p && p.status === 'awaiting';
// ลูกค้าแนบสลิปแล้วแต่ตรวจอัตโนมัติไม่ผ่าน (failed) / ตรวจไม่ได้ (error) — api/_lib/slipVerify.js
const slipOf = (p) => (p && p.slip && (p.slip.result === 'failed' || p.slip.result === 'error') ? p.slip : null);
const hasPriceProblem = (p) => !!(p && p.priceCheck && Array.isArray(p.priceCheck.problems) && p.priceCheck.problems.length);

export default function KioskPaymentAlerts({ branchId = '', userName = '', allMenu = [], onApproved }) {
  const [payments, setPayments] = useState([]);
  const [busy, setBusy] = useState({});          // id → 'approve' | 'reject'
  const [expanded, setExpanded] = useState({});  // แถบที่กดขยาย
  const [notice, setNotice] = useState('');
  const hidden = useRef(new Set());              // เพิ่งกดไป — ซ่อนไว้ก่อนระหว่างรอรอบดึงถัดไป
  // พนักงานกด "ซ่อนไว้ก่อน" ระหว่างรอลูกค้าโอน → ย่อเป็นแถบเล็ก ใช้หน้าขาย/พิมพ์ใบอื่นได้ เสียงเงียบ
  // มีโต๊ะใหม่เข้ามา หรือสถานะเปลี่ยน (ลูกค้าแจ้งโอน) → เด้งเต็มจอ + ดังอีกครั้ง
  const [hideSnap, setHideSnap] = useState(null);   // { id: status } ตอนกดซ่อน
  // สลิปผ่านการตรวจอัตโนมัติ (ออกบิลแล้ว ไม่ต้องกด) → แถบเขียวแจ้ง 90 วิ · เครื่องแรกที่เห็นพิมพ์ใบครัว
  const [autoList, setAutoList] = useState([]);
  const autoSeen = useRef(new Set());           // เครื่องนี้จัดการแล้ว (จองพิมพ์/แจ้ง) — ไม่ทำซ้ำทุกรอบ
  const autoGone = useRef(new Set());           // กดปิดแถบแล้ว
  const [slipView, setSlipView] = useState(null);   // { table, url, error } รูปสลิปที่กดดู

  const handleAutoRef = useRef(() => {});
  const load = useCallback(async () => {
    try {
      const res = await fetch(`${API_URL}?action=getPendingKioskPayments&branch=${encodeURIComponent(branchId || '')}`);
      const json = await res.json();
      if (json && json.success && Array.isArray(json.payments)) {
        setPayments(json.payments.filter(p => !hidden.current.has(p.id)));
      }
      if (json && json.success && Array.isArray(json.autoApproved)) handleAutoRef.current(json.autoApproved);
    } catch { /* เน็ตหลุด — รอบหน้าลองใหม่ */ }
  }, [branchId]);

  // บิลที่สลิปผ่านอัตโนมัติ: แจ้งบนจอ 90 วิ (กดปิดได้) · ยังไม่มีใครพิมพ์ใบครัว → จองสิทธิ์ (เครื่องเดียวได้) แล้วพิมพ์
  const allMenuRef = useRef(allMenu);
  const onApprovedRef = useRef(onApproved);
  useEffect(() => { allMenuRef.current = allMenu; onApprovedRef.current = onApproved; });
  useEffect(() => { handleAutoRef.current = (list) => {
    const fresh = list.filter(p => Date.now() - new Date(p.respondedAt).getTime() < 90 * 1000 && !autoGone.current.has(p.id));
    setAutoList(fresh);
    list.forEach(async (p) => {
      if (autoSeen.current.has(p.id)) return;
      autoSeen.current.add(p.id);
      onApprovedRef.current && onApprovedRef.current(p);
      if (p.kitchenBy) return;
      try {
        const res = await fetch(API_URL, { method: 'POST', headers: { 'Content-Type': 'text/plain' },
          body: JSON.stringify({ action: 'claimSlipKitchen', id: p.id, by: userName || 'pos' }) });
        const json = await res.json().catch(() => null);
        if (!json || !json.claimed) return;
        // ใบเสร็จที่แคชเชียร์ก่อน → ปล่อยใบครัว (เซิร์ฟเวอร์พักไว้รอ) → ใบครัว
        const rc = await printSlipReceipt(p);
        await fetch(API_URL, { method: 'POST', headers: { 'Content-Type': 'text/plain' },
          body: JSON.stringify({ action: 'releaseSlipKitchen', id: p.id }) }).catch(() => null);
        const pr = await printKitchen(p, allMenuRef.current);
        const fails = [
          !rc || !rc.success ? `ใบเสร็จ (${(rc && rc.error) || 'เช็กเครื่องพิมพ์'})` : '',
          !pr || !pr.success ? `ใบครัว (${(pr && pr.error) || 'เช็ก Print Server'})` : ''
        ].filter(Boolean);
        if (fails.length) setNotice(`⚠️ ${tableLabel(p)} สลิปผ่านแล้ว (บิล ${p.orderNumber || '-'}) แต่พิมพ์${fails.join(' และ ')}ไม่สำเร็จ — พิมพ์ซ้ำได้ที่โต๊ะนั้น`);
      } catch { autoSeen.current.delete(p.id); }   // เน็ตสะดุด → รอบหน้าลองจองใหม่
    });
  }; });

  // ดูรูปสลิปที่ลูกค้าแนบ (ต้องล็อกอิน · รูปอยู่ในฐานข้อมูลร้าน ไม่ได้เปิดสาธารณะ)
  const openSlip = async (p) => {
    const s = slipOf(p);
    if (!s || !s.checkId) return;
    setSlipView({ table: tableLabel(p), url: '', error: '' });
    try {
      const res = await fetch(`${API_URL}?action=getSlipImage&id=${encodeURIComponent(s.checkId)}`);
      const json = await res.json();
      setSlipView(v => v && { ...v, url: json && json.success ? json.dataUrl : '', error: json && json.success ? '' : ((json && json.error) || 'โหลดรูปไม่ได้') });
    } catch { setSlipView(v => v && { ...v, error: 'โหลดรูปไม่ได้' }); }
  };

  useEffect(() => {
    load();
    const t = setInterval(load, POLL_MS);
    return () => clearInterval(t);
  }, [load]);

  // ปลดล็อกเสียงตั้งแต่พนักงานแตะจอครั้งแรก (ก่อนมีลูกค้าแจ้งโอน) จะได้ดังทันทีตอนมีรายการเข้า
  useEffect(() => {
    window.addEventListener('pointerdown', unlockAudio, true);
    window.addEventListener('keydown', unlockAudio, true);
    return () => {
      window.removeEventListener('pointerdown', unlockAudio, true);
      window.removeEventListener('keydown', unlockAudio, true);
    };
  }, []);

  // เสียงเตือนดังต่อเนื่องไม่หยุด (เว้นแค่ช่วงหายใจสั้น ๆ) จนกว่าจะยืนยัน/ปฏิเสธครบทุกโต๊ะ
  // แท็บที่กำลังเล่นเสียงอยู่ เบราว์เซอร์ไม่หน่วงตัวจับเวลา จึงดังต่อเนื่องแม้สลับไปหน้าอื่น
  const hasPending = payments.length > 0;
  // ยังย่ออยู่ได้เฉพาะตอนทุกโต๊ะเป็นโต๊ะเดิมสถานะเดิมตอนกดซ่อน (ยืนยันโต๊ะใหม่ไปแล้ว → กลับไปย่อโต๊ะเดิมต่อ)
  const minimized = !!hideSnap && hasPending && payments.every(p => hideSnap[p.id] === p.status);
  const hideForNow = () => setHideSnap(Object.fromEntries(payments.map(p => [p.id, p.status])));
  const ringing = hasPending && !minimized;
  useEffect(() => {
    if (!ringing) return undefined;
    alarm();
    const t = setInterval(alarm, RING_EVERY_MS);
    return () => clearInterval(t);
  }, [ringing]);
  // เสียงยังถูกเบราว์เซอร์ปิดอยู่ไหม (ไม่มีใครแตะจอเลยตั้งแต่เปิดหน้า) — โชว์ปุ่มให้กดเปิด
  const [muted, setMuted] = useState(false);
  useEffect(() => {
    if (!hasPending) { setMuted(false); return undefined; }
    const check = () => setMuted(!soundReady());
    const t = setTimeout(check, 400);
    const i = setInterval(check, 2000);
    return () => { clearTimeout(t); clearInterval(i); };
  }, [hasPending]);

  const respond = async (p, approve) => {
    if (busy[p.id]) return;
    // ราคาที่ลูกค้าส่งมาไม่ตรงเมนู — เซิร์ฟเวอร์คิดตามราคาเมนูแล้ว ต้องได้รับเงินครบตามยอดนั้นจริงก่อนยืนยัน
    if (approve && hasPriceProblem(p) && !window.confirm(`⚠️ ราคาที่ลูกค้าส่งมาไม่ตรงกับเมนู\n${p.priceCheck.problems.join('\n')}\n\nกดตกลง = ออกบิลตามราคาเมนู ฿${money(p.total)}\nตรวจในแอปธนาคารว่าได้รับเงินครบ ฿${money(p.total)} แล้วจริงหรือไม่?`)) return;
    if (!approve && !window.confirm(isAwaiting(p)
      ? `ยกเลิกรายการของ ${tableLabel(p)} ยอด ฿${money(p.total)}? (ลูกค้าอาจกำลังโอนอยู่)\nหน้าลูกค้าจะกลับไปที่ตะกร้า ลูกค้ากดชำระใหม่ได้ (การ์ดใหม่จะขึ้นอีกใบ)`
      : `ยืนยันว่ายังไม่ได้รับเงินจาก ${tableLabel(p)} ยอด ฿${money(p.total)}?\nหน้าลูกค้าจะกลับไปที่ตะกร้า ลูกค้ากดชำระใหม่ได้ (การ์ดใหม่จะขึ้นอีกใบ)`)) return;
    setBusy(b => ({ ...b, [p.id]: approve ? 'approve' : 'reject' }));
    setNotice('');
    try {
      const res = await fetch(API_URL, {
        method: 'POST', headers: { 'Content-Type': 'text/plain' },
        body: JSON.stringify({ action: 'respondKioskPayment', id: p.id, approve, by: userName })
      });
      const json = await res.json().catch(() => null);
      if (!json || !json.success) {
        setNotice(`❌ ${tableLabel(p)}: ${(json && json.error) || 'ทำรายการไม่สำเร็จ'}`);
        if (json && /จัดการไปแล้ว/.test(json.error || '')) { hidden.current.add(p.id); setPayments(list => list.filter(x => x.id !== p.id)); }
      } else {
        hidden.current.add(p.id);
        setPayments(list => list.filter(x => x.id !== p.id));
        if (approve) {
          const paid = { ...p, ...(json.payment || {}) };
          setNotice(`✅ ${tableLabel(p)} ยืนยันแล้ว · บิล ${paid.orderNumber || '-'} · กำลังพิมพ์ใบครัว`);
          onApproved && onApproved(paid);
          if (!json.already) {
            const pr = await printKitchen(paid, allMenu);
            setNotice(pr && pr.success
              ? `✅ ${tableLabel(p)} ยืนยันแล้ว · บิล ${paid.orderNumber || '-'} · ส่งใบครัวแล้ว`
              : `⚠️ ${tableLabel(p)} ยืนยันแล้ว (บิล ${paid.orderNumber || '-'}) แต่พิมพ์ใบครัวไม่สำเร็จ: ${(pr && pr.error) || 'เช็ก Print Server'} — พิมพ์ซ้ำได้ที่โต๊ะนั้น`);
          }
        } else {
          setNotice(`${tableLabel(p)}: แจ้งลูกค้าแล้วว่ายังไม่ได้รับเงิน`);
        }
        setTimeout(() => hidden.current.delete(p.id), 30000);
      }
    } catch (e) {
      setNotice(`❌ ${tableLabel(p)}: เชื่อมต่อเซิร์ฟเวอร์ไม่ได้`);
    }
    setBusy(b => { const n = { ...b }; delete n[p.id]; return n; });
  };

  // แถบเขียว: สลิปผ่านอัตโนมัติ (มุมขวาบน) + หน้าต่างดูรูปสลิป — แสดงทุกสถานะของการ์ด
  const extras = (
    <>
      {autoList.length > 0 && (
        <div style={{ position: 'fixed', top: 12, right: 12, zIndex: 3100, display: 'flex', flexDirection: 'column', gap: 8, maxWidth: 'min(420px, calc(100vw - 24px))' }} data-testid="slip-auto-toasts">
          {autoList.map(p => (
            <div key={p.id} style={{ background: '#f0fdf4', border: '2px solid #16a34a', borderRadius: 12, padding: '0.55rem 0.8rem', boxShadow: '0 10px 26px rgba(0,0,0,0.2)', display: 'flex', gap: 10, alignItems: 'flex-start', color: '#14532d' }}>
              <span style={{ fontSize: '1.2rem' }}>✅</span>
              <span style={{ flex: 1, minWidth: 0 }}>
                <b>{tableLabel(p)} · ฿{money(p.total)} · ตรวจสลิปผ่าน</b>
                <span style={{ display: 'block', fontSize: '0.8rem', fontWeight: 600 }}>ออกบิล {p.orderNumber || '-'} · พิมพ์ใบเสร็จและส่งครัวแล้ว · ไม่ต้องกดอะไร · {clock(p.respondedAt)}</span>
              </span>
              <button onClick={() => { autoGone.current.add(p.id); setAutoList(l => l.filter(x => x.id !== p.id)); }} aria-label="ปิด"
                style={{ background: 'none', border: 'none', color: '#166534', cursor: 'pointer', fontSize: '1rem', padding: 0 }}>✕</button>
            </div>
          ))}
        </div>
      )}
      {slipView && (
        <div onClick={() => setSlipView(null)} role="dialog" aria-modal="true" aria-label="รูปสลิป"
          style={{ position: 'fixed', inset: 0, zIndex: 3200, background: 'rgba(15,23,42,0.8)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }}>
          <div onClick={e => e.stopPropagation()} style={{ background: '#fff', borderRadius: 14, padding: 12, maxWidth: 420, width: '100%', maxHeight: '94vh', display: 'flex', flexDirection: 'column', gap: 8 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', fontWeight: 800 }}><span>สลิปที่ลูกค้าแนบ · {slipView.table}</span>
              <button onClick={() => setSlipView(null)} style={{ background: 'none', border: 'none', cursor: 'pointer', fontSize: '1.1rem' }}>✕</button></div>
            {slipView.url ? <img src={slipView.url} alt="สลิปโอนเงิน" style={{ width: '100%', maxHeight: '80vh', objectFit: 'contain', borderRadius: 8 }} />
              : <div style={{ padding: '2rem', textAlign: 'center', color: slipView.error ? '#b91c1c' : '#64748b' }}>{slipView.error || 'กำลังโหลดรูป…'}</div>}
          </div>
        </div>
      )}
    </>
  );

  if (payments.length === 0) {
    return notice ? (<>{extras}
      <div style={{ position: 'fixed', right: 16, bottom: 16, zIndex: 3000, background: '#0f172a', color: '#fff', borderRadius: 12, padding: '0.7rem 1rem', fontWeight: 700, maxWidth: 420, boxShadow: '0 10px 30px rgba(0,0,0,0.3)', display: 'flex', gap: '0.75rem', alignItems: 'center' }}>
        <span style={{ flex: 1 }}>{notice}</span>
        <button onClick={() => setNotice('')} style={{ background: 'none', border: 'none', color: '#94a3b8', cursor: 'pointer', fontSize: '1.1rem' }}>✕</button>
      </div></>
    ) : extras;
  }

  if (minimized) {
    const total = payments.reduce((sum, p) => sum + (Number(p.total) || 0), 0);
    const oldest = payments.reduce((a, p) => (!a || p.requestedAt < a.requestedAt ? p : a), null);
    return (<>{extras}
      <div style={{ position: 'fixed', left: 16, bottom: 16, zIndex: 3000, display: 'flex', flexDirection: 'column', gap: 8, alignItems: 'flex-start', maxWidth: 'min(460px, calc(100vw - 32px))' }}>
        {notice && <div style={{ background: '#0f172a', color: '#fff', borderRadius: 10, padding: '0.5rem 0.8rem', fontWeight: 700, fontSize: '0.85rem', boxShadow: '0 8px 20px rgba(0,0,0,0.25)' }}>{notice}</div>}
        <button onClick={() => setHideSnap(null)} className="kiosk-pay-pill"
          style={{ display: 'flex', alignItems: 'center', gap: 10, background: '#1d4ed8', color: '#fff', border: '3px solid #bfdbfe', borderRadius: 999, padding: '0.6rem 1.1rem', fontWeight: 800, fontSize: '0.95rem', cursor: 'pointer', fontFamily: 'inherit', boxShadow: '0 10px 26px rgba(29,78,216,0.45)', textAlign: 'left' }}>
          <span style={{ fontSize: '1.3rem' }}>🔔</span>
          <span>
            รอลูกค้าโอน {payments.length} โต๊ะ · ฿{money(total)}
            <span style={{ display: 'block', fontSize: '0.76rem', fontWeight: 600, color: '#dbeafe' }}>
              {payments.slice(0, 3).map(tableLabel).join(', ')}{payments.length > 3 ? ` +${payments.length - 3}` : ''} · {oldest ? minutesAgo(oldest.requestedAt) : ''} · แตะเพื่อเปิด
            </span>
          </span>
        </button>
        <style>{'@keyframes kioskPillPulse{0%,100%{box-shadow:0 10px 26px rgba(29,78,216,.45),0 0 0 0 rgba(59,130,246,.55)}50%{box-shadow:0 10px 26px rgba(29,78,216,.45),0 0 0 10px rgba(59,130,246,0)}}.kiosk-pay-pill{animation:kioskPillPulse 1.8s ease-in-out infinite}'}</style>
      </div></>
    );
  }

  const newestId = payments.reduce((a, p) => (!a || p.requestedAt > a.requestedAt ? p : a), null)?.id;

  return (<>{extras}
    <div style={{ position: 'fixed', inset: 0, zIndex: 3000, background: 'rgba(15,23,42,0.5)', display: 'flex', justifyContent: 'center', alignItems: 'flex-start', overflowY: 'auto', padding: '2vh 1rem' }}>
      <div style={{ width: '100%', maxWidth: 540, display: 'flex', flexDirection: 'column', gap: 12, fontFamily: 'inherit', color: '#0f172a' }}>
        <div style={{ background: '#0f172a', color: '#fff', borderRadius: 14, padding: '0.7rem 1rem', display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontWeight: 800 }}>
          <span>🔔 ลูกค้าสั่งผ่าน QR · รอชำระเงิน</span>
          <span style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            <span style={{ background: '#f59e0b', borderRadius: 999, padding: '0.1rem 0.7rem', fontSize: '0.85rem' }}>รอยืนยัน {payments.length} โต๊ะ</span>
            <button onClick={hideForNow} title="ย่อไว้มุมจอ ใช้หน้าขาย/พิมพ์ใบอื่นได้ · มีโต๊ะใหม่จะเด้งขึ้นมาเอง"
              style={{ background: '#fff', color: '#0f172a', border: 'none', borderRadius: 999, padding: '0.25rem 0.8rem', fontWeight: 800, fontSize: '0.82rem', cursor: 'pointer', fontFamily: 'inherit', whiteSpace: 'nowrap' }}>
              ➖ ซ่อนไว้ก่อน
            </button>
          </span>
        </div>
        {muted && (
          <button onClick={() => { unlockAudio(); setTimeout(alarm, 150); setTimeout(() => setMuted(!soundReady()), 500); }}
            style={{ background: '#fef08a', border: '2px solid #ca8a04', borderRadius: 12, padding: '0.7rem 1rem', fontWeight: 800, fontSize: '0.95rem', color: '#713f12', cursor: 'pointer', fontFamily: 'inherit' }}>
            🔇 เบราว์เซอร์ปิดเสียงแจ้งเตือนไว้ — แตะตรงนี้เพื่อเปิดเสียง
          </button>
        )}
        {notice && <div style={{ background: '#fff', borderRadius: 10, padding: '0.55rem 0.8rem', fontWeight: 700, fontSize: '0.88rem' }}>{notice}</div>}

        {payments.map((p, idx) => {
          const isNew = p.id === newestId && payments.length > 1;
          const full = idx < FULL_CARDS || expanded[p.id];
          const flagged = hasPriceProblem(p);
          const waitingQr = isAwaiting(p);
          const sl = slipOf(p);
          const accent = flagged || (sl && sl.result === 'failed') ? '#b91c1c' : waitingQr ? '#2563eb' : isNew ? '#ef4444' : '#f59e0b';
          const stateText = sl ? (sl.result === 'failed' ? '📎 แนบสลิปแล้ว · ตรวจไม่ผ่าน' : '📎 แนบสลิปแล้ว · ตรวจเองด้วย') : waitingQr ? '📱 เปิด QR แล้ว · รอลูกค้าโอน' : '💸 ลูกค้ากดแจ้งโอนแล้ว';
          if (!full) {
            return (
              <button key={p.id} onClick={() => setExpanded(e => ({ ...e, [p.id]: true }))}
                style={{ background: '#fff', borderRadius: 12, padding: '0.65rem 1rem', display: 'flex', justifyContent: 'space-between', alignItems: 'center', border: `2px solid ${accent}`, fontWeight: 800, fontSize: '0.92rem', cursor: 'pointer', fontFamily: 'inherit', color: '#0f172a', textAlign: 'left' }}>
                <span>{p.dining === 'ห่อกลับบ้าน' ? '🛍️' : '🍽️'} {tableLabel(p)} · {p.dining} <span style={{ color: '#64748b', fontWeight: 600, fontSize: '0.8rem' }}>· {sl ? (sl.result === 'failed' ? 'สลิปไม่ผ่าน' : 'แนบสลิปแล้ว') : waitingQr ? 'เปิด QR แล้ว' : 'แจ้งโอนแล้ว'} · {p.items.length} รายการ · {minutesAgo(p.requestedAt)}</span></span>
                <span style={{ color: flagged ? '#b91c1c' : '#ea580c' }}>{flagged ? '⚠️ ราคาไม่ตรง · ' : ''}฿{money(p.total)} ▾</span>
              </button>
            );
          }
          const b = busy[p.id];
          return (
            <div key={p.id} style={{ background: '#fff', borderRadius: 16, overflow: 'hidden', border: `3px solid ${accent}`, boxShadow: '0 12px 30px rgba(0,0,0,0.25)' }}>
              <div style={{ background: accent, color: '#fff', padding: '0.55rem 0.9rem', fontWeight: 900, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span>{isNew ? 'ใหม่ · ' : ''}{tableLabel(p)} · {stateText}</span>
                <span style={{ background: '#fff', color: waitingQr ? '#1d4ed8' : isNew ? '#dc2626' : '#b45309', borderRadius: 999, padding: '0.05rem 0.6rem', fontSize: '0.75rem', whiteSpace: 'nowrap' }}>{minutesAgo(p.requestedAt)}</span>
              </div>
              <div style={{ padding: '0.7rem 0.9rem' }}>
                <div style={{ fontSize: '1.35rem', fontWeight: 900 }}>{tableLabel(p)}{p.dining && tableLabel(p) !== p.dining ? ` · ${p.dining}` : ''}</div>
                <div style={{ color: '#64748b', fontSize: '0.78rem' }}>สั่งผ่าน QR · {waitingQr ? 'เปิดหน้า QR' : 'แจ้งโอน'} {clock(p.requestedAt)}</div>
                {sl && (
                  <div style={{ marginTop: 6, background: sl.result === 'failed' ? '#fef2f2' : '#fffbeb', border: `2px solid ${sl.result === 'failed' ? '#dc2626' : '#f59e0b'}`, borderRadius: 10, padding: '0.5rem 0.65rem', color: sl.result === 'failed' ? '#7f1d1d' : '#78350f', fontSize: '0.84rem' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'flex-start' }}>
                      <span style={{ fontWeight: 900 }}>
                        {sl.result === 'failed' ? `ตรวจสลิปไม่ผ่าน: ${sl.reason || '-'}` : `ลูกค้าแนบสลิปแล้ว แต่ตรวจอัตโนมัติไม่ได้ (${sl.reason || '-'})`}
                      </span>
                      {sl.checkId && (
                        <button onClick={() => openSlip(p)} style={{ flexShrink: 0, background: '#fff', border: '1.5px solid currentColor', color: 'inherit', borderRadius: 8, padding: '0.2rem 0.55rem', fontWeight: 800, fontSize: '0.78rem', cursor: 'pointer', fontFamily: 'inherit' }}>ดูสลิป</button>
                      )}
                    </div>
                    <div style={{ fontWeight: 600, marginTop: 2 }}>เช็กยอดเงินเข้าในแอปธนาคารเอง · ได้รับครบแล้วกด "ได้รับเงินแล้ว"</div>
                  </div>
                )}
                {waitingQr && !sl && (
                  <div style={{ marginTop: 6, background: '#eff6ff', border: '1.5px solid #bfdbfe', borderRadius: 8, padding: '0.4rem 0.6rem', color: '#1e3a8a', fontSize: '0.8rem', fontWeight: 700 }}>
                    ลูกค้ากำลังจะโอน — เห็นเงินเข้าแอปธนาคารครบแล้วกดยืนยันได้เลย ไม่ต้องรอลูกค้ากดแจ้ง
                  </div>
                )}
                <div style={{ marginTop: 6 }}>
                  {p.items.map((it, i) => (
                    <div key={i} style={{ display: 'flex', justifyContent: 'space-between', gap: 8, fontSize: '0.88rem', padding: '0.1rem 0' }}>
                      <span>{it.qty}× {it.name}{it.options ? <span style={{ color: '#64748b' }}> ({it.options})</span> : null}</span>
                      <b>฿{Number(it.amount || 0).toLocaleString()}</b>
                    </div>
                  ))}
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', fontWeight: 900, fontSize: '1.1rem', borderTop: '1px dashed #cbd5e1', marginTop: 6, paddingTop: 6 }}>
                  <span>ยอดที่ต้องได้รับ</span><span style={{ color: '#ea580c' }}>฿{money(p.total)}</span>
                </div>
                {Number(p.total) === 0 && !flagged && (
                  <div style={{ color: '#166534', fontSize: '0.8rem', fontWeight: 700 }}>ไม่ต้องโอน — เมนูราคา 0 / ของฟรี / คูปองครอบคลุมทั้งบิล</div>
                )}
                {flagged && (
                  <div style={{ marginTop: 8, background: '#fef2f2', border: '2px solid #dc2626', borderRadius: 10, padding: '0.55rem 0.7rem', color: '#7f1d1d', fontSize: '0.84rem' }}>
                    <div style={{ fontWeight: 900, fontSize: '0.95rem', color: '#b91c1c' }}>
                      ⚠️ ราคาที่ลูกค้าส่งมาไม่ตรงเมนู{p.priceCheck.claimedTotal != null ? ` — ลูกค้าแจ้ง ฿${money(p.priceCheck.claimedTotal)} · ราคาตามเมนู ฿${money(p.total)}` : ''}
                    </div>
                    <ul style={{ margin: '0.3rem 0 0.3rem 1.1rem', padding: 0 }}>
                      {p.priceCheck.problems.map((x, i) => <li key={i}>{x}</li>)}
                    </ul>
                    <div style={{ fontWeight: 700 }}>ยืนยัน = บิลออกตามราคาเมนู ฿{money(p.total)} · ตรวจยอดเงินเข้าให้ครบก่อน ไม่ครบให้กด "ยังไม่ได้รับเงิน"</div>
                  </div>
                )}
                <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
                  <button disabled={!!b} onClick={() => respond(p, false)}
                    style={{ flex: 1, borderRadius: 10, padding: '0.65rem', fontWeight: 800, fontSize: '0.88rem', border: '1.5px solid #fecaca', background: '#fff', color: '#dc2626', cursor: b ? 'wait' : 'pointer', fontFamily: 'inherit' }}>
                    {b === 'reject' ? 'กำลังส่ง...' : '✕ ยังไม่ได้รับเงิน'}
                  </button>
                  <button disabled={!!b} onClick={() => respond(p, true)}
                    style={{ flex: 1.6, borderRadius: 10, padding: '0.65rem', fontWeight: 800, fontSize: '0.9rem', border: 'none', background: '#16a34a', color: '#fff', cursor: b ? 'wait' : 'pointer', fontFamily: 'inherit' }}>
                    {b === 'approve' ? 'กำลังยืนยัน...' : '✅ ได้รับเงินแล้ว · ส่งเข้าครัว'}
                  </button>
                </div>
              </div>
            </div>
          );
        })}
        <div style={{ color: '#e2e8f0', fontSize: '0.78rem', textAlign: 'center' }}>เช็กยอดเงินเข้าในแอปธนาคารของร้านก่อนกดยืนยัน · ยังไม่โอน กด "ซ่อนไว้ก่อน" แล้วใช้หน้าขาย/พิมพ์ใบอื่นได้</div>
      </div>
    </div></>
  );
}
