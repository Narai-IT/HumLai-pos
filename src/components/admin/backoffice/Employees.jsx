// หลังบ้าน > พนักงาน > รายชื่อพนักงาน / เพิ่มพนักงาน
// อ่าน/เขียนทะเบียนพนักงานของ HR ออฟฟิศ (narai_hr.hr_employee) — ชุดเดียวกับเว็บ office และ Narai-branch
// ทุกคนที่ล็อกอินดูได้ (ไม่เห็นค่าแรง) · ผู้จัดการ/แอดมินเพิ่มพนักงานและแจ้งลาออกได้ (เซิร์ฟเวอร์ตรวจสิทธิ์ซ้ำ)
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { PageHead, Notice } from './shared';
import { useBranch, fmt, thaiToday, thDate } from './util';
import { hrCall, EMP_TYPES, POSITIONS, wageUnit, initials } from './hr';
import HrError from './HrError';

const blank = () => ({
  fullName: '', position: '', type: 'F/T', dailyWage: '', startDate: thaiToday(), phone: '', nationality: 'thai',
  idCard: '', birthday: '', lineId: '', address: '', loga: ''
});
const RESIGN_REASONS = ['ย้ายที่อยู่ / กลับบ้าน', 'ได้งานใหม่', 'ปัญหาสุขภาพ', 'ไม่ผ่านทดลองงาน', 'ขาดงานติดต่อกัน', 'เรียนต่อ'];

function AddEmployeeForm({ positions, onClose, onSaved, branch }) {
  const [f, setF] = useState(blank);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState('');
  const set = (k, v) => setF(x => ({ ...x, [k]: v }));
  const save = async () => {
    if (!f.fullName.trim()) { setErr('กรุณากรอกชื่อ-นามสกุล'); return; }
    if (!f.position.trim()) { setErr('กรุณากรอกตำแหน่ง'); return; }
    if (!f.startDate) { setErr('กรุณาระบุวันเริ่มงาน'); return; }
    if (f.idCard && !/^\d{13}$/.test(f.idCard)) { setErr('เลขบัตรประชาชน/เลขภาษีต้องเป็นตัวเลข 13 หลัก'); return; }
    setSaving(true); setErr('');
    try { const r = await hrCall('addEmployee', { branchId: branch, ...f }); onSaved(r.data || {}); }
    catch (e) { setErr(e.message); setSaving(false); }
  };
  return (
    <div className="bo-modal-back" onClick={() => !saving && onClose()}>
      <div className="bo-modal" onClick={e => e.stopPropagation()} role="dialog" aria-label="เพิ่มพนักงาน">
        <h3>➕ เพิ่มพนักงาน</h3>
        <div className="bo-note" style={{ margin: '-6px 0 10px' }}>บันทึกลงทะเบียนพนักงานของ HR ออฟฟิศ · ระบบออกรหัส HR ให้เอง · ออฟฟิศและหน้าลงตารางของ Narai-branch เห็นทันที</div>
        <div className="bo-form">
          <label className="full">ชื่อ-นามสกุล *<input className="bo-input" value={f.fullName} onChange={e => set('fullName', e.target.value)} autoFocus data-testid="emp-fullname" /></label>
          <label>ตำแหน่ง *<input className="bo-input" list="hr-pos" value={f.position} onChange={e => set('position', e.target.value)} placeholder="เช่น แคชเชียร์" data-testid="emp-position" />
            <datalist id="hr-pos">{positions.map(p => <option key={p} value={p} />)}</datalist></label>
          <label>ประเภท *<select className="bo-select" value={f.type} onChange={e => set('type', e.target.value)} data-testid="emp-type">
            {EMP_TYPES.map(t => <option key={t.code} value={t.code}>{t.label}</option>)}</select></label>
          <label>ค่าแรง ({wageUnit(f.type)})<input className="bo-input" inputMode="decimal" value={f.dailyWage} onChange={e => set('dailyWage', e.target.value.replace(/[^\d.]/g, ''))} placeholder={f.type === 'P/T' ? 'เช่น 60' : 'เช่น 400'} data-testid="emp-wage" /></label>
          <label>วันเริ่มงาน *<input type="date" className="bo-input" value={f.startDate} onChange={e => set('startDate', e.target.value)} /></label>
          <label>สัญชาติ<select className="bo-select" value={f.nationality} onChange={e => set('nationality', e.target.value)}>
            <option value="thai">ไทย</option><option value="foreigner">ต่างชาติ</option></select></label>
          <label>เบอร์โทร<input className="bo-input" inputMode="tel" value={f.phone} onChange={e => set('phone', e.target.value)} /></label>
          <label>เลขบัตรประชาชน / เลขภาษี<input className="bo-input" inputMode="numeric" value={f.idCard} onChange={e => set('idCard', e.target.value.replace(/\D/g, '').slice(0, 13))} placeholder="13 หลัก" /></label>
          <label>วันเกิด<input type="date" className="bo-input" value={f.birthday} onChange={e => set('birthday', e.target.value)} /></label>
          <label>ID LINE<input className="bo-input" value={f.lineId} onChange={e => set('lineId', e.target.value)} /></label>
          <label>LOGA<input className="bo-input" value={f.loga} onChange={e => set('loga', e.target.value)} /></label>
          <label className="full">ที่อยู่<input className="bo-input" value={f.address} onChange={e => set('address', e.target.value)} /></label>
        </div>
        <div className="bo-note">เอกสารแนบ (บัตร/สมุดบัญชี) ให้ออฟฟิศอัปโหลดที่เว็บ office</div>
        {err && <div className="bo-notice bad" style={{ marginTop: 10 }}>❌ {err}</div>}
        <div className="bo-modal-actions">
          <button type="button" className="bo-btn ghost" onClick={onClose} disabled={saving}>ยกเลิก</button>
          <button type="button" className="bo-btn green" onClick={save} disabled={saving} data-testid="emp-save">{saving ? 'กำลังบันทึก…' : '💾 บันทึก'}</button>
        </div>
      </div>
    </div>
  );
}

