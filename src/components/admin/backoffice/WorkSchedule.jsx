// หลังบ้าน > พนักงาน > ลงตารางสัปดาห์
// เลือกกะด้านบนแล้วกดช่อง = ลงเร็ว · ไม่ได้เลือกกะ กดช่อง = แก้ละเอียด (เวลา พัก OT ลา)
// แคชเชียร์ดูได้อย่างเดียว · ผู้จัดการ/แอดมินแก้และอนุมัติ OT
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { PageHead, Notice } from './shared';
import { apiGet, apiPost, useBranch, fmt, baht, thaiToday, addDays, thDate } from './util';

const DOW = ['อา.', 'จ.', 'อ.', 'พ.', 'พฤ.', 'ศ.', 'ส.'];
const mondayOf = (ymd) => { const d = new Date(ymd + 'T00:00:00Z'); const back = (d.getUTCDay() + 6) % 7; return addDays(ymd, -back); };
const mins = (hm) => { const [h, m] = String(hm || '0:0').split(':').map(Number); return h * 60 + m; };
// ชั่วโมงทำงานจริง (ข้ามเที่ยงคืนได้) − พัก + OT
const hoursOf = (e) => {
  if (!e || e.kind !== 'work') return 0;
  let span = mins(e.end) - mins(e.start); if (span <= 0) span += 1440;
  return Math.max(0, span - (Number(e.breakMins) || 0)) / 60 + (Number(e.otHours) || 0);
};
// ค่าแรงโดยประมาณ: รายวัน = วันทำงาน × ค่าแรง + OT (ค่าแรง/8 × 1.5) · Part-time = ชั่วโมง × ค่าแรง · รายเดือน ไม่คิดรายวัน
const payOf = (emp, entries) => {
  const w = Number(emp.wage) || 0;
  if (!w || emp.empType === 'รายเดือน') return null;
  const work = entries.filter(e => e && e.kind === 'work');
  if (emp.empType === 'Part-time') return work.reduce((s, e) => s + hoursOf(e) * w, 0);
  return work.reduce((s, e) => s + w + (Number(e.otHours) || 0) * (w / 8) * 1.5, 0);
};
const key = (empId, date) => empId + '|' + date;

function CellEditor({ entry, shifts, leaveTypes, canApprove, onSave, onClose, title }) {
  const [e, setE] = useState(entry || { kind: 'work', start: shifts[0]?.start || '08:00', end: shifts[0]?.end || '17:00', breakMins: shifts[0]?.breakMins ?? 60, otHours: 0, otApproved: false, leaveType: leaveTypes[0], note: '' });
  const set = (k, v) => setE(x => ({ ...x, [k]: v }));
  return (
    <div className="bo-modal-back" onClick={onClose}>
      <div className="bo-modal" onClick={ev => ev.stopPropagation()} role="dialog" aria-label={title}>
        <h3>{title}</h3>
        <div className="bo-tabs" style={{ marginBottom: 12 }}>
          {[['work', 'เข้างาน'], ['off', 'หยุด'], ['leave', 'ลา']].map(([k, l]) => <button key={k} type="button" className={e.kind === k ? 'on' : ''} onClick={() => set('kind', k)}>{l}</button>)}
        </div>
        {e.kind === 'work' && <>
          <div className="bo-quick" style={{ marginBottom: 10 }}>
            {shifts.map(s => <button key={s.name} type="button" className="bo-btn ghost sm" onClick={() => setE(x => ({ ...x, start: s.start, end: s.end, breakMins: s.breakMins }))}>{s.name} {s.start}–{s.end}</button>)}
          </div>
          <div className="bo-form">
            <label>เข้างาน<input type="time" className="bo-input" value={e.start} onChange={ev => set('start', ev.target.value)} /></label>
            <label>ออกงาน<input type="time" className="bo-input" value={e.end} onChange={ev => set('end', ev.target.value)} /></label>
            <label>พัก (นาที)<input className="bo-input" inputMode="numeric" value={e.breakMins} onChange={ev => set('breakMins', ev.target.value.replace(/\D/g, ''))} /></label>
            <label>OT (ชั่วโมง)<input className="bo-input" inputMode="decimal" value={e.otHours || ''} placeholder="0" onChange={ev => set('otHours', ev.target.value.replace(/[^\d.]/g, ''))} /></label>
            {Number(e.otHours) > 0 && <label className="full" style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <input type="checkbox" checked={!!e.otApproved} disabled={!canApprove} onChange={ev => set('otApproved', ev.target.checked)} /> อนุมัติ OT แล้ว</label>}
          </div>
        </>}
        {e.kind === 'leave' && <div className="bo-form"><label className="full">ประเภทการลา<select className="bo-select" value={e.leaveType || leaveTypes[0]} onChange={ev => set('leaveType', ev.target.value)}>{leaveTypes.map(t => <option key={t}>{t}</option>)}</select></label></div>}
        <div className="bo-form" style={{ marginTop: 10 }}><label className="full">หมายเหตุ<input className="bo-input" value={e.note || ''} onChange={ev => set('note', ev.target.value)} /></label></div>
        <div className="bo-modal-actions">
          <button type="button" className="bo-btn ghost" onClick={() => onSave(null)}>🧹 ล้างช่องนี้</button>
          <span style={{ flex: 1 }} />
          <button type="button" className="bo-btn ghost" onClick={onClose}>ยกเลิก</button>
          <button type="button" className="bo-btn green" onClick={() => onSave(e)}>ตกลง</button>
        </div>
      </div>
    </div>
  );
}

