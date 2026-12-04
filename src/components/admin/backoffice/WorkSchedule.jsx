// หลังบ้าน > พนักงาน > ลงตารางสัปดาห์
// อ่าน/เขียนตารางงานของ HR ออฟฟิศ (narai_hr.hr_timesheet) — ตารางเดียวกับหน้าลงตารางของ Narai-branch และเว็บ office
// เลือกกะด้านบนแล้วกดช่อง = ลงเร็ว · ไม่ได้เลือกกะ กดช่อง = แก้ละเอียด (เวลา พัก OT ลา)
// ทุกคนดูได้ (ไม่เห็นค่าแรง) · ผู้จัดการ/แอดมินแก้ได้ · วันที่ออฟฟิศล็อกแล้วแก้ไม่ได้ · อนุมัติ OT = แอดมินสำนักงานใหญ่
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { PageHead, Notice } from './shared';
import { apiPost, useBranch, fmt, thaiToday, addDays, thDate } from './util';
import {
  hrCall, initials, PAID_LEAVE, UNPAID_LEAVE, HOURLY_LEAVE, BREAK_OPTS, OT_OPTS, USE_ACCUM_OPTS,
  EMPTY_CELL, isCleared, isStopCell, cellFromRecord, cellWage, autoCheckOut, logFromCell
} from './hr';
import HrError from './HrError';

const DOW = ['อา.', 'จ.', 'อ.', 'พ.', 'พฤ.', 'ศ.', 'ส.'];
const mondayOf = (ymd) => { const d = new Date(ymd + 'T00:00:00Z'); return addDays(ymd, -((d.getUTCDay() + 6) % 7)); };
const k = (hrCode, date) => `${hrCode}_${date}`;
const ofKey = (key) => ({ hrCode: key.slice(0, -11), date: key.slice(-10) });
const money = (n) => Number(n || 0).toLocaleString('th-TH', { maximumFractionDigits: 0 });
// วันหยุดประจำ: F/T = หยุดรับค่าแรง · คนอื่น = หยุดไม่รับค่าแรง (ใช้รหัส 10 หยุด เหมือน Narai-branch)
const dayOff = (emp) => (emp.type === 'F/T' ? { ...EMPTY_CELL, leave1: '10 หยุด' } : { ...EMPTY_CELL, leave2: '10 หยุด' });

