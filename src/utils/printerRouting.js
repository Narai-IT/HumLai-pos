// ===============================================================
// จับคู่รายการอาหารกับเครื่องพิมพ์ แล้วสั่งพิมพ์แยกใบตามเครื่อง
// ---------------------------------------------------------------
// ลำดับการเลือกเครื่องพิมพ์ของแต่ละรายการ:
//   1) เมนูตั้ง printerId ไว้ (จัดการเมนู / เมนูรายสาขา)
//   2) เครื่องครัว/บาร์ที่เลือกหมวดของเมนูนี้ไว้ (ตั้งค่าเครื่องพิมพ์ > หมวดที่พิมพ์) — ตรงหลายเครื่อง = ออกทุกเครื่อง
//   3) เครื่องครัวที่ไม่ได้จำกัดหมวด → บาร์ที่ไม่จำกัดหมวด → เครื่องครัวเครื่องแรก
// ===============================================================

import { sendPrintJob } from './printServer';

const PRINTERS_KEY = 'printers_config';

// ชื่อรายการจากชีตมีจำนวนต่อท้าย เช่น "ข้าวกะเพราหมู (x2)" — ตัดออกก่อนจับคู่เมนู
export const stripQty = (name) => String(name || '').replace(/\s*\(x\d+\)\s*$/, '').trim();

export const getPrinters = () => {
  try {
    const stored = localStorage.getItem(PRINTERS_KEY);
    if (stored) {
      const list = JSON.parse(stored);
      if (Array.isArray(list) && list.length > 0) return list;
    }
  } catch (e) { /* ค่าเสีย ให้ตกไปใช้ค่าเก่าด้านล่าง */ }

  // รองรับเครื่องที่ตั้งค่าไว้ก่อนมีหน้าจัดการหลายเครื่องพิมพ์
  const legacy = [];
  const receiptIp = localStorage.getItem('printer_receipt_ip');
  const kitchenIp = localStorage.getItem('printer_kitchen_ip');
  if (receiptIp) legacy.push({ id: 'legacy-receipt', name: 'ใบเสร็จ', ip: receiptIp, type: 'receipt' });
  if (kitchenIp) legacy.push({ id: 'legacy-kitchen', name: 'ครัว', ip: kitchenIp, type: 'kitchen' });
  return legacy;
};

// ชีตฝั่งเซิร์ฟเวอร์เก็บเครื่องพิมพ์ไว้ไม่ครบทุกฟิลด์ (สคริปต์รุ่นเก่าเก็บแค่ id/name/ip/type)
// ถ้าเอารายการจากเซิร์ฟเวอร์เขียนทับตรง ๆ ค่าที่ตั้งเพิ่มในเครื่องนี้ เช่น printMode (แยกใบ/รวมใบ)
// จะหายไปเองตอน sync รอบถัดไป — ตั้งเสร็จดูเหมือนบันทึกได้ แล้วอยู่ ๆ ก็เด้งกลับเป็นค่าเริ่มต้น
// จึงต้องรวมของเดิมในเครื่องเข้ากับรายการจากเซิร์ฟเวอร์ก่อนบันทึกทับเสมอ
export const mergeServerPrinters = (serverPrinters = [], localPrinters = getPrinters()) => {
  if (!Array.isArray(serverPrinters)) return [];

  const findLocal = (printer) =>
    localPrinters.find(local => String(local.id) === String(printer.id)) ||
    localPrinters.find(local => local.ip && local.ip === printer.ip) ||
    null;

  return serverPrinters.map(printer => {
    const local = findLocal(printer);
    if (!local) return printer;
    // ฟิลด์ที่เซิร์ฟเวอร์ไม่มี (หรือส่งมาเป็นค่าว่าง) ให้คงค่าที่ตั้งไว้ในเครื่องนี้
    const merged = { ...local, ...printer };
    Object.keys(printer).forEach(key => {
      const value = printer[key];
      if ((value === '' || value === undefined || value === null) && local[key] !== undefined) {
        merged[key] = local[key];
      }
    });
    return merged;
  });
};

