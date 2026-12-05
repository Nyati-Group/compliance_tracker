// Who is assigned to a compliance record: people added to the compliance itself or to its whole stage, for every
// company/project or one in particular. People are app users or outside people (consultants, contractors, agents).
import { effectiveStageId } from './records.js';

export const ACCESS_TXT = { work: 'Can work on it', view: 'View only' };
export const OUTCOMES = { complied: 'Complied', not_complied: 'Not complied', not_applicable: 'Not applicable', not_due: 'Not due' };
export const OUTCOME_CLS = { complied: 'ok', not_complied: 'bad', not_applicable: 'neutral', not_due: 'hold' };
export const REVIEW_TXT = { pending: 'Awaiting review', accepted: 'Accepted', returned: 'Returned' };
export const REVIEW_CLS = { pending: 'warn', accepted: 'ok', returned: 'bad' };

const scopeOk = (a, inst) => !a.scope_id || [inst.scopeId, inst.projectId, inst.companyId].includes(a.scope_id);
/** Assignments that cover one record (instance). */
export function assignmentsFor(S, inst) {
  const sid = effectiveStageId(S, inst.item);
  return (S.assignments || []).filter((a) => scopeOk(a, inst) && (a.target === 'record' ? a.compliance_id === inst.item.compliance_id : a.stage_id === sid));
}
/** Is the signed-in user assigned to this record? */
export const isMine = (S, inst) => assignmentsFor(S, inst).some((a) => a.person.type === 'user' && a.person.email === S.me.email);
export const personLabel = (p) => (p.type === 'user' ? p.name : `${p.name}${p.org ? ', ' + p.org : ''}`);
export const scopeText = (S, id) => (!id ? 'All companies and projects' : S.projects[id] ? S.projects[id].name : S.companies[id] ? 'Company-wide · ' + S.companies[id].name : id);

/** Reporting months: this month and the eleven before it, as YYYY-MM. */
export function periodOptions() {
  const out = [], d = new Date(); d.setDate(1);
  for (let i = 0; i < 12; i++) { out.push(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`); d.setMonth(d.getMonth() - 1); }   // local month, not UTC
  return out;
}
export const periodLabel = (p) => new Date(p + '-01T00:00:00').toLocaleDateString('en-IN', { month: 'long', year: 'numeric' });
