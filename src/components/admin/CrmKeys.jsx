// หลังบ้าน > สาขา > เชื่อมระบบสมาชิก (CRM)
// วางกุญแจ POS ที่ออกจากหลังบ้าน CRM ของแต่ละสาขา → เครื่อง API ตรวจกับ CRM ว่าเป็นกุญแจของสาขานี้จริงแล้วเก็บไว้ ใช้ได้ทันที
// ตัวกุญแจไม่เคยกลับมาที่หน้าเว็บ (เห็นแค่ 4 ตัวท้าย) · ใช้ได้เฉพาะแอดมินสำนักงานใหญ่
import React, { useEffect, useState } from 'react';
import { KeyRound, RefreshCw, Save, Trash2 } from 'lucide-react';
import { API_URL, hasAuthToken } from '../../utils/api';

const post = async (body) => {
  const res = await fetch(API_URL, { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: JSON.stringify(body) });
  const json = await res.json().catch(() => null);
  if (!json) throw new Error('เซิร์ฟเวอร์ไม่ตอบ');
  if (json.success !== true) throw new Error(/Unknown action/i.test(json.error || '') ? 'API ยังเป็นรุ่นเก่า — รัน update-api.bat ที่เครื่อง SQL ก่อน' : (json.error || 'ไม่สำเร็จ'));
  return json;
};
const when = (iso) => {
  if (!iso) return '';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleString('th-TH', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
};

export default function CrmKeys() {
  const [info, setInfo] = useState(null);
  const [loadErr, setLoadErr] = useState('');
  const [open, setOpen] = useState('');            // สาขาที่กำลังวางกุญแจ
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState('');
  const [msg, setMsg] = useState({});              // { [branchId]: { ok, text } }

  const load = async () => {
    try { setInfo(await post({ action: 'getCrmKeys' })); setLoadErr(''); } catch (e) { setLoadErr(String(e.message || e)); }
  };
  // ไม่ได้ล็อกอิน (ร้านไม่ได้บังคับล็อกอิน) → ไม่ยิงอัตโนมัติ เพราะ API จะพาไปหน้าล็อกอินทันที
  const loggedIn = hasAuthToken();
  useEffect(() => {
    if (!loggedIn) return undefined;
    let alive = true;
    post({ action: 'getCrmKeys' }).then(r => { if (alive) setInfo(r); }).catch(e => { if (alive) setLoadErr(String(e.message || e)); });
    return () => { alive = false; };
  }, [loggedIn]);

  const say = (id, ok, text) => setMsg(m => ({ ...m, [id]: { ok, text } }));
  const save = async (id) => {
    setBusy(id); say(id, true, '');
    try {
      const r = await post({ action: 'saveCrmKey', branchId: id, key });
      say(id, true, `✅ เชื่อมสำเร็จ — ระบบสมาชิกยืนยันว่าเป็นกุญแจของสาขา ${r.crmBranch}${r.crmBranchName ? ' ' + r.crmBranchName : ''} · ใช้ได้ทันที`
        + (r.earnEnabled ? '' : ' (สาขานี้ปิดสะสมแต้มอยู่ที่ CRM)'));
      setOpen(''); setKey(''); await load();
    } catch (e) { say(id, false, '❌ ' + String(e.message || e)); }
    setBusy('');
  };
  const test = async (id) => {
    setBusy(id); say(id, true, '');
    try {
      const r = await post({ action: 'testCrmKey', branchId: id });
      if (!r.match) say(id, false, `⚠️ ต่อได้ แต่กุญแจนี้เป็นของสาขา ${r.crmBranch}${r.crmBranchName ? ' ' + r.crmBranchName : ''} ใน CRM — แต้มจะเข้าสาขานั้น ควรออกกุญแจของสาขานี้แล้ววางใหม่`);
      else say(id, true, `✅ ต่อได้ · CRM: ${r.crmBranch}${r.crmBranchName ? ' ' + r.crmBranchName : ''}` + (r.earnEnabled ? '' : ' (ปิดสะสมแต้มอยู่ที่ CRM)'));
      await load();
    } catch (e) { say(id, false, '❌ ' + String(e.message || e)); }
    setBusy('');
  };
  const remove = async (id) => {
    if (!window.confirm(`ลบกุญแจของสาขา ${id} ที่วางไว้?\n\nถ้าใน .env ไม่มีกุญแจของสาขานี้ เครื่องจะค้นสมาชิก/ส่งบิลให้แต้มไม่ได้จนกว่าจะวางใหม่`)) return;
    setBusy(id);
    try {
      const r = await post({ action: 'deleteCrmKey', branchId: id });
      say(id, true, r.source === 'none' ? 'ลบแล้ว — สาขานี้ยังไม่เชื่อม' : 'ลบแล้ว — กลับไปใช้กุญแจจาก .env');
      await load();
    } catch (e) { say(id, false, '❌ ' + String(e.message || e)); }
    setBusy('');
  };

  const box = { background: '#fff', border: '1px solid rgba(0,0,0,0.1)', borderRadius: 14, padding: '1rem 1.1rem', marginTop: '1.5rem' };
  const btn = { display: 'inline-flex', alignItems: 'center', gap: 5, padding: '0.45rem 0.8rem', borderRadius: 9, border: '1px solid rgba(0,0,0,0.15)', background: '#fff', cursor: 'pointer', fontFamily: 'inherit', fontWeight: 700, fontSize: '0.88rem' };
  const pri = { ...btn, background: 'var(--accent)', border: 'none' };
  const sub = { color: 'var(--text-muted)', fontSize: '0.82rem' };

  const status = (b) => {
    if (b.source === 'db') return <><span style={{ color: '#15803d', fontWeight: 800 }}>✅ เชื่อมแล้ว</span> <span style={sub}>กุญแจ ••••{b.tail}{b.testedAt ? ` · ตรวจล่าสุด ${when(b.testedAt)}` : ''}{b.savedBy ? ` · วางโดย ${b.savedBy}` : ''}</span></>;
    if (b.source === 'env') return <><span style={{ color: '#475569', fontWeight: 800 }}>⚙️ ใช้กุญแจจาก .env</span> <span style={sub}>••••{b.tail} · วางกุญแจที่นี่แทนได้</span></>;
    if (b.source === 'alias') return <><span style={{ color: '#475569', fontWeight: 800 }}>⚙️ ใช้กุญแจจาก .env</span> <span style={sub}>(ของรหัสเดิม {b.via}) ••••{b.tail} · วางกุญแจที่นี่แทนได้</span></>;
    if (b.source === 'star') return <><span style={{ color: '#475569', fontWeight: 800 }}>⚙️ ใช้กุญแจกลาง (*) จาก .env</span> <span style={sub}>••••{b.tail}</span></>;
    return <><span style={{ color: '#b45309', fontWeight: 800 }}>⚪ ยังไม่เชื่อม</span> <span style={sub}>ปิดบิลได้ปกติ แต่ค้นสมาชิก/ให้แต้มไม่ได้</span></>;
  };

  return (
    <div style={box} data-testid="crm-keys">
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        <KeyRound size={20} color="var(--accent-hover)" />
        <b style={{ fontSize: '1.05rem' }}>เชื่อมระบบสมาชิก (CRM)</b>
        {info && <span style={{ ...sub, marginLeft: 'auto' }}>{info.enabled ? info.url.replace(/^https?:\/\//, '') : '⚠️ ยังไม่ได้ตั้ง CRM_URL ใน .env ของเครื่อง API'}</span>}
      </div>
      <p style={{ margin: '0.35rem 0 0.6rem', ...sub }}>
        เปิดสาขาใหม่: หลังบ้าน CRM › สาขา › 🔑 กุญแจ POS › ออกกุญแจใหม่ แล้วคัดลอกมาวางที่แถวของสาขานั้น · บันทึกแล้วใช้ได้ทันที ไม่ต้องแก้ .env หรือรีสตาร์ท ·
        กุญแจเก็บที่เครื่อง API เท่านั้น หน้านี้เห็นแค่ 4 ตัวท้าย
      </p>
      {!loggedIn && <div style={{ color: '#b45309', fontWeight: 700, fontSize: '0.88rem' }}>🔒 ต้องล็อกอินด้วยรหัสของแอดมินสำนักงานใหญ่ก่อน จึงจะดู/วางกุญแจได้</div>}
      {loadErr && <div style={{ color: '#b91c1c', fontWeight: 700, fontSize: '0.88rem' }}>❌ {loadErr}</div>}
      {loggedIn && !info && !loadErr && <div style={sub}>กำลังโหลด…</div>}
      {info && info.branches.map(b => (
        <div key={b.id} style={{ borderTop: '1px solid #eef2f7', padding: '0.6rem 0.2rem', background: b.source === 'none' ? '#fffdf5' : undefined }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <div style={{ minWidth: 150 }}><b>{b.name}</b><div style={sub}>{b.id}</div></div>
            <div style={{ flex: 1, minWidth: 220 }}>{status(b)}</div>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              {b.source !== 'none' && <button type="button" style={btn} disabled={!!busy || !info.enabled} onClick={() => test(b.id)}><RefreshCw size={14} /> {busy === b.id ? 'กำลังตรวจ…' : 'ทดสอบ'}</button>}
              <button type="button" style={b.source === 'none' ? pri : btn} disabled={!!busy || !info.enabled} onClick={() => { setOpen(open === b.id ? '' : b.id); setKey(''); say(b.id, true, ''); }}>
                <KeyRound size={14} /> {b.source === 'db' ? 'เปลี่ยนกุญแจ' : 'วางกุญแจ'}
              </button>
              {b.source === 'db' && <button type="button" style={{ ...btn, color: '#b91c1c' }} disabled={!!busy} onClick={() => remove(b.id)}><Trash2 size={14} /> ลบ</button>}
            </div>
          </div>
          {open === b.id && (
            <div style={{ background: '#fffbeb', border: '1.5px solid #fcd34d', borderRadius: 12, padding: '0.7rem 0.85rem', marginTop: 8 }}>
              <b>วางกุญแจของ {b.id} {b.name !== b.id ? b.name : ''}</b>
              <input type="password" autoComplete="off" spellCheck={false} value={key} onChange={e => setKey(e.target.value)} placeholder="crm_…" aria-label={`กุญแจ CRM ของ ${b.id}`}
                style={{ width: '100%', boxSizing: 'border-box', padding: '0.6rem 0.75rem', border: '1px solid #cbd5e1', borderRadius: 9, fontFamily: 'monospace', fontSize: '0.95rem', margin: '0.45rem 0 0.6rem' }} />
              <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
                <button type="button" style={btn} onClick={() => { setOpen(''); setKey(''); }}>ยกเลิก</button>
                <button type="button" style={pri} disabled={!key.trim() || !!busy} onClick={() => save(b.id)}><Save size={14} /> {busy === b.id ? 'กำลังตรวจกับระบบสมาชิก…' : 'บันทึกและทดสอบ'}</button>
              </div>
            </div>
          )}
          {msg[b.id] && msg[b.id].text && (
            <div style={{ marginTop: 6, padding: '0.45rem 0.7rem', borderRadius: 9, fontWeight: 700, fontSize: '0.86rem',
              background: msg[b.id].ok ? '#f0fdf4' : '#fef2f2', color: msg[b.id].ok ? '#166534' : '#b91c1c', border: `1px solid ${msg[b.id].ok ? '#86efac' : '#fecaca'}` }}>{msg[b.id].text}</div>
          )}
        </div>
      ))}
    </div>
  );
}
