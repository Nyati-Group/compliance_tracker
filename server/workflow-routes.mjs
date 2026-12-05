// Admin upkeep of the register and the people side of the work:
//  - master register changes: add, edit and retire compliances (register.mjs keeps the merged list)
//  - people assigned to a compliance or a whole stage: app users or outside people (consultants, contractors, liaison agents)
//  - access links for outside people: a private link to report on and upload documents for only what they are assigned
//  - compliance reporting: for each period, a person reports every record as Complied / Not complied / Not applicable / Not due,
//    and an Approver (or Admin) accepts or returns the report
//  - Word reports for the Reports tab, in the Nyati default format or the format an Admin uploaded
import crypto from 'node:crypto';
import path from 'node:path';
import { ObjectId } from 'mongodb';
import { rawBody, rateLimit } from './http.mjs';
import { liveItems, refreshRegister, isItem, cleanFields, baseItem, ID_RE, STAGES } from './register.mjs';
import { defaultReportDocx, templateReportDocx, TEMPLATE_FIELDS } from './report-docx.mjs';
import { openDocx, MAX_DOCX_BYTES } from './docx.mjs';
import { scopeOfKey, canSee, canWriteScope } from './access.mjs';
import { loadWorld, Core } from './generate.mjs';
import { notify } from './notify.mjs';

export const OUTCOMES = { complied: 'Complied', not_complied: 'Not complied', not_applicable: 'Not applicable', not_due: 'Not due' };
const ACCESS = { work: 'Can work on it (report and upload documents)', view: 'Can view only' };
const PERIOD_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const LINK_DAYS = 30, MAX_LINK_DAYS = 180;
const str = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
const now = () => new Date().toISOString();
const bad = (res, msg, code = 400) => res.status(code).json({ error: msg });
const fail = (res, e) => { if (e.status && e.status < 500) return bad(res, e.message, e.status); console.error(e); return bad(res, 'server error', 500); };
const oid = (id) => (ObjectId.isValid(id) ? new ObjectId(id) : null);
/** Who an outside person is, for matching their assignments to their link. */
const personKey = (p) => (p.type === 'user' ? 'user:' + p.email : 'ext:' + String(p.email || p.phone || p.name).trim().toLowerCase());

/** Does an assignment cover this record? Record assignments name a compliance; stage assignments cover every compliance in the stage. */
function covers(a, inst, stageOf) {
  const scopeOk = !a.scope_id || [inst.scopeId, inst.projectId, inst.companyId].includes(a.scope_id);
  if (!scopeOk) return false;
  return a.target === 'record' ? inst.item.compliance_id === a.compliance_id : stageOf(inst.item) === a.stage_id;
}

