// แก้ตัวเลขในแถวประวัติ (หน้าบันทึกการทิ้ง / รับของไม่มี PO): ช่องตัวเลข + ✓ บันทึก / ✕ ยกเลิก
//   fields: [{ key, label, value, suffix }] · onSave(values) → คืนข้อความ error ('' = สำเร็จ)
import React, { useState } from 'react';
import { Check, X, Pencil } from 'lucide-react';
export function EditBtn({ onClick, title = 'แก้ตัวเลข' }) {
  return <button type="button" className="wr-edit" onClick={onClick} title={title} aria-label={title}><Pencil size={13} /></button>;
}

export default function InlineNums({ fields, onSave, onCancel }) {
  const [vals, setVals] = useState(() => Object.fromEntries(fields.map(f => [f.key, String(f.value ?? '')])));
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState('');
  const submit = async () => {
    for (const f of fields) {
      const n = Number(vals[f.key]);
      if (vals[f.key] === '' || !Number.isFinite(n) || n < 0 || (f.positive !== false && n <= 0)) { setErr(`กรอก${f.label}ให้ถูกต้อง`); return; }
    }
    setSaving(true); setErr('');
    const e = await onSave(Object.fromEntries(fields.map(f => [f.key, Number(vals[f.key])])));
    if (e) { setErr(e); setSaving(false); }
  };
  const key = (e) => { if (e.key === 'Enter') submit(); if (e.key === 'Escape') onCancel(); };
  return (
    <div className="wr-ie">
      <div className="wr-ie-row">
        {fields.map((f, i) => (
          <label key={f.key} className="wr-ie-f">
            {fields.length > 1 && <span>{f.label}</span>}
            <input type="number" inputMode="decimal" min="0" step="any" value={vals[f.key]} autoFocus={i === 0} disabled={saving}
              onChange={e => setVals(v => ({ ...v, [f.key]: e.target.value }))} onKeyDown={key} aria-label={f.label} />
            {f.suffix && <em>{f.suffix}</em>}
          </label>
        ))}
        <button type="button" className="wr-ie-ok" onClick={submit} disabled={saving} aria-label="บันทึก"><Check size={15} /></button>
        <button type="button" className="wr-ie-no" onClick={onCancel} disabled={saving} aria-label="ยกเลิก"><X size={15} /></button>
      </div>
      {err && <div className="wr-ie-err">{err}</div>}
    </div>
  );
}
