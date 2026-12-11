import React, { useEffect, useMemo, useState } from 'react';
import { Link2, Unlink, RefreshCw, Download, Search, CheckCircle2, AlertTriangle, X } from 'lucide-react';
import { apiGet, apiPost } from './backoffice/util';

// ── หน้าสูตรอาหาร (BOM) › แท็บ "เชื่อม Office" ──
// ผูกเมนู POS กับเมนูใน Office (QC/RD › เมนู) แล้วดึงสูตรมาเป็น BOM ของ POS — แก้สูตรที่ Office ที่เดียว
// ระบบเสนอคู่จากชื่อที่ตรงกันเป๊ะ แต่ไม่ผูกเอง ต้องกดยืนยัน (ผูกผิด = ตัดสต็อกผิด)
// เซิร์ฟเวอร์: api/_lib/bomOffice.js (getBomOffice / saveBomOfficeLinks / syncBomOffice)

const FILTERS = [
  ['all', 'ทั้งหมด'],
  ['linked', 'ผูกแล้ว'],
  ['suggest', 'มีคู่แนะนำ'],
  ['none', 'ยังไม่ผูก']
];

const chip = (bg, color) => ({ fontSize: '0.7rem', fontWeight: 700, background: bg, color, padding: '0.12rem 0.5rem', borderRadius: 999, whiteSpace: 'nowrap' });
const fmtTime = (iso) => {
  if (!iso) return '';
  const d = new Date(iso);
  return isNaN(d) ? '' : d.toLocaleString('th-TH', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
};

export default function BomOfficeLink({ onSynced }) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [result, setResult] = useState(null);
  const [filter, setFilter] = useState('all');
  const [search, setSearch] = useState('');
  const [picking, setPicking] = useState(null);   // id เมนู POS ที่กำลังเลือกเมนู Office ให้
  const [pickSearch, setPickSearch] = useState('');

  const load = async (fresh = false) => {
    setLoading(true);
    try { setData(await apiGet('getBomOffice', fresh ? { fresh: 1 } : {})); setErr(''); }
    catch (e) { setErr(e.message); }
    setLoading(false);
  };
  useEffect(() => {
    let alive = true;
    apiGet('getBomOffice')
      .then(d => { if (alive) setData(d); })
      .catch(e => { if (alive) setErr(e.message); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, []);

  const officeByCode = useMemo(() => new Map(((data && data.office) || []).map(m => [m.code, m])), [data]);
  const menus = useMemo(() => (data && data.menus) || [], [data]);
  const counts = useMemo(() => ({
    all: menus.length,
    linked: menus.filter(m => m.qcrdCode).length,
    suggest: menus.filter(m => !m.qcrdCode && m.suggest).length,
    none: menus.filter(m => !m.qcrdCode && !m.suggest).length
  }), [menus]);

  const shown = menus.filter(m => {
    if (filter === 'linked' && !m.qcrdCode) return false;
    if (filter === 'suggest' && (m.qcrdCode || !m.suggest)) return false;
    if (filter === 'none' && (m.qcrdCode || m.suggest)) return false;
    const s = search.trim().toLowerCase();
    if (!s) return true;
    const om = officeByCode.get(m.qcrdCode || m.suggest);
    return `${m.name} ${m.nameEn} ${m.qcrdCode} ${om ? om.name : ''}`.toLowerCase().includes(s);
  });

  const saveLinks = async (links) => {
    setBusy(true); setResult(null);
    try { await apiPost('saveBomOfficeLinks', { links }); await load(); setErr(''); }
    catch (e) { setErr(e.message); }
    setBusy(false);
  };

  const linkAllSuggested = () => {
    const links = menus.filter(m => !m.qcrdCode && m.suggest).map(m => ({ menuId: m.id, qcrdCode: m.suggest }));
    if (links.length === 0) return;
    if (!window.confirm(`ผูก ${links.length} เมนูที่ชื่อตรงกับเมนูใน Office?\nตรวจรายการในแท็บ "มีคู่แนะนำ" ก่อนได้`)) return;
    saveLinks(links);
  };

  const unlink = (m) => {
    if (!window.confirm(`เลิกผูก "${m.name}" กับ Office?\nสูตรที่ดึงมาของเมนูนี้จะถูกลบ — ตั้งสูตรเองในแท็บ BOM เมนูได้`)) return;
    saveLinks([{ menuId: m.id, qcrdCode: '' }]);
  };

  const sync = async () => {
    if (!window.confirm(`ดึงสูตรของ ${counts.linked} เมนูที่ผูกไว้จาก Office?\nสูตรของเมนูเหล่านี้ใน POS จะถูกแทนที่ด้วยสูตรตาม Office (เมนูที่ Office ยังไม่มีสูตร จะไม่มีสูตรใน POS ด้วย)`)) return;
    setBusy(true); setResult(null);
    try {
      const r = await apiPost('syncBomOffice');
      setResult(r); setErr('');
      await load();
      if (onSynced) onSynced();
    } catch (e) { setErr(e.message); }
    setBusy(false);
  };

  const pickList = useMemo(() => {
    const s = pickSearch.trim().toLowerCase();
    return ((data && data.office) || [])
      .filter(m => !s || `${m.code} ${m.name} ${m.groupName}`.toLowerCase().includes(s))
      .slice(0, 60);
  }, [data, pickSearch]);

  if (loading && !data) return <div className="admin-card" style={{ color: 'var(--text-muted)' }}>กำลังโหลดเมนูจาก Office...</div>;
  if (data && data.configured === false) {
    return (
      <div className="admin-card" style={{ lineHeight: 1.7 }}>
        <strong>ยังไม่ได้ตั้งค่าเชื่อม Office</strong>
        <div style={{ color: 'var(--text-muted)', fontSize: '0.9rem' }}>
          ใส่ QCRD_DB_USER / QCRD_DB_PASSWORD (บัญชีอ่านอย่างเดียวของฐาน InventoryNarai) ในไฟล์ .env ของเครื่องเซิร์ฟเวอร์ แล้วรัน update-api.bat
        </div>
      </div>
    );
  }

  return (
    <div className="admin-card">
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: '0.75rem', flexWrap: 'wrap', alignItems: 'flex-start', marginBottom: '0.9rem' }}>
        <div style={{ maxWidth: 560 }}>
          <div style={{ fontWeight: 700, fontSize: '1.05rem' }}>ดึงสูตรจาก Office › QC/RD › เมนู</div>
          <div style={{ color: 'var(--text-muted)', fontSize: '0.82rem', lineHeight: 1.6 }}>
            ผูกเมนู POS กับเมนูใน Office แล้วกด "ดึงสูตรจาก Office" — สูตร วัตถุดิบ และต้นทุนจะตาม Office เสมอ
            (แก้สูตรที่ Office แล้วกลับมากดดึงใหม่) · เมนูที่ผูกแล้วแก้สูตรในหน้านี้ไม่ได้
          </div>
        </div>
        <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
          <button className="admin-btn secondary" onClick={() => load(true)} disabled={busy || loading} style={{ fontSize: '0.82rem', padding: '0.5rem 0.9rem' }}>
            <RefreshCw size={14} style={{ animation: loading ? 'spin 1s linear infinite' : 'none' }} /> โหลดใหม่
          </button>
          <button className="admin-btn secondary" onClick={linkAllSuggested} disabled={busy || counts.suggest === 0} style={{ fontSize: '0.82rem', padding: '0.5rem 0.9rem' }}>
            <Link2 size={14} /> ผูกทุกเมนูที่ชื่อตรง ({counts.suggest})
          </button>
          <button className="admin-btn" onClick={sync} disabled={busy || counts.linked === 0} style={{ fontSize: '0.85rem', padding: '0.5rem 1rem' }}>
            <Download size={15} /> {busy ? 'กำลังทำงาน...' : `ดึงสูตรจาก Office (${counts.linked})`}
          </button>
        </div>
      </div>

      {err && (
        <div style={{ background: 'rgba(239,68,68,0.1)', border: '1px solid rgba(239,68,68,0.35)', color: '#ef4444', borderRadius: 10, padding: '0.6rem 0.85rem', fontSize: '0.85rem', marginBottom: '0.8rem', whiteSpace: 'pre-line' }}>
          {err}
        </div>
      )}
      {result && (
        <div style={{ background: 'rgba(34,197,94,0.1)', border: '1px solid rgba(34,197,94,0.35)', borderRadius: 10, padding: '0.6rem 0.85rem', fontSize: '0.85rem', marginBottom: '0.8rem', lineHeight: 1.6 }}>
          <div style={{ color: '#16a34a', fontWeight: 700 }}>
            <CheckCircle2 size={15} style={{ verticalAlign: 'middle' }} /> ดึงสูตรแล้ว {result.menus} เมนู · {result.lines} บรรทัด · วัตถุดิบ {result.ingredients} รายการ
          </div>
          {result.missing && result.missing.length > 0 && (
            <div style={{ color: '#d84518' }}><AlertTriangle size={13} style={{ verticalAlign: 'middle' }} /> ไม่พบใน Office แล้ว (ลบสูตรออก): {result.missing.join(', ')}</div>
          )}
          {result.empty && result.empty.length > 0 && (
            <div style={{ color: '#d84518' }}><AlertTriangle size={13} style={{ verticalAlign: 'middle' }} /> เมนูใน Office ยังไม่มีสูตร (ยังไม่ตัดสต็อก): {result.empty.join(', ')}</div>
          )}
        </div>
      )}

      <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center', flexWrap: 'wrap', marginBottom: '0.75rem' }}>
        {FILTERS.map(([k, label]) => (
          <button key={k} type="button" onClick={() => setFilter(k)}
            style={{ padding: '0.35rem 0.8rem', borderRadius: 999, cursor: 'pointer', fontSize: '0.82rem', fontWeight: 600, fontFamily: 'inherit',
              border: `1px solid ${filter === k ? 'var(--accent)' : 'rgba(127,127,127,0.3)'}`, background: filter === k ? 'var(--accent)' : 'transparent', color: filter === k ? '#fff' : 'var(--text-main)' }}>
            {label} {counts[k]}
          </button>
        ))}
        <div style={{ position: 'relative', marginLeft: 'auto' }}>
          <Search size={14} style={{ position: 'absolute', left: 9, top: '50%', transform: 'translateY(-50%)', color: 'var(--text-muted)' }} />
          <input placeholder="ค้นหาเมนู..." value={search} onChange={e => setSearch(e.target.value)} style={{ paddingLeft: '2rem', width: 220, fontSize: '0.86rem' }} />
        </div>
      </div>

      <div style={{ overflowX: 'auto' }}>
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.86rem' }}>
          <thead>
            <tr style={{ borderBottom: '1px solid rgba(127,127,127,0.25)', color: 'var(--text-muted)', fontSize: '0.76rem' }}>
              <th style={{ textAlign: 'left', padding: '0.45rem 0.5rem' }}>เมนู POS</th>
              <th style={{ textAlign: 'left', padding: '0.45rem 0.5rem' }}>เมนูใน Office</th>
              <th style={{ textAlign: 'right', padding: '0.45rem 0.5rem' }}></th>
            </tr>
          </thead>
          <tbody>
            {shown.map(m => {
              const code = m.qcrdCode || m.suggest;
              const om = code ? officeByCode.get(code) : null;
              const open = picking === m.id;
              return (
                <React.Fragment key={m.id}>
                  <tr data-testid="bom-office-row" style={{ borderBottom: '1px solid rgba(127,127,127,0.12)', opacity: m.isActive ? 1 : 0.55 }}>
                    <td style={{ padding: '0.5rem', minWidth: 180 }}>
                      <div style={{ fontWeight: 600 }}>{m.name}</div>
                      <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>฿{m.price}{m.isActive ? '' : ' · ปิดขาย'}</div>
                    </td>
                    <td style={{ padding: '0.5rem', minWidth: 220 }}>
                      {m.qcrdCode ? (
                        m.missing ? (
                          <span style={chip('rgba(239,68,68,0.15)', '#ef4444')}>ไม่พบรหัส {m.qcrdCode} ใน Office</span>
                        ) : (
                          <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', flexWrap: 'wrap' }}>
                            <span style={{ fontWeight: 600 }}>{om ? om.name : m.qcrdCode}</span>
                            <span style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>{m.qcrdCode} · {om ? `${om.lines} วัตถุดิบ` : ''}</span>
                            {m.syncedAt
                              ? <span style={chip('rgba(34,197,94,0.15)', '#16a34a')}>ดึงแล้ว {fmtTime(m.syncedAt)}</span>
                              : <span style={chip('rgba(234,179,8,0.18)', '#b45309')}>ยังไม่ได้ดึงสูตร</span>}
                          </div>
                        )
                      ) : m.suggest && om ? (
                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', flexWrap: 'wrap' }}>
                          <span style={chip('rgba(59,130,246,0.15)', '#2563eb')}>แนะนำ</span>
                          <span style={{ fontWeight: 600 }}>{om.name}</span>
                          <span style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>{om.code} · {om.lines} วัตถุดิบ{om.groupName ? ` · ${om.groupName}` : ''}</span>
                        </div>
                      ) : (
                        <span style={{ color: 'var(--text-muted)', fontSize: '0.8rem' }}>ยังไม่ผูก</span>
                      )}
                    </td>
                    <td style={{ padding: '0.5rem', textAlign: 'right', whiteSpace: 'nowrap' }}>
                      {!m.qcrdCode && m.suggest && (
                        <button className="admin-btn" disabled={busy} onClick={() => saveLinks([{ menuId: m.id, qcrdCode: m.suggest }])} style={{ fontSize: '0.78rem', padding: '0.35rem 0.75rem', marginRight: 6 }}>
                          <Link2 size={13} /> ผูก
                        </button>
                      )}
                      <button className="admin-btn secondary" disabled={busy} onClick={() => { setPicking(open ? null : m.id); setPickSearch(''); }} style={{ fontSize: '0.78rem', padding: '0.35rem 0.75rem' }}>
                        {open ? <><X size={13} /> ปิด</> : (m.qcrdCode || m.suggest ? 'เลือกตัวอื่น' : 'เลือกเมนู Office')}
                      </button>
                      {m.qcrdCode && (
                        <button className="admin-btn secondary" disabled={busy} onClick={() => unlink(m)} title="เลิกผูก" style={{ fontSize: '0.78rem', padding: '0.35rem 0.6rem', marginLeft: 6, color: '#ef4444' }}>
                          <Unlink size={13} />
                        </button>
                      )}
                    </td>
                  </tr>
                  {open && (
                    <tr>
                      <td colSpan={3} style={{ padding: '0.4rem 0.5rem 0.8rem' }}>
                        <div style={{ border: '1px solid rgba(127,127,127,0.25)', borderRadius: 10, padding: '0.6rem' }}>
                          <input autoFocus placeholder="ค้นชื่อหรือรหัสเมนูใน Office..." value={pickSearch} onChange={e => setPickSearch(e.target.value)}
                            style={{ width: '100%', boxSizing: 'border-box', fontSize: '0.86rem', marginBottom: '0.5rem' }} />
                          <div style={{ maxHeight: 260, overflowY: 'auto' }}>
                            {pickList.length === 0 && <div style={{ color: 'var(--text-muted)', fontSize: '0.82rem', padding: '0.4rem' }}>ไม่พบเมนู</div>}
                            {pickList.map(o => (
                              <button key={o.code} type="button" disabled={busy}
                                onClick={() => { setPicking(null); saveLinks([{ menuId: m.id, qcrdCode: o.code }]); }}
                                style={{ display: 'flex', width: '100%', gap: '0.5rem', alignItems: 'center', textAlign: 'left', padding: '0.45rem 0.55rem', borderRadius: 8, cursor: 'pointer',
                                  border: 'none', background: o.code === m.qcrdCode ? 'rgba(34,197,94,0.12)' : 'transparent', color: 'var(--text-main)', fontFamily: 'inherit', fontSize: '0.85rem' }}>
                                <span style={{ width: 80, flexShrink: 0, color: 'var(--text-muted)', fontSize: '0.76rem' }}>{o.code}</span>
                                <span style={{ flex: 1, fontWeight: 600 }}>{o.name}{o.active ? '' : ' (ปิดใช้งาน)'}</span>
                                <span style={{ fontSize: '0.74rem', color: 'var(--text-muted)' }}>{o.groupName}</span>
                                <span style={chip(o.lines ? 'rgba(127,127,127,0.12)' : 'rgba(239,68,68,0.12)', o.lines ? 'var(--text-muted)' : '#ef4444')}>{o.lines ? `${o.lines} วัตถุดิบ` : 'ไม่มีสูตร'}</span>
                                {o.linked && o.code !== m.qcrdCode && <span style={chip('rgba(234,179,8,0.18)', '#b45309')}>ผูกกับเมนูอื่นแล้ว</span>}
                              </button>
                            ))}
                          </div>
                        </div>
                      </td>
                    </tr>
                  )}
                </React.Fragment>
              );
            })}
            {shown.length === 0 && (
              <tr><td colSpan={3} style={{ padding: '1.5rem', textAlign: 'center', color: 'var(--text-muted)' }}>ไม่มีเมนูในหมวดนี้</td></tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