function ShiftEditor({ shifts, onClose, onSaved }) {
  const [list, setList] = useState(shifts.map(s => ({ ...s })));
  const [err, setErr] = useState('');
  const set = (i, k, v) => setList(l => l.map((s, n) => (n === i ? { ...s, [k]: v } : s)));
  const save = async () => {
    try { const r = await apiPost('saveShiftPresets', { shifts: list }); onSaved(r.shifts); } catch (e) { setErr(e.message); }
  };
  return (
    <div className="bo-modal-back" onClick={onClose}>
      <div className="bo-modal" onClick={e => e.stopPropagation()} role="dialog" aria-label="ตั้งกะงาน">
        <h3>⚙️ ตั้งกะงาน (ใช้ทุกสาขา)</h3>
        <table className="bo-table"><thead><tr><th>ชื่อกะ</th><th>เข้า</th><th>ออก</th><th>พัก (นาที)</th><th></th></tr></thead>
          <tbody>{list.map((s, i) => (
            <tr key={i}>
              <td><input className="bo-input" style={{ width: 90 }} value={s.name} onChange={e => set(i, 'name', e.target.value)} /></td>
              <td><input type="time" className="bo-input" value={s.start} onChange={e => set(i, 'start', e.target.value)} /></td>
              <td><input type="time" className="bo-input" value={s.end} onChange={e => set(i, 'end', e.target.value)} /></td>
              <td><input className="bo-input" style={{ width: 70 }} inputMode="numeric" value={s.breakMins} onChange={e => set(i, 'breakMins', e.target.value.replace(/\D/g, ''))} /></td>
              <td><button type="button" className="bo-btn ghost sm" onClick={() => setList(l => l.filter((_, n) => n !== i))} aria-label="ลบกะ">✕</button></td>
            </tr>
          ))}</tbody></table>
        <button type="button" className="bo-btn ghost sm" style={{ marginTop: 8 }} onClick={() => setList(l => [...l, { name: '', start: '09:00', end: '18:00', breakMins: 60 }])}>＋ เพิ่มกะ</button>
        {err && <div className="bo-notice bad" style={{ marginTop: 10 }}>❌ {err}</div>}
        <div className="bo-modal-actions"><button type="button" className="bo-btn ghost" onClick={onClose}>ยกเลิก</button><button type="button" className="bo-btn green" onClick={save}>💾 บันทึก</button></div>
      </div>
    </div>
  );
}

