// กล่องแจ้ง "สาขายังไม่ผูก HR ออฟฟิศ" / "ดึงข้อมูล HR ไม่ได้" ของหน้าพนักงาน · ตารางงาน · สแกนหน้า
import React from 'react';

// สาขายังไม่ผูก HR ออฟฟิศ / ต่อ office-server ไม่ได้
export default function HrError({ err, onRetry }) {
  if (!err) return null;
  return (
    <div className="bo-card" style={{ borderColor: err.notLinked ? '#fde68a' : '#fecaca', background: err.notLinked ? '#fffbeb' : '#fef2f2' }} data-testid="hr-error">
      <b style={{ color: err.notLinked ? '#92400e' : '#991b1b' }}>{err.notLinked ? '🔗 สาขานี้ยังไม่ได้เชื่อมกับ HR ออฟฟิศ' : '❌ ดึงข้อมูล HR ไม่ได้'}</b>
      <div className="bo-note" style={{ marginTop: 4 }}>{err.message}</div>
      {onRetry && <button type="button" className="bo-btn ghost sm" style={{ marginTop: 8 }} onClick={onRetry}>🔄 ลองใหม่</button>}
    </div>
  );
}
