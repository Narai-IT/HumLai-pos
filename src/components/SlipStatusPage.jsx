import React, { useState, useEffect, useCallback } from 'react';
import { RefreshCw, X, Search } from 'lucide-react';
import { API_URL } from '../utils/api';

// ── หน้าพนักงาน > เพิ่มเติม > สถานะสลิปโอนเงิน (วันนี้) ──
// 1 แถว = 1 การชำระผ่าน QR ที่ลูกค้าแนบสลิป (แสดงสลิปล่าสุด) · เลขที่บิลเมื่อออกบิลแล้ว · ดูรูปสลิปได้
// ข้อมูลจาก getSlipStatus (ต้องล็อกอิน · เห็นเฉพาะสาขาตัวเอง)

const POLL_MS = 15000;
const KINDS = {
  passed: { label: '✅ ผ่าน', tile: 'ผ่าน', c: '#166534', bg: '#dcfce7', line: '#86efac', n: '#16a34a' },
  waiting: { label: '⏳ รอธนาคารยืนยัน', tile: 'รอธนาคารยืนยัน', c: '#1d4ed8', bg: '#dbeafe', line: '#93c5fd', n: '#2563eb' },
  failed: { label: '❌ ไม่ผ่าน', tile: 'ไม่ผ่าน', c: '#b91c1c', bg: '#fee2e2', line: '#fca5a5', n: '#dc2626' },
  error: { label: '⚠️ ตรวจไม่ได้', tile: 'ตรวจไม่ได้', c: '#92400e', bg: '#fef3c7', line: '#fcd34d', n: '#d97706' },
};
const PAY = { pending: 'รอพนักงานยืนยัน', rejected: 'พนักงานกด "ยังไม่ได้รับเงิน"', abandoned: 'ลูกค้ายกเลิก/ไม่ได้ชำระ', approving: 'กำลังออกบิล' };

