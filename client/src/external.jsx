// The page an outside person (consultant, contractor, liaison agent) opens from their access link. It shows only the
// compliances assigned to them: they report each month's outcome and upload documents. No sign-in; the link is the key.
import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import './styles.css';

const token = decodeURIComponent(location.hash.replace(/^#/, ''));
const OUTCOME_CLS = { complied: 'ok', not_complied: 'bad', not_applicable: 'neutral', not_due: 'hold' };
const REVIEW_TXT = { pending: 'Awaiting review', accepted: 'Accepted', returned: 'Returned' };
const months = () => { const out = [], d = new Date(); d.setDate(1); for (let i = 0; i < 6; i++) { out.push(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`); d.setMonth(d.getMonth() - 1); } return out; };
const monthName = (p) => new Date(p + '-01T00:00:00').toLocaleDateString('en-IN', { month: 'long', year: 'numeric' });
const fmt = (iso) => (iso ? new Date(iso.slice(0, 10) + 'T00:00:00').toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : '—');

async function call(method, url, body, extra = {}) {
  const r = await fetch(url, { method, headers: { 'X-Access-Token': token, ...(body instanceof Blob ? { 'Content-Type': 'application/octet-stream', 'X-Requested-With': 'fetch' } : { 'Content-Type': 'application/json' }), ...extra }, body: body instanceof Blob ? body : body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || 'Something went wrong (HTTP ' + r.status + ').');
  return j;
}

function Record({ r, period, outcomes, onSaved }) {
  const [outcome, setOutcome] = useState(r.report ? r.report.outcome : '');
  const [remark, setRemark] = useState(r.report ? r.report.remark || '' : '');
  const [msg, setMsg] = useState(null);
  const [doc, setDoc] = useState(r.documents[0] || 'Other document');
  const [file, setFile] = useState(null);
  const [busy, setBusy] = useState(false);
  const work = r.access === 'work';
  const save = async () => {
    setBusy(true); setMsg(null);
    try { await call('POST', '/ext/api/report', { key: r.key, period, outcome, remark }); setMsg({ cls: 'ok', text: 'Saved for ' + monthName(period) + '.' }); onSaved(); } catch (e) { setMsg({ cls: 'bad', text: e.message }); }
    setBusy(false);
  };
  const upload = async () => {
    if (!file) return;
    setBusy(true); setMsg(null);
    try {
      const q = new URLSearchParams({ key: r.key, doc_name: doc, file_name: file.name });
      const out = await call('POST', '/files/ext/upload?' + q, file);
      setMsg({ cls: 'ok', text: `Uploaded “${doc}” (version ${out.version}). The company will verify it.` }); setFile(null);
    } catch (e) { setMsg({ cls: 'bad', text: e.message }); }
    setBusy(false);
  };
  return (
    <div className="card" style={{ marginBottom: 12 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
        <div><span className="mono" style={{ fontWeight: 600 }}>{r.compliance_id}</span> <span className="muted" style={{ fontSize: 12 }}>{r.where}</span></div>
        <div className="muted" style={{ fontSize: 12 }}>Due {fmt(r.due)} · {r.status}</div>
      </div>
      <div style={{ fontWeight: 600, margin: '4px 0 6px' }}>{r.description}</div>
      {r.action && <details className="fold more"><summary><span>What needs to be done</span></summary><div className="fold-body prose" style={{ whiteSpace: 'pre-line', fontSize: 13 }}>{r.action}</div></details>}
      {r.report && r.report.review && r.report.review.status === 'returned' && <div className="banner bad" style={{ margin: '8px 0' }}>Returned: {r.report.review.note}</div>}
      {r.report && <div className="fact-sub" style={{ margin: '6px 0' }}>{monthName(period)}: {outcomes[r.report.outcome]} · {REVIEW_TXT[(r.report.review && r.report.review.status) || 'pending']}</div>}
      {work ? <>
        <div className="seg" style={{ margin: '8px 0' }}>{Object.entries(outcomes).map(([k, v]) => <button key={k} type="button" className={'seg-btn ' + (outcome === k ? 'on ' + OUTCOME_CLS[k] : '')} onClick={() => setOutcome(k)}>{v}</button>)}</div>
        <input className="remark-input" style={{ width: '100%' }} value={remark} maxLength={1000} onChange={(e) => setRemark(e.target.value)} placeholder={outcome === 'not_complied' || outcome === 'not_applicable' ? 'Required: say why' : 'Remark (optional)'} />
        <div style={{ display: 'flex', gap: 8, marginTop: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          <button className="btn primary" type="button" disabled={!outcome || busy} onClick={save}>Save report</button>
          <span className="muted" style={{ fontSize: 12 }}>Upload a document:</span>
          <select value={doc} onChange={(e) => setDoc(e.target.value)}>{[...r.documents, 'Other document'].map((d) => <option key={d}>{d}</option>)}</select>
          <input type="file" accept=".pdf,.doc,.docx" onChange={(e) => setFile(e.target.files[0] || null)} />
          <button className="btn" type="button" disabled={!file || busy} onClick={upload}>Upload</button>
        </div>
      </> : <div className="muted" style={{ fontSize: 12.5, marginTop: 6 }}>You can view this compliance but not report on it.</div>}
      {msg && <div className={'banner ' + msg.cls} style={{ marginTop: 8 }}>{msg.text}</div>}
    </div>
  );
}

function ExternalApp() {
  const [period, setPeriod] = useState(months()[0]);
  const [data, setData] = useState(null);
  const [err, setErr] = useState(token ? '' : 'This page needs the full access link you were sent.');
  const load = () => call('GET', '/ext/api/me?period=' + period).then(setData).catch((e) => setErr(e.message));
  useEffect(() => { if (token) load(); }, [period]);
  return (
    <div style={{ maxWidth: 920, margin: '0 auto', padding: '22px 16px 60px' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 14, borderBottom: '3px solid var(--navy)', paddingBottom: 12, marginBottom: 16 }}>
        <img src="/images/nyati%20logo.avif" alt="Nyati" style={{ height: 42 }} />
        <div><div style={{ fontSize: 19, fontWeight: 700, color: 'var(--navy)' }}>Compliance reporting</div><div className="muted" style={{ fontSize: 12.5 }}>{data ? `For ${data.name} · this link works until ${fmt(data.expires_at)}` : 'Nyati Group'}</div></div>
      </div>
      {err ? <div className="banner bad">{err}</div> : !data ? <div className="empty-state">Loading…</div> : <>
        <p className="prose" style={{ fontSize: 13 }}>Below are the compliances the company has asked you to work on. For each, choose the outcome for the month and, if needed, upload the supporting document. <b>Not complied</b> and <b>Not applicable</b> need a remark. The company reviews every report and document.</p>
        <div className="filters" style={{ marginBottom: 12 }}><label>Month<select value={period} onChange={(e) => { setData(null); setPeriod(e.target.value); }}>{months().map((p) => <option key={p} value={p}>{monthName(p)}</option>)}</select></label>
          <span className="muted" style={{ fontSize: 12, alignSelf: 'center' }}>{data.records.length} compliance{data.records.length === 1 ? '' : 's'}</span></div>
        {data.records.length ? data.records.map((r) => <Record key={r.key + period} r={r} period={period} outcomes={data.outcomes} onSaved={load} />)
          : <div className="empty-state">Nothing is assigned to you at the moment.</div>}
        <div className="fact-sub" style={{ marginTop: 20 }}>Keep this link private: anyone with it can report on these compliances. If you think it has been shared, ask the company to withdraw it.</div>
      </>}
    </div>
  );
}

createRoot(document.getElementById('root')).render(<StrictMode><ExternalApp /></StrictMode>);