export const getPrinterByType = (type, printers = getPrinters()) =>
  printers.find(p => p.type === type && p.ip) || null;

export const getPrinterById = (id, printers = getPrinters()) => {
  if (id === undefined || id === null || id === '') return null;
  return printers.find(p => String(p.id) === String(id) && p.ip) || null;
};

// เครื่องสำรอง = เครื่องแรกที่มี IP ยกเว้นเครื่องบัตรคิว (เครื่องหน้าร้านสำหรับลูกค้า ไม่ให้ใบครัว/ใบเสร็จไปออก)
export const firstGeneralPrinter = (printers = getPrinters()) => printers.find(p => p.ip && p.type !== 'queue') || null;

// เครื่องสำหรับใบเสร็จ/ใบแจ้งยอด/ใบกำกับภาษี/ปิดยอด: เครื่องใบเสร็จ → เครื่องแรก (ไม่ใช่เครื่องบัตรคิว)
export const getReceiptPrinter = (printers = getPrinters()) => getPrinterByType('receipt', printers) || firstGeneralPrinter(printers);

// บัตรคิว: เครื่องประเภท "บัตรคิว" ถ้าตั้งไว้ → ไม่มีก็ออกเครื่องใบเสร็จ (แคชเชียร์)
export const getQueuePrinter = (printers = getPrinters()) => getPrinterByType('queue', printers) || getReceiptPrinter(printers);

// เครื่องสำรองสำหรับใบครัว: ครัว → บาร์ → เครื่องแรกที่มี IP (ไม่ใช่เครื่องบัตรคิว)
const fallbackKitchenPrinter = (printers) =>
  getPrinterByType('kitchen', printers) ||
  getPrinterByType('bar', printers) ||
  firstGeneralPrinter(printers) ||
  null;

// หมวดที่เครื่องพิมพ์เลือกไว้ ([] = ไม่จำกัด พิมพ์ได้ทุกหมวด)
export const printerCategories = (printer) =>
  (Array.isArray(printer && printer.categories) ? printer.categories : []).map(String).filter(Boolean);

// เครื่องใบเสร็จเลือกหมวดได้ด้วย — ร้านที่ใช้เครื่องเดียวทั้งใบเสร็จและใบครัวของบางหมวด
const CATEGORY_PRINTER_TYPES = ['kitchen', 'bar', 'receipt'];

// เครื่องพิมพ์ที่รายการนี้ต้องไปออก (อาจมากกว่า 1 เครื่อง) — ดูลำดับที่หัวไฟล์
export const printersForMenuItem = (menuItem, printers = getPrinters()) => {
  const byId = getPrinterById(menuItem?.printerId, printers);
  if (byId) return [byId];

  // ใช้หมวดหลักของเมนู (หมวดเสริมมีไว้แสดงหน้าขายเท่านั้น ไม่งั้นเมนูที่อยู่หลายหมวดจะพิมพ์ซ้ำ)
  const category = String(menuItem?.category || '');
  if (category) {
    const byCategory = printers.filter(p =>
      p.ip && CATEGORY_PRINTER_TYPES.includes(p.type) && printerCategories(p).includes(category)
    );
    if (byCategory.length > 0) return byCategory;
  }

  const general =
    printers.find(p => p.ip && p.type === 'kitchen' && printerCategories(p).length === 0) ||
    printers.find(p => p.ip && p.type === 'bar' && printerCategories(p).length === 0) ||
    fallbackKitchenPrinter(printers);
  return general ? [general] : [];
};