function ResignForm({ emp, branch, onClose, onSaved }) {
  const [date, setDate] = useState(thaiToday());
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState('');
  const save = async () => {
    if (!reason.trim()) { setErr('กรุณาระบุสาเหตุการลาออก'); return; }
    setSaving(true); setErr('');
    try { await hrCall('resignEmployee', { branchId: branch, hrCode: emp.hrCode, resignDate: date, reason: reason.trim() }); onSaved(); }
    catch (e) { setErr(e.message); setSaving(false); }
  };
  return (
    <div className="bo-modal-back" onClick={() => !saving && onClose()}>
      <div className="bo-modal" onClick={e => e.stopPropagation()} role="dialog" aria-label="แจ้งลาออก" style={{ width: 'min(440px, 100%)' }}>
        <h3>🚪 แจ้งลาออก — {emp.name}</h3>
        <div className="bo-note" style={{ margin: '-6px 0 10px' }}>รหัส {emp.hrCode} · {emp.position || '-'} · ย้อนกลับเองไม่ได้ ถ้าแจ้งผิดให้ออฟฟิศแก้</div>
        <div className="bo-form">
          <label className="full">วันที่ลาออก *<input type="date" className="bo-input" value={date} onChange={e => setDate(e.target.value)} /></label>
          <label className="full">สาเหตุ *<input className="bo-input" list="hr-resign" value={reason} onChange={e => setReason(e.target.value)} placeholder="เลือกหรือพิมพ์เอง" data-testid="resign-reason" />
            <datalist id="hr-resign">{RESIGN_REASONS.map(r => <option key={r} value={r} />)}</datalist></label>
        </div>
        {err && <div className="bo-notice bad" style={{ marginTop: 10 }}>❌ {err}</div>}
        <div className="bo-modal-actions">
          <button type="button" className="bo-btn ghost" onClick={onClose} disabled={saving}>ยกเลิก</button>
          <button type="button" className="bo-btn red" onClick={save} disabled={saving} data-testid="resign-save">{saving ? 'กำลังบันทึก…' : 'ยืนยันลาออก'}</button>
        </div>
      </div>
    </div>
  );
}

