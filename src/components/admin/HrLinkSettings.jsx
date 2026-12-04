// หลังบ้าน > สาขา > เชื่อม HR ออฟฟิศ
// ให้หน้า "พนักงาน / ตารางงาน / สแกนหน้า" ของ HumLai ใช้ข้อมูลชุดเดียวกับเว็บ office และ Narai-branch (ฐาน narai_hr ผ่าน office-server)
// ผูกสาขา HumLai → รหัสสาขาใน HR (เช่น uhc) + รหัสเครื่องสแกนหน้า · ตั้งค่าได้เฉพาะแอดมินสำนักงานใหญ่ (api/_lib/hrBridge.js)
import React, { useEffect, useState } from 'react';
import { Users, KeyRound, RefreshCw, Save, Trash2 } from 'lucide-react';
import { API_URL, hasAuthToken } from '../../utils/api';

const post = async (body) => {
  const res = await fetch(API_URL, { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: JSON.stringify(body) });
  const json = await res.json().catch(() => null);
  if (!json) throw new Error('เซิร์ฟเวอร์ไม่ตอบ');
  if (json.success !== true) throw new Error(/Unknown action/i.test(json.error || '') ? 'API ยังเป็นรุ่นเก่า — รัน update-api.bat ที่เครื่อง SQL ก่อน' : (json.error || 'ไม่สำเร็จ'));
  return json;
};

