// Reports (Admins and Approvers): build a report from the fields you choose, download it as PDF, Word or Excel in the
// Nyati format or in a format an Admin uploaded, and the AI project health and compliance risk analysis.
import { useEffect, useMemo, useRef, useState } from 'react';
import { useStore } from '../state/store.jsx';
import { useSticky } from '../state/sticky.js';
import { useUi, ModalHead, Chip, Empty, Spinner } from '../ui/ui.jsx';
import { api, fileApi, uploadFile, downloadUrl } from '../lib/api.js';
import { Core } from '../lib/core.js';
import { fmtDate } from '../lib/format.js';
import { STATUS_LIST } from '../lib/constants.js';
import { buildInstances, ctxName, effectiveStageId } from '../lib/records.js';
import { assignmentsFor, personLabel, OUTCOMES, REVIEW_TXT, periodOptions, periodLabel } from '../lib/people.js';
import { reportHtml, printReport, reportXlsx, reportDocx, saveBlob, fileBase } from '../lib/reportfile.js';
import RecordDrawer from '../components/RecordDrawer.jsx';
import { NoContext } from './Stages.jsx';
import { useIntel, useFolds, IntelHead, IntelLoading, AiCard, Risks, ReportModal } from './Dashboard.jsx';

export const REPORT_ROLES = ['admin', 'approver'];

// Every field a report can show: [key, label, group, value(inst, ctx)].
const FIELDS = [
  ['compliance_id', 'Compliance ID', 'Compliance', (i) => i.item.compliance_id],
  ['brief_description', 'What to do', 'Compliance', (i) => i.item.brief_description],
  ['action_required', 'Action required (detail)', 'Compliance', (i) => i.item.action_required],
  ['department', 'Department', 'Compliance', (i) => i.item.department],
  ['compliance_level', 'Level', 'Compliance', (i) => i.item.compliance_level],
  ['stage', 'Stage', 'Compliance', (i, c) => c.stageName(i)],
  ['regulation', 'Law / regulation', 'Compliance', (i) => [i.item.regulation, i.item.reference_section].filter(Boolean).join(' — ')],
  ['authority_norm', 'Authority', 'Compliance', (i) => i.item.authority_norm],
  ['frequency_norm', 'Frequency', 'Compliance', (i) => i.item.frequency_norm],
  ['due_date_raw', 'Due date (register)', 'Compliance', (i) => i.item.due_date_raw],
  ['penalty', 'Penalty if missed', 'Compliance', (i) => i.item.penalty],
  ['forms_documents', 'Documents required', 'Compliance', (i) => Core.requiredDocs(i.item).join('; ')],
  ['scope', 'Applies to (company / project)', 'Tracking', (i) => i.scopeLabel],
  ['applicability', 'Applicability', 'Tracking', (i) => i.appStatus],
  ['status', 'Status', 'Tracking', (i) => i.status],
  ['next_due', 'Next due date', 'Tracking', (i) => (i.tr.next_due_date ? fmtDate(i.tr.next_due_date) : '')],
  ['remarks', 'Remarks', 'Tracking', (i) => i.tr.remarks],
  ['last_updated', 'Last updated by', 'Tracking', (i) => [i.tr.last_updated_by, i.tr.updated_at && fmtDate(i.tr.updated_at.slice(0, 10))].filter(Boolean).join(', ')],
  ['documents', 'Documents verified / required', 'Tracking', (i, c) => c.docText(i)],
  ['owner', 'Owner (register)', 'People', (i) => i.item.owner],
  ['approver', 'Approver (register)', 'People', (i) => i.item.approver],
  ['assigned', 'People assigned', 'People', (i, c) => c.people(i)],
  ['outcome', 'Reported outcome', 'Compliance reporting', (i, c) => (c.report(i) ? OUTCOMES[c.report(i).outcome] : 'Not reported')],
  ['outcome_remark', 'Reporting remark', 'Compliance reporting', (i, c) => (c.report(i) || {}).remark || ''],
  ['reported_by', 'Reported by', 'Compliance reporting', (i, c) => (c.report(i) || {}).by || ''],
  ['review', 'Review of the report', 'Compliance reporting', (i, c) => { const r = c.report(i); return r ? REVIEW_TXT[r.review?.status || 'pending'] + (r.review?.by ? ' — ' + r.review.by : '') : ''; }],
];
const FIELD_BY = Object.fromEntries(FIELDS.map((f) => [f[0], f]));
const GROUPS = [...new Set(FIELDS.map((f) => f[2]))];
const DEFAULT_FIELDS = ['compliance_id', 'brief_description', 'scope', 'stage', 'status', 'next_due', 'owner', 'outcome'];
const NO_FILTERS = { stage: '', status: '', dept: '', outcome: '', na: false, overdue: false };

