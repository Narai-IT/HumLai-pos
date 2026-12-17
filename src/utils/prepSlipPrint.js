// ── ใบเตรียม: พิมพ์ออกเครื่องใบเสร็จ (แคชเชียร์) ทุกครั้งที่ลงบันทึกการเตรียม ──
// รูปแบบใบอยู่ที่ print-ticket.js (printerType 'prep')
// ต่อ Print Server ตรง ๆ ไม่ได้ (แท็บเล็ต/มือถือ) = ส่งผ่านคิวงานพิมพ์ของสาขาตามปกติ
import { getPrinters, getReceiptPrinter } from './printerRouting';
import { sendPrintJob, checkPrintServer } from './printServer';

export const PREP_PRINT_KEY = 'prep_print_slip';
export const prepPrintOn = () => { try { return localStorage.getItem(PREP_PRINT_KEY) !== '0'; } catch { return true; } };
export const setPrepPrintOn = (on) => { try { localStorage.setItem(PREP_PRINT_KEY, on ? '1' : '0'); } catch { /* ignore */ } };

// คืน { success, error, skipped }
export const printPrepSlip = async (prep) => {
  const printer = getReceiptPrinter(getPrinters());
  if (!printer || !printer.ip) return { success: false, skipped: true, error: 'ยังไม่ได้ตั้งค่าเครื่องพิมพ์ใบเสร็จ — ไปที่ หลังบ้าน > เครื่องพิมพ์' };
  const health = await checkPrintServer(2500).catch(() => null);
  const features = health && health.online && health.info ? health.info.features : null;
  if (Array.isArray(features) && !features.includes('prepSlip')) {
    return { success: false, outdated: true, error: 'Print Server ยังเป็นรุ่นเก่า พิมพ์ใบเตรียมไม่ได้ — รัน update-printer.bat ที่คอมเครื่อง Print Server' };
  }
  return await sendPrintJob({ ip: printer.ip, printerType: 'prep', orderData: { prep } });
};