export default function WorkSchedule({ branchId, branches, canPickBranch, canEdit = false, userName = '' }) {
  const { branch, branchName, picker } = useBranch(branchId, branches, canPickBranch);
  const [from, setFrom] = useState(mondayOf(thaiToday()));
  const [data, setData] = useState(null);
  const [cells, setCells] = useState({});
  const [dirty, setDirty] = useState(false);
  const [brush, setBrush] = useState('');   // ชื่อกะ / 'off' / 'leave' / 'clear' / '' (= แก้ละเอียด)
  const [editing, setEditing] = useState(null);
  const [shiftEdit, setShiftEdit] = useState(false);
  const [msg, setMsg] = useState('');
  const [saving, setSaving] = useState(false);
  const tableRef = useRef(null);

  const load = useCallback(async () => {
    try {
      const r = await apiGet('getSchedule', { branch, from });
      setData(r);
      setCells(Object.fromEntries(r.entries.map(e => [key(e.empId, e.date), e])));
      setDirty(false);
    } catch (e) { setMsg('❌ ' + e.message); }
  }, [branch, from]);
  useEffect(() => { const t = setTimeout(load, 0); return () => clearTimeout(t); }, [load]);

  const days = useMemo(() => Array.from({ length: 7 }, (_, i) => addDays(from, i)), [from]);
  const go = (n) => { if (dirty && !window.confirm('ยังไม่ได้บันทึกตาราง — เปลี่ยนสัปดาห์เลยไหม?')) return; setFrom(addDays(from, n * 7)); };

  const put = (empId, date, entry) => { setCells(c => { const n = { ...c }; if (entry) n[key(empId, date)] = { ...entry, empId, date }; else delete n[key(empId, date)]; return n; }); setDirty(true); };
  const click = (emp, date) => {
    if (!canEdit) return;
    if (!brush) { setEditing({ emp, date }); return; }
    if (brush === 'clear') return put(emp.id, date, null);
    if (brush === 'off') return put(emp.id, date, { kind: 'off' });
    if (brush === 'leave') return put(emp.id, date, { kind: 'leave', leaveType: data.leaveTypes[0] });
    const s = data.shifts.find(x => x.name === brush);
    if (s) put(emp.id, date, { kind: 'work', start: s.start, end: s.end, breakMins: s.breakMins, otHours: 0, otApproved: false });
  };

  const copyPrev = async () => {
    try {
      const r = await apiGet('getSchedule', { branch, from: addDays(from, -7) });
      if (!r.entries.length) { setMsg('❌ สัปดาห์ก่อนยังไม่มีตาราง'); return; }
      const mine = new Set(data.employees.map(e => e.id));
      setCells(Object.fromEntries(r.entries.filter(e => mine.has(e.empId)).map(e => {
        const date = addDays(e.date, 7);
        return [key(e.empId, date), { ...e, date, otHours: 0, otApproved: false }];
      })));
      setDirty(true); setMsg('คัดลอกจากสัปดาห์ก่อนแล้ว (ไม่รวม OT) · ตรวจแล้วกดบันทึก');
    } catch (e) { setMsg('❌ ' + e.message); }
  };

  const save = async () => {
    setSaving(true);
    try {
      const r = await apiPost('saveSchedule', { branchId: branch, from, staff: userName, entries: Object.values(cells) });
      setMsg(`✅ บันทึกตาราง ${r.saved} ช่องแล้ว`); setDirty(false);
    } catch (e) { setMsg('❌ ' + e.message); }
    setSaving(false);
  };

  const exportImage = async () => {
    try {
      const { default: html2canvas } = await import('html2canvas');
      const canvas = await html2canvas(tableRef.current, { backgroundColor: '#ffffff', scale: 2 });
      const a = document.createElement('a');
      a.href = canvas.toDataURL('image/png'); a.download = `ตารางงาน-${branch}-${from}.png`; a.click();
    } catch (e) { setMsg('❌ บันทึกรูปไม่สำเร็จ: ' + e.message); }
  };

  const emps = data ? data.employees : [];
  const cellView = (e) => {
    if (!e) return <small>{canEdit ? '＋' : ''}</small>;
    if (e.kind === 'off') return <b>หยุด</b>;
    if (e.kind === 'leave') return <b>{e.leaveType || 'ลา'}</b>;
    return <><b>{e.start}–{e.end}</b><small>{e.breakMins ? `พัก ${e.breakMins} น.` : 'ไม่พัก'}</small>
      {Number(e.otHours) > 0 && <small className="ot">OT {fmt(e.otHours)} ชม. {e.otApproved ? '✔' : '⏳'}</small>}</>;
  };

  return (
    <div className="bo-page">
      <PageHead icon="📅" title="ลงตารางสัปดาห์" sub={`สาขา: ${branchName || '-'} · ${thDate(from, false)} – ${thDate(addDays(from, 6))}${canEdit ? '' : ' · ดูอย่างเดียว'}`}>
        {picker}
        <button type="button" className="bo-btn ghost" onClick={() => go(-1)}>◀ สัปดาห์ก่อน</button>
        <button type="button" className="bo-btn ghost" onClick={() => go(1)}>สัปดาห์หน้า ▶</button>
        {canEdit && <button type="button" className="bo-btn ghost" onClick={copyPrev}>📋 คัดลอกจากสัปดาห์ก่อน</button>}
        <button type="button" className="bo-btn green" onClick={exportImage} disabled={!emps.length}>🖼️ บันทึกเป็นรูป</button>
        {canEdit && <button type="button" className="bo-btn" onClick={save} disabled={saving || !dirty}>💾 บันทึกตาราง{dirty ? ' *' : ''}</button>}
      </PageHead>
      <Notice msg={msg} onClose={() => setMsg('')} />

      {canEdit && data && (
        <div className="bo-card bo-row">
          <span className="bo-label">ลงเร็ว:</span>
          <span className="bo-tabs">
            <button type="button" className={!brush ? 'on' : ''} onClick={() => setBrush('')}>✏️ แก้ละเอียด</button>
            {data.shifts.map(s => <button key={s.name} type="button" className={brush === s.name ? 'on' : ''} onClick={() => setBrush(s.name)}>{s.name} {s.start}–{s.end}</button>)}
            <button type="button" className={brush === 'off' ? 'on' : ''} onClick={() => setBrush('off')}>หยุด</button>
            <button type="button" className={brush === 'leave' ? 'on' : ''} onClick={() => setBrush('leave')}>ลา</button>
            <button type="button" className={brush === 'clear' ? 'on' : ''} onClick={() => setBrush('clear')}>🧹 ล้าง</button>
          </span>
          <button type="button" className="bo-btn ghost sm" onClick={() => setShiftEdit(true)}>⚙️ ตั้งกะ</button>
        </div>
      )}

      <div className="bo-card" style={{ padding: 6 }} ref={tableRef}>
        {!data ? <div className="bo-empty">กำลังโหลด…</div> : !emps.length ? <div className="bo-empty">ยังไม่มีพนักงานในสาขานี้ — เพิ่มที่ "รายชื่อพนักงาน"</div> : (
          <div className="bo-table-wrap"><table className="bo-table bo-sch">
            <thead><tr><th>พนักงาน</th>{days.map(d => <th key={d}>{DOW[new Date(d + 'T00:00:00Z').getUTCDay()]} {Number(d.slice(8))}</th>)}<th>ชม.</th><th>ค่าแรง</th></tr></thead>
            <tbody>{emps.map(emp => {
              const row = days.map(d => cells[key(emp.id, d)]);
              const pay = payOf(emp, row);
              return (
                <tr key={emp.id}>
                  <td><div className="bo-emp"><span className="bo-av">{(emp.nickName || emp.fullName).slice(0, 1)}</span>
                    <div><b>{emp.nickName || emp.fullName}</b><span className="bo-mut">{[emp.position, emp.empType].filter(Boolean).join(' · ')}</span></div></div></td>
                  {days.map((d, i) => {
                    const e = row[i];
                    const outside = (emp.startDate && d < emp.startDate) || (emp.resignDate && d > emp.resignDate);
                    return <td key={d}><button type="button" className={`bo-cell ${e ? e.kind : ''}`} disabled={!canEdit || outside} onClick={() => click(emp, d)}
                      aria-label={`${emp.nickName || emp.fullName} ${thDate(d)}`}>{outside ? <small>—</small> : cellView(e)}</button></td>;
                  })}
                  <td>{fmt(row.reduce((s, e) => s + hoursOf(e), 0), 1)}</td>
                  <td>{pay === null ? <span className="bo-mut">{emp.empType || '-'}</span> : baht(pay)}</td>
                </tr>
              );
            })}</tbody>
            <tfoot><tr><td>คนเข้างาน</td>{days.map(d => <td key={d}>{emps.filter(e => cells[key(e.id, d)]?.kind === 'work').length}</td>)}
              <td>{fmt(emps.reduce((s, emp) => s + days.reduce((t, d) => t + hoursOf(cells[key(emp.id, d)]), 0), 0), 1)}</td>
              <td>{baht(emps.reduce((s, emp) => s + (payOf(emp, days.map(d => cells[key(emp.id, d)])) || 0), 0))}</td></tr></tfoot>
          </table></div>
        )}
      </div>
      <div className="bo-note">⏳ = OT รออนุมัติ · ✔ = อนุมัติแล้ว · ค่าแรงเป็นค่าประมาณ (รายวัน: วันทำงาน × ค่าแรง + OT 1.5 เท่า · Part-time: ชั่วโมง × ค่าแรง · รายเดือนไม่คิดรายสัปดาห์)</div>

      {editing && data && (
        <CellEditor title={`${editing.emp.nickName || editing.emp.fullName} · ${thDate(editing.date)}`} entry={cells[key(editing.emp.id, editing.date)]}
          shifts={data.shifts} leaveTypes={data.leaveTypes} canApprove={canEdit}
          onClose={() => setEditing(null)} onSave={(e) => { put(editing.emp.id, editing.date, e); setEditing(null); }} />
      )}
      {shiftEdit && data && <ShiftEditor shifts={data.shifts} onClose={() => setShiftEdit(false)} onSaved={(s) => { setData(d => ({ ...d, shifts: s })); setShiftEdit(false); setMsg('✅ บันทึกกะงานแล้ว'); }} />}
    </div>
  );
}
