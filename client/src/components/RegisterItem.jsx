// Admin upkeep of the master register: add a compliance, change one (including its owner, approver and stage), or remove it.
// Every change is kept with who made it, when and why (Register → Changes).
import { useState } from 'react';
import { useStore } from '../state/store.jsx';
import { useUi, ModalHead, Chip, Empty } from '../ui/ui.jsx';
import { api } from '../lib/api.js';
import { fmtDate } from '../lib/format.js';
import { useRemote } from '../state/hooks.js';
import { effectiveStageId } from '../lib/records.js';

const LEVELS = ['Company Level', 'Project Level', 'Site Level', 'Activity Level', 'Employee / Contractor Level', 'Phase Level', 'Building Level'];
const LEVEL_HELP = { 'Company Level': 'tracked once for the company', 'Project Level': 'tracked for each project', 'Site Level': 'tracked for each project', 'Activity Level': 'tracked for each project', 'Employee / Contractor Level': 'tracked for each project', 'Phase Level': 'tracked for each phase', 'Building Level': 'tracked for each building' };
const LABEL = {
  brief_description: 'What to do (short description)', department: 'Department', compliance_level: 'Level', stage_id: 'Stage', action_required: 'Action required (steps)',
  forms_documents: 'Documents required (one per line)', regulation: 'Law / regulation', reference_section: 'Section / rule', authority_norm: 'Authority', frequency_norm: 'How often',
  due_date_raw: 'Due date (as the law states it)', penalty: 'Penalty if missed', owner: 'Owner', approver: 'Approver', applicability_default: 'Applies', applicability_condition: 'Applies only when…', legal_validation_status: 'Legal check',
};
const TEXT = ['brief_description', 'action_required', 'forms_documents', 'penalty', 'applicability_condition'];
const ORDER = ['brief_description', 'department', 'compliance_level', 'stage_id', 'owner', 'approver', 'regulation', 'reference_section', 'authority_norm', 'frequency_norm', 'due_date_raw', 'applicability_default', 'applicability_condition', 'action_required', 'forms_documents', 'penalty', 'legal_validation_status'];
export const FIELD_LABEL = LABEL;