/** Public routes for outside people. Registered before the sign-in check; the access link's token is the only credential. */
export function registerExternalRoutes(app, { db, saveDocument, maxUpload, uploadExt }) {
  const limiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 300, message: { error: 'Too many requests. Try again in a few minutes.' } });
  const auth = async (req, res, next) => {
    try {
      const token = String(req.headers['x-access-token'] || '');
      if (token.length < 20 || token.length > 100) return bad(res, 'This link is not valid.', 401);
      const link = await db.collection('external_links').findOne({ token_hash: sha(token) });
      if (!link || link.revoked) return bad(res, 'This link has been withdrawn. Ask the company for a new one.', 401);
      if (link.expires_at < now()) return bad(res, 'This link has expired. Ask the company for a new one.', 401);
      req.ext = link;
      db.collection('external_links').updateOne({ _id: link._id }, { $set: { last_used: now() } }).catch(() => {});
      next();
    } catch (e) { fail(res, e); }
  };

  /** The records this person may see, with what they may do on each. */
  async function recordsFor(link) {
    const assigns = await db.collection('assignments').find({ person_key: link.person_key }).toArray();
    if (!assigns.length) return [];
    const w = await loadWorld(db);
    const ov = Object.fromEntries((await db.collection('stage_overrides').find().toArray()).map((s) => [String(s._id), s.stage_id]));
    const stageOf = (it) => ov[it.compliance_id] || it.stage_id;
    const out = new Map();
    for (const inst of Core.enumerateAll(w)) {
      const dec = w.decisions[inst.key];
      if (dec && dec.status === 'Not Applicable') continue;
      for (const a of assigns) {
        if (!covers(a, inst, stageOf)) continue;
        const prev = out.get(inst.key);
        if (!prev || (a.access === 'work' && prev.access !== 'work')) out.set(inst.key, { inst, access: a.access });
      }
      if (out.size >= 500) break;
    }
    return [...out.values()];
  }

  app.get('/ext/api/me', limiter, auth, async (req, res) => {
    try {
      const period = PERIOD_RE.test(req.query.period || '') ? req.query.period : now().slice(0, 7);
      const recs = await recordsFor(req.ext);
      const keys = recs.map((r) => r.inst.key);
      const [tracking, reports] = await Promise.all([
        db.collection('tracking').find({ _id: { $in: keys } }).toArray(),
        db.collection('compliance_reports').find({ key: { $in: keys }, period }).toArray(),
      ]);
      const tr = Object.fromEntries(tracking.map((t) => [String(t._id), t])), rep = Object.fromEntries(reports.map((r) => [r.key, r]));
      res.json({
        name: req.ext.name, expires_at: req.ext.expires_at, period, outcomes: OUTCOMES,
        records: recs.map(({ inst, access }) => ({
          key: inst.key, compliance_id: inst.item.compliance_id, description: inst.item.brief_description, action: inst.item.action_required || '',
          where: inst.scopeLabel, documents: Core.requiredDocs(inst.item), access, status: (tr[inst.key] || {}).status || 'Not Started', due: (tr[inst.key] || {}).next_due_date || null,
          report: rep[inst.key] ? { outcome: rep[inst.key].outcome, remark: rep[inst.key].remark, review: rep[inst.key].review } : null,
        })),
      });
    } catch (e) { fail(res, e); }
  });

  const workKey = async (link, key) => {
    const r = (await recordsFor(link)).find((x) => x.inst.key === key);
    if (!r) throw Object.assign(new Error('This record is not assigned to you.'), { status: 403 });
    if (r.access !== 'work') throw Object.assign(new Error('You can view this record but not report on it.'), { status: 403 });
    return r.inst;
  };

  app.post('/ext/api/report', limiter, auth, async (req, res) => {
    try {
      const inst = await workKey(req.ext, str(req.body?.key, 200));
      const out = await saveReport(db, inst.key, inst.item.compliance_id, req.body, { name: `${req.ext.name} (outside person)`, email: null, external: true });
      res.json(out);
    } catch (e) { fail(res, e); }
  });

  // Binary upload; the CSRF check treats /files/* by its custom header.
  app.post('/files/ext/upload', limiter, auth, rawBody({ limit: maxUpload, tooLarge: 'File is larger than 15 MB.' }), async (req, res) => {
    try {
      const inst = await workKey(req.ext, str(req.query.key, 200));
      const docName = str(req.query.doc_name, 150), fileName = path.basename(str(req.query.file_name, 200).replace(/\\/g, '/'));
      if (!docName || !fileName) return bad(res, 'Missing document details.');
      if (!uploadExt.has(path.extname(fileName).toLowerCase())) return bad(res, 'Upload a PDF or Word file.');
      if (!Buffer.isBuffer(req.body) || !req.body.length) return bad(res, 'The file is empty.');
      const saved = await saveDocument({ key: inst.key, compliance_id: inst.item.compliance_id, project_id: inst.projectId || null, doc_name: docName, file_name: fileName },
        req.body, { name: `${req.ext.name} (outside person)`, _id: 'external:' + String(req.ext._id) });
      res.json({ ok: true, version: saved.version });
    } catch (e) { fail(res, e); }
  });
}

