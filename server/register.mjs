// The master register as the app uses it: the shipped list (shared/items.json) with an Admin's changes on top.
// Changes live in the "register_changes" collection, one row per compliance ID:
//   { added: true, fields }       a compliance an Admin added
//   { fields }                    an Admin's edits to a shipped compliance (only the changed fields)
//   { retired: {by, at, reason} } removed from the register (kept, so it can be restored; its history stays)
// `liveItems` is one shared array that is refreshed in place, so every module holding it sees the current register.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const appDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'shared');
const BASE = JSON.parse(fs.readFileSync(path.join(appDir, 'items.json'), 'utf8'));
export const STAGES = JSON.parse(fs.readFileSync(path.join(appDir, 'stages.json'), 'utf8')).filter((s) => s.id !== 'S0');
export const baseItem = (id) => BASE.find((i) => i.compliance_id === id) || null;
export const liveItems = BASE.slice();

// The levels the engine understands (shared/core.js SCOPE_BY_LEVEL): they decide whether a compliance is tracked once for the
// company or for each project, phase or building.
export const LEVELS = ['Company Level', 'Project Level', 'Site Level', 'Activity Level', 'Employee / Contractor Level', 'Phase Level', 'Building Level'];
// Fields an Admin may set, with their longest allowed length.
export const FIELDS = {
  department: 100, compliance_level: 40, stage_id: 10, brief_description: 1000, action_required: 4000, forms_documents: 2000,
  regulation: 300, reference_section: 200, authority_norm: 300, frequency_norm: 100, due_date_raw: 300, penalty: 2000,
  owner: 200, approver: 200, applicability_default: 20, applicability_condition: 600, legal_validation_status: 100,
};
export const ID_RE = /^[A-Z0-9][A-Z0-9-]{1,29}$/;

/** Fields that other parts of the app read under another name, kept in step with what the Admin entered. */
function derived(f) {
  const out = {};
  if (f.compliance_level !== undefined) out.level = f.compliance_level === 'Company Level' ? 'Entity Level' : 'Project Level';
  if (f.authority_norm !== undefined) out.authority_raw = f.authority_norm;
  if (f.frequency_norm !== undefined) out.frequency_raw = f.frequency_norm;
  if (f.owner !== undefined) out.owner_raw = f.owner;
  if (f.approver !== undefined) out.approver_raw = f.approver;
  if (f.applicability_condition !== undefined || f.applicability_default !== undefined) {
    out.applicability = f.applicability_default === 'Conditional' ? (f.applicability_condition || 'Conditional') : 'Applicable to all covered establishments/projects';
  }
  return out;
}

export function mergeRegister(rows) {
  const byId = new Map(rows.map((r) => [String(r._id), r]));
  const out = [];
  for (const it of BASE) {
    const r = byId.get(it.compliance_id);
    if (r && r.retired) continue;
    out.push(r && r.fields ? { ...it, ...r.fields, ...derived({ ...it, ...r.fields }), register_edited: true } : it);
  }
  for (const r of rows) {
    if (!r.added || r.retired) continue;
    out.push({ owner: 'Unassigned', approver: 'Unassigned', applicability_default: 'Applicable', legal_validation_status: 'Added by Admin', ...r.fields, ...derived(r.fields || {}),
      compliance_id: String(r._id), stage_source: 'admin', register_added: true });
  }
  return out;
}

let loadedAt = 0, loading = null;
/** Re-read the Admin's changes (at most every 30 s unless forced) and refresh `liveItems`. */
export async function refreshRegister(db, { force = false } = {}) {
  if (!force && Date.now() - loadedAt < 30000) return liveItems;
  if (!loading) {
    loading = db.collection('register_changes').find().toArray()
      .then((rows) => { liveItems.splice(0, liveItems.length, ...mergeRegister(rows)); loadedAt = Date.now(); })
      .finally(() => { loading = null; });
  }
  await loading;
  return liveItems;
}
export const isItem = (id) => liveItems.some((i) => i.compliance_id === id);

/** Check and tidy the fields an Admin sent. Returns {fields} or {error}. */
export function cleanFields(input, { adding = false } = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return { error: 'Nothing to save.' };
  const fields = {};
  for (const [k, max] of Object.entries(FIELDS)) {
    if (input[k] === undefined) continue;
    if (typeof input[k] !== 'string') return { error: `${k} must be text.` };
    fields[k] = input[k].trim().slice(0, max);
  }
  if (fields.compliance_level !== undefined && !LEVELS.includes(fields.compliance_level)) return { error: 'Choose a valid level.' };
  if (fields.stage_id !== undefined && !STAGES.some((s) => s.id === fields.stage_id)) return { error: 'Choose a valid stage.' };
  if (fields.applicability_default !== undefined && !['Applicable', 'Conditional'].includes(fields.applicability_default)) return { error: 'Applies must be "Applicable" or "Conditional".' };
  if (adding) {
    for (const k of ['brief_description', 'department', 'compliance_level', 'stage_id']) if (!fields[k]) return { error: 'Fill in the description, department, level and stage.' };
  } else if (fields.brief_description === '') return { error: 'The description cannot be empty.' };
  return { fields };
}