export default function Employees({ branchId, branches, canPickBranch, canEdit = false, startNew = false }) {
  const navigate = useNavigate();
  const location = useLocation();
  const { branch, branchName, picker } = useBranch(branchId, branches, canPickBranch);
  const [tab, setTab] = useState('active');
  const [q, setQ] = useState('');
  const [res, setRes] = useState(null);           // { data, canEdit, hrBranch }
  const [err, setErr] = useState(null);
  const [msg, setMsg] = useState((location.state && location.state.msg) || '');
  const [adding, setAdding] = useState(startNew);
  const [resign, setResign] = useState(null);

  const load = useCallback(async () => {
    setErr(null);
    try { setRes(await hrCall('getEmployees', { branchId: branch, includeResigned: true })); } catch (e) { setRes(null); setErr(e); }
  }, [branch]);
  useEffect(() => { const t = setTimeout(load, 0); return () => clearTimeout(t); }, [load]);

  const all = useMemo(() => (res && Array.isArray(res.data) ? res.data : []), [res]);
  const editable = canEdit && !!(res && res.canEdit);
  const showWage = all.some(e => e.dailyWage !== undefined);
  const isActive = (e) => e.status !== 'ลาออก';
  const count = (active) => all.filter(e => isActive(e) === active).length;
  const needle = q.trim().toLowerCase();
  const list = all.filter(e => isActive(e) === (tab === 'active'))
    .filter(e => !needle || [e.hrCode, e.name, e.position, e.type, e.loga].some(v => String(v || '').toLowerCase().includes(needle)));
  const positions = useMemo(() => [...new Set([...POSITIONS, ...all.map(e => e.position).filter(Boolean)])], [all]);

  // มาจากเมนู "เพิ่มพนักงาน" → ปิดฟอร์มแล้วกลับไปหน้ารายชื่อ (พาข้อความผลบันทึกไปด้วย)
  const closeAdd = (done = '') => {
    setAdding(false);
    if (startNew) navigate('/admin/employees', { replace: true, state: done ? { msg: done } : null });
    else if (done) { setMsg(done); load(); }
  };

  return (
    <div className="bo-page">
      <PageHead icon="👥" title="รายชื่อพนักงาน" sub={`สาขา: ${branchName || '-'}${res ? ` · HR ออฟฟิศ: ${res.hrBranch}` : ''}`}>
        {picker}
        <input className="bo-input" value={q} onChange={e => setQ(e.target.value)} placeholder="🔍 ค้นหา ชื่อ / รหัส / ตำแหน่ง" style={{ width: 210 }} aria-label="ค้นหาพนักงาน" />
        <span className="bo-tabs">
          <button type="button" className={tab === 'active' ? 'on' : ''} onClick={() => setTab('active')}>ทำงานอยู่ ({count(true)})</button>
          <button type="button" className={tab === 'resigned' ? 'on' : ''} onClick={() => setTab('resigned')}>ลาออกแล้ว ({count(false)})</button>
        </span>
        {editable && <button type="button" className="bo-btn green" onClick={() => setAdding(true)} data-testid="emp-add">➕ เพิ่มพนักงาน</button>}
      </PageHead>
      <Notice msg={msg} onClose={() => setMsg('')} />
      <HrError err={err} onRetry={load} />
      {!err && (
        <div className="bo-card" style={{ padding: 6 }}>
          {!res ? <div className="bo-empty">กำลังโหลด…</div> : !list.length ? (
            <div className="bo-empty">{needle ? 'ไม่พบพนักงานที่ค้นหา' : tab === 'active' ? 'ยังไม่มีพนักงานในสาขานี้' : 'ไม่มีพนักงานที่ลาออก'}</div>
          ) : (
            <div className="bo-table-wrap"><table className="bo-table" data-testid="emp-table">
              <thead><tr><th>พนักงาน</th><th>รหัส HR</th><th>ตำแหน่ง</th><th>ประเภท</th>{showWage && <th className="r">ค่าแรง</th>}<th>เริ่มงาน</th>
                {tab === 'resigned' && <th>ลาออก</th>}<th>LOGA</th>{editable && tab === 'active' && <th></th>}</tr></thead>
              <tbody>{list.map(e => (
                <tr key={e.hrCode}>
                  <td><div className="bo-emp">
                    {e.photoUrl ? <img src={e.photoUrl} alt="" className="bo-av" style={{ objectFit: 'cover' }} /> : <span className="bo-av">{initials(e.name)}</span>}
                    <b>{e.name}</b>
                    {Array.isArray(e.branches) && e.branches.length > 1 && <span className="bo-pill violet" title={e.branches.join(', ')}>หลายสาขา</span>}
                  </div></td>
                  <td>{e.hrCode}</td><td>{e.position || '-'}</td>
                  <td><span className="bo-pill blue">{e.type || '-'}</span></td>
                  {showWage && <td className="r">{fmt(e.dailyWage, 2)} <span className="bo-mut" style={{ display: 'inline' }}>{wageUnit(e.type)}</span></td>}
                  <td>{thDate(e.startDate)}</td>
                  {tab === 'resigned' && <td>{thDate(e.resignDate)}</td>}
                  <td>{e.loga || '-'}</td>
                  {editable && tab === 'active' && <td className="r"><button type="button" className="bo-btn ghost sm" onClick={() => setResign(e)}>🚪 แจ้งลาออก</button></td>}
                </tr>
              ))}</tbody>
            </table></div>
          )}
        </div>
      )}
      <div className="bo-note">ข้อมูลชุดเดียวกับเว็บ office และ Narai-branch · แก้ชื่อ ค่าแรง หรือย้ายสาขา ให้ออฟฟิศแก้ที่เว็บ office{!showWage && res ? ' · ค่าแรงแสดงเฉพาะผู้จัดการ' : ''}</div>
      {adding && editable && (
        <AddEmployeeForm positions={positions} branch={branch} onClose={() => closeAdd()}
          onSaved={(d) => closeAdd(`✅ เพิ่มพนักงานแล้ว${d.hrCode ? ` — รหัส HR ${d.hrCode}` : ''}${d.warning || ''}`)} />
      )}
      {resign && (
        <ResignForm emp={resign} branch={branch} onClose={() => setResign(null)}
          onSaved={() => { setMsg(`✅ บันทึกลาออกของ ${resign.name} แล้ว`); setResign(null); load(); }} />
      )}
    </div>
  );
}