function CellEditor({ emp, date, cell, shifts, onSave, onClose }) {
  const [c, setC] = useState({ ...EMPTY_CELL, ...(cell || {}) });
  // เปลี่ยนเวลาเข้า/พัก/OT แล้วคิดเวลาออกให้เอง (ไม่ใช่ P/T) — แก้เวลาออกเองทีหลังได้
  const set = (key, v) => setC(x => {
    const n = { ...x, [key]: v };
    if (['checkIn', 'breakMin', 'ot', 'otAccum'].includes(key) && n.checkIn) n.checkOut = autoCheckOut(n, emp.type);
    return n;
  });
  const sel = (key, opts, label) => (
    <label>{label}<select className="bo-select" value={c[key] || ''} onChange={e => set(key, e.target.value === '0' && key !== 'breakMin' ? '' : e.target.value)}>
      <option value="">—</option>{opts.map(o => typeof o === 'string' ? <option key={o} value={o}>{o}</option> : <option key={o.value} value={o.value}>{o.label}</option>)}
    </select></label>
  );
  const wage = cellWage(c, emp);
  return (
    <div className="bo-modal-back" onClick={onClose}>
      <div className="bo-modal" onClick={e => e.stopPropagation()} role="dialog" aria-label="แก้กะ" data-testid="cell-editor">
        <h3>{emp.name} · {thDate(date)}</h3>
        <div className="bo-note" style={{ margin: '-6px 0 10px' }}>{[emp.position, emp.type].filter(Boolean).join(' · ')}{emp.dailyWage !== undefined ? ` · ค่าแรงช่องนี้ ฿${fmt(wage, 2)}` : ''}</div>
        {!!shifts.length && <div className="bo-quick" style={{ marginBottom: 10 }}>
          {shifts.map(s => <button key={s.name} type="button" className="bo-btn ghost sm"
            onClick={() => setC(x => { const n = { ...x, isStop: false, leave1: '', leave2: '', checkIn: s.start, breakMin: String(s.breakMins ?? 60) }; n.checkOut = emp.type === 'P/T' ? s.end : autoCheckOut(n, emp.type); return n; })}>
            {s.name} {s.start}–{s.end}</button>)}
          <button type="button" className="bo-btn ghost sm" onClick={() => setC(dayOff(emp))}>หยุด</button>
        </div>}
        <div className="bo-form">
          <label>เข้างาน<input type="time" step="600" className="bo-input" value={c.checkIn} onChange={e => set('checkIn', e.target.value)} data-testid="ce-in" /></label>
          <label>ออกงาน<input type="time" step="600" className="bo-input" value={c.checkOut} onChange={e => set('checkOut', e.target.value)} data-testid="ce-out" /></label>
          {sel('breakMin', BREAK_OPTS, 'พัก')}
          <label>เริ่มพัก<input type="time" step="600" className="bo-input" value={c.breakStart} onChange={e => set('breakStart', e.target.value)} /></label>
          {sel('ot', OT_OPTS, 'OT (ชม.)')}
          {sel('otAccum', OT_OPTS, 'OT สะสม (ชม.)')}
          {sel('useAccum', USE_ACCUM_OPTS, 'ใช้ชั่วโมงสะสม')}
          {sel('hourlyLeave', HOURLY_LEAVE, 'ลารายชั่วโมง')}
          {sel('leave1', PAID_LEAVE, 'หยุด/ลา (รับค่าแรง)')}
          {sel('leave2', UNPAID_LEAVE, 'หยุด/ลา (ไม่รับค่าแรง)')}
          <label className="full">หมายเหตุ<input className="bo-input" value={c.otherNote} onChange={e => set('otherNote', e.target.value)} /></label>
        </div>
        {c.leave1 && c.leave2 && <div className="bo-notice bad" style={{ marginTop: 10 }}>เลือกลาได้ช่องเดียว (รับ หรือ ไม่รับค่าแรง)</div>}
        <div className="bo-modal-actions">
          <button type="button" className="bo-btn ghost" onClick={() => onSave({ ...EMPTY_CELL })}>🧹 ล้างช่องนี้</button>
          <span style={{ flex: 1 }} />
          <button type="button" className="bo-btn ghost" onClick={onClose}>ยกเลิก</button>
          <button type="button" className="bo-btn green" disabled={!!(c.leave1 && c.leave2)} onClick={() => onSave({ ...c, otApprover: Number(c.ot) > 0 ? c.otApprover : '' })} data-testid="ce-ok">ตกลง</button>
        </div>
      </div>
    </div>
  );
}

