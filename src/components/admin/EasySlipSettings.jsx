// หลังบ้าน > สาขา > ตรวจสลิปอัตโนมัติ (EasySlip)
// ลูกค้าสั่งเองที่โต๊ะ/ตู้ → โอนแล้วแนบสลิป → เครื่อง API ส่งให้ EasySlip ตรวจ (ยอด · บัญชีร้าน · สลิปซ้ำ · เวลา) → ผ่านแล้วออกบิลส่งครัวเอง
// คีย์เก็บที่เครื่อง API เท่านั้น หน้านี้เห็นแค่ 4 ตัวท้าย · ตั้งค่าได้เฉพาะแอดมินสำนักงานใหญ่ (api/_lib/slipVerify.js)
import React, { useEffect, useState } from 'react';
import { Receipt, KeyRound, RefreshCw, Save, Trash2, Image as ImageIcon } from 'lucide-react';
import { API_URL, hasAuthToken } from '../../utils/api';

const post = async (body) => {
  const res = await fetch(API_URL, { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: JSON.stringify(body) });
  const json = await res.json().catch(() => null);
  if (!json) throw new Error('เซิร์ฟเวอร์ไม่ตอบ');
  if (json.success !== true) throw new Error(/Unknown action/i.test(json.error || '') ? 'API ยังเป็นรุ่นเก่า — รัน update-api.bat ที่เครื่อง SQL ก่อน' : (json.error || 'ไม่สำเร็จ'));
  return json;
};
const get = async (qs) => {
  const res = await fetch(`${API_URL}?${qs}`);
  const json = await res.json().catch(() => null);
  if (!json) throw new Error('เซิร์ฟเวอร์ไม่ตอบ');
  if (json.success !== true) throw new Error(json.error || 'ไม่สำเร็จ');
  return json;
};
const money = (n) => (n == null ? '-' : Number(n).toLocaleString('th-TH', { maximumFractionDigits: 2 }));
const todayTh = () => new Date(Date.now() + 7 * 3600e3).toISOString().slice(0, 10);
const RESULT = {
  passed: { text: '✅ ผ่าน', color: '#15803d' },
  failed: { text: '❌ ไม่ผ่าน', color: '#b91c1c' },
  error: { text: '⚠️ ตรวจไม่ได้', color: '#b45309' },
};