/** Kept in the browser between visits, per person. */
function useSaved(key, initial) {
  const [v, setV] = useState(() => { try { const s = JSON.parse(localStorage.getItem(key)); return s ?? initial; } catch { return initial; } });
  return [v, (n) => { setV(n); try { localStorage.setItem(key, JSON.stringify(n)); } catch { /* storage full or blocked */ } }];
}

export default function Reports() {
  const S = useStore();
  if (!REPORT_ROLES.includes(S.me.role)) return <Empty>Reports are for Admins and Approvers.</Empty>;
  return (
    <>
      <div className="section-title">Reports</div>
      <div className="muted" style={{ fontSize: 12.5, margin: '-4px 0 14px' }}>Choose the fields and records you need, then download the report as PDF, Word or Excel. Further down: the AI project health and compliance risk analysis.</div>
      <Builder />
      <ReportFormat />
      <AiSection />
    </>
  );
}

function Builder() {
  const S = useStore();
  const ui = useUi();
  const [fields, setFields] = useSaved('reports.fields.' + S.me.email, DEFAULT_FIELDS);
  const [title, setTitle] = useSticky('reports.title', 'Compliance Status Report');
  const [scope, setScope] = useSticky('reports.scope', 'view');
  const [f, setF] = useSticky('reports.filters', NO_FILTERS);
  const [period, setPeriod] = useSticky('reports.period', periodOptions()[0]);
  const [withSummary, setWithSummary] = useSticky('reports.summary', true);
  const [reports, setReports] = useState({ period: null, rows: [] });
  const [busy, setBusy] = useState('');
  const needsReports = fields.some((k) => FIELD_BY[k] && FIELD_BY[k][2] === 'Compliance reporting') || f.outcome;

  useEffect(() => {
    if (!needsReports || reports.period === period) return;
    api('GET', '/api/compliance-reports?period=' + period).then((rows) => setReports({ period, rows })).catch((e) => ui.toast(e.message));
  }, [needsReports, period]);

  // The records: the view picked at the top, or the company and every project.
  const source = useMemo(() => {
    if (scope === 'view') return S.inst;
    const ctxs = [...Object.keys(S.companies).map((companyId) => ({ companyId })), ...Object.keys(S.projects).map((projectId) => ({ projectId }))];
    return ctxs.flatMap((c) => buildInstances(S.D, c).inst);
  }, [scope, S.inst, S.D]);

  const repByKey = useMemo(() => Object.fromEntries(reports.rows.map((r) => [r.key, r])), [reports]);
  const c = {
    stageName: (i) => { const s = S.stages.find((x) => x.id === effectiveStageId(S, i.item)); return s ? s.name : 'Not in a stage'; },
    docText: (i) => { const req = Core.requiredDocs(i.item); if (!req.length) return 'None listed'; const cur = Core.currentDocs(S.docsByKey[i.key] || []); const ok = req.filter((n) => { const d = cur.get(n.toLowerCase()); return d && d.status === 'Verified'; }).length; return `${ok} / ${req.length}`; },
    people: (i) => assignmentsFor(S, i).map((a) => personLabel(a.person) + (a.person.type === 'external' ? ' (outside)' : '')).join('; '),
    report: (i) => repByKey[i.key] || null,
  };
  const today = new Date().toISOString().slice(0, 10);
  const rows = source.filter((i) => {
    if (!f.na && i.state === 'na') return false;
    if (f.stage && effectiveStageId(S, i.item) !== f.stage) return false;
    if (f.status && i.status !== f.status) return false;
    if (f.dept && i.item.department !== f.dept) return false;
    if (f.overdue && !(i.status === 'Overdue' || (i.tr.next_due_date && i.tr.next_due_date < today && i.status !== 'Compliant / Completed'))) return false;
    if (f.outcome) { const r = c.report(i); if (f.outcome === 'none' ? r : !r || r.outcome !== f.outcome) return false; }
    return true;
  });
  const cols = fields.filter((k) => FIELD_BY[k]);
  const viewName = scope === 'view' ? ctxName(S, S.ctx) : 'All companies and projects';

  const build = () => {
    const sections = [];
    if (withSummary) {
      const count = (fn) => { const m = {}; for (const i of rows) { const k = fn(i); m[k] = (m[k] || 0) + 1; } return Object.entries(m).sort((a, b) => b[1] - a[1]); };
      sections.push({ heading: 'Summary', inline: true, paragraphs: [`${rows.length} records in ${viewName}.`], table: { head: ['Status', 'Records'], rows: count((i) => i.status) } });
      if (needsReports) sections.push({ heading: `Compliance reporting — ${periodLabel(period)}`, inline: true, table: { head: ['Reported outcome', 'Records'], rows: count((i) => (c.report(i) ? OUTCOMES[c.report(i).outcome] : 'Not reported')) } });
    }
    sections.push({ heading: 'Records', table: { head: cols.map((k) => FIELD_BY[k][1]), rows: rows.map((i) => cols.map((k) => String(FIELD_BY[k][3](i, c) ?? ''))) } });
    return { title: title.trim() || 'Compliance report', subtitle: 'Nyati Group · Compliance Tracker', view: viewName, period: needsReports ? periodLabel(period) : '', generated_on: new Date().toLocaleString('en-IN'),
      generated_by: S.me.name, record_count: rows.length, wide: cols.length > 6, sections };
  };
  const run = async (what) => {
    if (!cols.length) { ui.toast('Choose at least one field.'); return; }
    if (!rows.length) { ui.toast('No records match. Change the filters.'); return; }
    const r = build();
    setBusy(what);
    try {
      if (what === 'pdf') printReport(r);
      else if (what === 'xlsx') saveBlob(fileBase(r) + '.xlsx', await reportXlsx(r));
      else if (what === 'docx') await reportDocx(r);
      else if (what === 'preview') ui.openModal(<PreviewModal r={r} run={run} />);
    } catch (e) { ui.toast(e.message); }
    setBusy('');
  };
  const toggle = (k, on) => setFields(on ? FIELDS.map((x) => x[0]).filter((x) => x === k || fields.includes(x)) : fields.filter((x) => x !== k));
  const set = (k) => (e) => setF({ ...f, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value });
  if (scope === 'view' && !S.ctx.projectId && !S.ctx.companyId) return <NoContext />;

  return (
    <div className="card" style={{ marginBottom: 18 }}>
      <h3 style={{ marginBottom: 10 }}>Build a report</h3>
      <div className="setup-grid">
        <div className="field"><label>Report title</label><input value={title} maxLength={150} onChange={(e) => setTitle(e.target.value)} /></div>
        <div className="field"><label>Records from</label><select value={scope} onChange={(e) => setScope(e.target.value)}>
          <option value="view">The view picked at the top: {ctxName(S, S.ctx)}</option><option value="all">All companies and projects</option></select></div>
        <div className="field"><label>Reporting month (for “Compliance reporting” fields)</label><select value={period} onChange={(e) => setPeriod(e.target.value)}>{periodOptions().map((p) => <option key={p} value={p}>{periodLabel(p)}</option>)}</select></div>
      </div>

      <div className="report-fields">
        {GROUPS.map((g) => (
          <div key={g} className="report-field-group"><div className="rfg-head">{g}</div>
            {FIELDS.filter((x) => x[2] === g).map(([k, label]) => <label key={k}><input type="checkbox" checked={fields.includes(k)} onChange={(e) => toggle(k, e.target.checked)} /> {label}</label>)}
          </div>
        ))}
      </div>
      <div style={{ display: 'flex', gap: 8, margin: '6px 0 14px', flexWrap: 'wrap' }}>
        <button className="btn sm" type="button" onClick={() => setFields(DEFAULT_FIELDS)}>Standard fields</button>
        <button className="btn sm" type="button" onClick={() => setFields(FIELDS.map((x) => x[0]))}>All fields</button>
        <button className="btn sm" type="button" onClick={() => setFields([])}>Clear</button>
        <span className="muted" style={{ fontSize: 12, alignSelf: 'center' }}>{cols.length} field{cols.length === 1 ? '' : 's'} chosen; your choice is remembered on this computer.</span>
      </div>

      <div className="filters" style={{ marginBottom: 10 }}>
        <label>Stage<select value={f.stage} onChange={set('stage')}><option value="">All</option>{S.stages.filter((s) => s.id !== 'S0').map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
        <label>Status<select value={f.status} onChange={set('status')}><option value="">All</option>{STATUS_LIST.map((s) => <option key={s}>{s}</option>)}</select></label>
        <label>Department<select value={f.dept} onChange={set('dept')}><option value="">All</option>{[...new Set(source.map((i) => i.item.department))].sort().map((d) => <option key={d}>{d}</option>)}</select></label>
        <label>Reported outcome<select value={f.outcome} onChange={set('outcome')}><option value="">Any</option><option value="none">Not reported</option>{Object.entries(OUTCOMES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
        <label className="inline-check"><input type="checkbox" checked={f.overdue} onChange={set('overdue')} /> Overdue only</label>
        <label className="inline-check"><input type="checkbox" checked={f.na} onChange={set('na')} /> Include not-applicable records</label>
        <label className="inline-check"><input type="checkbox" checked={withSummary} onChange={(e) => setWithSummary(e.target.checked)} /> Summary section</label>
        {JSON.stringify(f) !== JSON.stringify(NO_FILTERS) && <button className="btn" type="button" onClick={() => setF(NO_FILTERS)}>Clear filters</button>}
      </div>

      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
        <b style={{ fontSize: 13 }}>{rows.length} record{rows.length === 1 ? '' : 's'}</b>
        <button className="btn" type="button" onClick={() => run('preview')}>Preview</button>
        <button className="btn primary" type="button" disabled={!!busy} onClick={() => run('pdf')}>Download PDF</button>
        <button className="btn primary" type="button" disabled={!!busy} onClick={() => run('docx')}>{busy === 'docx' ? <><Spinner /> Word…</> : 'Download Word'}</button>
        <button className="btn primary" type="button" disabled={!!busy} onClick={() => run('xlsx')}>{busy === 'xlsx' ? <><Spinner /> Excel…</> : 'Download Excel'}</button>
        <span className="muted" style={{ fontSize: 12 }}>PDF opens the print window: choose “Save as PDF”.</span>
      </div>
    </div>
  );
}

function PreviewModal({ r, run }) {
  const ref = useRef(null);
  useEffect(() => { const d = ref.current && ref.current.contentDocument; if (d) { d.open(); d.write(reportHtml(r)); d.close(); } }, [r]);
  return (
    <>
      <ModalHead kicker="Report preview" title={r.title} sub={`${r.record_count} records · ${r.view}`} />
      <div className="modal-body"><iframe ref={ref} title="Report preview" className="report-frame" /></div>
      <div className="modal-foot"><button className="btn primary" type="button" onClick={() => run('pdf')}>Download PDF</button><button className="btn" type="button" onClick={() => run('docx')}>Download Word</button><button className="btn" type="button" onClick={() => run('xlsx')}>Download Excel</button></div>
    </>
  );
}

/** The Word format reports use: the Nyati default until an Admin uploads one. */
function ReportFormat() {
  const S = useStore();
  const ui = useUi();
  const [info, setInfo] = useState(null);
  const fileRef = useRef(null);
  const can = S.can('manage_settings');
  const load = () => api('GET', '/api/reports/template').then(setInfo).catch((e) => ui.toast(e.message));
  useEffect(() => { load(); }, []);
  const upload = async (file) => {
    if (!file) return;
    if (!/\.docx$/i.test(file.name)) { ui.toast('Upload a Word (.docx) file.'); return; }
    try { await uploadFile('/files/report-template', file, { file_name: file.name }); ui.toast('Report format saved. Word reports now use it.'); load(); } catch (e) { ui.toast(e.message); }
    fileRef.current.value = '';
  };
  const remove = async () => {
    if (!window.confirm('Stop using the uploaded format? Word reports go back to the Nyati default.')) return;
    try { await fileApi('DELETE', '/files/report-template'); ui.toast('Back to the Nyati default format.'); load(); } catch (e) { ui.toast(e.message); }
  };
  const tpl = info && info.template;
  return (
    <details className="fold intel-fold" style={{ marginBottom: 18 }}>
      <summary><span>Report format</span><Chip cls={tpl ? 'ok' : ''}>{info ? (tpl ? 'Uploaded format: ' + tpl.file_name : 'Nyati default format') : '…'}</Chip></summary>
      <div className="fold-body">
        <p className="prose" style={{ marginTop: 0 }}>{tpl ? <>Word reports use <b>{tpl.file_name}</b>, uploaded by {tpl.uploaded_by} on {fmtDate(tpl.at.slice(0, 10))}. PDF and Excel keep the Nyati layout.</>
          : <>Reports use the Nyati default format: the Nyati logo, navy headings and table headers, and a teal accent. {can ? 'To use your own letterhead for Word reports, upload a Word (.docx) format.' : 'An Admin can upload your own Word format.'}</>}</p>
        <div className="fact-sub" style={{ marginBottom: 6 }}>In the Word format, type these markers where each piece should go. The report itself (summary and tables) goes where you put <span className="mono">{'{{report_body}}'}</span>, or at the end if it is missing:</div>
        <table className="simple" style={{ marginBottom: 10 }}><tbody>{info && Object.entries(info.fields).map(([k, v]) => <tr key={k}><td className="mono">{`{{${k}}}`}</td><td>{v}</td></tr>)}</tbody></table>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          {can && <><input ref={fileRef} type="file" accept=".docx" style={{ display: 'none' }} onChange={(e) => upload(e.target.files[0])} /><button className="btn primary" type="button" onClick={() => fileRef.current.click()}>{tpl ? 'Replace the format' : 'Upload a Word format'}</button></>}
          {tpl && <button className="btn" type="button" onClick={() => downloadUrl('/files/report-template')}>Download the current format</button>}
          {tpl && can && <button className="btn" type="button" onClick={remove}>Use the Nyati default again</button>}
        </div>
      </div>
    </details>
  );
}

/** AI project health and compliance risk analysis for the company or project picked here. */
function AiSection() {
  const S = useStore();
  const ui = useUi();
  const { I, key, load, ready } = useIntel();
  const fold = useFolds('reports');
  useEffect(() => { if (S.dashPortfolio) S.setDashPortfolio(false); }, [S.dashPortfolio]);
  const open = (k) => ui.openModal(<RecordDrawer refKey={k} />);
  const head = <IntelHead title="AI project health and compliance risk analysis" sub="For the company or project picked here. Generate the AI Project Health Report for a full written report." portfolio={false} />;
  if (!S.ctx.projectId && !S.ctx.companyId) return <>{head}<NoContext /></>;
  if (I.error && I.key === key) return <>{head}<div className="banner bad">{I.error} <button className="btn sm" type="button" onClick={() => load(key, false)}>Try again</button></div></>;
  if (!ready) return <>{head}<IntelLoading txt="Calculating compliance health and risks…" /></>;
  const h = I.data.health;
  const riskKey = (cid) => { const r = h.included.find((x) => x.cid === cid); return r ? r.key : cid; };
  return (
    <>
      {head}
      <AiCard I={I} reload={() => load(key, true)} open={open} riskKey={riskKey} />
      <div className="intel-actions"><button className="btn primary" type="button" onClick={() => ui.openModal(<ReportModal I={I} />)}>Generate AI Project Health Report</button></div>
      <Risks h={h} recs={I.recs} open={open} fold={fold} />
    </>
  );
}