/** Save one period's report for a record (the latest report for a period replaces the earlier one; history is kept). */
async function saveReport(db, key, complianceId, body, who) {
  const period = str(body?.period, 7), outcome = str(body?.outcome, 20), remark = str(body?.remark, 1000);
  if (!PERIOD_RE.test(period)) throw Object.assign(new Error('Choose a reporting month.'), { status: 400 });
  if (!OUTCOMES[outcome]) throw Object.assign(new Error('Choose Complied, Not complied, Not applicable or Not due.'), { status: 400 });
  if ((outcome === 'not_complied' || outcome === 'not_applicable') && !remark) throw Object.assign(new Error(`Say why in the remark (needed for “${OUTCOMES[outcome]}”).`), { status: 400 });
  const id = `${period}|${key}`, at = now();
  const entry = { at, by: who.name, outcome, remark };
  await db.collection('compliance_reports').updateOne({ _id: id }, {
    $set: { key, compliance_id: complianceId, scope_id: scopeOfKey(key), period, outcome, remark, by: who.name, by_email: who.email, external: !!who.external, at, review: { status: 'pending' } },
    $push: { history: { $each: [entry], $slice: -30 } },
  }, { upsert: true });
  if (outcome === 'not_complied') {
    await notify(db, { id: `not_complied:${id}:${at}`, type: 'not_complied', level: 'bad', cap: 'verify_docs', key, compliance_id: complianceId,
      title: `${complianceId}: reported as not complied (${period})`, message: `${who.name}: ${remark}` }).catch(() => {});
  }
  return { ok: true, id };
}

