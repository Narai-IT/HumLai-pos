import React, { useState, useEffect, useRef, useCallback } from 'react';
import QRCode from 'qrcode';
import { X, CheckCircle, ArrowLeft, CreditCard, Ticket, Smartphone, Tag, ChevronRight, Split, Clock, Printer, UserRound, QrCode, Banknote } from 'lucide-react';
import { crmEnabled, lookupMember, maskPhone, crmCall, newCouponRef } from '../utils/crm';
import QrScanner from './QrScanner';
import { isQrCode, scannerChar, useScannerWedge } from '../utils/qrScan';
import { generatePromptPayPayload, generateDynamicQRFromRaw, parseKShopPayload } from '../utils/promptpay';
import { scopedSlipCss } from '../utils/print80mm';
import { getReceiptHeader } from '../utils/printServer';
import { logoHtml, taxBranchText } from '../utils/receiptStyle';
import { menuCategoryLookup, discountAmount as calcDiscount } from '../utils/discount';
import { cardFeeRate, cardFeeOf, fmtRate, cardBillSummary } from '../utils/cardFee';

// discountAmount คิดมาแล้วจาก utils/discount (ส่วนลดเฉพาะหมวด ลดเฉพาะยอดของหมวดนั้น)
const calcCharges = (subtotal, settings = {}, discountAmountIn = 0) => {
  const discountAmount = Math.min(Math.max(0, Number(discountAmountIn) || 0), subtotal);
  const afterDiscount = subtotal - discountAmount;
  const scRate = settings?.serviceCharge?.enabled ? (settings.serviceCharge.rate || 0) : 0;
  const vatRate = settings?.vat?.enabled ? (settings.vat.rate || 0) : 0;
  const sc = Math.round(afterDiscount * scRate) / 100;
  const vatBase = afterDiscount + sc;
  const vat = Math.round(vatBase * vatRate) / 100;
  return { subtotal, discountAmount, afterDiscount, sc, vat, grand: afterDiscount + sc + vat };
};

// แยกจ่ายโอน+บัตร / Voucher+บัตร — ปิดไว้ (ปุ่มบัตรเปิดที่ หลังบ้าน › ตั้งค่าร้าน › รับบัตรเครดิต พร้อมค่าธรรมเนียม) · เปลี่ยนเป็น true เพื่อเปิดกลับ
const CARD_ENABLED = false;
// หน้าแสดง QR ให้ลูกค้าสแกนบนจอพนักงาน — ปิดไว้ ลูกค้าสแกน QR ในใบแจ้งยอดแทน · กด "เงินโอน" = ยืนยันรับเงินแล้ว
const SHOW_STAFF_QR = false;