// ── ตัวเลือกในป๊อปอัพที่เป็นเมนูของหมวดที่มีเครื่องเฉพาะ (เช่น เครื่องดื่มในชุด → บาร์) ──
// ใบครัวยังพิมพ์ตัวเลือกใต้รายการหลักเหมือนเดิม และส่งตัวเลือกนั้นไปพิมพ์เป็นรายการของตัวเองที่เครื่องของหมวดนั้นด้วย
// ตัวเลือกจากหน้าขาย: "เป๊ปซี่ ×2" · จากระบบ: "↳ เป๊ปซี่" — ตัดเครื่องหมาย/จำนวนออกก่อนจับคู่ชื่อเมนู
export const parseOptionText = (raw) => {
  let name = String(raw || '').replace(/^\s*(↳|•)\s*/, '').trim();
  let count = 1;
  const m = name.match(/\s*×\s*(\d+)\s*$/);
  if (m) { count = parseInt(m[1], 10) || 1; name = name.slice(0, m.index).trim(); }
  return { name, count };
};

// เครื่องเฉพาะของเมนู: เมนูตั้งเครื่องไว้เอง หรือเครื่องที่เลือกหมวดของเมนูนี้ (ไม่รวมเครื่องครัวหลัก)
const dedicatedPrinters = (menuItem, printers) => {
  const byId = getPrinterById(menuItem?.printerId, printers);
  if (byId) return [byId];
  const category = String(menuItem?.category || '');
  if (!category) return [];
  return printers.filter(p => p.ip && CATEGORY_PRINTER_TYPES.includes(p.type) && printerCategories(p).includes(category));
};

// แบ่งรายการอาหารออกเป็นกลุ่มตามเครื่องพิมพ์ที่ต้องไป
export const groupItemsByPrinter = (items = [], allMenu = [], printers = getPrinters()) => {
  const groups = new Map();
  const unrouted = [];

  // รวมตามเครื่องจริง (IP) — เครื่องเดียวกันที่ตั้งไว้สองรายการ (เช่น ใบเสร็จ + ครัว) ออกใบเดียว ไม่แยกสองใบ
  const keyOf = (printer) => String(printer.ip || printer.id).trim().toLowerCase();
  const findMenu = (n) => allMenu.find(m => stripQty(m.name) === n || (m.nameEn && stripQty(m.nameEn) === n));
  const add = (printer, item) => {
    const key = keyOf(printer);
    if (!groups.has(key)) groups.set(key, { printer, items: [] });
    const g = groups.get(key);
    if (!g.items.includes(item)) g.items.push(item);
  };
  items.forEach(item => {
    const name = stripQty(item.isFlattened ? item.name : item.food?.name);
    const menuItem = allMenu.find(m => stripQty(m.name) === name || (m.nameEn && stripQty(m.nameEn) === name));
    const targets = printersForMenuItem(menuItem, printers);

    if (targets.length === 0) {
      unrouted.push(item);
      return;
    }
    targets.forEach(printer => add(printer, item));

    // ตัวเลือกที่เป็นเมนูของหมวดที่มีเครื่องเฉพาะ → ส่งไปเครื่องนั้นด้วย (ข้ามเครื่องที่ได้รายการหลักอยู่แล้ว)
    const parentQty = item.isFlattened
      ? (parseInt((String(item.name || '').match(/\(x(\d+)\)\s*$/) || [])[1], 10) || 1)
      : (Number(item.quantity) || 1);
    const parentKeys = new Set(targets.map(keyOf));
    const options = item.isFlattened ? (item.subItems || []) : (item.allPopups || []).map(p => p && p.name);
    options.forEach(raw => {
      const { name: optName, count } = parseOptionText(raw);
      const optMenu = optName ? findMenu(optName) : null;
      if (!optMenu) return;
      dedicatedPrinters(optMenu, printers).forEach(printer => {
        if (parentKeys.has(keyOf(printer))) return;
        const q = parentQty * count;
        add(printer, { isFlattened: true, name: q > 1 ? `${optName} (x${q})` : optName, subItems: [`↳ จากชุด ${name}`], fromOption: true });
      });
    });
  });

  return { groups: Array.from(groups.values()), unrouted };
};

