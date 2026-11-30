// หลังบ้าน > พนักงาน > รายชื่อพนักงาน / เพิ่มพนักงาน
// รายชื่อพนักงานจริงของสาขา (คนละอย่างกับ "ผู้ใช้ระบบ POS" ที่เป็นบัญชีล็อกอิน — ผูกกันได้ถ้าคนนั้นมีบัญชี)
import React, { useCallback, useEffect, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { PageHead, Notice } from './shared';
import { apiGet, apiPost, useBranch, fmt, thaiToday } from './util';

const TYPES = ['รายเดือน', 'รายวัน', 'Part-time'];
const blank = { id: '', fullName: '', nickName: '', position: '', empType: 'รายเดือน', wage: '', phone: '', startDate: '', status: 'active', resignDate: '', userId: '', note: '' };
const ymdTh = (ymd) => (ymd ? ymd.split('-').reverse().map((x, i) => (i === 2 ? Number(x) + 543 : x)).join('/') : '-');
const wageLabel = (t) => (t === 'รายเดือน' ? 'เงินเดือน (บาท)' : t === 'Part-time' ? 'ค่าแรง/ชั่วโมง (บาท)' : 'ค่าแรง/วัน (บาท)');

export function EmployeeForm({ value, accounts, onClose, onSaved, branch }) {
  const [f, setF] = useState(value);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState('');
  const set = (k, v) => setF(x => ({ ...x, [k]: v }));
  const save = async () => {
    if (!f.fullName.trim()) { setErr('กรุณากรอกชื่อ-นามสกุล'); return; }
    setSaving(true); setErr('');
    try { const r = await apiPost('saveEmployee', { branchId: branch, employee: f }); onSaved(r.id, !f.id); }
    catch (e) { setErr(e.message); }
    setSaving(false);
  };
  return (
    <div className="bo-modal-back" onClick={() => !saving && onClose()}>
      <div className="bo-modal" onClick={e => e.stopPropagation()} role="dialog" aria-label={f.id ? 'แก้ไขพนักงาน' : 'เพิ่มพนักงาน'}>
        <h3>{f.id ? `✏️ แก้ไขพนักงาน ${f.id}` : '➕ เพิ่มพนักงาน'}</h3>
        <div className="bo-form">
          <label className="full">ชื่อ-นามสกุล *<input className="bo-input" value={f.fullName} onChange={e => set('fullName', e.target.value)} autoFocus /></label>
          <label>ชื่อเล่น<input className="bo-input" value={f.nickName} onChange={e => set('nickName', e.target.value)} /></label>
          <label>ตำแหน่ง<input className="bo-input" list="bo-pos" value={f.position} onChange={e => set('position', e.target.value)} placeholder="เช่น แคชเชียร์" />
            <datalist id="bo-pos">{['ผู้จัดการร้าน', 'แคชเชียร์', 'พนักงานเสิร์ฟ', 'ครัว', 'ล้างจาน'].map(p => <option key={p} value={p} />)}</datalist></label>
          <label>ประเภท<select className="bo-select" value={f.empType} onChange={e => set('empType', e.target.value)}>{TYPES.map(t => <option key={t}>{t}</option>)}</select></label>
          <label>{wageLabel(f.empType)}<input className="bo-input" inputMode="decimal" value={f.wage} onChange={e => set('wage', e.target.value.replace(/[^\d.]/g, ''))} /></label>
          <label>เบอร์โทร<input className="bo-input" inputMode="tel" value={f.phone} onChange={e => set('phone', e.target.value)} /></label>
          <label>วันเริ่มงาน<input type="date" className="bo-input" value={f.startDate} onChange={e => set('startDate', e.target.value)} /></label>
          <label>บัญชีเข้า POS<select className="bo-select" value={f.userId} onChange={e => set('userId', e.target.value)}>
            <option value="">— ไม่มี —</option>{accounts.map(a => <option key={a.id} value={a.id}>{a.username} ({a.role})</option>)}
          </select></label>
          <label>สถานะ<select className="bo-select" value={f.status} onChange={e => set('status', e.target.value)}>
            <option value="active">ทำงานอยู่</option><option value="resigned">ลาออกแล้ว</option>
          </select></label>
          {f.status === 'resigned' && <label>วันที่ลาออก<input type="date" className="bo-input" value={f.resignDate || thaiToday()} onChange={e => set('resignDate', e.target.value)} /></label>}
          <label className="full">หมายเหตุ<input className="bo-input" value={f.note} onChange={e => set('note', e.target.value)} /></label>
        </div>
        {err && <div className="bo-notice bad" style={{ marginTop: 10 }}>❌ {err}</div>}
        <div className="bo-modal-actions">
          <button type="button" className="bo-btn ghost" onClick={onClose} disabled={saving}>ยกเลิก</button>
          <button type="button" className="bo-btn green" onClick={save} disabled={saving}>💾 บันทึก</button>
        </div>
      </div>
    </div>
  );
}

export default function Employees({ branchId, branches, canPickBranch, startNew = false }) {
  const navigate = useNavigate();
  const location = useLocation();
  const { branch, branchName, picker } = useBranch(branchId, branches, canPickBranch);
  const [tab, setTab] = useState('active');
  const [data, setData] = useState(null);
  const [msg, setMsg] = useState((location.state && location.state.msg) || '');
  const [edit, setEdit] = useState(startNew ? { ...blank } : null);

  const load = useCallback(async () => {
    try { setData(await apiGet('getEmployees', { branch })); } catch (e) { setMsg('❌ ' + e.message); }
  }, [branch]);
  useEffect(() => { const t = setTimeout(load, 0); return () => clearTimeout(t); }, [load]);

  const list = data ? data.employees.filter(e => e.status === tab) : [];
  const count = (s) => (data ? data.employees.filter(e => e.status === s).length : 0);
  // มาจากเมนู "เพิ่มพนักงาน" → ปิดฟอร์มแล้วกลับไปหน้ารายชื่อ (พาข้อความผลบันทึกไปด้วย)
  const close = (done = '') => {
    setEdit(null);
    if (startNew) navigate('/admin/employees', { replace: true, state: done ? { msg: done } : null });
    else if (done) { setMsg(done); load(); }
  };

  return (
    <div className="bo-page">
      <PageHead icon="👥" title="รายชื่อพนักงาน" sub={`สาขา: ${branchName || '-'}`}>
        {picker}
        <span className="bo-tabs">
          <button type="button" className={tab === 'active' ? 'on' : ''} onClick={() => setTab('active')}>ทำงานอยู่ ({count('active')})</button>
          <button type="button" className={tab === 'resigned' ? 'on' : ''} onClick={() => setTab('resigned')}>ลาออกแล้ว ({count('resigned')})</button>
        </span>
        <button type="button" className="bo-btn green" onClick={() => setEdit({ ...blank })}>➕ เพิ่มพนักงาน</button>
      </PageHead>
      <Notice msg={msg} onClose={() => setMsg('')} />
      <div className="bo-card" style={{ padding: 6 }}>
        {!data ? <div className="bo-empty">กำลังโหลด…</div> : !list.length ? (
          <div className="bo-empty">{tab === 'active' ? 'ยังไม่มีพนักงาน — กด "เพิ่มพนักงาน"' : 'ไม่มีพนักงานที่ลาออก'}</div>
        ) : (
          <div className="bo-table-wrap"><table className="bo-table">
            <thead><tr><th>รหัส</th><th>ชื่อ-นามสกุล</th><th>ชื่อเล่น</th><th>ตำแหน่ง</th><th>ประเภท</th><th className="r">ค่าแรง</th><th>เบอร์โทร</th><th>เริ่มงาน</th>
              {tab === 'resigned' && <th>ลาออก</th>}<th>บัญชีเข้า POS</th><th></th></tr></thead>
            <tbody>{list.map(e => (
              <tr key={e.id}>
                <td>{e.id}</td><td><b>{e.fullName}</b></td><td>{e.nickName || '-'}</td><td>{e.position || '-'}</td><td>{e.empType || '-'}</td>
                <td className="r">{e.wage === '' ? '-' : fmt(e.wage, 0)}</td><td>{e.phone || '-'}</td><td>{ymdTh(e.startDate)}</td>
                {tab === 'resigned' && <td>{ymdTh(e.resignDate)}</td>}
                <td>{e.userName ? <span className="bo-pill ok">{e.userName}</span> : <span className="bo-pill gray">ไม่มี</span>}</td>
                <td className="r"><button type="button" className="bo-btn ghost sm" onClick={() => setEdit({ ...blank, ...e, wage: e.wage === '' ? '' : String(e.wage) })}>✏️ แก้ไข</button></td>
              </tr>
            ))}</tbody>
          </table></div>
        )}
      </div>
      {edit && data && (
        <EmployeeForm value={edit} accounts={data.accounts} branch={branch} onClose={() => close()}
          onSaved={(id, isNew) => close(`✅ ${isNew ? 'เพิ่ม' : 'บันทึก'}พนักงาน ${id} แล้ว`)} />
      )}
    </div>
  );
}
