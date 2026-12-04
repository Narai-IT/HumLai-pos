// หลังบ้าน > พนักงาน > สแกนหน้า
// เวลาสแกนจริงจากเครื่องสแกนหน้า ZKBio9 เทียบกับตารางงานที่ลงไว้ (HR ออฟฟิศ) — ข้อมูลและกฎชุดเดียวกับหน้าสแกนเข้า-ออกของ Narai-branch
// "เข้า/ออก" = สแกนแรก/สุดท้ายของวัน · แจ้งเตือนเฉพาะเมื่อวานย้อนไป · ผู้จัดการแก้เวลาแทน (ลืมสแกน ฯลฯ) ได้ — เวลาสแกนดิบไม่ถูกแตะ
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { PageHead, Notice } from './shared';
import { useBranch, thaiToday, addDays, thDate } from './util';
import { hrCall } from './hr';
import HrError from './HrError';
import { hhmm, buildDailyReport, isAlertIssue, empTypeLookup, ISSUE_TYPES, SHORT_ALERT_MIN, SCAN_MERGE_MIN } from './attendanceReport';

const FIX_REASONS = ['ลืมสแกน', 'เครื่องสแกนเสีย / ไฟดับ', 'สแกนผิดรอบ', 'ทำงานนอกสถานที่', 'อื่น ๆ'];
const SLOTS = [
  { key: 'timeIn', label: 'เข้างาน', from: 'first', plan: 'in' },
  { key: 'breakOut', label: 'ออกเบรค', from: 'breakOut', plan: 'breakOut' },
  { key: 'breakIn', label: 'เข้าเบรค', from: 'breakIn', plan: 'breakIn' },
  { key: 'timeOut', label: 'ออกงาน', from: 'last', plan: 'out' },
];
const mondayOf = (ymd) => { const d = new Date(ymd + 'T00:00:00Z'); return addDays(ymd, -((d.getUTCDay() + 6) % 7)); };
const PRESETS = [
  { key: 'today', label: 'วันนี้', range: (t) => [t, t] },
  { key: 'yesterday', label: 'เมื่อวาน', range: (t) => [addDays(t, -1), addDays(t, -1)] },
  { key: 'thisWeek', label: 'สัปดาห์นี้', range: (t) => [mondayOf(t), t] },
  { key: 'lastWeek', label: 'สัปดาห์ที่แล้ว', range: (t) => [addDays(mondayOf(t), -7), addDays(mondayOf(t), -1)] },
];
const PILL = { crit: 'out', warn: 'low', info: 'gray', ok: 'ok', fixed: 'blue', pending: 'gray' };
const MAX_DAYS = 62;
const T = ({ v, cls }) => (v ? <span style={{ fontFamily: 'ui-monospace, monospace', whiteSpace: 'nowrap' }} className={cls}>{v}</span> : <span className="bo-mut" style={{ display: 'inline' }}>—</span>);
const Late = ({ v }) => (v == null ? <span className="bo-mut" style={{ display: 'inline' }}>—</span>
  : <b style={{ color: v > 0 ? '#dc2626' : '#059669', fontFamily: 'ui-monospace, monospace' }}>{v}</b>);

