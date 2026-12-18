// ส่งคำสั่งแก้ตัวเลขในประวัติ (InlineNums) + แปลงข้อความ error
import { API_URL } from './api';

export const postAction = (body) => fetch(API_URL, { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: JSON.stringify(body) })
  .then(r => r.json()).catch(() => null);
export const editError = (json) => (!json ? 'บันทึกไม่สำเร็จ ตรวจสอบการเชื่อมต่อ'
  : /Unknown action/i.test(json.error || '') ? 'API ยังเป็นรุ่นเก่า — รัน update-api.bat ที่เครื่อง SQL ก่อน'
    : json.error || 'บันทึกไม่สำเร็จ');
