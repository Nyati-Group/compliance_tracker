// Compliance reporting: for a month, the person responsible reports each record as Complied, Not complied, Not applicable or
// Not due (with a remark where needed). An Approver or Admin then accepts the report or returns it with a note.
import { useEffect, useMemo, useState } from 'react';
import { useStore } from '../state/store.jsx';
import { useSticky } from '../state/sticky.js';
import { useUi, Chip, Empty, Spinner } from '../ui/ui.jsx';
import { api } from '../lib/api.js';
import { fmtDate } from '../lib/format.js';
import { ctxName, effectiveStageId } from '../lib/records.js';
import { assignmentsFor, isMine, personLabel, OUTCOMES, OUTCOME_CLS, REVIEW_TXT, REVIEW_CLS, periodOptions, periodLabel } from '../lib/people.js';
import RecordDrawer from '../components/RecordDrawer.jsx';
import { NoContext } from './Stages.jsx';

const NEEDS_REMARK = ['not_complied', 'not_applicable'];

export default function Reporting() {
  const S = useStore();
  const ui = useUi();
  const [period, setPeriod] = useSticky('reporting.period', periodOptions()[0]);
  const [show, setShow] = useSticky('reporting.show', null);
  const [f, setF] = useSticky('reporting.filters', { outcome: '', review: '', stage: '', q: '' });
  const [rows, setRows] = useState(null);
  const [drafts, setDrafts] = useState({});
  const [saving, setSaving] = useState(false);
  const canReport = S.can('edit_tracking'), canReview = S.can('verify_docs');

  const load = () => api('GET', '/api/compliance-reports?period=' + period).then(setRows).catch((e) => { ui.toast(e.message); setRows([]); });
  useEffect(() => { setRows(null); setDrafts({}); load(); }, [period]);
  const rep = useMemo(() => Object.fromEntries((rows || []).map((r) => [r.key, r])), [rows]);

  const records = S.inst.filter((i) => i.state !== 'na');
  const mineCount = records.filter((i) => isMine(S, i)).length;
  const mode = show || (mineCount ? 'mine' : 'all');
  const q = f.q.trim().toLowerCase();
  const list = records.filter((i) => {
    if (mode === 'mine' && !isMine(S, i)) return false;
    if (f.stage && effectiveStageId(S, i.item) !== f.stage) return false;
    const r = rep[i.key];
    if (f.outcome && (f.outcome === 'none' ? r : !r || r.outcome !== f.outcome)) return false;
    if (f.review && (!r || (r.review?.status || 'pending') !== f.review)) return false;
    if (q && ![i.item.compliance_id, i.item.brief_description, i.item.department, i.scopeLabel].join(' ').toLowerCase().includes(q)) return false;
    return true;
  });
  if (!S.ctx.projectId && !S.ctx.companyId) return <NoContext />;

  const counts = { none: 0, ...Object.fromEntries(Object.keys(OUTCOMES).map((k) => [k, 0])) };
  for (const i of list) counts[rep[i.key] ? rep[i.key].outcome : 'none']++;
  const draftOf = (i) => drafts[i.key] || { outcome: rep[i.key]?.outcome || '', remark: rep[i.key]?.remark || '' };
  const setDraft = (i, patch) => setDrafts((d) => ({ ...d, [i.key]: { ...draftOf(i), ...patch } }));
  const changed = Object.entries(drafts).filter(([k, d]) => d.outcome && (d.outcome !== rep[k]?.outcome || d.remark !== (rep[k]?.remark || '')));

  const saveAll = async () => {
    const missing = changed.filter(([, d]) => NEEDS_REMARK.includes(d.outcome) && !d.remark.trim());
    if (missing.length) { ui.toast(`Add a remark for ${missing.length} record${missing.length === 1 ? '' : 's'} marked Not complied or Not applicable.`, 5000); return; }
    setSaving(true);
    let ok = 0;
    for (const [key, d] of changed) {
      try { await api('POST', '/api/compliance-reports', { key, period, outcome: d.outcome, remark: d.remark.trim() }); ok++; } catch (e) { ui.toast(`${key.split('__')[0]}: ${e.message}`, 5000); }
    }
    setSaving(false);
    if (ok) ui.toast(`${ok} report${ok === 1 ? '' : 's'} saved for ${periodLabel(period)}.`);
    setDrafts({}); load();
  };
  const review = async (r, status) => {
    let note = '';
    if (status === 'returned') { note = window.prompt('What needs to change? (the person sees this note)') || ''; if (!note.trim()) return; }
    try { await api('POST', '/api/compliance-reports/review', { id: r.id, status, note }); ui.toast(status === 'accepted' ? 'Accepted.' : 'Returned with your note.'); load(); } catch (e) { ui.toast(e.message); }
  };
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });

  return (
    <>
      <div className="section-title">Compliance reporting</div>
      <div className="muted" style={{ fontSize: 12.5, margin: '-4px 0 12px' }}>For each month, report every compliance you are responsible for as <b>Complied</b>, <b>Not complied</b>, <b>Not applicable</b> or <b>Not due</b>. Not complied and Not applicable need a remark. An Approver then accepts the report or returns it. Showing: <b>{ctxName(S, S.ctx)}</b> — change it with the selector at the top.</div>
      <div className="filters">
        <label>Month<select value={period} onChange={(e) => setPeriod(e.target.value)}>{periodOptions().map((p) => <option key={p} value={p}>{periodLabel(p)}</option>)}</select></label>
        <label>Show<select value={mode} onChange={(e) => setShow(e.target.value)}><option value="mine">Assigned to me ({mineCount})</option><option value="all">Everything in this view ({records.length})</option></select></label>
        <label>Stage<select value={f.stage} onChange={set('stage')}><option value="">All</option>{S.stages.filter((s) => s.id !== 'S0').map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
        <label>Outcome<select value={f.outcome} onChange={set('outcome')}><option value="">Any</option><option value="none">Not reported yet</option>{Object.entries(OUTCOMES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
        <label>Review<select value={f.review} onChange={set('review')}><option value="">Any</option>{Object.entries(REVIEW_TXT).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
        <label>Search<input value={f.q} onChange={set('q')} placeholder="ID or description" /></label>
      </div>
      <div className="stage-chips" style={{ margin: '6px 0 12px' }}>
        <Chip cls={counts.none ? 'warn' : 'ok'}>{counts.none} not reported</Chip>{Object.entries(OUTCOMES).map(([k, v]) => <span key={k}> <Chip cls={counts[k] ? OUTCOME_CLS[k] : ''}>{counts[k]} {v.toLowerCase()}</Chip></span>)}
      </div>
      {mode === 'mine' && !mineCount && <div className="banner muted" style={{ marginBottom: 10 }}>Nothing in this view is assigned to you yet. An Admin assigns people to a compliance (in the record) or to a whole stage (in the Stages tab). Choose “Everything in this view” to report on any record.</div>}
      {rows === null ? <Empty><Spinner /> Loading the reports for {periodLabel(period)}…</Empty> : !list.length ? <Empty>No records match.</Empty> : (
        <div className="card" style={{ padding: 0, overflowX: 'auto' }}>
          <table className="simple report-table"><tbody>
            <tr><th>Record</th><th>Due · status</th><th>Outcome for {periodLabel(period)}</th><th>Remark</th><th>Review</th></tr>
            {list.map((i) => {
              const r = rep[i.key], d = draftOf(i), dirty = drafts[i.key] && changed.some(([k]) => k === i.key);
              const people = assignmentsFor(S, i);
              return (
                <tr key={i.key} className={dirty ? 'row-dirty' : ''}>
                  <td style={{ minWidth: 260 }}><a className="mono" href="#" onClick={(e) => { e.preventDefault(); ui.openModal(<RecordDrawer refKey={i.key} />); }}>{i.item.compliance_id}</a> <span className="muted" style={{ fontSize: 11.5 }}>{i.scopeShort || i.scopeLabel}</span>
                    <div style={{ fontSize: 12.5 }}>{i.item.brief_description}</div>
                    {people.length > 0 && <div className="fact-sub">{people.map((a) => personLabel(a.person)).join(', ')}</div>}</td>
                  <td style={{ whiteSpace: 'nowrap', fontSize: 12 }}>{i.tr.next_due_date ? fmtDate(i.tr.next_due_date) : '—'}<div className="muted">{i.status}</div></td>
                  <td><div className="seg">{Object.entries(OUTCOMES).map(([k, v]) => (
                    <button key={k} type="button" disabled={!canReport} className={'seg-btn ' + (d.outcome === k ? 'on ' + OUTCOME_CLS[k] : '')} onClick={() => setDraft(i, { outcome: k })}>{v}</button>))}</div>
                    {r && <div className="fact-sub">{r.by}, {fmtDate(r.at.slice(0, 10))}</div>}</td>
                  <td><input className="remark-input" value={d.remark} disabled={!canReport} placeholder={NEEDS_REMARK.includes(d.outcome) ? 'Required: say why' : 'Optional'} onChange={(e) => setDraft(i, { remark: e.target.value })} maxLength={1000} /></td>
                  <td style={{ whiteSpace: 'nowrap' }}>{r ? <>
                    <Chip cls={REVIEW_CLS[r.review?.status || 'pending']} title={r.review?.note || ''}>{REVIEW_TXT[r.review?.status || 'pending']}</Chip>
                    {r.review?.status === 'returned' && r.review.note && <div className="fact-sub" style={{ whiteSpace: 'normal', maxWidth: 220 }}>{r.review.note}</div>}
                    {canReview && (r.review?.status || 'pending') === 'pending' && !dirty && <div style={{ marginTop: 4, display: 'flex', gap: 4 }}>
                      <button className="btn sm" type="button" onClick={() => review(r, 'accepted')}>Accept</button><button className="btn sm" type="button" onClick={() => review(r, 'returned')}>Return</button></div>}
                  </> : <span className="muted" style={{ fontSize: 12 }}>—</span>}</td>
                </tr>
              );
            })}
          </tbody></table>
        </div>
      )}
      {canReport && <div className="sticky-save">
        <span>{changed.length ? `${changed.length} unsaved change${changed.length === 1 ? '' : 's'}` : 'No unsaved changes'}</span>
        <button className="btn" type="button" disabled={!changed.length || saving} onClick={() => setDrafts({})}>Discard</button>
        <button className="btn primary" type="button" disabled={!changed.length || saving} onClick={saveAll}>{saving ? <><Spinner /> Saving…</> : 'Save reports'}</button>
      </div>}
    </>
  );
}