export function RegisterItemModal({ item, stageId }) {
  const S = useStore();
  const ui = useUi();
  const adding = !item;
  const [f, setF] = useState(() => Object.fromEntries(ORDER.map((k) => [k, item ? String((k === 'stage_id' ? effectiveStageId(S, item) : item[k]) ?? '') : k === 'compliance_level' ? 'Project Level' : k === 'stage_id' ? (stageId || 'S1') : k === 'applicability_default' ? 'Applicable' : k === 'owner' || k === 'approver' ? 'Unassigned' : ''])));
  const [id, setId] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const depts = [...new Set(S.items.map((i) => i.department).filter(Boolean))].sort();
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const done = async (msg) => { await S.reloadItems(); await S.reload(['applicability', 'stage_overrides']); ui.toast(msg, 5000); ui.closeModal(); };
  const save = async () => {
    if (!f.brief_description.trim() || !f.department.trim()) { ui.toast('Fill in the description and the department.'); return; }
    setBusy(true);
    try {
      if (adding) { const r = await api('POST', '/api/register/items', { compliance_id: id.trim(), fields: f, reason }); await done(`Added ${r.id}. It now appears for every company or project it applies to (applicability is being worked out).`); }
      else {
        const r = await api('PUT', '/api/register/items/' + encodeURIComponent(item.compliance_id), { fields: f, reason });
        // A stage set earlier from the Stages tab would otherwise still win over the register's stage.
        const ov = S.stageOverrides[item.compliance_id];
        if (ov && ov !== f.stage_id) await api('PUT', '/api/stage_overrides/' + encodeURIComponent(item.compliance_id), { stage_id: f.stage_id });
        await done(r.unchanged && !(ov && ov !== f.stage_id) ? 'Nothing changed.' : 'Saved. The change is recorded in Register → Changes.');
      }
    } catch (e) { ui.toast(e.message); }
    setBusy(false);
  };
  const retire = async () => {
    if (!reason.trim()) { ui.toast('Write the reason in “Why” first.'); return; }
    if (!window.confirm(`Remove ${item.compliance_id} from the register? It disappears from every company and project. Its status history and documents are kept, and it can be restored from Register → Changes.`)) return;
    try { await api('POST', `/api/register/items/${encodeURIComponent(item.compliance_id)}/retire`, { reason }); await done(`${item.compliance_id} removed from the register.`); } catch (e) { ui.toast(e.message); }
  };
  const input = (k) => {
    if (k === 'compliance_level') return <select value={f[k]} onChange={set(k)}>{LEVELS.map((l) => <option key={l} value={l}>{l} — {LEVEL_HELP[l]}</option>)}</select>;
    if (k === 'stage_id') return <select value={f[k]} onChange={set(k)}>{S.stages.filter((s) => s.id !== 'S0').map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select>;
    if (k === 'applicability_default') return <select value={f[k]} onChange={set(k)}><option value="Applicable">To every company / project of its level</option><option value="Conditional">Only in some cases (a person decides)</option></select>;
    if (k === 'department') return <><input list="reg-depts" value={f[k]} onChange={set(k)} maxLength={100} /><datalist id="reg-depts">{depts.map((d) => <option key={d} value={d} />)}</datalist></>;
    if (TEXT.includes(k)) return <textarea rows={k === 'action_required' ? 4 : 2} value={f[k]} onChange={set(k)} />;
    return <input value={f[k]} onChange={set(k)} />;
  };
  return (
    <>
      <ModalHead kicker={adding ? 'Master register' : item.compliance_id} title={adding ? 'Add a compliance' : 'Change this compliance'} sub={adding ? 'It is added to the master register and tracked for every company or project it applies to.' : 'Changes apply everywhere this compliance is tracked. Status, documents and history are kept.'} />
      <div className="modal-body">
        <div className="setup-grid">
          {adding && <div className="field"><label>Compliance ID (optional)</label><input value={id} onChange={(e) => setId(e.target.value.toUpperCase())} maxLength={30} placeholder="Left empty: ADD-001, ADD-002…" /></div>}
          {ORDER.filter((k) => k !== 'applicability_condition' || f.applicability_default === 'Conditional').map((k) => <div key={k} className={'field' + (TEXT.includes(k) ? ' span-2' : '')}><label>{LABEL[k]}</label>{input(k)}</div>)}
        </div>
        {f.applicability_default === 'Conditional' && <div className="fact-sub">A conditional compliance shows as “To review” until someone decides, in the record, whether it applies.</div>}
        <div className="field" style={{ marginTop: 10 }}><label>Why (kept in the change log{adding ? '' : '; needed to remove'})</label><input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} placeholder="e.g. new rule notified on 16 Nov 2026; owner changed after re-organisation" /></div>
      </div>
      <div className="modal-foot">
        <button className="btn primary" type="button" disabled={busy} onClick={save}>{adding ? 'Add to the register' : 'Save changes'}</button>
        {!adding && <button className="btn danger" type="button" disabled={busy} onClick={retire}>Remove from the register</button>}
      </div>
    </>
  );
}