// เครื่องพิมพ์ครัว/บาร์ ตั้งได้ว่าจะพิมพ์รวมใบเดียว หรือแยกใบละรายการ
// (ตั้งที่ จัดการหลังบ้าน > ตั้งค่าเครื่องพิมพ์) ไม่ได้ตั้ง = รวมใบเดียวเหมือนเดิม
// เลือกได้เฉพาะครัวกับบาร์ — ใบเสร็จต้องรวมใบเดียวเสมอ ถึงจะมีค่าค้างอยู่ก็ไม่สน
const SEPARATE_ALLOWED_TYPES = ['kitchen', 'bar'];
export const printsSeparately = (printer) =>
  !!printer && printer.printMode === 'separate' && SEPARATE_ALLOWED_TYPES.includes(printer.type);

// พิมพ์ใบครัวของออเดอร์ แยกใบไปตามเครื่องพิมพ์ของแต่ละเมนู
// คืนค่า { success, printed, total, error } โดย total = จำนวน "ใบ" ที่สั่งพิมพ์
export const printKitchenOrder = async (order, allMenu = []) => {
  const printers = getPrinters();
  if (printers.length === 0) {
    return { success: false, printed: 0, total: 0, error: 'ยังไม่ได้ตั้งค่าเครื่องพิมพ์ — ไปที่ ตั้งค่าแอดมิน > ตั้งค่าเครื่องพิมพ์' };
  }

  const { groups } = groupItemsByPrinter(order.items, allMenu, printers);
  if (groups.length === 0) {
    return { success: false, printed: 0, total: 0, error: 'ไม่พบเครื่องพิมพ์ที่ใช้งานได้ (ยังไม่ได้ระบุ IP Address)' };
  }

  const results = [];
  // ยิงขนานกันได้เฉพาะข้ามเครื่อง — งานของเครื่องเดียวกันต้องส่งทีละใบรอให้จบก่อน
  // เพราะเครื่องความร้อนรับงานได้ทีละงาน ยิงพร้อมกันหลายใบมีสิทธิ์พิมพ์ปนกันหรือหล่นหาย
  await Promise.all(groups.map(async ({ printer, items }) => {
    const tickets = printsSeparately(printer) ? items.map(item => [item]) : [items];
    for (const ticketItems of tickets) {
      const res = await sendPrintJob({
        ip: printer.ip,
        // ใบสั่งอาหารเป็นใบครัวเสมอ แม้ไปออกเครื่องที่ตั้งเป็น "ใบเสร็จ" (ร้านที่มีเครื่องเดียว)
        // — เดิมส่งเป็นใบเสร็จ เลยมีหัวร้าน/ที่อยู่ และเปิดลิ้นชักเก็บเงินทุกครั้งที่ส่งครัว
        printerType: 'kitchen',
        orderData: { ...order, items: ticketItems, printStyle: printer.printStyle || null }
      });
      results.push({ printer, ...res });
    }
  }));

  const failed = results.filter(r => !r.success);
  return {
    success: failed.length === 0,
    printed: results.length - failed.length,
    total: results.length,
    error: failed.length
      ? failed.map(f => `${f.printer.name || f.printer.ip}: ${f.error}`).join(' | ')
      : null
  };
};

// ─────────────────────────────────────────────
// ใบแจ้งยอด (check bill) — ให้ลูกค้าตรวจรายการและยอดก่อนจ่าย
// ใช้เครื่องประเภทใบเสร็จเป็นหลัก ไม่มีก็ใช้เครื่องแรกที่มี IP
// printerType 'prebill' บอก Print Server ว่าอย่าเปิดลิ้นชักเก็บเงิน
// ─────────────────────────────────────────────
export const printPreBill = async (order) => {
  const printers = getPrinters();
  const printer = getReceiptPrinter(printers);
  if (!printer) {
    return { success: false, error: 'ยังไม่ได้ตั้งค่าเครื่องพิมพ์ใบเสร็จ — ไปที่ จัดการหลังบ้าน > ตั้งค่าเครื่องพิมพ์' };
  }
  return await sendPrintJob({ ip: printer.ip, printerType: 'prebill', orderData: order });
};