export default function HrLinkSettings() {
  const [cfg, setCfg] = useState(null);
  const [rows, setRows] = useState([]);            // [{ id, name, hr, scan, staff }]
  const [loadErr, setLoadErr] = useState('');
  const [keyOpen, setKeyOpen] = useState(false);
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState('');
  const [msg, setMsg] = useState(null);            // { ok, text }

  const apply = (c) => { setCfg(c); setRows(c.branches.map(b => ({ ...b }))); };
  const loggedIn = hasAuthToken();
  useEffect(() => {
    if (!loggedIn) return undefined;
    let alive = true;
    post({ action: 'getHrLink' }).then(r => { if (alive) apply(r); }).catch(e => { if (alive) setLoadErr(String(e.message || e)); });
    return () => { alive = false; };
  }, [loggedIn]);

  const run = async (name, fn) => {
    setBusy(name); setMsg(null);
    try { await fn(); } catch (e) { setMsg({ ok: false, text: '❌ ' + String(e.message || e) }); }
    setBusy('');
  };
  const refresh = () => run('refresh', async () => { apply(await post({ action: 'getHrLink' })); setLoadErr(''); });
  const saveKey = () => run('key', async () => {
    const r = await post({ action: 'saveHrLink', token: key });
    apply(r); setKeyOpen(false); setKey('');
    setMsg({ ok: true, text: '✅ บันทึกกุญแจแล้ว — office-server ตอบรับ' });
  });
  const removeKey = () => {
    if (!window.confirm('ลบกุญแจ office-server ที่วางไว้?\n\nถ้า office-server ตั้ง API_TOKEN ไว้ หน้าพนักงาน/ตารางงานจะดึงข้อมูลไม่ได้')) return;
    run('key', async () => { apply(await post({ action: 'saveHrLink', removeToken: true })); setMsg({ ok: true, text: 'ลบกุญแจแล้ว' }); });
  };
  const save = () => run('save', async () => {
    const r = await post({ action: 'saveHrLink', branches: rows.map(b => ({ id: b.id, hr: b.hr, scan: b.scan })) });
    apply(r);
    setMsg({ ok: true, text: '✅ บันทึกแล้ว — หน้าพนักงาน / ตารางงาน / สแกนหน้า ของสาขาที่ผูกไว้ใช้ข้อมูล HR ออฟฟิศทันที' });
  });
  const setRow = (id, patch) => setRows(rs => rs.map(b => (b.id === id ? { ...b, ...patch } : b)));
  const dirty = cfg && rows.some((b, i) => (b.hr || '') !== (cfg.branches[i].hr || '') || (b.scan || '') !== (cfg.branches[i].scan || ''));

  const box = { background: '#fff', border: '1px solid rgba(0,0,0,0.1)', borderRadius: 14, padding: '1rem 1.1rem', marginTop: '1.5rem' };
  const btn = { display: 'inline-flex', alignItems: 'center', gap: 5, padding: '0.45rem 0.8rem', borderRadius: 9, border: '1px solid rgba(0,0,0,0.15)', background: '#fff', cursor: 'pointer', fontFamily: 'inherit', fontWeight: 700, fontSize: '0.88rem' };
  const pri = { ...btn, background: 'var(--accent)', border: 'none' };
  const sub = { color: 'var(--text-muted)', fontSize: '0.82rem' };
  const input = { padding: '0.4rem 0.6rem', border: '1px solid #cbd5e1', borderRadius: 8, fontFamily: 'inherit', fontSize: '0.9rem' };
  const ok = (t) => <span style={{ color: '#15803d', fontWeight: 800 }}>✅ {t}</span>;
  const bad = (t) => <span style={{ color: '#b91c1c', fontWeight: 800 }}>❌ {t}</span>;
  const hrCodes = cfg ? cfg.hrBranches : [];

  return (
    <div style={box} data-testid="hr-link-settings">
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        <Users size={20} color="var(--accent-hover)" />
        <b style={{ fontSize: '1.05rem' }}>เชื่อม HR ออฟฟิศ (รายชื่อพนักงาน · ตารางงาน · สแกนหน้า)</b>
        {cfg && <button type="button" style={{ ...btn, marginLeft: 'auto' }} disabled={!!busy} onClick={refresh}><RefreshCw size={14} /> {busy === 'refresh' ? 'กำลังเช็ก…' : 'เช็กใหม่'}</button>}
      </div>
      <p style={{ margin: '0.35rem 0 0.6rem', ...sub }}>
        หน้าหลังบ้าน › พนักงาน ของ HumLai จะอ่าน/เขียนฐาน HR เดียวกับเว็บ office และ Narai-branch (ผ่าน office-server บนเครื่องเซิร์ฟเวอร์) —
        เพิ่มพนักงาน ลงตารางงาน หรือแก้เวลาสแกนที่ไหนก็เห็นตรงกันทุกที่ · ผูกแต่ละสาขากับรหัสสาขาใน HR ก่อน สาขาที่ยังไม่ผูกจะเปิดหน้าพนักงานไม่ได้
      </p>
      {!loggedIn && <div style={{ color: '#b45309', fontWeight: 700, fontSize: '0.88rem' }}>🔒 ต้องล็อกอินด้วยรหัสของแอดมินสำนักงานใหญ่ก่อน</div>}
      {loadErr && <div style={{ color: '#b91c1c', fontWeight: 700, fontSize: '0.88rem' }}>❌ {loadErr}</div>}
      {loggedIn && !cfg && !loadErr && <div style={sub}>กำลังโหลด…</div>}

      {cfg && (
        <>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', borderTop: '1px solid #eef2f7', padding: '0.6rem 0.2rem' }} data-testid="hr-link-status">
            <div style={{ minWidth: 150 }}><b>office-server</b><div style={sub}>{cfg.url}</div></div>
            <div style={{ flex: 1, minWidth: 220, display: 'flex', flexDirection: 'column', gap: 2 }}>
              <div>{cfg.reachable ? ok('ต่อได้') : bad('ต่อไม่ได้')} {cfg.version && <span style={sub}>รุ่น {cfg.version}</span>}</div>
              {!cfg.reachable && cfg.error && <div style={{ ...sub, color: '#b91c1c' }}>{cfg.error}</div>}
              {cfg.reachable && <div>{cfg.hasHrDb ? ok(`ฐาน HR พร้อม · ${hrCodes.length} สาขา`) : bad(`อ่านฐาน HR ไม่ได้${cfg.hrError ? ' — ' + cfg.hrError : ''}`)}</div>}
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', borderTop: '1px solid #eef2f7', padding: '0.6rem 0.2rem' }}>
            <div style={{ minWidth: 150 }}><b>กุญแจ office-server</b><div style={sub}>API_TOKEN (ถ้าตั้งไว้)</div></div>
            <div style={{ flex: 1, minWidth: 220 }} data-testid="hr-key-status">
              {cfg.tokenSource
                ? <><span style={{ color: '#15803d', fontWeight: 800 }}>✅ {cfg.tokenSource === 'env' ? 'ใช้กุญแจจาก .env' : 'วางกุญแจแล้ว'}</span> <span style={sub}>••••{cfg.tokenTail}</span></>
                : <span style={sub}>ไม่ได้ใช้กุญแจ — ไม่ต้องใส่ถ้า office-server ไม่ได้ตั้ง API_TOKEN</span>}
            </div>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              <button type="button" style={btn} disabled={!!busy} onClick={() => { setKeyOpen(!keyOpen); setKey(''); }}><KeyRound size={14} /> {cfg.tokenSource ? 'เปลี่ยนกุญแจ' : 'วางกุญแจ'}</button>
              {cfg.tokenSource === 'db' && <button type="button" style={{ ...btn, color: '#b91c1c' }} disabled={!!busy} onClick={removeKey}><Trash2 size={14} /> ลบ</button>}
            </div>
          </div>
          {keyOpen && (
            <div style={{ background: '#fffbeb', border: '1.5px solid #fcd34d', borderRadius: 12, padding: '0.7rem 0.85rem', marginBottom: 8 }}>
              <b>วางค่า API_TOKEN ของ office-server</b> <span style={sub}>(ไฟล์ .env ของ office-server บนเครื่องเซิร์ฟเวอร์)</span>
              <input type="password" autoComplete="off" spellCheck={false} value={key} onChange={e => setKey(e.target.value)} placeholder="กุญแจ office-server" aria-label="กุญแจ office-server"
                style={{ ...input, width: '100%', boxSizing: 'border-box', fontFamily: 'monospace', margin: '0.45rem 0 0.6rem' }} />
              <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
                <button type="button" style={btn} onClick={() => { setKeyOpen(false); setKey(''); }}>ยกเลิก</button>
                <button type="button" style={pri} disabled={!key.trim() || !!busy} onClick={saveKey}><Save size={14} /> {busy === 'key' ? 'กำลังตรวจ…' : 'บันทึกและทดสอบ'}</button>
              </div>
            </div>
          )}

          <div style={{ borderTop: '1px solid #eef2f7', paddingTop: '0.5rem' }}>
            <div style={{ display: 'flex', gap: 10, ...sub, padding: '0 0.2rem 0.3rem' }}>
              <span style={{ minWidth: 150 }}>สาขา HumLai</span><span style={{ flex: 1 }}>สาขาใน HR ออฟฟิศ · รหัสเครื่องสแกนหน้า (ZKBio — ปกติเหมือนรหัสสาขา)</span>
            </div>
            {rows.map(b => {
              const known = !b.hr || hrCodes.some(h => h.code === b.hr);
              const saved = cfg.branches.find(x => x.id === b.id) || {};
              return (
                <div key={b.id} style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', padding: '0.45rem 0.2rem', borderTop: '1px solid #f1f5f9' }}>
                  <div style={{ minWidth: 150 }}><b>{b.name}</b><div style={sub}>{b.id}</div></div>
                  <select value={b.hr || ''} onChange={e => setRow(b.id, { hr: e.target.value, scan: e.target.value ? e.target.value.toUpperCase() : '' })}
                    aria-label={`สาขา HR ของ ${b.id}`} data-testid={`hr-branch-${b.id}`} style={{ ...input, minWidth: 190 }}>
                    <option value="">— ไม่ผูก —</option>
                    {!known && <option value={b.hr}>{b.hr} (ไม่พบใน HR)</option>}
                    {hrCodes.map(h => <option key={h.code} value={h.code}>{h.code}{h.name && h.name !== h.code ? ` · ${h.name}` : ''}</option>)}
                  </select>
                  <input value={b.scan || ''} onChange={e => setRow(b.id, { scan: e.target.value.toUpperCase().replace(/[^A-Z0-9_-]/g, '') })} disabled={!b.hr}
                    placeholder="เช่น UHC" aria-label={`รหัสเครื่องสแกนของ ${b.id}`} style={{ ...input, width: 110 }} />
                  <span style={sub}>
                    {saved.hr && saved.hr === b.hr
                      ? (saved.staff == null ? <span style={{ color: '#b91c1c' }}>❌ อ่านรายชื่อไม่ได้</span> : <span style={{ color: '#15803d', fontWeight: 700 }}>👥 พนักงาน {saved.staff} คน</span>)
                      : b.hr ? 'ยังไม่บันทึก' : 'ยังไม่ผูก — หน้าพนักงานของสาขานี้ใช้ไม่ได้'}
                  </span>
                </div>
              );
            })}
            <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 8 }}>
              <button type="button" style={pri} disabled={!dirty || !!busy} onClick={save} data-testid="hr-link-save"><Save size={14} /> {busy === 'save' ? 'กำลังบันทึก…' : 'บันทึกการผูกสาขา'}</button>
            </div>
          </div>
          {msg && msg.text && (
            <div style={{ marginTop: 6, padding: '0.45rem 0.7rem', borderRadius: 9, fontWeight: 700, fontSize: '0.86rem',
              background: msg.ok ? '#f0fdf4' : '#fef2f2', color: msg.ok ? '#166534' : '#b91c1c', border: `1px solid ${msg.ok ? '#86efac' : '#fecaca'}` }}>{msg.text}</div>
          )}
        </>
      )}
    </div>
  );
}