export default function WorkSchedule({ branchId, branches, canPickBranch, canEdit = false }) {
  const { branch, branchName, picker } = useBranch(branchId, branches, canPickBranch);
  const [from, setFrom] = useState(mondayOf(thaiToday()));
  const [emps, setEmps] = useState(null);
  const [cells, setCells] = useState({});
  const [dirty, setDirty] = useState(() => new Set());
  const [info, setInfo] = useState({ shifts: [], canEdit: false, canApproveOt: false, hrBranch: '' });
  const [lockedUntil, setLockedUntil] = useState('');
  const [stats, setStats] = useState(null);
  const [err, setErr] = useState(null);
  const [weekErr, setWeekErr] = useState('');
  const [loadingWeek, setLoadingWeek] = useState(false);
  const [brush, setBrush] = useState('');   // ชื่อกะ / 'off' / 'clear' / '' (= แก้ละเอียด)
  const [editing, setEditing] = useState(null);
  const [msg, setMsg] = useState('');
  const [saving, setSaving] = useState(false);
  const [otBusy, setOtBusy] = useState('');
  const [reload, setReload] = useState(0);
  const tableRef = useRef(null);
  const editable = canEdit && info.canEdit;

  // รายชื่อ + สิทธิ์ + ล็อก + เป้า (เปลี่ยนสาขา)
  useEffect(() => {
    let alive = true;
    const t = setTimeout(async () => {
      setErr(null); setEmps(null);
      try {
        const [st, em, lk, bs] = await Promise.all([
          apiPost('hrLinkStatus', { branchId: branch }),
          hrCall('getScheduleEmployees', { branchId: branch }),
          hrCall('getScheduleLocks', { branchId: branch }).catch(() => ({ data: [] })),
          hrCall('getBranchStats', { branchId: branch }).catch(() => null),
        ]);
        if (!alive) return;
        setInfo({ shifts: st.shifts || [], canEdit: !!em.canEdit, canApproveOt: !!em.canApproveOt, hrBranch: em.hrBranch });
        setEmps(em.data || []);
        setLockedUntil((lk.data || []).reduce((m, l) => (l.lockedUntil && l.lockedUntil > m ? l.lockedUntil : m), ''));
        setStats(bs && bs.data);
      } catch (e) { if (alive) setErr(e); }
    }, 0);
    return () => { alive = false; clearTimeout(t); };
  }, [branch, reload]);

  // กะของสัปดาห์
  const loadWeek = useCallback(async (start, signal = { alive: true }) => {
    setLoadingWeek(true); setWeekErr('');
    try {
      const r = await hrCall('getHistoryData', { branchId: branch, startDate: start, endDate: addDays(start, 6) });
      if (!signal.alive) return null;
      // แถวที่บันทึกทีหลังทับแถวเก่าของวันเดียวกัน · 'ล้างข้อมูล' = ลบช่อง
      const rows = (r.data || []).slice().sort((a, b) => new Date(a.timestamp || 0) - new Date(b.timestamp || 0));
      const next = {};
      for (const rec of rows) {
        const key = k(rec.hrCode, String(rec.workDate).slice(0, 10));
        if (rec.otherNote === 'ล้างข้อมูล') delete next[key]; else next[key] = cellFromRecord(rec);
      }
      return next;
    } catch (e) { if (signal.alive) setWeekErr(e.message); return null; }
    finally { if (signal.alive) setLoadingWeek(false); }
  }, [branch]);
  useEffect(() => {
    if (!emps) return undefined;
    const signal = { alive: true };
    loadWeek(from, signal).then(next => { if (signal.alive) { setCells(next || {}); setDirty(new Set()); } });
    return () => { signal.alive = false; };
  }, [emps, from, loadWeek]);

  const days = useMemo(() => Array.from({ length: 7 }, (_, i) => addDays(from, i)), [from]);
  const locked = (date) => !!lockedUntil && date <= lockedUntil;
  const go = (n) => { if (dirty.size && !window.confirm('ยังไม่ได้บันทึกตาราง — เปลี่ยนสัปดาห์เลยไหม?')) return; setFrom(addDays(from, n * 7)); };

  const put = (emp, date, cell) => {
    const key = k(emp.hrCode, date);
    setCells(c => ({ ...c, [key]: cell }));
    setDirty(d => new Set(d).add(key));
  };
  const click = (emp, date) => {
    if (!editable || locked(date)) return;
    if (!brush) { setEditing({ emp, date }); return; }
    if (brush === 'clear') return put(emp, date, { ...EMPTY_CELL });
    if (brush === 'off') return put(emp, date, dayOff(emp));
    const s = info.shifts.find(x => x.name === brush);
    if (!s) return undefined;
    const n = { ...EMPTY_CELL, checkIn: s.start, breakMin: String(s.breakMins ?? 60) };
    n.checkOut = emp.type === 'P/T' ? s.end : autoCheckOut(n, emp.type);
    return put(emp, date, n);
  };

  const copyPrev = async () => {
    const prev = await loadWeek(addDays(from, -7));
    if (!prev) return;
    const mine = new Set((emps || []).map(e => String(e.hrCode)));
    const keys = Object.keys(prev).filter(key => mine.has(ofKey(key).hrCode) && !isCleared(prev[key]));
    if (!keys.length) { setMsg('❌ สัปดาห์ก่อนยังไม่มีตาราง'); return; }
    let skipped = 0;
    const add = {};
    for (const key of keys) {
      const { hrCode, date } = ofKey(key);
      const nd = addDays(date, 7);
      if (locked(nd)) { skipped += 1; continue; }
      add[k(hrCode, nd)] = { ...prev[key], ot: '', otAccum: '', useAccum: '', otApprover: '' };
    }
    setCells(c => ({ ...c, ...add }));
    setDirty(d => new Set([...d, ...Object.keys(add)]));
    setMsg(`คัดลอกจากสัปดาห์ก่อน ${Object.keys(add).length} ช่อง (ไม่รวม OT)${skipped ? ` · ข้าม ${skipped} ช่องที่ล็อกแล้ว` : ''} · ตรวจแล้วกดบันทึก`);
  };

  const save = async () => {
    const byCode = new Map((emps || []).map(e => [String(e.hrCode), e]));
    const keys = [...dirty].filter(key => byCode.has(ofKey(key).hrCode) && !locked(ofKey(key).date));
    if (!keys.length) { setDirty(new Set()); return; }
    const logs = keys.map(key => { const { hrCode, date } = ofKey(key); return logFromCell(byCode.get(hrCode), date, cells[key]); });
    setSaving(true);
    try {
      await hrCall('saveTimesheet', { branchId: branch, logs });
      setDirty(d => new Set([...d].filter(x => !keys.includes(x))));
      setMsg(`✅ บันทึกตาราง ${logs.length} ช่องแล้ว — ออฟฟิศและ Narai-branch เห็นทันที`);
    } catch (e) {
      if (e.locked) { setReload(n => n + 1); setMsg(`❌ ${e.message} — วันที่ถูกล็อกแก้ไม่ได้ ช่องอื่นกดบันทึกใหม่ได้`); }
      else setMsg('❌ ' + e.message);
    }
    setSaving(false);
  };

  const toggleOt = async (emp, date, approve) => {
    const key = k(emp.hrCode, date);
    if (dirty.has(key)) { setMsg('❌ ช่องนี้ยังไม่ได้บันทึก — กดบันทึกตารางก่อนแล้วค่อยอนุมัติ OT'); return; }
    setOtBusy(key);
    try {
      await hrCall('updateOTApprovalBulk', { branchId: branch, dateStr: date, updates: [{ hrCode: emp.hrCode, name: emp.name, isApproved: approve }] });
      const next = await loadWeek(from);
      if (next) setCells(c => ({ ...c, [key]: next[key] || c[key] }));
      setMsg(approve ? `✅ อนุมัติ OT ของ ${emp.name} แล้ว` : `ยกเลิกอนุมัติ OT ของ ${emp.name} แล้ว`);
    } catch (e) { setMsg('❌ ' + e.message); }
    setOtBusy('');
  };

  const exportImage = async () => {
    try {
      const { default: html2canvas } = await import('html2canvas');
      const canvas = await html2canvas(tableRef.current, { backgroundColor: '#ffffff', scale: 2 });
      const a = document.createElement('a');
      a.href = canvas.toDataURL('image/png'); a.download = `ตารางงาน-${branch}-${from}.png`; a.click();
    } catch (e) { setMsg('❌ บันทึกรูปไม่สำเร็จ: ' + e.message); }
  };

  const list = useMemo(() => emps || [], [emps]);
  const showWage = list.some(e => e.dailyWage !== undefined);
  // ค่าแรงรวม — เหมือน Narai-branch: ช่องว่างของ F/T (สาขาเดียว) เผื่อค่าแรงเต็มวัน
  const sum = useMemo(() => {
    const perDay = Object.fromEntries(days.map(d => [d, { wage: 0, count: 0 }]));
    let total = 0;
    for (const emp of list) {
      const multi = Array.isArray(emp.branches) && emp.branches.length > 1;
      for (const d of days) {
        const c = cells[k(emp.hrCode, d)];
        let w = 0;
        if (c && !isCleared(c)) { w = cellWage(c, emp); if (!isStopCell(c) && c.checkIn) perDay[d].count += 1; }
        else if (emp.type === 'F/T' && !multi) w = Number(emp.dailyWage) || 0;
        perDay[d].wage += w; total += w;
      }
    }
    return { perDay, total };
  }, [list, days, cells]);
  const weekMax = stats ? (Number(stats.maxWage) || 0) * 7 : 0;
  const weekTarget = stats ? (Number(stats.dailyTarget) || 0) * 7 : 0;

  const cellView = (emp, d) => {
    const c = cells[k(emp.hrCode, d)];
    if (!c || isCleared(c)) return { cls: '', body: <small>{editable && !locked(d) ? '＋' : ''}</small> };
    const flag = dirty.has(k(emp.hrCode, d)) ? <small style={{ color: '#7c3aed' }}>● ยังไม่บันทึก</small> : null;
    if (isStopCell(c)) {
      const t = c.leave1 || c.leave2 || 'หยุด';
      return { cls: c.leave2 && !/^10/.test(c.leave2) ? 'leave' : 'off', body: <><b>{t.replace(/^\d+\s*/, '') || t}</b><small>{c.leave1 ? 'รับค่าแรง' : c.leave2 ? 'ไม่รับค่าแรง' : ''}</small>{flag}</> };
    }
    const ot = Number(c.ot) || 0;
    const key = k(emp.hrCode, d);
    return {
      cls: 'work',
      body: <>
        <b>{c.checkIn || '?'}–{c.checkOut || '?'}</b>
        <small>{c.breakMin === '0' ? 'ไม่พัก' : c.breakMin ? `พัก ${Number(c.breakMin) / 60} ชม.` : ''}{c.hourlyLeave ? ` · ลา ${c.hourlyLeave} ชม.` : ''}</small>
        {ot > 0 && <small className="ot">OT {fmt(ot)} ชม. {c.otApprover ? `✔ ${c.otApprover}` : '⏳'}</small>}
        {Number(c.otAccum) > 0 && <small>สะสม +{fmt(c.otAccum)}</small>}
        {ot > 0 && info.canApproveOt && !dirty.has(key) && !locked(d) && (
          <span role="button" tabIndex={0} className="bo-pill violet" style={{ marginTop: 2, cursor: 'pointer' }}
            onClick={ev => { ev.stopPropagation(); if (!otBusy) toggleOt(emp, d, !c.otApprover); }}
            onKeyDown={ev => { if (ev.key === 'Enter') { ev.stopPropagation(); toggleOt(emp, d, !c.otApprover); } }}>
            {otBusy === key ? '…' : c.otApprover ? 'ยกเลิกอนุมัติ' : 'อนุมัติ OT'}</span>
        )}
        {flag}
      </>
    };
  };

  return (
    <div className="bo-page">
      <PageHead icon="📅" title="ลงตารางสัปดาห์" sub={`สาขา: ${branchName || '-'}${info.hrBranch ? ` (HR: ${info.hrBranch})` : ''} · ${thDate(from, false)} – ${thDate(addDays(from, 6))}${editable ? '' : ' · ดูอย่างเดียว'}`}>
        {picker}
        <button type="button" className="bo-btn ghost" onClick={() => go(-1)}>◀ สัปดาห์ก่อน</button>
        <button type="button" className="bo-btn ghost" onClick={() => go(1)}>สัปดาห์หน้า ▶</button>
        {editable && <button type="button" className="bo-btn ghost" onClick={copyPrev} disabled={!emps || loadingWeek}>📋 คัดลอกจากสัปดาห์ก่อน</button>}
        <button type="button" className="bo-btn green" onClick={exportImage} disabled={!list.length}>🖼️ บันทึกเป็นรูป</button>
        {editable && <button type="button" className="bo-btn" onClick={save} disabled={saving || !dirty.size} data-testid="sch-save">💾 บันทึกตาราง{dirty.size ? ` (${dirty.size})` : ''}</button>}
      </PageHead>
      <Notice msg={msg} onClose={() => setMsg('')} />
      <HrError err={err} onRetry={() => setReload(n => n + 1)} />
      {weekErr && <div className="bo-notice bad">❌ โหลดกะของสัปดาห์นี้ไม่ได้: {weekErr}</div>}
      {lockedUntil && days[0] <= lockedUntil && (
        <div className="bo-notice" style={{ background: '#f1f5f9', border: '1px solid #cbd5e1', color: '#334155' }} data-testid="sch-locked">
          🔒 ออฟฟิศล็อกตารางของสาขานี้ถึงวันที่ {thDate(lockedUntil)} — วันที่ถูกล็อกแก้ไม่ได้ (ติดต่อออฟฟิศหากต้องแก้)
        </div>
      )}

      {!err && emps && showWage && (
        <div className="bo-stats">
          <div className="bo-stat"><span>👥 คนเข้างานสัปดาห์นี้</span><b>{new Set(list.filter(e => days.some(d => { const c = cells[k(e.hrCode, d)]; return c && !isStopCell(c) && c.checkIn; })).map(e => e.hrCode)).size} คน</b></div>
          <div className="bo-stat"><span>💵 ค่าแรงสัปดาห์ / เพดาน</span><b style={{ color: weekMax && sum.total > weekMax ? '#dc2626' : undefined }}>{money(sum.total)}</b> / {weekMax ? money(weekMax) : '-'}</div>
          <div className="bo-stat"><span>📈 เป้าขายสัปดาห์</span><b>{weekTarget ? money(weekTarget) : '-'}</b></div>
          <div className="bo-stat"><span>🥧 ค่าแรง / เป้าขาย</span><b>{weekTarget ? `${((sum.total / weekTarget) * 100).toFixed(2)}%` : '-'}</b></div>
        </div>
      )}

      {editable && emps && (
        <div className="bo-card bo-row">
          <span className="bo-label">ลงเร็ว:</span>
          <span className="bo-tabs">
            <button type="button" className={!brush ? 'on' : ''} onClick={() => setBrush('')}>✏️ แก้ละเอียด</button>
            {info.shifts.map(s => <button key={s.name} type="button" className={brush === s.name ? 'on' : ''} onClick={() => setBrush(s.name)}>{s.name} {s.start}</button>)}
            <button type="button" className={brush === 'off' ? 'on' : ''} onClick={() => setBrush('off')}>หยุด</button>
            <button type="button" className={brush === 'clear' ? 'on' : ''} onClick={() => setBrush('clear')}>🧹 ล้าง</button>
          </span>
          <span className="bo-note" style={{ margin: 0 }}>เวลาออกคิดให้เอง (เข้า + 8 ชม. · DAY9 = 9 ชม. + พัก) · P/T ใช้เวลาออกของกะ</span>
        </div>
      )}

      {!err && (
        <div className="bo-card" style={{ padding: 6 }} ref={tableRef}>
          {!emps ? <div className="bo-empty">กำลังโหลด…</div> : !list.length ? <div className="bo-empty">ยังไม่มีพนักงานในสาขานี้ — เพิ่มที่ "รายชื่อพนักงาน"</div> : (
            <div className="bo-table-wrap"><table className="bo-table bo-sch" data-testid="sch-table">
              <thead><tr><th>พนักงาน</th>{days.map(d => <th key={d}>{DOW[new Date(d + 'T00:00:00Z').getUTCDay()]} {Number(d.slice(8))}{locked(d) ? ' 🔒' : ''}</th>)}{showWage && <th>ค่าแรง</th>}</tr></thead>
              <tbody>{list.map(emp => (
                <tr key={emp.hrCode}>
                  <td><div className="bo-emp"><span className="bo-av">{initials(emp.name)}</span>
                    <div><b>{emp.name}</b><span className="bo-mut">{[emp.position, emp.type].filter(Boolean).join(' · ')}</span></div></div></td>
                  {days.map(d => {
                    const v = cellView(emp, d);
                    const outside = (emp.startDate && d < emp.startDate);
                    return <td key={d}><button type="button" className={`bo-cell ${v.cls}`} disabled={!editable || locked(d) || outside}
                      style={locked(d) ? { opacity: 0.6, background: '#e2e8f0' } : undefined}
                      onClick={() => click(emp, d)} aria-label={`${emp.name} ${thDate(d)}`} data-cell={k(emp.hrCode, d)}>{outside ? <small>—</small> : v.body}</button></td>;
                  })}
                  {showWage && <td>{money(days.reduce((s, d) => {
                    const c = cells[k(emp.hrCode, d)];
                    return s + (c && !isCleared(c) ? cellWage(c, emp) : emp.type === 'F/T' && !(emp.branches && emp.branches.length > 1) ? Number(emp.dailyWage) || 0 : 0);
                  }, 0))}</td>}
                </tr>
              ))}</tbody>
              <tfoot><tr><td>คนเข้างาน{showWage ? ' / ค่าแรง' : ''}</td>{days.map(d => <td key={d}>{sum.perDay[d].count}{showWage && <span className="bo-mut">฿{money(sum.perDay[d].wage)}</span>}</td>)}
                {showWage && <td>{money(sum.total)}</td>}</tr></tfoot>
            </table></div>
          )}
        </div>
      )}
      <div className="bo-note">⏳ = OT รออนุมัติ · ✔ = อนุมัติแล้ว (โดย) · ข้อมูลชุดเดียวกับหน้าลงตารางของ Narai-branch และเว็บ office · สูตรค่าแรงเดียวกัน (F/T ช่องว่างนับเต็มวัน){showWage ? '' : ' · ค่าแรงแสดงเฉพาะผู้จัดการ'}</div>

      {editing && (
        <CellEditor emp={editing.emp} date={editing.date} cell={cells[k(editing.emp.hrCode, editing.date)]} shifts={info.shifts}
          onClose={() => setEditing(null)} onSave={(c) => { put(editing.emp, editing.date, c); setEditing(null); }} />
      )}
    </div>
  );
}