export default function EasySlipSettings() {
  const [cfg, setCfg] = useState(null);
  const [rows, setRows] = useState([]);            // [{ id, name, enabled, acct }] — แก้ในหน้านี้ก่อนกดบันทึก
  const [maxAge, setMaxAge] = useState(30);
  const [loadErr, setLoadErr] = useState('');
  const [keyOpen, setKeyOpen] = useState(false);
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState('');
  const [msg, setMsg] = useState(null);            // { ok, text }
  const [quota, setQuota] = useState(null);
  const [day, setDay] = useState(todayTh());
  const [log, setLog] = useState(null);            // { checks } | { error }
  const [img, setImg] = useState(null);            // { url, error, title }

  const apply = (c) => { setCfg(c); setRows(c.branches.map(b => ({ ...b }))); setMaxAge(c.maxAgeMin); };
  const loggedIn = hasAuthToken();
  useEffect(() => {
    if (!loggedIn) return undefined;
    let alive = true;
    post({ action: 'getEasySlipConfig' }).then(r => { if (alive) apply(r); }).catch(e => { if (alive) setLoadErr(String(e.message || e)); });
    return () => { alive = false; };
  }, [loggedIn]);
  useEffect(() => {
    if (!loggedIn) return undefined;
    let alive = true;
    get(`action=getSlipChecks&date=${day}`).then(r => { if (alive) setLog({ checks: r.checks }); }).catch(e => { if (alive) setLog({ error: String(e.message || e) }); });
    return () => { alive = false; };
  }, [loggedIn, day]);

  const run = async (name, fn) => {
    setBusy(name); setMsg(null);
    try { await fn(); } catch (e) { setMsg({ ok: false, text: '❌ ' + String(e.message || e) }); }
    setBusy('');
  };
  const quotaText = (q) => q && `${q.app ? q.app + ' · ' : ''}ใช้ไป ${money(q.used)}${q.max != null ? ` / ${money(q.max)}` : ''} สลิป`
    + (q.remaining != null ? ` · เหลือ ${money(q.remaining)}` : '') + (q.expiresAt ? ` · หมดอายุ ${new Date(q.expiresAt).toLocaleDateString('th-TH')}` : '');
  const saveKey = () => run('key', async () => {
    const r = await post({ action: 'saveEasySlipConfig', key });
    apply(r.config); setQuota(r.info || null); setKeyOpen(false); setKey('');
    setMsg({ ok: true, text: '✅ บันทึกคีย์แล้ว — EasySlip ตอบรับ' + (r.info ? ` · ${quotaText(r.info)}` : '') });
  });
  const removeKey = () => {
    if (!window.confirm('ลบคีย์ EasySlip ที่วางไว้?\n\nถ้าใน .env ไม่มีคีย์ ลูกค้าจะแนบสลิปไม่ได้ (กลับไปรอพนักงานกดยืนยันแบบเดิม)')) return;
    run('key', async () => { const r = await post({ action: 'saveEasySlipConfig', removeKey: true }); apply(r.config); setQuota(null); setMsg({ ok: true, text: 'ลบคีย์แล้ว' }); });
  };
  const test = () => run('test', async () => { const r = await post({ action: 'testEasySlip' }); setQuota(r.info); setMsg({ ok: true, text: '✅ เชื่อม EasySlip ได้' }); });
  const saveSettings = () => run('save', async () => {
    const r = await post({ action: 'saveEasySlipConfig', maxAgeMin: Number(maxAge) || 30, branches: rows.map(b => ({ id: b.id, enabled: b.enabled, acct: b.acct })) });
    apply(r.config); setMsg({ ok: true, text: '✅ บันทึกแล้ว — ใช้ทันที (ลูกค้าที่เปิดหน้าจ่ายอยู่เห็นปุ่มแนบสลิปภายในไม่กี่วินาที)' });
  });
  const viewImage = async (c) => {
    setImg({ url: '', error: '', title: `${c.BranchId || ''} · ${c.TableNo || ''} · ${String(c.CreatedTh || '').slice(11, 16)}` });
    try { const r = await get(`action=getSlipImage&id=${c.Id}`); setImg(v => v && { ...v, url: r.dataUrl }); } catch (e) { setImg(v => v && { ...v, error: String(e.message || e) }); }
  };
  const setRow = (id, patch) => setRows(rs => rs.map(b => (b.id === id ? { ...b, ...patch } : b)));
  const dirty = cfg && (Number(maxAge) !== cfg.maxAgeMin || rows.some((b, i) => b.enabled !== cfg.branches[i].enabled || (b.acct || '') !== (cfg.branches[i].acct || '')));

  const box = { background: '#fff', border: '1px solid rgba(0,0,0,0.1)', borderRadius: 14, padding: '1rem 1.1rem', marginTop: '1.5rem' };
  const btn = { display: 'inline-flex', alignItems: 'center', gap: 5, padding: '0.45rem 0.8rem', borderRadius: 9, border: '1px solid rgba(0,0,0,0.15)', background: '#fff', cursor: 'pointer', fontFamily: 'inherit', fontWeight: 700, fontSize: '0.88rem' };
  const pri = { ...btn, background: 'var(--accent)', border: 'none' };
  const sub = { color: 'var(--text-muted)', fontSize: '0.82rem' };
  const input = { padding: '0.4rem 0.6rem', border: '1px solid #cbd5e1', borderRadius: 8, fontFamily: 'inherit', fontSize: '0.9rem' };
  const checks = (log && log.checks) || [];
  const count = (k) => checks.filter(c => c.Result === k).length;

  return (
    <div style={box} data-testid="easyslip-settings">
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        <Receipt size={20} color="var(--accent-hover)" />
        <b style={{ fontSize: '1.05rem' }}>ตรวจสลิปอัตโนมัติ (EasySlip)</b>
      </div>
      <p style={{ margin: '0.35rem 0 0.6rem', ...sub }}>
        ลูกค้าที่สั่งเองแล้วโอนผ่าน QR แนบสลิปได้ → ระบบตรวจยอด · บัญชีปลายทางของร้าน · สลิปซ้ำ · เวลาโอน — ผ่านแล้วออกบิลและส่งครัวเอง ไม่ต้องรอพนักงาน ·
        ไม่ผ่าน/ตรวจไม่ได้ → ขึ้นการ์ดให้พนักงานเช็กเองเหมือนเดิม · ต้องลงทะเบียนบัญชีรับเงินของร้านไว้ในหน้า EasySlip ก่อน
      </p>
      {!loggedIn && <div style={{ color: '#b45309', fontWeight: 700, fontSize: '0.88rem' }}>🔒 ต้องล็อกอินด้วยรหัสของแอดมินสำนักงานใหญ่ก่อน</div>}
      {loadErr && <div style={{ color: '#b91c1c', fontWeight: 700, fontSize: '0.88rem' }}>❌ {loadErr}</div>}
      {loggedIn && !cfg && !loadErr && <div style={sub}>กำลังโหลด…</div>}

      {cfg && (
        <>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', borderTop: '1px solid #eef2f7', padding: '0.6rem 0.2rem' }}>
            <div style={{ minWidth: 150 }}><b>คีย์ API</b></div>
            <div style={{ flex: 1, minWidth: 220 }} data-testid="easyslip-key-status">
              {cfg.hasKey
                ? <><span style={{ color: '#15803d', fontWeight: 800 }}>✅ {cfg.source === 'env' ? 'ใช้คีย์จาก .env' : 'วางคีย์แล้ว'}</span> <span style={sub}>••••{cfg.tail}{cfg.savedBy && cfg.source !== 'env' ? ` · วางโดย ${cfg.savedBy}` : ''}</span></>
                : <><span style={{ color: '#b45309', fontWeight: 800 }}>⚪ ยังไม่ใส่คีย์</span> <span style={sub}>ลูกค้ายังแนบสลิปไม่ได้</span></>}
              {quota && <div style={{ ...sub, color: '#0f172a', fontWeight: 600 }} data-testid="easyslip-quota">📊 {quotaText(quota)}</div>}
            </div>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              {cfg.hasKey && <button type="button" style={btn} disabled={!!busy} onClick={test}><RefreshCw size={14} /> {busy === 'test' ? 'กำลังตรวจ…' : 'ทดสอบ / ดูโควตา'}</button>}
              <button type="button" style={cfg.hasKey ? btn : pri} disabled={!!busy} onClick={() => { setKeyOpen(!keyOpen); setKey(''); }}><KeyRound size={14} /> {cfg.hasKey ? 'เปลี่ยนคีย์' : 'วางคีย์'}</button>
              {cfg.source === 'db' && <button type="button" style={{ ...btn, color: '#b91c1c' }} disabled={!!busy} onClick={removeKey}><Trash2 size={14} /> ลบ</button>}
            </div>
          </div>
          {keyOpen && (
            <div style={{ background: '#fffbeb', border: '1.5px solid #fcd34d', borderRadius: 12, padding: '0.7rem 0.85rem', marginBottom: 8 }}>
              <b>วางคีย์ API จากหน้า EasySlip</b> <span style={sub}>(เมนูแอปพลิเคชัน › API Key)</span>
              <input type="password" autoComplete="off" spellCheck={false} value={key} onChange={e => setKey(e.target.value)} placeholder="คีย์ EasySlip" aria-label="คีย์ EasySlip"
                style={{ ...input, width: '100%', boxSizing: 'border-box', fontFamily: 'monospace', margin: '0.45rem 0 0.6rem' }} />
              <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
                <button type="button" style={btn} onClick={() => { setKeyOpen(false); setKey(''); }}>ยกเลิก</button>
                <button type="button" style={pri} disabled={!key.trim() || !!busy} onClick={saveKey}><Save size={14} /> {busy === 'key' ? 'กำลังตรวจกับ EasySlip…' : 'บันทึกและทดสอบ'}</button>
              </div>
            </div>
          )}

          <div style={{ borderTop: '1px solid #eef2f7', padding: '0.6rem 0.2rem' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <b>รับสลิปที่โอนมาไม่เกิน</b>
              <input type="number" min={5} max={1440} value={maxAge} onChange={e => setMaxAge(e.target.value)} style={{ ...input, width: 80 }} aria-label="อายุสลิปสูงสุด (นาที)" />
              <span>นาที</span>
              <span style={sub}>กันเอาสลิปเก่ามาใช้ · ลูกค้าแนบผิดได้ {cfg.maxTries} ครั้งต่อบิล · เก็บรูปสลิป {cfg.keepDays} วัน</span>
            </div>
          </div>

          <div style={{ borderTop: '1px solid #eef2f7', paddingTop: '0.5rem' }}>
            <div style={{ display: 'flex', gap: 10, ...sub, padding: '0 0.2rem 0.3rem' }}>
              <span style={{ minWidth: 150 }}>สาขา</span><span style={{ flex: 1 }}>เปิดให้แนบสลิป · เลขท้ายบัญชีรับเงิน (ไม่บังคับ — ใส่เมื่อแต่ละสาขาใช้บัญชีต่างกัน)</span>
            </div>
            {rows.map(b => (
              <div key={b.id} style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', padding: '0.45rem 0.2rem', borderTop: '1px solid #f1f5f9' }}>
                <div style={{ minWidth: 150 }}><b>{b.name}</b><div style={sub}>{b.id}</div></div>
                <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontWeight: 700, cursor: 'pointer', minWidth: 150 }}>
                  <input type="checkbox" checked={b.enabled} onChange={e => setRow(b.id, { enabled: e.target.checked })} data-testid={`easyslip-enable-${b.id}`} style={{ width: 18, height: 18 }} />
                  {b.enabled ? <span style={{ color: '#15803d' }}>เปิดตรวจสลิป</span> : <span style={{ color: '#64748b' }}>ปิด (รอพนักงาน)</span>}
                </label>
                <input value={b.acct} onChange={e => setRow(b.id, { acct: e.target.value.replace(/\D/g, '').slice(-6) })} inputMode="numeric" placeholder="เช่น 1234"
                  aria-label={`เลขท้ายบัญชีของ ${b.id}`} style={{ ...input, width: 110 }} disabled={!b.enabled} />
              </div>
            ))}
            {!cfg.hasKey && rows.some(b => b.enabled) && (
              <div style={{ color: '#b45309', fontWeight: 700, fontSize: '0.84rem', marginTop: 6 }}>⚠️ ยังไม่ได้ใส่คีย์ — เปิดไว้ก็ยังไม่แสดงปุ่มแนบสลิปให้ลูกค้า</div>
            )}
            <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 8 }}>
              <button type="button" style={pri} disabled={!dirty || !!busy} onClick={saveSettings} data-testid="easyslip-save"><Save size={14} /> {busy === 'save' ? 'กำลังบันทึก…' : 'บันทึกการตั้งค่า'}</button>
            </div>
          </div>
          {msg && msg.text && (
            <div style={{ marginTop: 6, padding: '0.45rem 0.7rem', borderRadius: 9, fontWeight: 700, fontSize: '0.86rem',
              background: msg.ok ? '#f0fdf4' : '#fef2f2', color: msg.ok ? '#166534' : '#b91c1c', border: `1px solid ${msg.ok ? '#86efac' : '#fecaca'}` }}>{msg.text}</div>
          )}
        </>
      )}

      {loggedIn && (
        <div style={{ borderTop: '1px solid #eef2f7', marginTop: 10, paddingTop: 10 }} data-testid="easyslip-log">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 6 }}>
            <b>สลิปที่ตรวจ</b>
            <input type="date" value={day} onChange={e => setDay(e.target.value || todayTh())} style={input} aria-label="วันที่" />
            {checks.length > 0 && <span style={sub}>ผ่าน {count('passed')} · ไม่ผ่าน {count('failed')} · ตรวจไม่ได้ {count('error')}</span>}
          </div>
          {log && log.error && <div style={{ color: '#b91c1c', fontSize: '0.86rem' }}>❌ {log.error}</div>}
          {log && !log.error && checks.length === 0 && <div style={sub}>ยังไม่มีสลิปในวันนี้</div>}
          {checks.length > 0 && (
            <div style={{ overflowX: 'auto' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.84rem' }}>
                <thead><tr style={{ textAlign: 'left', color: '#64748b' }}>
                  {['เวลา', 'สาขา', 'โต๊ะ', 'ยอดบิล', 'ยอดสลิป', 'ผล', 'เหตุผล / ผู้โอน', 'บิล', ''].map(h => <th key={h} style={{ padding: '0.3rem 0.4rem', borderBottom: '1px solid #e2e8f0', whiteSpace: 'nowrap' }}>{h}</th>)}
                </tr></thead>
                <tbody>
                  {checks.map(c => {
                    const r = RESULT[c.Result] || { text: c.Result, color: '#334155' };
                    return (
                      <tr key={c.Id} style={{ borderBottom: '1px solid #f1f5f9' }}>
                        <td style={{ padding: '0.3rem 0.4rem', whiteSpace: 'nowrap' }}>{String(c.CreatedTh || '').slice(11, 16)}</td>
                        <td style={{ padding: '0.3rem 0.4rem' }}>{c.BranchId}</td>
                        <td style={{ padding: '0.3rem 0.4rem' }}>{c.TableNo || '-'}</td>
                        <td style={{ padding: '0.3rem 0.4rem', textAlign: 'right' }}>{money(c.Expected)}</td>
                        <td style={{ padding: '0.3rem 0.4rem', textAlign: 'right', color: c.Amount != null && Number(c.Amount) !== Number(c.Expected) ? '#b91c1c' : undefined }}>{money(c.Amount)}</td>
                        <td style={{ padding: '0.3rem 0.4rem', fontWeight: 800, color: r.color, whiteSpace: 'nowrap' }}>{r.text}</td>
                        <td style={{ padding: '0.3rem 0.4rem' }}>{c.Result === 'passed' ? [c.SenderName, c.SenderBank].filter(Boolean).join(' · ') || '-' : (c.Reason || '-')}
                          {c.Result !== 'passed' && c.Receiver && <div style={{ ...sub, fontSize: '0.74rem', wordBreak: 'break-all' }} data-testid="slip-receiver">ผู้รับในสลิป: {c.Receiver}</div>}</td>
                        <td style={{ padding: '0.3rem 0.4rem', whiteSpace: 'nowrap' }}>{c.OrderNumber || '-'}</td>
                        <td style={{ padding: '0.3rem 0.4rem' }}>{c.HasImage ? <button type="button" style={{ ...btn, padding: '0.2rem 0.5rem', fontSize: '0.78rem' }} onClick={() => viewImage(c)}><ImageIcon size={13} /> รูป</button> : null}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {img && (
        <div onClick={() => setImg(null)} role="dialog" aria-modal="true" aria-label="รูปสลิป"
          style={{ position: 'fixed', inset: 0, zIndex: 2000, background: 'rgba(15,23,42,0.8)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }}>
          <div onClick={e => e.stopPropagation()} style={{ background: '#fff', borderRadius: 14, padding: 12, maxWidth: 420, width: '100%', maxHeight: '94vh', display: 'flex', flexDirection: 'column', gap: 8 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', fontWeight: 800 }}><span>สลิป · {img.title}</span>
              <button type="button" onClick={() => setImg(null)} style={{ background: 'none', border: 'none', cursor: 'pointer', fontSize: '1.1rem' }}>✕</button></div>
            {img.url ? <img src={img.url} alt="สลิปโอนเงิน" style={{ width: '100%', maxHeight: '80vh', objectFit: 'contain', borderRadius: 8 }} />
              : <div style={{ padding: '2rem', textAlign: 'center', color: img.error ? '#b91c1c' : '#64748b' }}>{img.error || 'กำลังโหลดรูป…'}</div>}
          </div>
        </div>
      )}
    </div>
  );
}