function FixModal({ row, branch, onClose, onSaved }) {
  const fix = row.fix || null;
  const [times, setTimes] = useState(() => Object.fromEntries(SLOTS.map(s => [s.key, (fix && fix[s.key]) || (row[s.from] ? hhmm(row[s.from]) : '')])));
  const [reason, setReason] = useState((fix && fix.reason) || FIX_REASONS[0]);
  const [note, setNote] = useState((fix && fix.note) || '');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const run = async (fn) => { setBusy(true); setErr(''); try { await fn(); onSaved(); } catch (e) { setErr(e.message); setBusy(false); } };
  const save = () => {
    if (SLOTS.every(s => !times[s.key])) { setErr('กรอกเวลาอย่างน้อย 1 ช่อง'); return; }
    run(() => hrCall('saveScanFix', { branchId: branch, workDate: row.date, empCode: row.empCode, empName: row.name, ...times, reason, note }));
  };
  const undo = () => run(() => hrCall('deleteScanFix', { branchId: branch, workDate: row.date, empCode: row.empCode }));
  return (
    <div className="bo-modal-back" onClick={() => !busy && onClose()}>
      <div className="bo-modal" onClick={e => e.stopPropagation()} role="dialog" aria-label="แก้ไขเวลาสแกน" data-testid="fix-modal">
        <h3>✏️ แก้ไขเวลาสแกน</h3>
        <div className="bo-note" style={{ margin: '-6px 0 10px' }}>{row.name || row.empCode} · {thDate(row.date)}</div>
        <div className="bo-form" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(110px, 1fr))' }}>
          {SLOTS.map(s => {
            const scanned = !fix && row[s.from] ? hhmm(row[s.from]) : '';
            return (
              <label key={s.key}>{s.label}
                <input type="time" className="bo-input" value={times[s.key]} onChange={e => setTimes(t => ({ ...t, [s.key]: e.target.value }))}
                  style={times[s.key] ? undefined : { borderColor: '#fda4af', background: '#fff1f2' }} data-testid={`fix-${s.key}`} />
                <span className="bo-mut">ตาราง {(row.plan && row.plan[s.plan]) || '—'}{scanned ? ` · สแกน ${scanned}` : ''}</span>
              </label>
            );
          })}
        </div>
        <div className="bo-note">ช่องที่เว้นว่างใช้เวลาสแกนจริงตามเดิม · เวลาสแกนจริงยังดูได้ในแท็บ "ทุกครั้งที่สแกน"</div>
        <div className="bo-form" style={{ marginTop: 10 }}>
          <label>เหตุผล<select className="bo-select" value={reason} onChange={e => setReason(e.target.value)}>{FIX_REASONS.map(r => <option key={r}>{r}</option>)}</select></label>
          <label>หมายเหตุ<input className="bo-input" value={note} maxLength={500} onChange={e => setNote(e.target.value)} placeholder="เช่น ผู้จัดการยืนยันว่าออก 18:00" /></label>
        </div>
        {fix && <div className="bo-notice good" style={{ marginTop: 10, background: '#f0f9ff', color: '#075985', borderColor: '#bae6fd' }}>แก้ไขล่าสุดโดย {fix.savedBy || '-'} เมื่อ {fix.savedAt || '-'}</div>}
        {err && <div className="bo-notice bad" style={{ marginTop: 10 }}>❌ {err}</div>}
        <div className="bo-modal-actions">
          {fix && <button type="button" className="bo-btn ghost" style={{ color: '#dc2626' }} onClick={undo} disabled={busy}>↩️ ยกเลิกการแก้ไข</button>}
          <span style={{ flex: 1 }} />
          <button type="button" className="bo-btn ghost" onClick={onClose} disabled={busy}>ปิด</button>
          <button type="button" className="bo-btn green" onClick={save} disabled={busy} data-testid="fix-save">{busy ? 'กำลังบันทึก…' : '💾 บันทึก'}</button>
        </div>
      </div>
    </div>
  );
}