/** Signed-in routes. */
export function registerWorkflowRoutes(app, { db, bucket, requireCap, requireRole, withScopes, generate, touchAllSoon }) {
  const adminOnly = requireCap('manage_register');
  const reportRoles = requireRole('admin', 'approver');

  /* ---------- master register ---------- */
  // Work out applicability for the changed register. One run at a time: two overlapping runs would both insert the same new decisions.
  let queue = Promise.resolve();
  const regenerateAll = (who) => (queue = queue.then(() => generate(db, { all: true }, who)).then(touchAllSoon)
    .catch((e) => console.error('Register change: applicability refresh failed:', e.message)));

  app.get('/api/register/changes', async (req, res) => {
    try {
      const rows = await db.collection('register_changes').find().toArray();
      res.json(rows.map((r) => ({ id: String(r._id), added: !!r.added, retired: r.retired || null, fields: r.fields || {}, history: (r.history || []).slice(-20), base: r.added ? null : baseItem(String(r._id)) })));
    } catch (e) { fail(res, e); }
  });

  app.post('/api/register/items', adminOnly, async (req, res) => {
    try {
      const { fields, error } = cleanFields(req.body?.fields, { adding: true });
      if (error) return bad(res, error);
      await refreshRegister(db, { force: true });
      let id = str(req.body?.compliance_id, 30).toUpperCase();
      if (id) {
        if (!ID_RE.test(id)) return bad(res, 'The ID may use capital letters, digits and hyphens (2–30 characters).');
        if (isItem(id) || await db.collection('register_changes').findOne({ _id: id })) return bad(res, 'That ID is already in the register (or was used by a retired compliance).', 409);
      } else {
        const used = new Set([...liveItems.map((i) => i.compliance_id), ...(await db.collection('register_changes').find({}, { projection: { _id: 1 } }).toArray()).map((r) => String(r._id))]);
        let n = 1; while (used.has(`ADD-${String(n).padStart(3, '0')}`)) n++;
        id = `ADD-${String(n).padStart(3, '0')}`;
      }
      const reason = str(req.body?.reason, 500);
      await db.collection('register_changes').insertOne({ _id: id, added: true, fields, history: [{ at: now(), by: req.user.name, action: 'added', reason, changes: fields }] });
      await refreshRegister(db, { force: true });
      await regenerateAll(req.user.name);
      res.json({ ok: true, id });
    } catch (e) { fail(res, e); }
  });

  app.put('/api/register/items/:id', adminOnly, async (req, res) => {
    try {
      const id = String(req.params.id);
      await refreshRegister(db, { force: true });
      const cur = liveItems.find((i) => i.compliance_id === id);
      if (!cur) return bad(res, 'No such compliance in the register.', 404);
      const { fields, error } = cleanFields(req.body?.fields);
      if (error) return bad(res, error);
      const changed = Object.fromEntries(Object.entries(fields).filter(([k, v]) => (cur[k] ?? '') !== v));
      if (!Object.keys(changed).length) return res.json({ ok: true, unchanged: true });
      const row = await db.collection('register_changes').findOne({ _id: id });
      await db.collection('register_changes').updateOne({ _id: id }, {
        $set: { fields: { ...((row && row.fields) || {}), ...changed } },
        $push: { history: { at: now(), by: req.user.name, action: 'edited', reason: str(req.body?.reason, 500), changes: changed, before: Object.fromEntries(Object.keys(changed).map((k) => [k, cur[k] ?? ''])) } },
      }, { upsert: true });
      await refreshRegister(db, { force: true });
      if (['compliance_level', 'applicability_default', 'applicability_condition'].some((k) => k in changed)) await regenerateAll(req.user.name); else touchAllSoon();
      res.json({ ok: true });
    } catch (e) { fail(res, e); }
  });

  app.post('/api/register/items/:id/retire', adminOnly, async (req, res) => {
    try {
      const id = String(req.params.id), reason = str(req.body?.reason, 500);
      if (!reason) return bad(res, 'Say why this compliance is being removed.');
      await refreshRegister(db, { force: true });
      if (!isItem(id)) return bad(res, 'No such compliance in the register.', 404);
      await db.collection('register_changes').updateOne({ _id: id }, { $set: { retired: { by: req.user.name, at: now(), reason } }, $push: { history: { at: now(), by: req.user.name, action: 'removed', reason } } }, { upsert: true });
      await refreshRegister(db, { force: true });
      touchAllSoon();
      res.json({ ok: true });
    } catch (e) { fail(res, e); }
  });

  app.post('/api/register/items/:id/restore', adminOnly, async (req, res) => {
    try {
      const id = String(req.params.id);
      const r = await db.collection('register_changes').updateOne({ _id: id, retired: { $exists: true } }, { $unset: { retired: '' }, $push: { history: { at: now(), by: req.user.name, action: 'restored', reason: str(req.body?.reason, 500) } } });
      if (!r.matchedCount) return bad(res, 'That compliance is not removed.', 404);
      await refreshRegister(db, { force: true });
      await regenerateAll(req.user.name);
      res.json({ ok: true });
    } catch (e) { fail(res, e); }
  });

  /* ---------- people on a compliance or a stage ---------- */
  const pubAssign = (a) => ({ id: String(a._id), target: a.target, compliance_id: a.compliance_id || null, stage_id: a.stage_id || null, scope_id: a.scope_id || null,
    person: a.person, person_key: a.person_key, access: a.access, note: a.note || '', added_by: a.added_by, at: a.at });

  app.get('/api/assignments', withScopes, async (req, res) => {
    try {
      const rows = await db.collection('assignments').find().sort({ at: 1 }).toArray();
      res.json(rows.filter((a) => !a.scope_id || canSee(req.allowed, a.scope_id)).map(pubAssign));
    } catch (e) { fail(res, e); }
  });

  app.post('/api/assignments', adminOnly, async (req, res) => {
    try {
      const b = req.body || {};
      const target = b.target === 'stage' ? 'stage' : b.target === 'record' ? 'record' : null;
      if (!target) return bad(res, 'Choose a compliance or a stage.');
      const doc = { target, scope_id: str(b.scope_id, 100) || null, access: Object.hasOwn(ACCESS, b.access) ? b.access : 'work', note: str(b.note, 300), added_by: req.user.name, at: now() };
      await refreshRegister(db);
      if (target === 'record') { doc.compliance_id = str(b.compliance_id, 30); if (!isItem(doc.compliance_id)) return bad(res, 'Unknown compliance.'); }
      else { doc.stage_id = str(b.stage_id, 10); if (!STAGES.some((s) => s.id === doc.stage_id) && doc.stage_id !== 'UNMAPPED') return bad(res, 'Unknown stage.'); }
      if (doc.scope_id && !(await db.collection('projects').findOne({ _id: doc.scope_id })) && !(await db.collection('companies').findOne({ _id: doc.scope_id }))) return bad(res, 'Unknown company or project.');
      const p = b.person || {};
      if (p.type === 'user') {
        const email = str(p.email, 200).toLowerCase();
        const u = await db.collection('users').findOne({ _id: email });
        if (!u) return bad(res, 'No such user.');
        doc.person = { type: 'user', email, name: u.name };
      } else {
        const person = { type: 'external', name: str(p.name, 100), email: str(p.email, 200).toLowerCase(), phone: str(p.phone, 30), org: str(p.org, 150), role: str(p.role, 100) };
        if (!person.name) return bad(res, 'Enter the person’s name.');
        if (person.email && !EMAIL_RE.test(person.email)) return bad(res, 'Enter a valid email, or leave it empty.');
        if (!person.email && !person.phone) return bad(res, 'Enter an email or a phone number, so the person can be told apart from others with the same name.');
        doc.person = person;
      }
      doc.person_key = personKey(doc.person);
      const dupe = await db.collection('assignments').findOne({ person_key: doc.person_key, target, compliance_id: doc.compliance_id, stage_id: doc.stage_id, scope_id: doc.scope_id });
      if (dupe) {
        await db.collection('assignments').updateOne({ _id: dupe._id }, { $set: { access: doc.access, note: doc.note } });
        return res.json({ ok: true, id: String(dupe._id), updated: true });
      }
      const r = await db.collection('assignments').insertOne(doc);
      res.json({ ok: true, id: String(r.insertedId) });
    } catch (e) { fail(res, e); }
  });

  app.delete('/api/assignments/:id', adminOnly, async (req, res) => {
    try {
      const id = oid(req.params.id); if (!id) return bad(res, 'not found', 404);
      const a = await db.collection('assignments').findOneAndDelete({ _id: id });
      const doc = a && (a.value !== undefined ? a.value : a);
      // An outside person's link ends with their last assignment.
      if (doc && doc.person.type === 'external' && !(await db.collection('assignments').countDocuments({ person_key: doc.person_key }))) {
        await db.collection('external_links').updateMany({ person_key: doc.person_key, revoked: { $ne: true } }, { $set: { revoked: true, revoked_at: now(), revoked_by: req.user.name } });
      }
      res.json({ ok: true });
    } catch (e) { fail(res, e); }
  });

  /* ---------- access links for outside people ---------- */
  app.get('/api/external-links', adminOnly, async (req, res) => {
    try {
      const rows = await db.collection('external_links').find({}, { projection: { token_hash: 0 } }).sort({ at: -1 }).limit(300).toArray();
      res.json(rows.map((l) => ({ id: String(l._id), person_key: l.person_key, name: l.name, expires_at: l.expires_at, revoked: !!l.revoked, at: l.at, created_by: l.created_by, last_used: l.last_used || null })));
    } catch (e) { fail(res, e); }
  });

  // The link is shown once; only its hash is stored. Making a new link for a person withdraws their older ones.
  app.post('/api/external-links', adminOnly, async (req, res) => {
    try {
      const key = str(req.body?.person_key, 300), days = Math.min(MAX_LINK_DAYS, Math.max(1, parseInt(req.body?.days, 10) || LINK_DAYS));
      const a = await db.collection('assignments').findOne({ person_key: key });
      if (!a || a.person.type !== 'external') return bad(res, 'Assign this outside person to a compliance or stage first.');
      await db.collection('external_links').updateMany({ person_key: key, revoked: { $ne: true } }, { $set: { revoked: true, revoked_at: now(), revoked_by: req.user.name } });
      const token = crypto.randomBytes(24).toString('base64url');
      const expires = new Date(Date.now() + days * 86400000).toISOString();
      await db.collection('external_links').insertOne({ person_key: key, name: a.person.name, token_hash: sha(token), expires_at: expires, created_by: req.user.name, at: now(), revoked: false });
      res.json({ ok: true, path: '/external.html#' + token, expires_at: expires });
    } catch (e) { fail(res, e); }
  });

  app.delete('/api/external-links/:id', adminOnly, async (req, res) => {
    try {
      const id = oid(req.params.id); if (!id) return bad(res, 'not found', 404);
      await db.collection('external_links').updateOne({ _id: id }, { $set: { revoked: true, revoked_at: now(), revoked_by: req.user.name } });
      res.json({ ok: true });
    } catch (e) { fail(res, e); }
  });

  /* ---------- compliance reporting ---------- */
  app.get('/api/compliance-reports', withScopes, async (req, res) => {
    try {
      const q = {};
      if (PERIOD_RE.test(req.query.period || '')) q.period = req.query.period;
      if (typeof req.query.key === 'string') q.key = req.query.key.slice(0, 200);
      if (!q.period && !q.key) return bad(res, 'Choose a period or a record.');
      const rows = await db.collection('compliance_reports').find(q).sort({ period: -1 }).limit(5000).toArray();
      res.json(rows.filter((r) => canSee(req.allowed, r.scope_id)).map(({ _id, ...r }) => ({ id: String(_id), ...r, history: (r.history || []).slice(-10) })));
    } catch (e) { fail(res, e); }
  });

  app.post('/api/compliance-reports', requireCap('edit_tracking'), withScopes, async (req, res) => {
    try {
      const key = str(req.body?.key, 200), pk = Core.parseKey(key);
      await refreshRegister(db);
      if (!pk || !isItem(pk.compliance_id)) return bad(res, 'Unknown compliance record.');
      if (!canWriteScope(req.allowed, scopeOfKey(key))) return bad(res, 'You do not have access to that.', 403);
      res.json(await saveReport(db, key, pk.compliance_id, req.body, { name: req.user.name, email: req.user._id }));
    } catch (e) { fail(res, e); }
  });

  app.post('/api/compliance-reports/review', requireCap('verify_docs'), withScopes, async (req, res) => {
    try {
      const id = str(req.body?.id, 300), status = req.body?.status, note = str(req.body?.note, 500);
      if (!['accepted', 'returned'].includes(status)) return bad(res, 'Choose accept or return.');
      if (status === 'returned' && !note) return bad(res, 'Say what needs to change.');
      const r = await db.collection('compliance_reports').findOne({ _id: id });
      if (!r || !canWriteScope(req.allowed, r.scope_id)) return bad(res, 'not found', 404);
      if (r.by_email && r.by_email === req.user._id && req.user.role !== 'admin') return bad(res, 'A different person must review a report you made.', 403);
      await db.collection('compliance_reports').updateOne({ _id: id }, { $set: { review: { status, note, by: req.user.name, at: now() } }, $push: { history: { $each: [{ at: now(), by: req.user.name, review: status, remark: note }], $slice: -30 } } });
      res.json({ ok: true });
    } catch (e) { fail(res, e); }
  });

  /* ---------- Word reports and the uploaded report format ---------- */
  const tplSetting = () => db.collection('settings').findOne({ _id: 'report_template' });
  app.get('/api/reports/template', reportRoles, async (req, res) => {
    try { const s = await tplSetting(); res.json({ template: s && s.file_id ? { file_name: s.file_name, uploaded_by: s.uploaded_by, at: s.at } : null, fields: TEMPLATE_FIELDS }); } catch (e) { fail(res, e); }
  });

  app.post('/files/report-template', requireCap('manage_settings'), rawBody({ limit: MAX_DOCX_BYTES, tooLarge: 'File is larger than 15 MB.' }), async (req, res) => {
    try {
      const name = path.basename(str(req.query.file_name, 200).replace(/\\/g, '/'));
      if (path.extname(name).toLowerCase() !== '.docx') return bad(res, 'Upload a Word (.docx) file.');
      await openDocx(req.body);   // refuses anything that is not a readable .docx
      const up = bucket.openUploadStream(name, { metadata: { kind: 'report_template' } });
      await new Promise((ok, no) => { up.on('finish', ok).on('error', no); up.end(req.body); });
      const old = await tplSetting();
      await db.collection('settings').replaceOne({ _id: 'report_template' }, { file_id: String(up.id), file_name: name, uploaded_by: req.user.name, at: now() }, { upsert: true });
      if (old && old.file_id) bucket.delete(new ObjectId(old.file_id)).catch(() => {});
      res.json({ ok: true });
    } catch (e) { fail(res, e); }
  });

  app.get('/files/report-template', reportRoles, async (req, res) => {
    try {
      const s = await tplSetting();
      if (!s || !s.file_id) return bad(res, 'not found', 404);
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
      res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(s.file_name)}`);
      bucket.openDownloadStream(new ObjectId(s.file_id)).on('error', () => res.destroy()).pipe(res);
    } catch (e) { fail(res, e); }
  });

  app.delete('/files/report-template', requireCap('manage_settings'), async (req, res) => {
    try {
      const s = await tplSetting();
      await db.collection('settings').deleteOne({ _id: 'report_template' });
      if (s && s.file_id) bucket.delete(new ObjectId(s.file_id)).catch(() => {});
      res.json({ ok: true });
    } catch (e) { fail(res, e); }
  });

  const readFile = (id) => new Promise((ok, no) => { const parts = []; bucket.openDownloadStream(new ObjectId(id)).on('data', (c) => parts.push(c)).on('error', no).on('end', () => ok(Buffer.concat(parts))); });

  app.post('/api/reports/docx', reportRoles, async (req, res) => {
    try {
      const b = req.body || {};
      const cleanTable = (t) => (t && Array.isArray(t.head) ? { head: t.head.slice(0, 30).map((h) => str(String(h), 100)), rows: (Array.isArray(t.rows) ? t.rows : []).slice(0, 5000).map((r) => (Array.isArray(r) ? r.slice(0, 30).map((c) => String(c ?? '').slice(0, 2000)) : [])) } : null);
      const report = {
        title: str(b.title, 150) || 'Compliance report', subtitle: str(b.subtitle, 300), view: str(b.view, 200), period: str(b.period, 50), generated_on: str(b.generated_on, 60),
        generated_by: req.user.name, record_count: Number.isFinite(b.record_count) ? b.record_count : '', wide: !!b.wide, logo_ratio: Number(b.logo_ratio) > 0 && Number(b.logo_ratio) < 3 ? Number(b.logo_ratio) : 0.4,
        sections: (Array.isArray(b.sections) ? b.sections : []).slice(0, 40).map((s) => ({ heading: str(s.heading, 200), paragraphs: (Array.isArray(s.paragraphs) ? s.paragraphs : []).slice(0, 60).map((p) => str(String(p), 3000)), table: cleanTable(s.table) })),
      };
      const s = await tplSetting();
      let out;
      if (s && s.file_id && !b.use_default) out = await templateReportDocx(await readFile(s.file_id), report);
      else {
        const m = /^data:image\/png;base64,([A-Za-z0-9+/=]+)$/.exec(String(b.logo_png || ''));
        out = await defaultReportDocx(report, m ? Buffer.from(m[1], 'base64') : null);
      }
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
      res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent((report.title.replace(/[^\w -]+/g, '').trim() || 'report') + '.docx')}`);
      res.end(out);
    } catch (e) { fail(res, e); }
  });
}