const ACTION_TXT = { added: 'Added', edited: 'Changed', removed: 'Removed', restored: 'Restored' };
/** Every change made to the master register, newest first, with restore for removed compliances. */
export function RegisterChanges() {
  const S = useStore();
  const ui = useUi();
  const [rows, err, reload] = useRemote('/api/register/changes');
  if (!rows) return <Empty>{err || 'Loading the change log…'}</Empty>;
  const events = rows.flatMap((r) => (r.history || []).map((h) => ({ ...h, id: r.id, row: r }))).sort((a, b) => b.at.localeCompare(a.at));
  const restore = async (id) => {
    const reason = window.prompt(`Why restore ${id}?`) || '';
    try { await api('POST', `/api/register/items/${encodeURIComponent(id)}/restore`, { reason }); await S.reloadItems(); ui.toast(`${id} is back in the register.`); reload(); } catch (e) { ui.toast(e.message); }
  };
  const removed = rows.filter((r) => r.retired);
  return (
    <>
      {removed.length > 0 && <div className="card" style={{ marginBottom: 14 }}><h3 style={{ marginBottom: 6 }}>Removed compliances</h3>
        {removed.map((r) => <div key={r.id} className="person-line"><div className="pl-main"><span className="mono">{r.id}</span> {(r.base || r.fields).brief_description}<div className="fact-sub">Removed by {r.retired.by} on {fmtDate(r.retired.at.slice(0, 10))}: {r.retired.reason}</div></div>
          {S.can('manage_register') && <button className="btn sm" type="button" onClick={() => restore(r.id)}>Restore</button>}</div>)}</div>}
      {events.length ? <div className="card" style={{ padding: 0, overflowX: 'auto' }}><table className="simple"><tbody>
        <tr><th>When</th><th>Who</th><th>Compliance</th><th>What</th><th>Why</th></tr>
        {events.map((e, i) => <tr key={i}><td style={{ whiteSpace: 'nowrap' }}>{fmtDate(e.at.slice(0, 10))}</td><td>{e.by}</td><td className="mono">{e.id}</td>
          <td><Chip cls={e.action === 'removed' ? 'bad' : e.action === 'added' ? 'ok' : ''}>{ACTION_TXT[e.action] || e.action}</Chip>{e.action === 'edited' && e.changes && <div style={{ fontSize: 12, marginTop: 4 }}>{Object.entries(e.changes).map(([k, v]) => <div key={k}><b>{LABEL[k] || k}:</b> {e.before && e.before[k] !== undefined ? <><span className="muted" style={{ textDecoration: 'line-through' }}>{String(e.before[k]).slice(0, 80)}</span> → </> : ''}{String(v).slice(0, 120)}</div>)}</div>}</td>
          <td style={{ fontSize: 12 }}>{e.reason || '—'}</td></tr>)}
      </tbody></table></div> : <Empty>No changes yet. The register is exactly the master sheet.</Empty>}
    </>
  );
}

/** How the register is kept up to date (shown in the Register tab). */
export function RegisterProcess() {
  return (
    <details className="fold intel-fold" style={{ marginBottom: 12 }}>
      <summary><span>How the master register is kept up to date</span></summary>
      <div className="fold-body prose" style={{ fontSize: 13 }}>
        <ol style={{ paddingLeft: 18, margin: 0 }}>
          <li><b>Who:</b> only an Admin changes the master register. Anyone who spots a new, changed or obsolete compliance (or a wrong owner or approver) tells the Admin, or the Compliance Manager raises it from a Regulatory Update.</li>
          <li><b>Add</b> a compliance with “Add a compliance” here (Whole master list). Choose its level (company, project, phase or building) and stage; the app then tracks it for every company or project it applies to.</li>
          <li><b>Change</b> one, including its owner, approver, stage, due date or description: open the record and click “Change in register”. The change applies everywhere it is tracked; its status, documents and history are kept.</li>
          <li><b>Remove</b> one that no longer applies (law repealed, merged with another): open it, “Change in register” → “Remove from the register”, with the reason. It can be restored.</li>
          <li><b>People:</b> owners and approvers named in the register are labels; the people who actually work on a compliance are assigned in the record (People) or for a whole stage (Stages tab), including outside people.</li>
          <li><b>Record:</b> every change is logged with who, when and why under “Changes”, and the register can be exported to CSV at any time to update the master sheet kept outside the app.</li>
        </ol>
      </div>
    </details>
  );
}