export default function Attendance({ branchId, branches, canPickBranch, canEdit = false }) {
  const { branch, branchName, picker } = useBranch(branchId, branches, canPickBranch);
  const today = thaiToday();
  const [start, setStart] = useState(today);
  const [end, setEnd] = useState(today);
  const [data, setData] = useState(null);         // { scans, schedule, fixes, employees, canEdit, scanBranch, hrBranch, start, end }
  const [err, setErr] = useState(null);
  const [loading, setLoading] = useState(false);
  const [view, setView] = useState('daily');
  const [issueFilter, setIssueFilter] = useState('');
  const [q, setQ] = useState('');
  const [msg, setMsg] = useState('');
  const [editRow, setEditRow] = useState(null);

  const load = useCallback(async (s, e) => {
    if (s > e) { setMsg('❌ วันเริ่มต้องไม่เกินวันสุดท้าย'); return; }
    if ((new Date(e) - new Date(s)) / 86400e3 + 1 > MAX_DAYS) { setMsg(`❌ เลือกช่วงได้ไม่เกิน ${MAX_DAYS} วัน`); return; }
    setLoading(true); setErr(null);
    try {
      const [sc, hi, fx, em] = await Promise.all([
        hrCall('attendance', { branchId: branch, start: s, end: e }),
        hrCall('getHistoryData', { branchId: branch, startDate: s, endDate: e }),
        hrCall('getScanFixes', { branchId: branch, startDate: s, endDate: e }).catch(() => ({ data: [] })),
        hrCall('getScheduleEmployees', { branchId: branch }).catch(() => ({ data: [] })),
      ]);
      setData({ scans: sc.data || [], schedule: hi.data || [], fixes: fx.data || [], employees: em.data || [],
        canEdit: !!hi.canEdit, scanBranch: sc.scanBranch, hrBranch: hi.hrBranch, start: s, end: e });
    } catch (x) { setData(null); setErr(x); }
    setLoading(false);
  }, [branch]);
  useEffect(() => { const t = setTimeout(() => load(start, end), 0); return () => clearTimeout(t); }, [load]); // eslint-disable-line react-hooks/exhaustive-deps

  const preset = (p) => { const [s, e] = p.range(today); setStart(s); setEnd(e); load(s, e); };
  const typeOf = useMemo(() => empTypeLookup(data ? data.employees : []), [data]);
  // เครื่องสแกนบางเครื่องไม่ได้เก็บชื่อ → ใช้ชื่อจากทะเบียน HR / ตารางงานแทน (รหัสสแกน = รหัส HR)
  const nameOf = useMemo(() => {
    const m = new Map();
    for (const r of data ? data.schedule : []) if (r.hrCode && r.name) m.set(String(r.hrCode).trim(), r.name);
    for (const e of data ? data.employees : []) if (e.hrCode && e.name) m.set(String(e.hrCode).trim(), e.name);
    return (code, name) => name || m.get(String(code || '').trim()) || '';
  }, [data]);
  const report = useMemo(() => (data ? buildDailyReport(data.scans, data.schedule, data.fixes, today) : [])
    .map(d => ({ ...d, name: nameOf(d.empCode, d.name) })), [data, today, nameOf]);
  const needle = q.trim().toLowerCase();
  const match = (d) => !needle || [d.empCode, d.name].some(v => String(v || '').toLowerCase().includes(needle));
  const alerts = report.filter(d => isAlertIssue(d.issue));
  const rows = report.filter(match).filter(d => !issueFilter || (issueFilter === 'bad' ? isAlertIssue(d.issue) : d.issue.code === issueFilter));
  const raw = data ? data.scans.map(r => ({ ...r, name: nameOf(r.empCode, r.name) })).filter(r => match(r)) : [];
  const editable = canEdit && !!(data && data.canEdit);

  return (
    <div className="bo-page">
      <PageHead icon="🧑‍💻" title="สแกนหน้า (เข้า-ออกงาน)" sub={`สาขา: ${branchName || '-'}${data ? ` · เครื่องสแกน ${data.scanBranch} · ${thDate(data.start)}${data.end !== data.start ? ` – ${thDate(data.end)}` : ''}` : ''}`}>
        {picker}
        <span className="bo-tabs">{PRESETS.map(p => <button key={p.key} type="button" onClick={() => preset(p)}>{p.label}</button>)}</span>
        <input type="date" className="bo-input" value={start} onChange={e => setStart(e.target.value)} aria-label="ตั้งแต่วันที่" />
        <input type="date" className="bo-input" value={end} onChange={e => setEnd(e.target.value)} aria-label="ถึงวันที่" />
        <button type="button" className="bo-btn" onClick={() => load(start, end)} disabled={loading} data-testid="att-load">{loading ? 'กำลังโหลด…' : '🔄 ดึงข้อมูล'}</button>
      </PageHead>
      <Notice msg={msg} onClose={() => setMsg('')} />
      <HrError err={err} onRetry={() => load(start, end)} />

      {data && !err && <>
        {alerts.length > 0 && (
          <div className="bo-card" style={{ background: '#fff7ed', borderColor: '#fed7aa' }} data-testid="att-alerts">
            <b style={{ color: '#9a3412' }}>⚠️ ต้องตรวจ {alerts.length} รายการ</b> <span className="bo-note">(ตรวจเฉพาะเมื่อวานย้อนไป · ขาดรวมเกิน {SHORT_ALERT_MIN} นาทีถึงเตือน)</span>
            <div className="bo-tabs" style={{ marginTop: 8 }}>
              <button type="button" className={issueFilter === '' ? 'on' : ''} onClick={() => setIssueFilter('')}>ทั้งหมด</button>
              <button type="button" className={issueFilter === 'bad' ? 'on' : ''} onClick={() => setIssueFilter('bad')}>เฉพาะที่ต้องแก้ ({alerts.length})</button>
              {ISSUE_TYPES.map(t => { const n = alerts.filter(d => d.issue.code === t.code).length; return n ? <button key={t.code} type="button" className={issueFilter === t.code ? 'on' : ''} onClick={() => setIssueFilter(t.code)}>{t.label} ({n})</button> : null; })}
            </div>
          </div>
        )}
        <div className="bo-card bo-row">
          <span className="bo-tabs">
            <button type="button" className={view === 'daily' ? 'on' : ''} onClick={() => setView('daily')}>📋 สรุปรายวัน ({report.length})</button>
            <button type="button" className={view === 'raw' ? 'on' : ''} onClick={() => setView('raw')}>🔢 ทุกครั้งที่สแกน ({data.scans.length})</button>
          </span>
          <input className="bo-input" value={q} onChange={e => setQ(e.target.value)} placeholder="🔍 ชื่อ / รหัส" style={{ width: 180 }} aria-label="ค้นหา" />
        </div>
        <div className="bo-card" style={{ padding: 6 }}>
          {view === 'daily' ? (!rows.length ? <div className="bo-empty">{report.length ? 'ไม่มีรายการตามตัวกรอง' : 'ยังไม่มีการสแกนและไม่มีตารางงานในช่วงนี้'}</div> : (
            <div className="bo-table-wrap"><table className="bo-table" data-testid="att-table">
              <thead>
                <tr><th rowSpan={2}>วันที่</th><th rowSpan={2}>พนักงาน</th><th rowSpan={2}>ประเภท</th>
                  <th colSpan={2} className="c" style={{ background: '#eef2ff' }}>ตารางงาน</th>
                  <th colSpan={4} className="c" style={{ background: '#ecfdf5' }}>สแกนจริง</th>
                  <th colSpan={4} className="c" style={{ background: '#fff1f2' }}>สาย (นาที)</th>
                  <th rowSpan={2}>สถานะ</th>{editable && <th rowSpan={2}></th>}</tr>
                <tr><th className="c">เข้า–ออก</th><th className="c">เบรค</th>
                  <th className="c">เข้า</th><th className="c">ออกเบรค</th><th className="c">เข้าเบรค</th><th className="c">ออก</th>
                  <th className="c">เข้าสาย</th><th className="c">เบรคสาย</th><th className="c">ออกก่อน</th><th className="c">รวมขาด</th></tr>
              </thead>
              <tbody>{rows.map(d => (
                <tr key={`${d.date}|${d.empCode}`} style={isAlertIssue(d.issue) ? { boxShadow: `inset 3px 0 0 ${d.issue.level === 'crit' ? '#e11d48' : '#d97706'}` } : undefined}>
                  <td style={{ whiteSpace: 'nowrap' }}>{thDate(d.date, false)}</td>
                  <td style={{ whiteSpace: 'nowrap' }}><b>{d.name || '-'}</b><span className="bo-mut">{d.empCode}</span></td>
                  <td>{typeOf(d) ? <span className="bo-pill violet">{typeOf(d)}</span> : '—'}</td>
                  <td className="c">{d.plan ? (d.plan.expected ? <T v={`${d.plan.in}–${d.plan.out}`} /> : <span className="bo-pill gray">{d.plan.status || 'หยุด'}</span>) : '—'}</td>
                  <td className="c">{d.plan && d.plan.breakOut ? <T v={`${d.plan.breakOut}–${d.plan.breakIn}`} /> : '—'}</td>
                  <td className="c"><T v={d.first ? hhmm(d.first) : ''} /></td>
                  <td className="c"><T v={d.breakOut ? hhmm(d.breakOut) : ''} /></td>
                  <td className="c"><T v={d.breakIn ? hhmm(d.breakIn) : ''} /></td>
                  <td className="c"><T v={d.last ? hhmm(d.last) : ''} /></td>
                  <td className="c"><Late v={d.lateIn} /></td><td className="c"><Late v={d.lateBreakIn} /></td>
                  <td className="c"><Late v={d.earlyOut} /></td><td className="c"><Late v={d.shortMin} /></td>
                  <td><span className={`bo-pill ${PILL[d.issue.level] || 'gray'}`}>{d.issue.label}</span>{d.fix && <span className="bo-mut">{d.fix.reason}</span>}</td>
                  {editable && <td className="r">{d.date < today && <button type="button" className="bo-btn ghost sm" onClick={() => setEditRow(d)}>✏️ แก้ไข</button>}</td>}
                </tr>
              ))}</tbody>
            </table></div>
          )) : (!raw.length ? <div className="bo-empty">ไม่มีการสแกนในช่วงนี้</div> : (
            <div className="bo-table-wrap"><table className="bo-table">
              <thead><tr><th>เวลา</th><th>รหัส</th><th>ชื่อ</th><th>ปุ่มที่กด</th><th>เครื่อง</th></tr></thead>
              <tbody>{raw.map((r, i) => (
                <tr key={`${r.time}|${r.empCode}|${i}`}><td style={{ fontFamily: 'ui-monospace, monospace' }}>{thDate(r.date, false)} {hhmm(r.time)}</td><td>{r.empCode}</td><td>{r.name || '-'}</td>
                  <td>{r.stateLabel || r.state || '-'}</td><td>{[r.area, r.terminal].filter(Boolean).join(' · ') || '-'}</td></tr>
              ))}</tbody>
            </table></div>
          ))}
        </div>
        <div className="bo-note">
          เข้าสาย = สแกนเข้า − เวลาเข้าที่ลงไว้ · เบรคสาย = สแกนเข้าเบรค − เวลาสิ้นสุดเบรคที่ลงไว้ · ออกก่อน = เวลาออกที่ลงไว้ − สแกนออก ·
          รวมขาด = สาย + เบรคสาย + ออกก่อน (หักลาเป็นชั่วโมงแล้ว) · สแกนห่างกันไม่ถึง {SCAN_MERGE_MIN} นาทีนับเป็นครั้งเดียว · ข้อมูลชุดเดียวกับหน้าสแกนเข้า-ออกของ Narai-branch
        </div>
      </>}

      {editRow && (
        <FixModal row={editRow} branch={branch} onClose={() => setEditRow(null)}
          onSaved={() => { setEditRow(null); setMsg('✅ บันทึกการแก้ไขเวลาแล้ว'); load(data.start, data.end); }} />
      )}
    </div>
  );
}