const baht = (n) => (Number(n) || 0).toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const hhmm = (s) => { const m = String(s || '').match(/T(\d{2}:\d{2})/); return m ? m[1] : ''; };
const clock = (ms) => { try { return new Date(ms).toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Bangkok' }); } catch { return ''; } };
const shortNo = (no) => { const s = String(no || ''); const i = s.lastIndexOf('-'); return i >= 0 ? s.slice(i + 1) : s; };
// QR สั่งกลับบ้านไม่มีโต๊ะ — ขึ้นเป็น "กลับบ้าน" แทน "โต๊ะ -"
const placeOf = (s) => (s.tableNo ? `โต๊ะ ${s.tableNo}` : /กลับบ้าน/.test(String(s.dining || '')) ? '🛍️ กลับบ้าน' : 'โต๊ะ -');
const thaiDay = (ymd) => {
  try { return new Date(ymd + 'T12:00:00+07:00').toLocaleDateString('th-TH', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Bangkok' }); }
  catch { return ymd; }
};

const overlay = { position: 'fixed', inset: 0, background: 'rgba(15,23,42,0.55)', zIndex: 900, display: 'flex', alignItems: 'flex-start', justifyContent: 'center', padding: '2vh 1rem', overflowY: 'auto' };
const panel = { background: '#fff', borderRadius: 16, width: '100%', maxWidth: 940, padding: '1.1rem 1.25rem', color: '#0f172a', fontFamily: 'inherit', boxShadow: '0 20px 50px rgba(0,0,0,0.25)' };
const sb = { border: '1.5px solid #cbd5e1', background: '#fff', borderRadius: 9, padding: '0.35rem 0.7rem', fontSize: '0.8rem', fontWeight: 800, cursor: 'pointer', fontFamily: 'inherit', whiteSpace: 'nowrap', color: '#0f172a', display: 'inline-flex', alignItems: 'center', gap: 4 };

export default function SlipStatusPage({ onClose, branchId = '', branchName = '', onOpenBill }) {
  const [day, setDay] = useState('');
  const [slips, setSlips] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [filter, setFilter] = useState('all');
  const [search, setSearch] = useState('');
  const [view, setView] = useState(null);      // { title, url, error }

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`${API_URL}?action=getSlipStatus&branch=${encodeURIComponent(branchId)}`);
      const json = await res.json();
      if (!json || !json.success) throw new Error((json && json.error) || 'โหลดรายการสลิปไม่สำเร็จ');
      setSlips(Array.isArray(json.slips) ? json.slips : []); setDay(json.date || ''); setError('');
    } catch (e) { setError(e.message || 'เชื่อมต่อเซิร์ฟเวอร์ไม่ได้'); }
    setLoading(false);
  }, [branchId]);
  useEffect(() => {
    load();
    const t = setInterval(load, POLL_MS);
    return () => clearInterval(t);
  }, [load]);
  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') { if (view) setView(null); else onClose(); } };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [view, onClose]);

  const openSlip = async (s) => {
    const title = `${placeOf(s)} · ฿${baht(s.expected)}`;
    setView({ title, url: '', error: '' });
    try {
      const res = await fetch(`${API_URL}?action=getSlipImage&id=${encodeURIComponent(s.id)}`);
      const json = await res.json();
      setView(v => v && { ...v, url: json && json.success ? json.dataUrl : '', error: json && json.success ? '' : ((json && json.error) || 'โหลดรูปไม่ได้') });
    } catch { setView(v => v && { ...v, error: 'โหลดรูปไม่ได้' }); }
  };

  const q = search.trim().toLowerCase();
  const matched = slips.filter(s => !q || [s.tableNo, s.orderNumber, shortNo(s.orderNumber), s.senderName, s.senderBank].some(v => String(v || '').toLowerCase().includes(q)));
  const count = (k) => matched.filter(s => s.kind === k).length;
  const shown = filter === 'all' ? matched : matched.filter(s => s.kind === filter);

  // บรรทัดอธิบายใต้สถานะ
  const detail = (s) => {
    if (s.kind === 'waiting' && s.recheck) return { c: '#1d4ed8', t: `${s.recheck.next ? 'ตรวจซ้ำครั้งถัดไป ' + clock(s.recheck.next) + ' · ' : ''}ผ่านแล้วออกบิล/ส่งครัวเอง` };
    const parts = [];
    if (s.kind !== 'passed' && s.reason) parts.push(s.reason);
    if (s.pay === 'approved' && s.kind !== 'passed') parts.push(`พนักงานยืนยันเอง${s.by ? ' (' + s.by + ')' : ''}${/สด/.test(s.paymentMethod) ? ' · รับเงินสด' : ''}`);
    else if (s.pay && s.pay !== 'approved' && PAY[s.pay]) parts.push(PAY[s.pay]);
    if (s.tries > 1) parts.push(`แนบสลิป ${s.tries} ครั้ง`);
    return parts.length ? { c: KINDS[s.kind].c, t: parts.join(' · ') } : null;
  };

  return (
    <div style={overlay} onClick={onClose} data-testid="slip-status-page">
      <div style={panel} onClick={e => e.stopPropagation()}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8 }}>
          <div>
            <div style={{ fontSize: '1.2rem', fontWeight: 800 }}>🏦 สถานะสลิปโอนเงิน · วันนี้</div>
            <div style={{ color: '#64748b', fontSize: '0.82rem', marginTop: 2 }}>
              {[branchName, day && thaiDay(day), 'อัปเดตเองทุก 15 วินาที'].filter(Boolean).join(' · ')}
            </div>
          </div>
          <div style={{ display: 'flex', gap: 6 }}>
            <button style={sb} onClick={load} disabled={loading}><RefreshCw size={14} /> {loading ? 'กำลังโหลด…' : 'รีเฟรช'}</button>
            <button style={sb} onClick={onClose} aria-label="ปิด"><X size={16} /></button>
          </div>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: 8, margin: '0.9rem 0 0.6rem' }}>
          {[['all', 'ทั้งหมด', matched.length], ...Object.keys(KINDS).map(k => [k, KINDS[k].tile, count(k)])].map(([k, label, n]) => {
            const on = filter === k; const st = KINDS[k];
            return (
              <button key={k} data-testid={`slip-filter-${k}`} onClick={() => setFilter(k)}
                style={{ textAlign: 'left', border: `1.5px solid ${on ? '#0f172a' : st ? st.line : '#e2e8f0'}`, boxShadow: on ? 'inset 0 0 0 1px #0f172a' : 'none', borderRadius: 12, padding: '0.45rem 0.65rem', background: '#fff', cursor: 'pointer', fontFamily: 'inherit' }}>
                <div style={{ fontSize: '1.35rem', fontWeight: 800, color: st ? st.n : '#0f172a' }}>{n}</div>
                <div style={{ fontSize: '0.78rem', fontWeight: 700, color: '#475569' }}>{st ? st.label.split(' ')[0] + ' ' : ''}{label}</div>
              </button>
            );
          })}
        </div>

        <div style={{ position: 'relative', marginBottom: '0.6rem' }}>
          <Search size={15} style={{ position: 'absolute', left: 10, top: 10, color: '#94a3b8' }} />
          <input value={search} onChange={e => setSearch(e.target.value)} placeholder="ค้นหา โต๊ะ / เลขที่บิล / ชื่อผู้โอน"
            style={{ width: '100%', boxSizing: 'border-box', border: '1.5px solid #e2e8f0', borderRadius: 10, padding: '0.5rem 0.75rem 0.5rem 2rem', fontSize: '0.88rem', fontFamily: 'inherit' }} />
        </div>

        {error && <div style={{ background: '#fef2f2', border: '1px solid #fecaca', color: '#b91c1c', borderRadius: 10, padding: '0.55rem 0.8rem', marginBottom: 8, fontWeight: 700, fontSize: '0.85rem' }}>{error}</div>}
        {!error && !loading && !shown.length && (
          <div style={{ textAlign: 'center', color: '#94a3b8', padding: '2rem 0' }}>{slips.length ? 'ไม่มีรายการที่ตรงกับตัวกรอง' : 'วันนี้ยังไม่มีลูกค้าแนบสลิป'}</div>
        )}

        <div style={{ display: 'flex', flexDirection: 'column', gap: 7 }}>
          {shown.map(s => {
            const k = KINDS[s.kind] || KINDS.error;
            const d = detail(s);
            return (
              <div key={s.id} data-testid="slip-status-row"
                style={{ display: 'grid', gridTemplateColumns: '52px 74px minmax(0,1fr) 128px 86px auto', gap: 10, alignItems: 'center', border: '1px solid #e2e8f0', borderRadius: 12, padding: '0.55rem 0.75rem' }}>
                <div><div style={{ fontWeight: 800 }}>{hhmm(s.at)}</div><div style={{ color: '#64748b', fontSize: '0.72rem' }}>แนบสลิป</div></div>
                <div><div style={{ fontWeight: 800 }}>{placeOf(s)}</div><div style={{ color: '#64748b', fontSize: '0.72rem' }}>{s.dining}</div></div>
                <div style={{ minWidth: 0 }}>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
                    <span style={{ padding: '0.1rem 0.55rem', borderRadius: 999, fontSize: '0.75rem', fontWeight: 800, color: k.c, background: k.bg, whiteSpace: 'nowrap' }}>
                      {k.label}{s.kind === 'waiting' && s.recheck ? ` · ตรวจซ้ำ ${s.recheck.n}/${s.recheck.max}` : ''}
                    </span>
                    {(s.senderBank || s.senderName) && <span style={{ color: '#64748b', fontSize: '0.78rem' }}>{[s.senderBank, s.senderName].filter(Boolean).join(' · ')}</span>}
                  </div>
                  {d && <div style={{ color: d.c, fontSize: '0.78rem', fontWeight: 700, marginTop: 3 }}>{d.t}</div>}
                </div>
                <div data-testid="slip-status-bill" style={{ textAlign: 'center' }}>
                  {s.orderNumber ? (
                    <>
                      <div style={{ color: '#64748b', fontSize: '0.68rem', fontWeight: 700 }}>เลขที่บิล</div>
                      <div style={{ fontWeight: 800, fontSize: '1.02rem', color: '#0f172a' }}>{shortNo(s.orderNumber)}</div>
                      <div style={{ color: '#94a3b8', fontSize: '0.66rem' }}>{s.orderNumber}</div>
                    </>
                  ) : <div style={{ color: '#94a3b8', fontSize: '0.75rem', fontWeight: 700 }}>ยังไม่ออกบิล</div>}
                </div>
                <div style={{ textAlign: 'right' }}>
                  <div style={{ fontWeight: 800 }}>฿{baht(s.expected)}</div>
                  {s.amount != null && Math.abs(s.amount - s.expected) > 0.009 && <div style={{ color: '#b91c1c', fontSize: '0.7rem', fontWeight: 700 }}>สลิป ฿{baht(s.amount)}</div>}
                </div>
                <div style={{ display: 'flex', gap: 5, justifyContent: 'flex-end' }}>
                  {s.hasImage && <button style={sb} onClick={() => openSlip(s)}>ดูสลิป</button>}
                  {s.orderNumber && onOpenBill && <button style={sb} onClick={() => onOpenBill(s.orderNumber)}>ดูบิล</button>}
                </div>
              </div>
            );
          })}
        </div>
        <div style={{ color: '#64748b', fontSize: '0.75rem', marginTop: 8 }}>
          แตะช่องตัวเลขด้านบนเพื่อกรองสถานะ · "ดูสลิป" เปิดรูปสลิปที่ลูกค้าแนบ{onOpenBill ? ' · "ดูบิล" เปิดบิลในหน้า ยกเลิก/แก้ไขบิล' : ''}
        </div>
      </div>

      {view && (
        <div onClick={e => { e.stopPropagation(); setView(null); }} role="dialog" aria-modal="true" aria-label="รูปสลิป"
          style={{ position: 'fixed', inset: 0, zIndex: 950, background: 'rgba(15,23,42,0.8)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }}>
          <div onClick={e => e.stopPropagation()} style={{ background: '#fff', borderRadius: 14, padding: 12, maxWidth: 420, width: '100%', maxHeight: '94vh', display: 'flex', flexDirection: 'column', gap: 8 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', fontWeight: 800 }}><span>สลิปที่ลูกค้าแนบ · {view.title}</span>
              <button onClick={() => setView(null)} style={{ background: 'none', border: 'none', cursor: 'pointer', fontSize: '1.1rem' }}>✕</button></div>
            {view.url ? <img src={view.url} alt="สลิปโอนเงิน" style={{ width: '100%', maxHeight: '80vh', objectFit: 'contain', borderRadius: 8 }} />
              : <div style={{ padding: '2rem', textAlign: 'center', color: view.error ? '#b91c1c' : '#64748b' }}>{view.error || 'กำลังโหลดรูป…'}</div>}
          </div>
        </div>
      )}
    </div>
  );
}