const CheckoutModal = ({
  tableOrderItems = [], total = 0, orderNumber, tableNo = '',
  onClose, onComplete, lang = 'th',
  // ส่วนลดเลือกที่หน้าขาย (ปุ่มสแกนสมาชิก / ใช้ส่วนลด) ส่งมาเป็น initialDiscount · หน้านี้ไม่มีหน้าเลือกส่วนลดแล้ว
  settings = {}, initialDiscount = null, branchId = '', menu = [],
  // สมาชิกที่สแกนไว้แล้วที่หน้าขาย + รหัสการจองคูปองของบิล (คูปองที่ยิงที่หน้าขาย) → ไม่ต้องสแกนซ้ำ
  initialMember = null, initialCouponRef = null,
  // Voucher ที่ใช้ไว้ที่หน้าขาย (ปุ่ม Voucher) + รหัสการจอง → หน้านี้ใช้ต่อ ไม่ต้องยิงซ้ำ (แก้ไข/เพิ่ม/เอาออกที่หน้าขาย)
  initialVouchers = null, initialVoucherRef = null,
  // ปุ่มรับเงินสด — แสดงเฉพาะแคชเชียร์และแอดมิน/ผู้จัดการ (ร้านรับโอน/QR เป็นหลัก · พนักงานทั่วไปไม่เห็น)
  allowCash = false,
  // พิมพ์ใบแจ้งยอด (บัตร) ให้ลูกค้าดูก่อนรูด — App.handlePrintPreBill (ไม่มี QR)
  onPrintCardBill = null
}) => {
  const [paymentStep, setPaymentStep] = useState('summary');
  // รับส่วนลดที่เลือกมาจากหน้าขายเป็นค่าตั้งต้น พนักงานจะได้ไม่ต้องเลือกซ้ำ
  // (ต้องประกาศก่อนส่วนคูปองสมาชิก ที่ใช้ค่านี้ใน useEffect ด้านล่าง ไม่งั้นพังตอนเปิดหน้าชำระเงิน)
  const [selectedDiscount, setSelectedDiscount] = useState(initialDiscount);
  // ── ระบบสมาชิก: หน้าพนักงานรับเฉพาะสแกน QR บัตรสมาชิก/คูปอง (กล้อง หรือเครื่องยิง QR) · พิมพ์เบอร์/เลขสมาชิกไม่ได้ ──
  const [crmOn, setCrmOn] = useState(false);
  const [member, setMember] = useState(initialMember);
  const [memberBusy, setMemberBusy] = useState(false);
  const [memberErr, setMemberErr] = useState('');
  useEffect(() => { let alive = true; crmEnabled().then(on => { if (alive) setCrmOn(on); }); return () => { alive = false; }; }, []);
  // text = ผลจากกล้อง/เครื่องยิง QR · QR คูปอง (CQ.xxx) ได้ทั้งสมาชิกและคูปองที่ใช้กับบิลนี้
  const findMember = async (text) => {
    const q = String(text || '').trim();
    if (!q || memberBusy) return;
    const fail = (msg) => (member ? setWalletMsg(msg) : setMemberErr(msg));
    if (!isQrCode(q)) return fail('QR นี้ไม่ใช่บัตรสมาชิก/คูปอง · ใช้ได้เฉพาะสแกน QR จากบัตรสมาชิก LINE ของลูกค้า');
    setMemberBusy(true); setMemberErr('');
    const res = await lookupMember(q, branchId);
    setMemberBusy(false);
    if (!res.success) return fail(res.error || 'ค้นหาสมาชิกไม่สำเร็จ');
    if (member && member.id !== res.member.id) return fail(`QR นี้เป็นของ ${res.member.name} (${res.member.id}) ไม่ใช่สมาชิกที่เลือกไว้ กด "เปลี่ยน" ก่อนถ้าจะใช้`);
    if (!member) { setMember(res.member); loadWallet(res.member); }
    const sc = res.scannedCoupon;
    if (sc && sc.usable) pickCoupon(sc, res.member);
    else if (sc) setWalletMsg(`คูปอง ${sc.code}: ${sc.reason} · สะสมแต้มให้สมาชิกแล้ว`);
  };
  const [scanOpen, setScanOpen] = useState(false);
  const findRef = useRef(findMember);
  useEffect(() => { findRef.current = findMember; });
  const onScan = useCallback((text) => { setScanOpen(false); findRef.current(text); }, []);
  // เครื่องยิง QR (พิมพ์เป็นคีย์บอร์ดเร็วมากแล้วกด Enter) · ทำงานตลอดในหน้าสรุปบิล แม้เปิดหน้าต่างกล้องค้างไว้
  useScannerWedge(crmOn && paymentStep === 'summary', (code) => { setScanOpen(false); findRef.current(code); });

  // ── คูปองสมาชิก / แลกแต้ม: คูปองที่เลือกถูกจองไว้กับบิลนี้ (couponRef) จนกว่าจะจ่ายหรือเปลี่ยนใจ ──
  const couponRef = useRef(initialCouponRef || newCouponRef('pos'));
  const completedRef = useRef(false);
  const [wallet, setWallet] = useState(null);
  const [walletMsg, setWalletMsg] = useState('');
  const [couponBusy, setCouponBusy] = useState('');
  // รายการในบิลให้ระบบสมาชิกตรวจคูปองของฟรี/เงื่อนไขสินค้า (แถวตัวเลือก ↳ ไม่นับ)
  const crmItems = tableOrderItems
    .filter(i => i && i.ItemName && !String(i.ItemName).startsWith('↳'))
    .map(i => ({ name: i.ItemName, price: Number(i.ItemPrice) || 0, qty: Number(i.Quantity) || 1, options: i.Options || '' }));
  const loadWallet = async (m = member) => {
    if (!m) return;
    setWalletMsg('');
    const res = await crmCall('crmWallet', { memberId: m.id, subtotal: total, ref: couponRef.current, branchId, items: crmItems });
    if (!res.success) { setWalletMsg(res.error || 'โหลดคูปองไม่สำเร็จ'); return; }
    setWallet(res); setMember(prev => (prev && prev.id === m.id ? { ...prev, points: res.balance } : prev));
    // คูปองที่ใช้กับบิลนี้ (ได้หลายใบ) รวมเป็นส่วนลดเดียว · ระบบสมาชิกคิดและแบ่งรายการในบิลให้แต่ละใบแล้ว
    if (Array.isArray(res.applied)) applyCoupons(res.applied, res.appliedTotal);
    if (res.dropped && res.dropped.length) setWalletMsg('เอาคูปองออกแล้ว: ' + res.dropped.map(d => `${d.title} (${d.reason})`).join(', '));
  };
  const applyCoupons = (list, total) => {
    if (!list.length) { setSelectedDiscount(prev => (prev && prev.crmCoupons ? null : prev)); return; }
    setSelectedDiscount({
      id: 'crm', name: `คูปอง ${list.map(c => c.title).join(' + ')}`, type: 'baht', value: Number(total) || 0,
      crmCoupons: list.map(c => ({ id: String(c.id), code: c.code, title: c.title, discount: Number(c.discount) || 0, cancel: c.cancel || null }))
    });
  };
  const pickCoupon = async (c, m = member) => {
    if (couponBusy) return;
    setCouponBusy('c' + c.id); setWalletMsg('');
    const res = await crmCall('crmReserveCoupon', { memberId: m.id, couponId: c.id, scanProof: c.scanProof, ref: couponRef.current, subtotal: total, branchId, items: crmItems });
    setCouponBusy('');
    if (!res.success) setWalletMsg(res.error || 'ใช้คูปองไม่สำเร็จ');
    loadWallet(m);
  };
  // สมาชิกจากหน้าขาย: โหลดกระเป๋า → ได้คูปองที่จองไว้ที่หน้าขาย (couponRef เดียวกัน) คิดยอดใหม่ตามบิลนี้
  const startedRef = useRef(false);
  useEffect(() => {
    if (startedRef.current || !initialMember) return;
    startedRef.current = true;
    loadWallet(initialMember);
  });   // ไม่ใส่ dependency: startedRef กันให้ทำครั้งเดียวตอนเปิดหน้าต่าง
  // ยกเลิกการแลกแต้ม → คืนแต้มเข้าบัตร (วันหมดอายุเดิม) และถอดออกจากบิล
  const cancelRedeem = async (c) => {
    if (couponBusy || !c.cancel) return;
    if (!window.confirm(`ยกเลิกการแลก "${c.title}"?\nคืน ${Number(c.cancel.restore).toLocaleString()} แต้มเข้าบัตรสมาชิก${c.cancel.lost ? ` (อีก ${c.cancel.lost} แต้มหมดอายุไปแล้ว คืนไม่ได้)` : ''}\nคูปองใบนี้จะใช้ไม่ได้แล้ว`)) return;
    setCouponBusy('v' + c.id); setWalletMsg('');
    const res = await crmCall('crmCancelRedeem', { memberId: member.id, couponId: c.id, branchId });
    setCouponBusy('');
    if (res.success) setWalletMsg(`ยกเลิกการแลกแล้ว คืน ${Number(res.restored).toLocaleString()} แต้ม`);
    else setWalletMsg(res.error || 'ยกเลิกการแลกไม่สำเร็จ');
    loadWallet();
  };
  const removeCoupon = async (c) => {
    if (couponBusy) return;
    setCouponBusy('x' + c.id); setWalletMsg('');
    await crmCall('crmReleaseCoupon', { couponId: c.id, ref: couponRef.current, branchId });
    setCouponBusy('');
    loadWallet();
  };
  // เปลี่ยนจากคูปองเป็นส่วนลดอื่น / ไม่ใช้ส่วนลด → ปล่อยคูปองที่จองไว้ทุกใบ
  const heldCoupons = useRef([]);
  useEffect(() => {
    const now = selectedDiscount && selectedDiscount.crmCoupons ? selectedDiscount.crmCoupons.map(c => c.id) : [];
    heldCoupons.current.filter(id => !now.includes(id)).forEach(id => crmCall('crmReleaseCoupon', { couponId: id, ref: couponRef.current, branchId }));
    heldCoupons.current = now;
  }, [selectedDiscount, branchId]);
  // ปิดหน้าต่างโดยไม่จ่าย → ปล่อยคูปอง (ถ้าปล่อยไม่ทัน ระบบปล่อยเองเมื่อหมดเวลาจอง)
  // คูปองที่จองมาจากหน้าขาย ไม่ปล่อย: กลับไปหน้าขายแล้วยังใช้อยู่
  useEffect(() => () => {
    if (!completedRef.current && !initialCouponRef) heldCoupons.current.forEach(id => crmCall('crmReleaseCoupon', { couponId: id, ref: couponRef.current, branchId }));
  }, [branchId, initialCouponRef]);
  // ส่วนลดของร้านใช้ได้โดยไม่ต้องมีสมาชิก (ปุ่ม "ส่วนลด" ที่หน้าขาย) · คูปองสมาชิกต้องมีสมาชิก (ถอดสมาชิก = เอาคูปองออก)
  const removeMember = () => {
    if (selectedDiscount && selectedDiscount.crmCoupons) setSelectedDiscount(null);
    setMember(null); setWallet(null); setWalletMsg('');
  };

  const [qrApproved, setQrApproved] = useState(true);
  const [approverName] = useState('');
  const [approvalId] = useState('');
  const [approvalStatus, setApprovalStatus] = useState('approved');

  const [pendingComplete, setPendingComplete] = useState(null);
  const [splitTransfer, setSplitTransfer] = useState('');
  const [splitCard, setSplitCard] = useState('');

  // ส่วนลดเฉพาะหมวด: หาหมวดของแต่ละรายการจากชื่อเมนู แล้วลดเฉพาะยอดของหมวดที่เลือกไว้
  const categoriesOf = React.useMemo(() => menuCategoryLookup(menu), [menu]);
  // เมนูเฉพาะสมาชิกในบิล → ต้องยิงบัตรสมาชิกก่อนชำระเงิน
  const memberOnlyInBill = React.useMemo(() => {
    const names = new Set((menu || []).filter(m => m && m.memberOnly === true).map(m => m.name));
    return [...new Set((tableOrderItems || []).map(i => i && i.ItemName).filter(n => names.has(n)))];
  }, [menu, tableOrderItems]);
  // สมาชิกหลุด/ลูกค้าไม่มีบัตรแล้ว แต่เมนูสมาชิกส่งครัวไปแล้ว → พนักงานกดยืนยัน "ปิดบิลโดยไม่ใช้สมาชิก" ได้ (บันทึกไว้ในบันทึกการทำงาน)
  const [skipMember, setSkipMember] = useState(false);
  const memberBlock = memberOnlyInBill.length > 0 && !member && !skipMember;
  const confirmSkipMember = () => {
    if (!window.confirm(`ปิดบิลโดยไม่ใช้สมาชิก?\n\nบิลนี้มีเมนูเฉพาะสมาชิก: ${memberOnlyInBill.join(', ')}\nไม่มีบัตรสมาชิก = ไม่สะสมแต้ม/ไม่ใช้คูปอง และไม่นับโควตาเมนูสมาชิก\nระบบจะบันทึกชื่อพนักงานที่กดไว้ในบันทึกการทำงาน`)) return;
    setSkipMember(true);
  };
  // โควตาเมนูสมาชิกวันนี้ (หลังบ้าน > เมนูสมาชิก) — บิลนี้สั่งเกินที่เหลือ = ชำระเงินไม่ได้
  const [mQuota, setMQuota] = useState(null);
  const mqMemberId = member ? member.id : '';
  const needQuota = memberOnlyInBill.length > 0;
  useEffect(() => {
    let alive = true;
    if (!mqMemberId || !needQuota) { setMQuota(null); return undefined; }
    crmCall('staffMemberQuota', { memberId: mqMemberId, branchId }).then(res => { if (alive && res && res.success) setMQuota(res); });
    return () => { alive = false; };
  }, [mqMemberId, needQuota, branchId]);
  const quotaProblem = React.useMemo(() => {
    if (!mQuota || !mQuota.enabled || !member) return '';
    const byName = new Map((menu || []).filter(m => m && m.memberOnly === true).map(m => [m.name, String(m.id)]));
    const want = {}; let total = 0;
    (tableOrderItems || []).forEach(i => { const id = i && byName.get(i.ItemName); if (id) { const q = Number(i.Quantity) || 1; want[id] = (want[id] || 0) + q; total += q; } });
    for (const [id, q] of Object.entries(want)) {
      const m = mQuota.menus && mQuota.menus[id];
      if (m && m.limit && m.used + q > m.limit) return `${m.name} สั่งได้ ${m.limit} ชิ้นต่อวัน · วันนี้สั่งไปแล้ว ${m.used} · บิลนี้มี ${q}`;
    }
    if (mQuota.total && total > mQuota.total.left) return `เมนูสมาชิกสั่งได้รวม ${mQuota.total.limit} ชิ้นต่อวัน · วันนี้เหลือ ${mQuota.total.left} · บิลนี้มี ${total}`;
    return '';
  }, [mQuota, member, menu, tableOrderItems]);
  const discountLines = tableOrderItems.map(i => ({ name: i.ItemName, amount: (Number(i.ItemPrice) || 0) * (Number(i.Quantity) || 1) }));
  const discountFor = (d) => calcDiscount(d, discountLines, categoriesOf);
  const { subtotal, discountAmount, sc, vat, grand } = calcCharges(total, settings, discountFor(selectedDiscount));
  const hasCharges = sc > 0 || vat > 0;
  const hasDiscount = discountAmount > 0;
  // ── บัตรเครดิต/เดบิต + ค่าธรรมเนียม (หลังบ้าน › ตั้งค่าร้าน) · null = ไม่รับบัตร ──
  const cardRate = cardFeeRate(settings);
  const cardOn = cardRate !== null;
  const cardFee = cardOn ? cardFeeOf(grand, cardRate) : 0;
  const cardTotal = Math.round((grand + cardFee) * 100) / 100;
  const [cardBillMsg, setCardBillMsg] = useState('');
  const [cardBillBusy, setCardBillBusy] = useState(false);


  const promptPayId = settings?.promptPayId || '004000001641684';
  const qrType = settings?.qrType || 'kshop_dynamic';
  const staticQrUrl = settings?.staticQrUrl || '/kshop_qr.png';
  const [qrDataUrl, setQrDataUrl] = useState('');

  const kshopRawPayload = settings?.kshopRawPayload || '00020101021130810016A00000067701011201150107536000315080214KB0000016416840320KPS004KB00000164168431690016A00000067701011301030040214KB0000016416840420KPS004KB00000164168453037645802TH6304A14E';
  const qrShopName = settings?.qrShopName || 'ข้าวมันไก่หำไหล';
  const qrAccountName = settings?.qrAccountName || 'ข้าวมันไก่หำไหล';
  // ยอดที่ต้องโอน: null = ทั้งบิล · ตัวเลข = ส่วนที่เหลือหลังหัก Voucher (QR พร้อมเพย์สร้างตามยอดนี้)
  const [transferDue, setTransferDue] = useState(null);
  const qrAmount = transferDue ?? grand;

  const requestApproval = () => {};

  useEffect(() => {
    if (paymentStep === 'transfer') {
      setQrApproved(true);
      setApprovalStatus('approved');
    } else {
      setQrApproved(true);
      setApprovalStatus('approved');
    }
  }, [paymentStep]);

  useEffect(() => {
    const isDynamic = qrType === 'dynamic' || qrType === 'kshop_dynamic';
    if (!isDynamic || paymentStep !== 'transfer' || qrAmount <= 0) { setQrDataUrl(''); return; }
    let cancelled = false;

    let payload = '';
    if (qrType === 'kshop_dynamic') {
      payload = generateDynamicQRFromRaw(kshopRawPayload, qrAmount);
    } else {
      payload = generatePromptPayPayload(promptPayId, qrAmount);
    }

    if (payload) {
      QRCode.toDataURL(payload, { width: 320, margin: 1, errorCorrectionLevel: 'M' })
        .then(url => { if (!cancelled) setQrDataUrl(url); })
        .catch(() => { if (!cancelled) setQrDataUrl(''); });
    } else {
      setQrDataUrl('');
    }
    return () => { cancelled = true; };
  }, [paymentStep, qrAmount, promptPayId, qrType, kshopRawPayload]);

  const splitTransferN = parseFloat(splitTransfer) || 0;
  const splitCardN = parseFloat(splitCard) || 0;
  const splitSum = Math.round((splitTransferN + splitCardN) * 100) / 100;
  const splitRemaining = Math.round((grand - splitSum) * 100) / 100;
  const splitValid = splitRemaining === 0 && splitSum > 0 && [splitTransferN, splitCardN].filter(v => v > 0).length >= 2;

  // ── Voucher (ใช้แทนเงิน ไม่ใช่ส่วนลด): ยิง QR / พิมพ์รหัส Voucher กระดาษ หรือสแกน QR Voucher ในบัตรสมาชิก LINE ──
  // ระบบสมาชิกตรวจและจองไว้กับบิลนี้ · ตัดเป็นใช้แล้วตอนบันทึกบิล · ยอดขาดจ่ายเพิ่มด้วยโอน/บัตร · ยอดเกินไม่ทอน
  const voucherRef = useRef(initialVoucherRef || newCouponRef('vc'));
  const [vouchers, setVouchers] = useState(() => (Array.isArray(initialVouchers) ? initialVouchers : []));
  const vouchersFromSales = !!initialVoucherRef && Array.isArray(initialVouchers) && initialVouchers.length > 0;
  const [voucherCode, setVoucherCode] = useState('');
  const [voucherBusy, setVoucherBusy] = useState(false);
  const [voucherErr, setVoucherErr] = useState('');
  const [vScanOpen, setVScanOpen] = useState(false);
  const voucherTotal = Math.round(vouchers.reduce((a, v) => a + (Number(v.value) || 0), 0) * 100) / 100;
  const voucherShort = Math.round((grand - voucherTotal) * 100) / 100;   // > 0 = ยังขาด · < 0 = เกิน (ไม่ทอน)
  const addVoucher = async (text) => {
    const code = String(typeof text === 'string' ? text : voucherCode).trim();
    if (!code || voucherBusy) return;
    if (voucherTotal >= grand) { setVoucherErr('ยอด Voucher ครบยอดบิลแล้ว'); return; }
    setVoucherBusy(true); setVoucherErr('');
    const res = await crmCall('crmVoucherCheck', { code, ref: voucherRef.current, branchId });
    setVoucherBusy(false);
    if (!res.success) { setVoucherErr(res.error || 'ตรวจ Voucher ไม่สำเร็จ'); return; }
    const v = res.voucher;
    setVouchers(prev => (prev.some(x => x.id === v.id) ? prev : [...prev, v]));
    setVoucherCode('');
  };
  const removeVoucher = (v) => {
    crmCall('crmVoucherRelease', { voucherId: v.id, ref: voucherRef.current, branchId });
    setVouchers(prev => prev.filter(x => x.id !== v.id));
  };
  const addVoucherRef = useRef(addVoucher);
  useEffect(() => { addVoucherRef.current = addVoucher; });
  const onVoucherScan = useCallback((text) => { setVScanOpen(false); addVoucherRef.current(text); }, []);
  // ยอดที่ Voucher แต่ละใบจ่ายจริง ตามลำดับที่ยิง (ใบสุดท้ายอาจจ่ายไม่เต็มใบ = ส่วนเกินไม่ทอน)
  const voucherAlloc = () => {
    let left = grand;
    return vouchers.map(v => { const amount = Math.round(Math.min(Number(v.value) || 0, Math.max(0, left)) * 100) / 100; left -= amount; return { id: v.id, amount }; }).filter(x => x.amount > 0);
  };
  // ปิดหน้าต่างโดยไม่จ่าย → ปล่อย Voucher ที่จองไว้ (ปล่อยไม่ทันระบบปล่อยเองเมื่อหมดเวลาจอง)
  const heldVouchers = useRef([]);
  useEffect(() => { heldVouchers.current = vouchers.map(v => v.id); }, [vouchers]);
  useEffect(() => () => {
    // Voucher ที่มาจากหน้าขาย หน้าขายเป็นเจ้าของการจอง (กลับไปหน้าขายแล้วยังใช้อยู่) → ไม่ปล่อยที่นี่
    if (!completedRef.current && !initialVoucherRef) heldVouchers.current.forEach(id => crmCall('crmVoucherRelease', { voucherId: id, ref: voucherRef.current, branchId }));
  }, [branchId, initialVoucherRef]);
  // rest = วิธีจ่ายส่วนที่ขาด ('transfer' | 'card') · ไม่ส่ง = Voucher ครบยอด
  const handleVoucherPay = (rest) => {
    if (!vouchers.length) return;
    if (voucherShort <= 0) { setPendingComplete({ method: 'Voucher', details: { voucher: grand } }); setPaymentStep('success'); return; }
    const details = { voucher: voucherTotal, [rest]: voucherShort };
    setPendingComplete({ method: 'แยกจ่าย', details });
    if (rest === 'transfer' && SHOW_STAFF_QR) { setTransferDue(voucherShort); setPaymentStep('transfer'); } else setPaymentStep('success');
  };


  // เงินโอน/QR: กดยืนยันรับเงินแล้วบันทึกบิล + พิมพ์ใบเสร็จทันที ไม่ต้องผ่านหน้าพรีวิว
  // (หน้าพรีวิวยังไม่ได้บันทึกบิล — ปิดหน้าต่างทิ้งที่หน้านั้น = บิลไม่ถูกบันทึก)
  // ตั้งวิธีชำระก่อน แล้วให้ useEffect ด้านล่างปิดบิลหลังค่าในหน้าจออัปเดตแล้ว ใบเสร็จจะได้มีวิธีชำระที่ถูก
  const [autoFinish, setAutoFinish] = useState(false);
  const confirmTransferAndFinish = () => {
    if (transferDue === null) setPendingComplete({ method: 'เงินโอน' });   // ไม่ใช่แยกจ่าย Voucher + โอน (ตั้งวิธีชำระไว้แล้ว)
    setPaymentStep('success');
    setAutoFinish(true);
  };

  const handleConfirmSplit = () => {
    if (!splitValid) return;
    const details = { transfer: splitTransferN, card: splitCardN };
    setPendingComplete({ method: 'แยกจ่าย', details });
    setPaymentStep('success');
  };

  const PAY_PART = { voucher: 'Voucher', transfer: 'โอน', card: 'บัตร', cash: 'สด' };
  const pd = pendingComplete?.details;
  const paidMethod = (pendingComplete?.method || '') + (pd && pendingComplete?.method === 'แยกจ่าย'
    ? ' (' + Object.entries(pd).filter(([, v]) => Number(v) > 0).map(([k, v]) => `${PAY_PART[k] || k} ฿${Number(v).toLocaleString()}`).join(' + ') + ')' : '');
  const voucherCodes = pd && pd.voucher > 0 ? vouchers.map(v => v.code).join(', ') : '';
  // จ่ายบัตร: ค่าธรรมเนียมที่เก็บจริง → ยอดสุทธิในใบเสร็จ/ยอดบิล = ยอดรูดบัตร
  const paidFee = pd && Number(pd.cardFee) > 0 ? Number(pd.cardFee) : 0;
  const payTotal = Math.round((grand + paidFee) * 100) / 100;
  // แถววิธีชำระ — กระดาษกว้าง 32 ตัวอักษร แยกจ่ายจึงพิมพ์ทีละบรรทัด (บรรทัดเดียว "แยกจ่าย (Voucher ฿100 + โอน ฿68)" ยาวเกิน)
  const paymentRows = () => {
    const out = [];
    const m2 = (n) => (Number(n) || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    if (pd && pendingComplete?.method === 'แยกจ่าย') {
      out.push({ label: 'ชำระโดย', value: 'แยกจ่าย', group: 'pay' });
      (pd.voucher > 0 ? voucherAlloc() : []).forEach(a => {
        const v = vouchers.find(x => x.id === a.id);
        out.push({ label: ` Voucher ${v ? v.code : ''}`.trimEnd(), value: m2(a.amount), group: 'pay' });
      });
      Object.entries(pd).filter(([k, v]) => k !== 'voucher' && Number(v) > 0)
        .forEach(([k, v]) => out.push({ label: ` ${PAY_PART[k] || k}`, value: m2(v), group: 'pay' }));
    } else if (paidMethod) {
      out.push({ label: 'ชำระโดย', value: paidMethod, group: 'pay' });
      if (voucherCodes) out.push({ label: 'Voucher', value: voucherCodes, group: 'pay' });
    }
    return out;
  };
  // no = เลขที่บิล (เซิร์ฟเวอร์ออกตอนบันทึก) · abb=false = ใบเสร็จธรรมดา ใช้ตอนยังบันทึกบิลไม่สำเร็จ
  const buildReceiptHtml = (no = orderNumber, abb = true) => {
    const now = new Date().toLocaleString('th-TH', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
    // หัวใบตามสาขา (หลังบ้าน > สาขา) — มีเลขผู้เสียภาษี = ใบกำกับภาษีอย่างย่อ เหมือนที่ Print Server พิมพ์
    const esc = (v) => String(v || '').trim().replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const h = getReceiptHeader() || {};
    const isAbb = abb && !!esc(h.taxId);
    const rows = (tableOrderItems || []).map(it => {
      const qty = Number(it.Quantity) || 1;
      const price = (Number(it.ItemPrice) || 0) * qty;
      // ชื่อ/ตัวเลือก/หมายเหตุมาจากที่คนพิมพ์ (รวมหมายเหตุที่ลูกค้าพิมพ์เองในหน้าสแกนสั่ง) — ต้อง escape ก่อนใส่เป็น HTML
      const name = esc(it.ItemName);
      const opt = it.Options ? `<div class="opt">${esc(it.Options)}</div>` : '';
      return `<div class="it"><div class="row"><span>${qty}× ${name}</span><span>฿${price.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span></div>${opt}</div>`;
    }).join('');
    const line = (k, v, cls = '') => `<div class="row ${cls}"><span>${k}</span><span>${v}</span></div>`;
    const rate = Number(h.vatRate) > 0 ? Number(h.vatRate) : 7;
    const vatable = Math.round(payTotal * 100 / (100 + rate) * 100) / 100;
    const m2 = (n) => n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    // รายละเอียดที่แสดงตั้งได้ที่ หลังบ้าน > ใบเสร็จ · ใบกำกับภาษีอย่างย่อต้องมีชื่อผู้ขายเสมอ (ม.86/6)
    const showName = h.showName !== false || isAbb;
    const headLines = [
      ...(h.showAddress !== false ? esc(h.address).split(/\r?\n/).map(x => x.trim()).filter(Boolean) : []),
      h.phone && h.showPhone !== false ? `โทร ${esc(h.phone)}` : '',
      isAbb ? `เลขผู้เสียภาษี ${esc(h.taxId)}` : '',
      isAbb ? taxBranchText(h.taxBranch) : '',
      isAbb && esc(h.posId) ? `POS ID: ${esc(h.posId)}` : ''
    ].filter(Boolean).map(x => `<div class="c sm">${x}</div>`).join('');
    const legal = isAbb && esc(h.legalName) && esc(h.legalName) !== esc(h.name) ? `<div class="c sm">${esc(h.legalName)}</div>` : '';
    const payHtml = paymentRows().map(r => line(esc(r.label), esc(r.value))).join('')
      + (member ? line('สมาชิก', esc(member.id)) : '');
    return `
      ${logoHtml(h)}
      ${showName ? `<div class="c xl">${esc(h.name) || 'ข้าวมันไก่หำไหล'}</div>` : ''}
      ${legal}
      ${headLines}
      <div class="hr"></div>
      ${isAbb ? '<div class="c lg">ใบกำกับภาษีอย่างย่อ</div><div class="c sm">TAX INVOICE (ABB)</div>' : '<div class="c sm">ใบเสร็จรับเงิน / RECEIPT</div>'}
      <div class="hr"></div>
      ${line('เลขที่ ' + (esc(no) || '-'), tableNo ? 'โต๊ะ ' + esc(tableNo) : '')}
      ${line('วันที่', now)}
      <div class="hr"></div>
      ${rows}
      <div class="hr"></div>
      ${(hasDiscount || hasCharges) ? line('ยอดอาหาร', `฿${subtotal.toLocaleString()}`) : ''}
      ${hasDiscount ? line(`ส่วนลด ${esc(selectedDiscount?.name)}`, `-฿${discountAmount.toLocaleString()}`) : ''}
      ${sc > 0 ? line(`เซอร์วิสชาร์จ ${settings.serviceCharge.rate}%`, `+฿${sc.toLocaleString()}`) : ''}
      ${vat > 0 ? line(`VAT ${settings.vat.rate}%`, `+฿${vat.toLocaleString()}`) : ''}
      ${paidFee > 0 ? line((hasDiscount || hasCharges) ? 'รวม' : 'ยอดอาหาร', `฿${m2(grand)}`) + line(`ค่าธรรมเนียมบัตร ${fmtRate(pd.cardFeeRate)}`, `+฿${m2(paidFee)}`) : ''}
      <div class="hr"></div>
      <div class="row tot"><span>ยอดสุทธิ</span><span>฿${m2(payTotal)}</span></div>
      <div class="hr"></div>
      ${isAbb ? `${line('มูลค่าสินค้าเสียภาษี', m2(vatable))}${line(`ภาษีมูลค่าเพิ่ม ${rate}%`, m2(Math.round((payTotal - vatable) * 100) / 100))}<div class="c sm">ราคารวมภาษีมูลค่าเพิ่มแล้ว (VAT Included)</div><div class="hr"></div>` : ''}
      ${payHtml ? payHtml + '<div class="hr"></div>' : ''}
      <div class="c sm">${esc(h.footer) || 'ขอบคุณที่ใช้บริการ'}</div>
    `;
  };

  // ── ใบเสร็จสำหรับเครื่องพิมพ์ความร้อน (Print Server) — ข้อมูลชุดเดียวกับพรีวิว ──
  const money2 = (n) => (Number(n) || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const buildReceiptOrder = (no = orderNumber) => {
    const summary = [];
    if (hasDiscount || hasCharges) summary.push({ label: 'ยอดอาหาร', value: money2(subtotal) });
    if (hasDiscount) summary.push({ label: `ส่วนลด ${selectedDiscount?.name || ''}`.trim(), value: `-${money2(discountAmount)}` });
    if (sc > 0) summary.push({ label: `เซอร์วิสชาร์จ ${settings.serviceCharge.rate}%`, value: money2(sc) });
    if (vat > 0) summary.push({ label: `VAT ${settings.vat.rate}%`, value: money2(vat) });
    if (paidFee > 0) {
      summary.push({ label: summary.length ? 'รวม' : 'ยอดอาหาร', value: money2(grand) });
      summary.push({ label: `ค่าธรรมเนียมบัตร ${fmtRate(pd.cardFeeRate)}`, value: money2(paidFee) });
    }
    // วิธีชำระ / สมาชิก = group 'pay' → Print Server พิมพ์ต่อท้ายหลังส่วนภาษี (รุ่นเก่าพิมพ์ในสรุปยอดเหมือนเดิม)
    summary.push(...paymentRows());
    if (member) summary.push({ label: 'สมาชิก', value: `${member.id}${member.phone ? ' ' + maskPhone(member.phone) : ''}`, group: 'pay' });
    return {
      id: no,
      orderNumber: no || '-',
      customerDetails: { name: tableNo ? `โต๊ะ ${tableNo}` : '' },
      items: (tableOrderItems || []).map(it => {
        const qty = Number(it.Quantity) || 1;
        return {
          isFlattened: true,
          name: qty > 1 ? `${it.ItemName} (x${qty})` : it.ItemName,
          amount: (Number(it.ItemPrice) || 0) * qty,
          subItems: it.Options ? String(it.Options).split(', ').filter(Boolean) : []
        };
      }),
      summary,
      total: money2(payTotal),
      paid: true
    };
  };

  // ปิดบิล — เลขที่บิล (= เลขที่ใบกำกับภาษีอย่างย่อ) ออกโดยเซิร์ฟเวอร์ตอนบันทึก หน้าหลักจึงเป็นคนพิมพ์ใบเสร็จหลังได้เลข
  // print = กดปุ่มพิมพ์ใบเสร็จ: เครื่องที่ยังไม่ได้ตั้งเครื่องพิมพ์ใช้หน้าต่างพิมพ์ของเบราว์เซอร์แทน
  const finalizeComplete = (print = false) => {
    // กดซ้ำเร็ว ๆ = บิลเดียว
    if (completedRef.current) return;
    const pc = pendingComplete || { method: 'เงินสด' };
    completedRef.current = true;
    const crmCoupon = member && selectedDiscount && selectedDiscount.crmCoupons
      ? { ids: selectedDiscount.crmCoupons.map(c => c.id), ref: couponRef.current, discount: discountAmount,
          // ยอดแยกทีละใบ → หลังบ้าน > รายงาน > ส่วนลด
          list: selectedDiscount.crmCoupons.map(c => ({ id: c.id, code: c.code, title: c.title, discount: c.discount })) } : null;
    const usedVouchers = pc.details && pc.details.voucher > 0 ? { list: voucherAlloc(), ref: voucherRef.current } : null;
    // สแกน Voucher ไว้แต่สุดท้ายจ่ายวิธีอื่น → ปล่อยคืน
    if (!usedVouchers) vouchers.forEach(v => crmCall('crmVoucherRelease', { voucherId: v.id, ref: voucherRef.current, branchId }));
    const fee = pc.details && Number(pc.details.cardFee) > 0 ? Number(pc.details.cardFee) : 0;
    onComplete(Math.round((grand + fee) * 100) / 100, pc.method, pc.details, { print, receiptOrder: buildReceiptOrder(), buildReceiptHtml, member, discountAmount, discountName: selectedDiscount ? selectedDiscount.name : '', crmCoupon, vouchers: usedVouchers, memberSkipped: !member && memberOnlyInBill.length > 0 ? memberOnlyInBill : null });
  };

  useEffect(() => {
    if (!autoFinish || !pendingComplete) return;
    setAutoFinish(false);
    finalizeComplete(true);
  }, [autoFinish, pendingComplete]); // eslint-disable-line react-hooks/exhaustive-deps

  // ใบแจ้งยอด (บัตร): รายการ + ค่าธรรมเนียม + ยอดรูดบัตร · ไม่มี QR
  const printCardBill = async () => {
    if (!onPrintCardBill || cardBillBusy) return;
    const base = [];
    if (hasDiscount || hasCharges) base.push({ label: 'ยอดอาหาร', value: money2(subtotal) });
    if (hasDiscount) base.push({ label: `ส่วนลด ${selectedDiscount?.name || ''}`.trim(), value: `-${money2(discountAmount)}` });
    if (sc > 0) base.push({ label: `เซอร์วิสชาร์จ ${settings.serviceCharge.rate}%`, value: money2(sc) });
    if (vat > 0) base.push({ label: `VAT ${settings.vat.rate}%`, value: money2(vat) });
    const r = buildReceiptOrder();
    setCardBillBusy(true); setCardBillMsg('');
    try {
      const res = await onPrintCardBill({
        orderNumber: tableNo ? `โต๊ะ ${tableNo}` : orderNumber,
        customerDetails: r.customerDetails, items: r.items,
        summary: cardBillSummary(base, grand, cardFee, cardRate),
        total: money2(cardTotal), totalAmount: cardTotal, cardBill: true
      });
      setCardBillMsg(res && res.printed ? '✅ พิมพ์ใบแจ้งยอด (บัตร) แล้ว' : `❌ พิมพ์ไม่สำเร็จ${res && res.error ? `: ${res.error}` : ''}`);
    } finally { setCardBillBusy(false); }
  };

  const PriceBreakdown = ({ compact = false, withCardFee = false }) => (
    <div style={{
      background: '#f8fafc', border: '1px solid #e2e8f0',
      borderRadius: '12px', padding: compact ? '0.85rem 1rem' : '1rem 1.25rem',
      marginBottom: compact ? '0.75rem' : '1.5rem'
    }}>
      {!compact && (
        <h4 style={{ marginBottom: '0.75rem', color: '#64748b', fontSize: '0.85rem', textTransform: 'uppercase', letterSpacing: '0.06em', fontWeight: '700' }}>
          {lang === 'th' ? 'สรุปรายการ' : 'Order Summary'}
        </h4>
      )}
      {!compact && tableOrderItems.map((item, idx) => {
        const itemSubtotal = (Number(item.ItemPrice) || 0) * (Number(item.Quantity) || 1);
        return (
          <div key={idx} style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.92rem', marginBottom: '0.45rem', color: '#0f172a' }}>
            <div>
              <span style={{ fontWeight: '800', color: '#ea580c', marginRight: '6px' }}>{Number(item.Quantity) || 1}×</span>
              <span style={{ fontWeight: '700' }}>{lang === 'th' ? item.ItemName : (item.ItemNameEn || item.ItemName)}</span>
              {item.Options && (
                <div style={{ fontSize: '0.78rem', color: '#475569', paddingLeft: '1.5rem', fontWeight: 500 }}>{item.Options}</div>
              )}
            </div>
            <span style={{ fontWeight: '800' }}>฿{itemSubtotal.toLocaleString()}</span>
          </div>
        );
      })}

      <div style={{
        borderTop: '1px solid #cbd5e1',
        marginTop: compact ? 0 : '0.75rem', paddingTop: '0.6rem',
        display: 'flex', flexDirection: 'column', gap: '0.35rem', fontSize: '0.9rem'
      }}>
        {(hasDiscount || hasCharges) && (
          <div style={{ display: 'flex', justifyContent: 'space-between', color: '#475569', fontWeight: '600' }}>
            <span>{lang === 'th' ? 'ยอดอาหาร' : 'Subtotal'}</span>
            <span style={{ color: '#0f172a', fontWeight: '700' }}>฿{subtotal.toLocaleString()}</span>
          </div>
        )}
        {hasDiscount && (
          <div style={{ display: 'flex', justifyContent: 'space-between', color: '#dc2626', fontWeight: '600' }}>
            <span style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
              <Tag size={13} /> {lang === 'th' ? `ส่วนลด: ${selectedDiscount.name}` : `Discount: ${selectedDiscount.name}`}
            </span>
            <span style={{ fontWeight: '800' }}>-฿{discountAmount.toLocaleString()}</span>
          </div>
        )}
        {sc > 0 && (
          <div style={{ display: 'flex', justifyContent: 'space-between', color: '#d97706', fontWeight: '600' }}>
            <span>{lang === 'th' ? `เซอร์วิชชาร์จ ${settings.serviceCharge.rate}%` : `Service Charge ${settings.serviceCharge.rate}%`}</span>
            <span style={{ fontWeight: '700' }}>+฿{sc.toLocaleString()}</span>
          </div>
        )}
        {vat > 0 && (
          <div style={{ display: 'flex', justifyContent: 'space-between', color: '#2563eb', fontWeight: '600' }}>
            <span>{lang === 'th' ? `VAT ${settings.vat.rate}%` : `VAT ${settings.vat.rate}%`}</span>
            <span style={{ fontWeight: '700' }}>+฿{vat.toLocaleString()}</span>
          </div>
        )}
        <div style={{
          display: 'flex', justifyContent: 'space-between', fontWeight: '800', fontSize: '1.15rem',
          borderTop: (hasDiscount || hasCharges) ? '1px solid #cbd5e1' : 'none',
          paddingTop: (hasDiscount || hasCharges) ? '0.45rem' : 0
        }}>
          <span style={{ color: '#0f172a' }}>{lang === 'th' ? 'รวมทั้งสิ้น' : 'Grand Total'}</span>
          <span style={{ color: '#ea580c', fontSize: '1.35rem', fontWeight: '900' }}>฿{grand.toLocaleString()}</span>
        </div>
        {withCardFee && cardOn && (
          <>
            <div style={{ display: 'flex', justifyContent: 'space-between', color: '#b45309', fontWeight: '700' }}>
              <span>{lang === 'th' ? `ค่าธรรมเนียมบัตร ${fmtRate(cardRate)}` : `Card fee ${fmtRate(cardRate)}`}</span>
              <span>+฿{money2(cardFee)}</span>
            </div>
            <div data-testid="card-total" style={{ display: 'flex', justifyContent: 'space-between', fontWeight: '900', fontSize: '1.15rem', borderTop: '1px dashed #cbd5e1', paddingTop: '0.45rem' }}>
              <span>{lang === 'th' ? 'ยอดรูดบัตร' : 'Card total'}</span>
              <span style={{ color: '#b45309', fontSize: '1.35rem' }}>฿{money2(cardTotal)}</span>
            </div>
          </>
        )}
      </div>
    </div>
  );

  // แตะนอกกรอบปิดได้เฉพาะหน้าสรุปบิล — ระหว่างรับเงิน/แนบสลิป แตะพลาดแล้วหน้าหายไปพร้อมยอดที่กรอก
  return (
    <div className="modal-overlay" onClick={paymentStep === 'summary' ? onClose : undefined}>
      <div className="modal-content" onClick={e => e.stopPropagation()} style={{ background: '#ffffff', borderRadius: '20px', color: '#0f172a', maxHeight: '92vh', overflowY: 'auto', border: '1px solid #e2e8f0', boxShadow: '0 20px 50px rgba(0,0,0,0.2)' }}>

        {/* ── Step 1: Summary ── */}
        {paymentStep === 'summary' && (
          <>
            <div className="modal-header">
              <h2 className="modal-title" style={{ color: '#0f172a', fontWeight: '800' }}>{lang === 'th' ? 'สรุปบิล' : 'Bill Summary'}</h2>
              <button className="close-btn" onClick={onClose}><X size={24} color="#0f172a" /></button>
            </div>
            <div style={{ maxHeight: '300px', overflowY: 'auto', marginBottom: '1rem' }}>
              <PriceBreakdown />
            </div>
            {crmOn && <QrScanner open={scanOpen} onResult={onScan} onClose={() => setScanOpen(false)} title={member ? 'สแกน QR คูปอง' : 'สแกน QR บัตรสมาชิก / คูปอง'} />}
            {crmOn && (
              <div style={{ border: '1px solid #e2e8f0', borderRadius: '12px', padding: '0.75rem 1rem', marginBottom: '1rem', background: member ? '#f0fdf4' : '#ffffff' }}>
                {member ? (
                  <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                    <UserRound size={22} color="#16a34a" />
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontWeight: 800 }}>{member.name} <span style={{ color: '#64748b', fontWeight: 600 }}>· {member.id}</span></div>
                      <div style={{ fontSize: '0.85rem', color: '#475569' }}>
                        {lang === 'th' ? 'แต้มคงเหลือ' : 'Points'} {Number(member.points || 0).toLocaleString()}{member.tier ? ` · ${member.tier}` : ''}{member.phone ? ` · ${member.phone}` : ''}
                      </div>
                    </div>
                    <button type="button" onClick={removeMember} style={{ border: '1px solid #cbd5e1', background: '#fff', borderRadius: '8px', padding: '6px 10px', fontWeight: 700 }}>
                      {lang === 'th' ? 'เปลี่ยน' : 'Change'}
                    </button>
                  </div>
                ) : null}
                {member && (
                  <div style={{ marginTop: '0.6rem' }}>
                    <button type="button" onClick={() => setScanOpen(true)} disabled={memberBusy}
                      style={{ display: 'flex', alignItems: 'center', gap: '6px', border: '1px dashed #94a3b8', background: '#fff', borderRadius: '8px', padding: '6px 10px', fontWeight: 700, marginBottom: '6px', cursor: 'pointer' }}>
                      <QrCode size={16} /> {memberBusy ? '…' : (lang === 'th' ? 'สแกน QR คูปอง' : 'Scan coupon QR')}
                    </button>
                    {!wallet && !walletMsg && <div style={{ fontSize: '0.85rem', color: '#64748b' }}>กำลังโหลดคูปอง…</div>}
                    {walletMsg && (
                      <div role="alert" style={{ color: '#dc2626', fontSize: '0.85rem', fontWeight: 600, marginBottom: '6px' }}>
                        {walletMsg} <button type="button" onClick={() => loadWallet()} style={{ border: 'none', background: 'none', color: '#2563eb', textDecoration: 'underline', cursor: 'pointer' }}>ลองใหม่</button>
                      </div>
                    )}
                    {wallet && (() => {
                      const applied = (selectedDiscount && selectedDiscount.crmCoupons) || [];
                      const btn = (active) => ({ border: active ? '2px solid #16a34a' : '1px solid #cbd5e1', background: active ? '#dcfce7' : '#fff', borderRadius: '8px', padding: '6px 10px', fontWeight: 800, whiteSpace: 'nowrap', cursor: 'pointer' });
                      return (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', maxHeight: '220px', overflowY: 'auto' }}>
                          {applied.map(c => (
                            <div key={'a' + c.id} style={{ display: 'flex', alignItems: 'center', gap: '8px', padding: '6px 8px', border: '2px solid #16a34a', borderRadius: '10px', background: '#f0fdf4' }}>
                              <div style={{ flex: 1, minWidth: 0 }}>
                                <div style={{ fontWeight: 700, fontSize: '0.9rem' }}>{c.title}</div>
                                <div style={{ fontSize: '0.75rem', color: '#15803d' }}>✓ ใช้อยู่ · {c.discount > 0 ? `ลด ฿${Number(c.discount).toLocaleString()}` : 'ใบรับของ (ไม่ลดเงิน)'} · {c.code}</div>
                              </div>
                              <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                                <button type="button" style={btn(true)} disabled={!!couponBusy} onClick={() => removeCoupon(c)}>{couponBusy === 'x' + c.id ? '…' : 'เอาออก'}</button>
                                {c.cancel && <button type="button" style={{ ...btn(false), borderColor: '#fca5a5', color: '#b91c1c', background: '#fef2f2' }} disabled={!!couponBusy} onClick={() => cancelRedeem(c)}>{couponBusy === 'v' + c.id ? '…' : `ยกเลิกแลก คืน ${Number(c.cancel.restore).toLocaleString()} แต้ม`}</button>}
                              </div>
                            </div>
                          ))}
                          {/* หน้าพนักงาน: ใช้คูปองได้เฉพาะการสแกน QR จากบัตรสมาชิก LINE ของลูกค้า · ลูกค้าแลกแต้มเองในบัตร LINE */}
                          <div style={{ fontSize: '0.78rem', color: '#64748b', lineHeight: 1.5 }}>
                            {applied.length === 0 ? 'ยังไม่ได้ใช้คูปอง · ' : ''}ใช้คูปองได้โดยสแกน QR คูปองจากบัตรสมาชิก LINE ของลูกค้า (กด "ใช้คูปอง" ในบัตร) · ลูกค้าแลกแต้มเป็นคูปองเองในบัตร LINE
                          </div>
                        </div>
                      );
                    })()}
                  </div>
                )}
                {!member && (
                  <>
                    <label htmlFor="crm-member" style={{ display: 'flex', alignItems: 'center', gap: '6px', fontWeight: 800, fontSize: '0.9rem', marginBottom: '6px' }}>
                      <UserRound size={18} /> {lang === 'th' ? 'สมาชิก (สะสมแต้ม)' : 'Member (earn points)'}
                    </label>
                    {/* หน้าพนักงาน: ใช้ได้เฉพาะสแกน QR (กล้อง หรือเครื่องยิง QR) · พิมพ์เบอร์/เลขสมาชิกไม่ได้ */}
                    <button type="button" id="crm-member" onClick={() => setScanOpen(true)} disabled={memberBusy} aria-label={lang === 'th' ? 'เปิดกล้องสแกน QR' : 'Scan QR with camera'}
                      style={{ width: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '6px', border: 0, background: '#0f172a', color: '#fff', borderRadius: '8px', padding: '12px', fontWeight: 800, fontSize: '1rem', cursor: 'pointer', opacity: memberBusy ? 0.6 : 1 }}>
                      <QrCode size={18} /> {memberBusy ? '…' : (lang === 'th' ? 'สแกน QR บัตรสมาชิก / คูปอง' : 'Scan member / coupon QR')}
                    </button>
                    <div style={{ fontSize: '0.78rem', color: '#64748b', marginTop: '6px' }}>
                      {lang === 'th' ? 'มีเครื่องยิง QR: ยิงได้เลยไม่ต้องกดปุ่ม · ไม่มีเครื่องยิง: กดปุ่มเพื่อใช้กล้อง · พิมพ์เบอร์โทร/เลขสมาชิกไม่ได้' : 'With a QR scanner just scan — no need to press the button · without one, press to use the camera · typing phone/member no. is not accepted'}
                    </div>
                    {memberErr && <div role="alert" style={{ color: '#dc2626', fontSize: '0.85rem', marginTop: '6px', fontWeight: 600 }}>{memberErr}</div>}
                  </>
                )}
              </div>
            )}
            {memberBlock && (
              <div role="alert" style={{ border: '2px solid #f59e0b', background: '#fffbeb', color: '#92400e', borderRadius: '12px', padding: '0.7rem 0.9rem', marginBottom: '0.75rem', fontWeight: 700, fontSize: '0.9rem' }}>
                👑 {lang === 'th'
                  ? `บิลนี้มีเมนูเฉพาะสมาชิก (${memberOnlyInBill.join(', ')}) · ยิง QR บัตรสมาชิกก่อนชำระเงิน`
                  : `Members-only items in this bill (${memberOnlyInBill.join(', ')}) · scan the member card first`}
                <div style={{ fontWeight: 500, fontSize: '0.8rem', marginTop: '6px' }}>
                  {lang === 'th' ? 'สมาชิกหลุด / ลูกค้าไม่มีบัตรแล้ว แต่อาหารส่งครัวไปแล้ว:' : 'Member lost but the food was already sent:'}
                </div>
                <button type="button" onClick={confirmSkipMember}
                  style={{ marginTop: '6px', width: '100%', border: '1.5px solid #b45309', background: '#fff', color: '#92400e', borderRadius: '8px', padding: '8px', fontWeight: 800, fontSize: '0.88rem', cursor: 'pointer' }}>
                  {lang === 'th' ? 'ปิดบิลโดยไม่ใช้สมาชิก' : 'Close bill without member'}
                </button>
              </div>
            )}
            {skipMember && !member && memberOnlyInBill.length > 0 && (
              <div style={{ border: '1px dashed #b45309', background: '#fffbeb', color: '#92400e', borderRadius: '10px', padding: '0.5rem 0.8rem', marginBottom: '0.75rem', fontSize: '0.82rem', display: 'flex', alignItems: 'center', gap: '8px' }}>
                <span style={{ flex: 1 }}>👑 {lang === 'th' ? `ปิดบิลโดยไม่ใช้สมาชิก (${memberOnlyInBill.join(', ')}) · บันทึกไว้ในบันทึกการทำงาน` : `Closing without member (${memberOnlyInBill.join(', ')}) · logged`}</span>
                <button type="button" onClick={() => setSkipMember(false)} style={{ border: 0, background: 'transparent', color: '#b45309', fontWeight: 700, textDecoration: 'underline', cursor: 'pointer', fontSize: '0.8rem' }}>
                  {lang === 'th' ? 'ยกเลิก' : 'Undo'}
                </button>
              </div>
            )}
            {quotaProblem && (
              <div role="alert" style={{ border: '2px solid #dc2626', background: '#fef2f2', color: '#b91c1c', borderRadius: '12px', padding: '0.7rem 0.9rem', marginBottom: '0.75rem', fontWeight: 700, fontSize: '0.9rem' }}>
                👑 {lang === 'th' ? `เกินโควตาเมนูสมาชิกวันนี้ (รวมทุกสาขา): ${quotaProblem} · ลดจำนวนในบิลก่อนชำระเงิน` : `Member menu daily limit exceeded: ${quotaProblem}`}
              </div>
            )}
            <button
              // มี Voucher จากหน้าขายแล้ว → ไปหน้า Voucher เลย เก็บเฉพาะยอดที่เหลือ
              onClick={() => setPaymentStep(vouchersFromSales ? 'voucher' : 'payment_method')}
              disabled={memberBlock || !!quotaProblem}
              className="confirm-btn"
              style={{ width: '100%', background: 'linear-gradient(135deg, #f59e0b 0%, #d97706 100%)', color: '#ffffff', fontWeight: '800', ...(memberBlock || quotaProblem ? { opacity: 0.45, cursor: 'not-allowed' } : {}) }}
            >
              {lang === 'th' ? `ดำเนินการชำระเงิน ฿${grand.toLocaleString()}` : `Proceed to Payment ฿${grand.toLocaleString()}`}
              <ChevronRight size={18} style={{ display: 'inline', verticalAlign: 'middle', marginLeft: '6px' }} />
            </button>
          </>
        )}

        {/* ── Step 2: Payment Method ── */}
        {paymentStep === 'payment_method' && (
          <>
            <div className="modal-header">
              <h2 className="modal-title" style={{ color: '#0f172a', fontWeight: '800' }}>{lang === 'th' ? 'วิธีชำระเงิน' : 'Payment Method'}</h2>
              <button className="close-btn" onClick={() => setPaymentStep('summary')}><ArrowLeft size={22} color="#0f172a" /></button>
            </div>

            <PriceBreakdown compact />

            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.85rem' }}>
              {/* เงินโอน */}
              <button
                onClick={() => { setTransferDue(null); if (SHOW_STAFF_QR) setPaymentStep('transfer'); else { setPendingComplete({ method: 'เงินโอน' }); setPaymentStep('success'); setAutoFinish(true); } }}
                style={{ display: 'flex', alignItems: 'center', gap: '1rem', background: '#eff6ff', border: '2px solid #bfdbfe', borderRadius: '14px', padding: '1rem 1.25rem', color: '#0f172a', cursor: 'pointer', textAlign: 'left', transition: 'all 0.18s', fontFamily: 'inherit', width: '100%' }}
                onMouseOver={e => e.currentTarget.style.background = '#dbeafe'}
                onMouseOut={e => e.currentTarget.style.background = '#eff6ff'}
              >
                <div style={{ background: '#dbeafe', borderRadius: '50%', padding: '0.6rem', flexShrink: 0 }}>
                  <Smartphone size={28} color="#2563eb" />
                </div>
                <div>
                  <div style={{ fontWeight: '800', fontSize: '1.05rem', marginBottom: '2px', color: '#1e40af' }}>{lang === 'th' ? 'เงินโอน / QR Code' : 'Transfer / QR Code'}</div>
                  <div style={{ color: '#1d4ed8', fontSize: '0.85rem', fontWeight: '600' }}>{SHOW_STAFF_QR
                    ? (lang === 'th' ? 'สแกน QR ที่เคาน์เตอร์' : 'Scan QR at the counter')
                    : (lang === 'th' ? 'ลูกค้าสแกน QR ในใบแจ้งยอด · กดเมื่อได้รับเงินแล้ว' : 'Customer scans the QR on the check bill · tap once received')}</div>
                </div>
              </button>

              {/* เงินสด — เฉพาะแคชเชียร์/แอดมิน · กดแล้วบันทึกบิล พิมพ์ใบเสร็จ และเปิดลิ้นชักเก็บเงินทันที */}
              {allowCash && (
                <button
                  onClick={() => { setTransferDue(null); setPendingComplete({ method: 'เงินสด' }); setPaymentStep('success'); setAutoFinish(true); }}
                  style={{ display: 'flex', alignItems: 'center', gap: '1rem', background: '#f0fdf4', border: '2px solid #bbf7d0', borderRadius: '14px', padding: '1rem 1.25rem', color: '#0f172a', cursor: 'pointer', textAlign: 'left', transition: 'all 0.18s', fontFamily: 'inherit', width: '100%' }}
                  onMouseOver={e => e.currentTarget.style.background = '#dcfce7'}
                  onMouseOut={e => e.currentTarget.style.background = '#f0fdf4'}
                >
                  <div style={{ background: '#dcfce7', borderRadius: '50%', padding: '0.6rem', flexShrink: 0 }}>
                    <Banknote size={28} color="#16a34a" />
                  </div>
                  <div>
                    <div style={{ fontWeight: '800', fontSize: '1.05rem', marginBottom: '2px', color: '#166534' }}>{lang === 'th' ? 'เงินสด' : 'Cash'}</div>
                    <div style={{ color: '#15803d', fontSize: '0.85rem', fontWeight: '600' }}>{lang === 'th' ? 'กดเมื่อรับเงินสดแล้ว · บันทึกบิลและพิมพ์ใบเสร็จทันที' : 'Tap once cash is received · saves and prints right away'}</div>
                  </div>
                </button>
              )}

              {/* บัตรเครดิต/เดบิต — เปิดที่ หลังบ้าน › ตั้งค่าร้าน › รับบัตรเครดิต (ค่าธรรมเนียมเก็บจากลูกค้า) */}
              {cardOn && <button
                data-testid="pay-card"
                onClick={() => { setCardBillMsg(''); setPaymentStep('card'); }}
                style={{ display: 'flex', alignItems: 'center', gap: '1rem', background: '#fffbeb', border: '2px solid #fef3c7', borderRadius: '14px', padding: '1rem 1.25rem', color: '#0f172a', cursor: 'pointer', textAlign: 'left', transition: 'all 0.18s', fontFamily: 'inherit', width: '100%' }}
                onMouseOver={e => e.currentTarget.style.background = '#fef3c7'}
                onMouseOut={e => e.currentTarget.style.background = '#fffbeb'}
              >
                <div style={{ background: '#fef3c7', borderRadius: '50%', padding: '0.6rem', flexShrink: 0 }}>
                  <CreditCard size={28} color="#d97706" />
                </div>
                <div>
                  <div style={{ fontWeight: '800', fontSize: '1.05rem', marginBottom: '2px', color: '#b45309' }}>{lang === 'th' ? 'บัตรเครดิต / เดบิต' : 'Credit / Debit Card'}</div>
                  <div style={{ color: '#d97706', fontSize: '0.85rem', fontWeight: '600' }}>{lang === 'th' ? 'รูดบัตร EDC ที่เคาน์เตอร์' : 'Swipe card at the counter'}</div>
                  {cardFee > 0 && (
                    <span style={{ display: 'inline-block', marginTop: '4px', background: '#fff', border: '1px solid #fcd34d', color: '#b45309', borderRadius: '8px', padding: '1px 7px', fontWeight: 800, fontSize: '0.78rem' }}>
                      + {lang === 'th' ? 'ค่าธรรมเนียม' : 'fee'} {fmtRate(cardRate)} ฿{money2(cardFee)} → {lang === 'th' ? 'รูด' : 'charge'} ฿{money2(cardTotal)}
                    </span>
                  )}
                </div>
              </button>}

              {/* Voucher (ใช้แทนเงิน) — ต้องเชื่อมระบบสมาชิก */}
              {crmOn && (
                <button
                  onClick={() => { setVoucherErr(''); setPaymentStep('voucher'); }}
                  style={{ display: 'flex', alignItems: 'center', gap: '1rem', background: '#fdf2f8', border: '2px solid #fbcfe8', borderRadius: '14px', padding: '1rem 1.25rem', color: '#0f172a', cursor: 'pointer', textAlign: 'left', transition: 'all 0.18s', fontFamily: 'inherit', width: '100%' }}
                  onMouseOver={e => e.currentTarget.style.background = '#fce7f3'}
                  onMouseOut={e => e.currentTarget.style.background = '#fdf2f8'}
                >
                  <div style={{ background: '#fce7f3', borderRadius: '50%', padding: '0.6rem', flexShrink: 0 }}>
                    <Ticket size={28} color="#db2777" />
                  </div>
                  <div>
                    <div style={{ fontWeight: '800', fontSize: '1.05rem', marginBottom: '2px', color: '#9d174d' }}>Voucher</div>
                    <div style={{ color: '#be185d', fontSize: '0.85rem', fontWeight: '600' }}>{lang === 'th' ? 'สแกน QR หรือกรอกเลข Voucher · ขาดจ่ายเพิ่ม เกินไม่ทอน' : 'Scan or enter voucher · pay the rest, no change'}</div>
                  </div>
                </button>
              )}

              {/* แยกจ่าย (โอน + บัตร) — ไม่รับบัตรแล้วเหลือวิธีเดียว จึงซ่อนด้วย · Voucher + โอน ใช้ปุ่ม Voucher */}
              {CARD_ENABLED && <button
                onClick={() => { setSplitTransfer(''); setSplitCard(''); setPaymentStep('split'); }}
                style={{ display: 'flex', alignItems: 'center', gap: '1rem', background: '#faf5ff', border: '2px solid #e9d5ff', borderRadius: '14px', padding: '1rem 1.25rem', color: '#0f172a', cursor: 'pointer', textAlign: 'left', transition: 'all 0.18s', fontFamily: 'inherit', width: '100%' }}
                onMouseOver={e => e.currentTarget.style.background = '#f3e8ff'}
                onMouseOut={e => e.currentTarget.style.background = '#faf5ff'}
              >
                <div style={{ background: '#f3e8ff', borderRadius: '50%', padding: '0.6rem', flexShrink: 0 }}>
                  <Split size={28} color="#7c3aed" />
                </div>
                <div>
                  <div style={{ fontWeight: '800', fontSize: '1.05rem', marginBottom: '2px', color: '#6b21a8' }}>{lang === 'th' ? 'แยกจ่าย (หลายวิธี)' : 'Split Payment'}</div>
                  <div style={{ color: '#7e22ce', fontSize: '0.85rem', fontWeight: '600' }}>{lang === 'th' ? 'ระบุจำนวนเงินแต่ละประเภท' : 'Specify amount per method'}</div>
                </div>
              </button>}
            </div>
          </>
        )}

        {/* ── Step 3v: Voucher ── */}
        {paymentStep === 'voucher' && (
          <>
            <div className="modal-header">
              <h2 className="modal-title" style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', color: '#0f172a', fontWeight: '800' }}>
                <Ticket size={22} color="#db2777" /> Voucher
              </h2>
              <button className="close-btn" onClick={() => setPaymentStep('payment_method')}><ArrowLeft size={22} color="#0f172a" /></button>
            </div>
            <QrScanner open={vScanOpen} onResult={onVoucherScan} onClose={() => setVScanOpen(false)} title="สแกน QR Voucher" />

            <div style={{ textAlign: 'center', marginBottom: '1rem' }}>
              <p style={{ color: '#475569', fontSize: '0.85rem', marginBottom: '0.3rem', fontWeight: '600' }}>{lang === 'th' ? 'ยอดที่ต้องชำระ' : 'Amount Due'}</p>
              <div style={{ fontSize: '2.2rem', fontWeight: '900', color: '#ea580c', lineHeight: 1 }}>฿{grand.toLocaleString()}</div>
            </div>

            {vouchersFromSales && (
              <div style={{ background: '#f5f3ff', border: '1px solid #ddd6fe', color: '#5b21b6', borderRadius: '10px', padding: '0.5rem 0.75rem', fontSize: '0.82rem', fontWeight: 600, marginBottom: '0.6rem' }}>
                {lang === 'th' ? 'Voucher ใส่ไว้ที่หน้าขายแล้ว · จะเพิ่มหรือเอาออก กดย้อนกลับไปที่ปุ่ม Voucher ในหน้าขาย' : 'Vouchers were added on the sales screen · go back to change them'}
              </div>
            )}
            {!vouchersFromSales && <form onSubmit={e => { e.preventDefault(); addVoucher(); }} style={{ display: 'flex', gap: '8px', marginBottom: '6px' }}>
              <label htmlFor="voucher-code" className="sr-only" style={{ position: 'absolute', width: 1, height: 1, overflow: 'hidden', clip: 'rect(0 0 0 0)' }}>{lang === 'th' ? 'รหัส Voucher' : 'Voucher code'}</label>
              <input
                id="voucher-code" value={voucherCode} autoComplete="off" autoFocus
                onChange={e => { setVoucherCode(e.target.value); setVoucherErr(''); }}
                // อ่านตามตำแหน่งปุ่มแป้นอังกฤษ: เครื่องยิง QR/พิมพ์ตอนคีย์บอร์ดเป็นภาษาไทยก็ได้รหัสถูก (รหัส Voucher เป็นอักษรอังกฤษ/ตัวเลขเท่านั้น)
                onKeyDown={e => {
                  if (e.ctrlKey || e.metaKey || e.altKey || !e.key || e.key.length !== 1) return;
                  const ch = scannerChar(e);
                  if (ch && ch !== e.key) { e.preventDefault(); setVoucherCode(v => v + ch); setVoucherErr(''); }
                }}
                placeholder={lang === 'th' ? 'ยิง QR หรือพิมพ์รหัส เช่น VC-AB12-CD34' : 'Scan QR or type code e.g. VC-AB12-CD34'}
                style={{ flex: 1, minWidth: 0, border: '1px solid #cbd5e1', borderRadius: '8px', padding: '10px 12px', fontSize: '1rem' }}
              />
              <button type="button" onClick={() => setVScanOpen(true)} disabled={voucherBusy} aria-label={lang === 'th' ? 'เปิดกล้องสแกน QR' : 'Scan QR with camera'}
                style={{ display: 'flex', alignItems: 'center', gap: '4px', border: '1px solid #0f172a', background: '#fff', color: '#0f172a', borderRadius: '8px', padding: '0 12px', fontWeight: 800 }}>
                <QrCode size={18} />
              </button>
              <button type="submit" disabled={voucherBusy || !voucherCode.trim()}
                style={{ border: 0, background: '#0f172a', color: '#fff', borderRadius: '8px', padding: '0 16px', fontWeight: 800, opacity: voucherBusy || !voucherCode.trim() ? 0.5 : 1 }}>
                {voucherBusy ? '…' : (lang === 'th' ? 'เพิ่ม' : 'Add')}
              </button>
            </form>}
            {!vouchersFromSales && <div style={{ fontSize: '0.78rem', color: '#64748b', marginBottom: '0.75rem' }}>
              {lang === 'th' ? 'Voucher กระดาษ: ยิง QR หรือพิมพ์รหัสบนใบ · Voucher ในบัตรสมาชิก LINE: ให้ลูกค้ากด "ใช้ Voucher" แล้วยิง QR' : 'Paper voucher: scan or type the code · LINE member voucher: customer taps "Use voucher", then scan'}
            </div>}
            {voucherErr && <div role="alert" style={{ color: '#dc2626', fontSize: '0.88rem', fontWeight: 700, marginBottom: '0.75rem' }}>{voucherErr}</div>}

            {vouchers.map(v => (
              <div key={v.id} style={{ display: 'flex', alignItems: 'center', gap: '10px', padding: '8px 10px', border: '2px solid #f9a8d4', borderRadius: '10px', background: '#fdf2f8', marginBottom: '6px' }}>
                <Ticket size={20} color="#db2777" />
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontWeight: 800 }}>{v.title} <span style={{ color: '#9d174d' }}>฿{Number(v.value).toLocaleString()}</span></div>
                  <div style={{ fontSize: '0.78rem', color: '#64748b' }}>{v.code}{v.memberName ? ` · ${v.memberName}` : ''}</div>
                </div>
                {!vouchersFromSales && <button type="button" onClick={() => removeVoucher(v)} style={{ border: '1px solid #cbd5e1', background: '#fff', borderRadius: '8px', padding: '6px 10px', fontWeight: 700 }}>{lang === 'th' ? 'เอาออก' : 'Remove'}</button>}
              </div>
            ))}

            {vouchers.length > 0 && (
              <div style={{ background: voucherShort <= 0 ? '#f0fdf4' : '#fff7ed', border: `1px solid ${voucherShort <= 0 ? '#bbf7d0' : '#fed7aa'}`, borderRadius: '12px', padding: '0.85rem 1rem', margin: '0.75rem 0 1rem', display: 'flex', flexDirection: 'column', gap: '0.35rem' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.9rem', color: '#475569', fontWeight: 600 }}>
                  <span>{lang === 'th' ? `Voucher ${vouchers.length} ใบ` : `${vouchers.length} voucher(s)`}</span>
                  <span style={{ fontWeight: '800', color: '#0f172a' }}>฿{voucherTotal.toLocaleString()}</span>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.95rem', fontWeight: '800', color: voucherShort > 0 ? '#ea580c' : '#16a34a' }}>
                  <span>{voucherShort > 0 ? (lang === 'th' ? 'ยังขาด' : 'Remaining') : voucherShort < 0 ? (lang === 'th' ? 'เกิน (ไม่ทอน)' : 'Over (no change)') : (lang === 'th' ? 'ครบพอดี ✓' : 'Exact ✓')}</span>
                  <span>฿{Math.abs(voucherShort).toLocaleString()}</span>
                </div>
              </div>
            )}

            {vouchers.length > 0 && voucherShort <= 0 && (
              <button onClick={() => handleVoucherPay()} className="confirm-btn" style={{ width: '100%', background: '#db2777', color: '#ffffff', fontWeight: '800' }}>
                <CheckCircle size={18} style={{ display: 'inline', verticalAlign: 'middle', marginRight: '6px' }} />
                {lang === 'th' ? 'ยืนยันชำระด้วย Voucher' : 'Confirm Voucher Payment'}
              </button>
            )}
            {vouchers.length > 0 && voucherShort > 0 && (
              <>
                <p style={{ fontWeight: 800, color: '#0f172a', margin: '0 0 0.5rem' }}>{lang === 'th' ? `จ่ายส่วนที่เหลือ ฿${voucherShort.toLocaleString()} ด้วย` : `Pay the remaining ฿${voucherShort.toLocaleString()} by`}</p>
                <div style={{ display: 'flex', gap: '0.6rem' }}>
                  <button onClick={() => handleVoucherPay('transfer')} className="confirm-btn" style={{ flex: 1, background: '#2563eb', color: '#fff', fontWeight: 800, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '6px' }}>
                    <Smartphone size={18} /> {SHOW_STAFF_QR ? (lang === 'th' ? 'เงินโอน / QR' : 'Transfer / QR') : (lang === 'th' ? 'ได้รับเงินโอนแล้ว' : 'Transfer received')}
                  </button>
                  {CARD_ENABLED && <button onClick={() => handleVoucherPay('card')} className="confirm-btn" style={{ flex: 1, background: '#d97706', color: '#fff', fontWeight: 800, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '6px' }}>
                    <CreditCard size={18} /> {lang === 'th' ? 'บัตรเครดิต/เดบิต' : 'Card'}
                  </button>}
                </div>
              </>
            )}
          </>
        )}

        {/* ── Step 3d: แยกจ่าย ── */}
        {paymentStep === 'split' && (
          <>
            <div className="modal-header">
              <h2 className="modal-title" style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', color: '#0f172a', fontWeight: '800' }}>
                <Split size={22} color="#7c3aed" /> {lang === 'th' ? 'แยกจ่าย' : 'Split Payment'}
              </h2>
              <button className="close-btn" onClick={() => setPaymentStep('payment_method')}><ArrowLeft size={22} color="#0f172a" /></button>
            </div>

            <div style={{ textAlign: 'center', marginBottom: '1rem' }}>
              <p style={{ color: '#475569', fontSize: '0.85rem', marginBottom: '0.3rem', fontWeight: '600' }}>{lang === 'th' ? 'ยอดที่ต้องชำระ' : 'Amount Due'}</p>
              <div style={{ fontSize: '2.2rem', fontWeight: '900', color: '#ea580c', lineHeight: 1 }}>฿{grand.toLocaleString()}</div>
            </div>

            {[
              { key: 'transfer', label: lang === 'th' ? 'เงินโอน / QR' : 'Transfer / QR', icon: <Smartphone size={20} color="#2563eb" />, color: '#2563eb', val: splitTransfer, set: setSplitTransfer },
              { key: 'card', label: lang === 'th' ? 'บัตรเครดิต' : 'Card', icon: <CreditCard size={20} color="#d97706" />, color: '#d97706', val: splitCard, set: setSplitCard },
            ].map(row => (
              <div key={row.key} style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', marginBottom: '0.75rem' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', minWidth: '130px' }}>
                  <div style={{ background: `${row.color}15`, borderRadius: '50%', padding: '0.4rem', display: 'flex' }}>{row.icon}</div>
                  <span style={{ fontWeight: '700', fontSize: '0.92rem', color: '#0f172a' }}>{row.label}</span>
                </div>
                <div style={{ position: 'relative', flex: 1 }}>
                  <span style={{ position: 'absolute', left: '0.75rem', top: '50%', transform: 'translateY(-50%)', color: '#64748b', fontWeight: '700' }}>฿</span>
                  <input
                    type="number" min="0" step="1" placeholder="0"
                    value={row.val} onChange={e => row.set(e.target.value)}
                    style={{ width: '100%', padding: '0.7rem 0.75rem 0.7rem 1.6rem', background: '#ffffff', border: `2px solid #cbd5e1`, borderRadius: '10px', color: '#0f172a', fontSize: '1.15rem', fontWeight: '800', textAlign: 'right', fontFamily: 'inherit', outline: 'none', boxSizing: 'border-box' }}
                  />
                </div>
                <button
                  onClick={() => row.set(String(Math.max(0, splitRemaining + (parseFloat(row.val) || 0))))}
                  title={lang === 'th' ? 'เติมส่วนที่เหลือ' : 'Fill remaining'}
                  style={{ background: `${row.color}15`, border: `1px solid ${row.color}44`, borderRadius: '8px', color: row.color, cursor: 'pointer', padding: '0.5rem 0.6rem', fontSize: '0.78rem', fontWeight: '800', fontFamily: 'inherit', whiteSpace: 'nowrap' }}
                >
                  {lang === 'th' ? 'ที่เหลือ' : 'Rest'}
                </button>
              </div>
            ))}

            <div style={{
              background: splitRemaining === 0 ? '#f0fdf4' : '#f8fafc',
              border: `1px solid ${splitRemaining === 0 ? '#bbf7d0' : '#e2e8f0'}`,
              borderRadius: '12px', padding: '0.85rem 1rem', margin: '1rem 0 1.25rem',
              display: 'flex', flexDirection: 'column', gap: '0.35rem'
            }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.9rem', color: '#475569', fontWeight: 600 }}>
                <span>{lang === 'th' ? 'รวมที่กรอก' : 'Entered'}</span>
                <span style={{ fontWeight: '800', color: '#0f172a' }}>฿{splitSum.toLocaleString()}</span>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.95rem', fontWeight: '800', color: splitRemaining === 0 ? '#16a34a' : (splitRemaining < 0 ? '#dc2626' : '#ea580c') }}>
                <span>
                  {splitRemaining === 0
                    ? (lang === 'th' ? 'ครบพอดี ✓' : 'Balanced ✓')
                    : splitRemaining > 0
                      ? (lang === 'th' ? 'ยังขาด' : 'Remaining')
                      : (lang === 'th' ? 'เกิน' : 'Over')}
                </span>
                <span>{splitRemaining >= 0 ? `฿${splitRemaining.toLocaleString()}` : `-฿${Math.abs(splitRemaining).toLocaleString()}`}</span>
              </div>
            </div>

            <button
              onClick={handleConfirmSplit}
              disabled={!splitValid}
              className="confirm-btn"
              style={{ width: '100%', background: splitValid ? '#7c3aed' : '#e2e8f0', color: splitValid ? '#ffffff' : '#94a3b8', cursor: splitValid ? 'pointer' : 'not-allowed', opacity: splitValid ? 1 : 0.6, fontWeight: '800' }}
            >
              <CheckCircle size={18} style={{ display: 'inline', verticalAlign: 'middle', marginRight: '6px' }} />
              {lang === 'th' ? 'ยืนยันการแยกจ่าย' : 'Confirm Split Payment'}
            </button>
            {!splitValid && splitSum > 0 && splitRemaining === 0 && (
              <p style={{ color: '#64748b', fontSize: '0.8rem', textAlign: 'center', marginTop: '0.6rem', fontWeight: 600 }}>
                {lang === 'th' ? 'ต้องระบุอย่างน้อย 2 ประเภท' : 'Select at least 2 methods'}
              </p>
            )}
          </>
        )}

        {/* ── Step 3b: เงินโอน ── */}
        {paymentStep === 'transfer' && (
          <>
            <div className="modal-header">
              <h2 className="modal-title" style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', color: '#0f172a', fontWeight: '800' }}>
                <Smartphone size={22} color="#2563eb" /> {lang === 'th' ? 'เงินโอน / QR Code' : 'Transfer / QR'}
              </h2>
              <button className="close-btn" onClick={() => setPaymentStep(transferDue !== null ? 'voucher' : 'payment_method')}><ArrowLeft size={22} color="#0f172a" /></button>
            </div>
            {!qrApproved ? (
              <div style={{ textAlign: 'center', padding: '0.5rem 0' }}>
                <div style={{ fontSize: '2.75rem', marginBottom: '0.5rem' }}>
                  {approvalStatus === 'rejected' ? '❌' : '⏳'}
                </div>
                <h3 style={{ fontSize: '1.1rem', marginBottom: '0.35rem', color: '#0f172a', fontWeight: '700' }}>
                  {approvalStatus === 'rejected'
                    ? (lang === 'th' ? 'คำขอถูกปฏิเสธ' : 'Request Rejected')
                    : (lang === 'th' ? 'รอการอนุมัติ' : 'Waiting for Approval')}
                </h3>
                <p style={{ color: '#475569', fontSize: '0.85rem', margin: '0 auto 1.1rem', maxWidth: '330px', fontWeight: '500' }}>
                  {approvalStatus === 'rejected'
                    ? (lang === 'th' ? 'ผู้มีสิทธิ์ปฏิเสธคำขอนี้ กดเพื่อขออนุมัติใหม่อีกครั้ง' : 'The request was rejected. Tap to request approval again.')
                    : (lang === 'th' ? 'ได้ส่งแจ้งเตือนไปยังแอดมิน/แคชเชียร์แล้ว กรุณารอการกดยืนยัน ระบบจะสร้าง QR ให้อัตโนมัติ' : 'Notified admin/cashier. Waiting for confirmation — the QR will appear automatically.')}
                </p>

                <div style={{ background: '#eff6ff', border: '1px solid #bfdbfe', borderRadius: '12px', padding: '1rem', maxWidth: '320px', margin: '0 auto 1.1rem' }}>
                  <div style={{ color: '#475569', fontSize: '0.8rem', marginBottom: '0.25rem', fontWeight: '600' }}>{lang === 'th' ? 'ยอดที่ต้องชำระ' : 'Amount Due'}</div>
                  <div style={{ color: '#ea580c', fontWeight: 900, fontSize: '1.8rem' }}>฿{qrAmount.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</div>
                  <div style={{ color: '#64748b', fontSize: '0.78rem', marginTop: '0.35rem', fontWeight: '600' }}>
                    {lang === 'th' ? 'บิล' : 'Bill'} {orderNumber}{tableNo ? ` · ${lang === 'th' ? 'โต๊ะ' : 'Table'} ${tableNo}` : ''}
                  </div>
                </div>

                {approvalStatus === 'pending' && (
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '0.5rem', color: '#2563eb', fontSize: '0.9rem', fontWeight: 700 }}>
                    <Clock size={18} style={{ animation: 'spin 1.5s linear infinite' }} />
                    {lang === 'th' ? 'กำลังรอผู้มีสิทธิ์กดยืนยัน...' : 'Waiting for approval...'}
                  </div>
                )}

                {approvalStatus === 'rejected' && (
                  <button
                    onClick={requestApproval}
                    className="confirm-btn"
                    style={{ width: '100%', background: '#2563eb', color: '#ffffff', fontWeight: '800' }}
                  >
                    {lang === 'th' ? 'ขออนุมัติใหม่' : 'Request Again'}
                  </button>
                )}
              </div>
            ) : (
            <div style={{ textAlign: 'center', padding: '0.5rem 0' }}>
              <h3 style={{ fontSize: '1.1rem', marginBottom: '0.25rem', color: '#0f172a', fontWeight: '800' }}>
                {lang === 'th' ? 'สแกนเพื่อชำระเงิน' : 'Scan to Pay'}
              </h3>
              {approverName && (
                <p style={{ color: '#16a34a', fontSize: '0.8rem', margin: '0 0 0.25rem', fontWeight: '700' }}>
                  ✓ {lang === 'th' ? `อนุมัติโดย ${approverName}` : `Approved by ${approverName}`}
                </p>
              )}
              <p style={{ color: '#475569', fontSize: '0.85rem', margin: '0 0 0.85rem', fontWeight: '600' }}>
                {lang === 'th' ? 'พร้อมเพย์ (PromptPay) — รองรับทุกแอปธนาคาร' : 'PromptPay — works with any Thai banking app'}
              </p>

              {/* PromptPay QR card */}
              <div style={{ background: '#ffffff', border: '1px solid #cbd5e1', borderRadius: '16px', padding: '1rem 1rem 1.25rem', maxWidth: '320px', margin: '0 auto 1rem', boxShadow: '0 8px 30px rgba(0,0,0,0.1)' }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '0.5rem', marginBottom: '0.5rem' }}>
                  <span style={{ color: '#003d6a', fontWeight: 800, fontSize: '1.05rem', letterSpacing: '0.5px' }}>THAI QR PAYMENT</span>
                </div>
                <div style={{ background: '#003d6a', color: 'white', fontWeight: 800, fontSize: '0.9rem', borderRadius: '8px', padding: '0.35rem', marginBottom: '0.85rem' }}>
                  PromptPay
                </div>
                {qrType === 'static' ? (
                  <img src={staticQrUrl} alt="K Shop QR" style={{ width: '100%', maxWidth: '260px', display: 'block', margin: '0 auto' }} />
                ) : qrAmount <= 0 ? (
                  <div style={{ height: '260px', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#166534', fontWeight: 800, textAlign: 'center' }}>
                    {lang === 'th' ? 'ยอด ฿0 — ไม่ต้องโอน กดยืนยันได้เลย' : 'Nothing to pay — just confirm'}
                  </div>
                ) : qrDataUrl ? (
                  <img src={qrDataUrl} alt="PromptPay QR" style={{ width: '100%', maxWidth: '260px', display: 'block', margin: '0 auto' }} />
                ) : (
                  <div style={{ height: '260px', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#888' }}>
                    {lang === 'th' ? 'กำลังสร้าง QR...' : 'Generating QR...'}
                  </div>
                )}
                <div style={{ color: '#003d6a', marginTop: '0.65rem' }}>
                  <div style={{ fontSize: '0.78rem', opacity: 0.8 }}>
                    {qrType === 'static' ? (
                      (lang === 'th' ? 'สแกน QR ร้านค้าด้านบน' : 'Scan merchant QR above')
                    ) : qrType === 'kshop_dynamic' ? (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '2px', textAlign: 'center', color: '#003d6a', fontWeight: '700' }}>
                        <div style={{ fontSize: '0.85rem', textTransform: 'uppercase' }}>
                          {qrShopName}
                        </div>
                        <div style={{ fontWeight: 'normal', opacity: 0.9 }}>
                          บัญชี: {qrAccountName}
                        </div>
                        <div style={{ fontSize: '0.72rem', fontWeight: 'normal', opacity: 0.7 }}>
                          เลขอ้างอิง: {parseKShopPayload(kshopRawPayload)?.ref2 || 'KPS004KB000001641684'}
                        </div>
                      </div>
                    ) : (
                      (lang === 'th' ? 'พร้อมเพย์ ID' : 'PromptPay ID') + ': ' + promptPayId
                    )}
                  </div>
                  <div style={{ fontSize: '1.4rem', fontWeight: 900, marginTop: '0.15rem' }}>฿{qrAmount.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</div>
                </div>
              </div>

              <p style={{ color: '#475569', fontSize: '0.88rem', marginBottom: '1rem', fontWeight: '600' }}>
                {lang === 'th' ? 'บิลเลขที่:' : 'Bill No:'} <strong style={{ color: '#ea580c' }}>{orderNumber}</strong>
              </p>
              <button onClick={confirmTransferAndFinish} className="confirm-btn" style={{ background: '#2563eb', color: '#ffffff', width: '100%', fontWeight: '800' }}>
                <CheckCircle size={18} style={{ display: 'inline', verticalAlign: 'middle', marginRight: '6px' }} />
                {lang === 'th' ? 'ยืนยันรับเงินโอนแล้ว' : 'Confirm Transfer Received'}
              </button>
            </div>
            )}
          </>
        )}

        {/* ── Step 3c: บัตรเครดิต ── */}
        {paymentStep === 'card' && (
          <>
            <div className="modal-header">
              <h2 className="modal-title" style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', color: '#0f172a', fontWeight: '800' }}>
                <CreditCard size={22} color="#d97706" /> {lang === 'th' ? 'บัตรเครดิต / เดบิต' : 'Card Payment'}
              </h2>
              <button className="close-btn" onClick={() => setPaymentStep('payment_method')}><ArrowLeft size={22} color="#0f172a" /></button>
            </div>
            <PriceBreakdown compact withCardFee />
            <div style={{ textAlign: 'center', background: '#fffbeb', border: '2px solid #fcd34d', borderRadius: '14px', padding: '0.75rem', margin: '0.25rem 0 0.75rem' }}>
              <div style={{ color: '#92400e', fontWeight: 700, fontSize: '0.85rem' }}>{lang === 'th' ? 'กดยอดนี้ที่เครื่อง EDC' : 'Enter this amount on the EDC'}</div>
              <div data-testid="card-edc" style={{ fontSize: '2.2rem', fontWeight: 900, color: '#b45309', lineHeight: 1.2 }}>฿{money2(cardTotal)}</div>
            </div>
            {onPrintCardBill && (
              <button type="button" onClick={printCardBill} disabled={cardBillBusy} className="confirm-btn"
                style={{ width: '100%', background: '#fff', border: '2px solid #fcd34d', color: '#b45309', fontWeight: 800, marginBottom: '0.6rem', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '6px' }}>
                <Printer size={18} /> {cardBillBusy ? (lang === 'th' ? 'กำลังพิมพ์…' : 'Printing…') : (lang === 'th' ? 'พิมพ์ใบแจ้งยอด (บัตร) ให้ลูกค้าดู' : 'Print card check bill')}
              </button>
            )}
            {cardBillMsg && <div style={{ textAlign: 'center', fontSize: '0.85rem', fontWeight: 700, color: cardBillMsg.startsWith('✅') ? '#15803d' : '#dc2626', marginBottom: '0.6rem' }}>{cardBillMsg}</div>}
            <button data-testid="card-confirm"
              onClick={() => { setTransferDue(null); setPendingComplete({ method: 'บัตรเครดิต', details: { card: cardTotal, cardFee, cardFeeRate: cardRate } }); setPaymentStep('success'); setAutoFinish(true); }}
              className="confirm-btn" style={{ background: '#d97706', color: '#ffffff', width: '100%', fontWeight: '800' }}>
              <CheckCircle size={18} style={{ display: 'inline', verticalAlign: 'middle', marginRight: '6px' }} />
              {lang === 'th' ? 'ยืนยันรูดบัตรแล้ว' : 'Confirm Card Payment Done'}
            </button>
            <p style={{ color: '#64748b', fontSize: '0.8rem', margin: '0.6rem 0 0', fontWeight: 600, lineHeight: 1.5 }}>
              {lang === 'th' ? 'บิลเลขที่' : 'Bill No'} <strong style={{ color: '#ea580c' }}>{orderNumber}</strong><br />
              {lang === 'th' ? 'ลูกค้าเปลี่ยนใจไม่จ่ายบัตร → กด ← กลับ ค่าธรรมเนียมหายเอง' : 'Customer changes mind → tap ← back, the fee is dropped'}
            </p>
          </>
        )}

        {/* ── Step 4: Success + พรีวิวใบเสร็จ ── */}
        {paymentStep === 'success' && (
          <div style={{ textAlign: 'center' }}>
            <CheckCircle size={48} color="#16a34a" style={{ margin: '0 auto 0.5rem' }} />
            <h3 style={{ color: '#16a34a', margin: '0 0 0.25rem', fontWeight: '800' }}>{lang === 'th' ? 'ชำระเงินสำเร็จ!' : 'Payment Successful!'}</h3>
            <p style={{ color: '#475569', fontSize: '0.85rem', margin: '0 0 1rem', fontWeight: '600' }}>
              {lang === 'th' ? 'พรีวิวใบเสร็จ (80mm)' : 'Receipt preview (80mm)'}
            </p>

            <div style={{ background: 'white', borderRadius: '8px', width: '302px', maxWidth: '100%', margin: '0 auto 1.25rem', boxShadow: '0 8px 30px rgba(0,0,0,0.15)', textAlign: 'left', overflow: 'hidden', border: '1px solid #cbd5e1' }}>
              <style>{scopedSlipCss('.slip-body')}</style>
              <div className="slip-body" dangerouslySetInnerHTML={{ __html: buildReceiptHtml('(ออกเลขเมื่อบันทึกบิล)') }} />
            </div>

            <div style={{ display: 'flex', gap: '0.75rem' }}>
              <button
                onClick={() => finalizeComplete(true)}
                style={{ flex: 1, padding: '0.85rem', background: '#eff6ff', border: '1.5px solid #bfdbfe', borderRadius: '12px', color: '#2563eb', fontWeight: 800, cursor: 'pointer', fontFamily: 'inherit', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '0.4rem' }}
              >
                <Printer size={18} /> {lang === 'th' ? 'พิมพ์ใบเสร็จ' : 'Print'}
              </button>
              <button
                onClick={() => finalizeComplete(false)}
                className="confirm-btn"
                style={{ flex: 1.4, background: '#16a34a', color: '#ffffff', fontWeight: '800' }}
              >
                <CheckCircle size={18} style={{ display: 'inline', verticalAlign: 'middle', marginRight: '6px' }} />
                {lang === 'th' ? 'เสร็จสิ้น' : 'Done'}
              </button>
            </div>
            {/* กดวิธีชำระผิด → ย้อนกลับไปเลือกใหม่ (ยังไม่ได้บันทึกบิล) */}
            <button type="button" onClick={() => { setPendingComplete(null); setPaymentStep(pendingComplete?.details?.voucher ? 'voucher' : 'payment_method'); }}
              style={{ marginTop: '0.75rem', background: 'none', border: 'none', color: '#64748b', fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit', display: 'inline-flex', alignItems: 'center', gap: '0.3rem' }}>
              <ArrowLeft size={16} /> {lang === 'th' ? 'ย้อนกลับ เลือกวิธีชำระใหม่' : 'Back to payment method'}
            </button>
          </div>
        )}

      </div>
    </div>
  );
};

export default CheckoutModal;
