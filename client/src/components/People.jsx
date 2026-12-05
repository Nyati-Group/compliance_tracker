// People on a compliance or a stage: app users, and outside people (consultants, contractors, liaison agents) who are not users.
// Admins add and remove them; an outside person gets a private access link to report on and upload documents for only what
// they are assigned.
import { useEffect, useState } from 'react';
import { useStore } from '../state/store.jsx';
import { useUi, ModalHead, Chip, Empty } from '../ui/ui.jsx';
import { api } from '../lib/api.js';
import { fmtDate } from '../lib/format.js';
import { ACCESS_TXT, personLabel, scopeText } from '../lib/people.js';

/** Current view's company or project id, for "only here" assignments. */
const hereId = (S) => S.ctx.projectId || S.ctx.companyId || null;

export function PersonLine({ a, viaStage, onRemove }) {
  const p = a.person;
  return (
    <div className="person-line">
      <div className="pl-main"><b>{personLabel(p)}</b> {p.type === 'external' ? <Chip cls="hold">Outside person</Chip> : <Chip>User</Chip>} <Chip cls={a.access === 'work' ? 'ok' : ''}>{ACCESS_TXT[a.access]}</Chip>
        {viaStage && <Chip title="Assigned to the whole stage">Via the stage</Chip>}
        <div className="fact-sub">{[p.role, p.type === 'external' ? [p.email, p.phone].filter(Boolean).join(' · ') : p.email, a.note].filter(Boolean).join(' · ')}</div></div>
      {onRemove && <button className="btn sm" type="button" onClick={() => onRemove(a)}>Remove</button>}
    </div>
  );
}

export function useRemoveAssignment() {
  const S = useStore();
  const ui = useUi();
  return async (a) => {
    if (!window.confirm(`Remove ${a.person.name} from this ${a.target === 'stage' ? 'stage' : 'compliance'}?`)) return;
    try { await api('DELETE', '/api/assignments/' + a.id); ui.toast('Removed.'); S.loadAssignments(); } catch (e) { ui.toast(e.message); }
  };
}

/** Add a user or an outside person to a compliance (target "record") or a whole stage. */
export function AddPerson({ target, complianceId, stageId, onDone }) {
  const S = useStore();
  const ui = useUi();
  const [users, setUsers] = useState([]);
  const [f, setF] = useState({ type: 'user', email: '', name: '', org: '', role: '', ext_email: '', phone: '', access: 'work', scope: hereId(S) || '', note: '' });
  useEffect(() => { api('GET', '/auth/users').then((u) => setUsers(u.filter((x) => x.active))).catch(() => setUsers([])); }, []);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const save = async () => {
    const person = f.type === 'user' ? { type: 'user', email: f.email } : { type: 'external', name: f.name, org: f.org, role: f.role, email: f.ext_email, phone: f.phone };
    if (f.type === 'user' && !f.email) { ui.toast('Choose a user.'); return; }
    try {
      const r = await api('POST', '/api/assignments', { target, compliance_id: complianceId, stage_id: stageId, scope_id: f.scope || null, access: f.access, note: f.note, person });
      ui.toast(r.updated ? 'Already assigned; access updated.' : f.type === 'external' ? 'Added. Make an access link for them from the list.' : 'Added.');
      await S.loadAssignments(); onDone && onDone();
    } catch (e) { ui.toast(e.message); }
  };
  const here = hereId(S);
  return (
    <div className="add-person">
      <div className="tabs-row" style={{ marginBottom: 8 }}>
        <button type="button" className={'tabbtn' + (f.type === 'user' ? ' on' : '')} onClick={() => setF({ ...f, type: 'user' })}>App user</button>
        <button type="button" className={'tabbtn' + (f.type === 'external' ? ' on' : '')} onClick={() => setF({ ...f, type: 'external' })}>Outside person (not a user)</button>
      </div>
      <div className="setup-grid">
        {f.type === 'user'
          ? <div className="field"><label>User</label><select value={f.email} onChange={set('email')}><option value="">Choose…</option>{users.map((u) => <option key={u.email} value={u.email}>{u.name} — {u.role_label}</option>)}</select></div>
          : <>
            <div className="field"><label>Name</label><input value={f.name} onChange={set('name')} maxLength={100} /></div>
            <div className="field"><label>Organisation</label><input value={f.org} onChange={set('org')} maxLength={150} placeholder="e.g. consultant firm" /></div>
            <div className="field"><label>Role</label><input value={f.role} onChange={set('role')} maxLength={100} placeholder="e.g. Liaison agent, EHS consultant" /></div>
            <div className="field"><label>Email</label><input type="email" value={f.ext_email} onChange={set('ext_email')} maxLength={200} /></div>
            <div className="field"><label>Phone</label><input value={f.phone} onChange={set('phone')} maxLength={30} /></div>
          </>}
        <div className="field"><label>Access</label><select value={f.access} onChange={set('access')}>{Object.entries(ACCESS_TXT).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></div>
        <div className="field"><label>Where</label><select value={f.scope} onChange={set('scope')}>
          {here && <option value={here}>Only {scopeText(S, here)}</option>}<option value="">All companies and projects</option></select></div>
        <div className="field"><label>Note (optional)</label><input value={f.note} onChange={set('note')} maxLength={300} /></div>
      </div>
      <div className="fact-sub" style={{ margin: '2px 0 8px' }}>“Can work on it” lets a user report and update it here; an outside person gets a private link to report the outcome and upload documents. Uploaded documents still need verification by an Approver.</div>
      <button className="btn primary" type="button" onClick={save}>Add person</button>
    </div>
  );
}

/** Make (or replace) an outside person's access link and show it once. */
export function LinkModal({ personKey, name }) {
  const ui = useUi();
  const [days, setDays] = useState(30);
  const [link, setLink] = useState(null);
  const make = async () => {
    try { const r = await api('POST', '/api/external-links', { person_key: personKey, days }); setLink({ url: location.origin + r.path, expires: r.expires_at }); } catch (e) { ui.toast(e.message); }
  };
  const copy = async () => { try { await navigator.clipboard.writeText(link.url); ui.toast('Link copied.'); } catch { ui.toast('Select the link and copy it.'); } };
  return (
    <>
      <ModalHead kicker="Access link" title={name} />
      <div className="modal-body">
        {!link ? <>
          <p className="prose">The link lets {name} see only the compliances assigned to them, report each one (Complied, Not complied, Not applicable, Not due) and upload documents. They do not get a sign-in and cannot see anything else. Making a new link withdraws any earlier link for this person.</p>
          <div className="field" style={{ maxWidth: 220 }}><label>Valid for (days)</label><input type="number" min="1" max="180" value={days} onChange={(e) => setDays(e.target.value)} /></div>
          <button className="btn primary" type="button" onClick={make}>Make the link</button>
        </> : <>
          <div className="banner ok">Link made. Copy it now and send it to {name} yourself (by email or message): it is shown only once.</div>
          <input className="link-box" readOnly value={link.url} onFocus={(e) => e.target.select()} />
          <div style={{ display: 'flex', gap: 8, marginTop: 8 }}><button className="btn primary" type="button" onClick={copy}>Copy link</button><span className="muted" style={{ fontSize: 12, alignSelf: 'center' }}>Valid until {fmtDate(link.expires.slice(0, 10))}. Withdraw it any time in Users → Outside people.</span></div>
        </>}
      </div>
    </>
  );
}

/** Everyone on one stage, everywhere or in one company/project. Opened from the Stages tab. */
export function StagePeopleModal({ stage }) {
  const S = useStore();
  const ui = useUi();
  const remove = useRemoveAssignment();
  const admin = S.can('manage_register');
  const list = (S.assignments || []).filter((a) => a.target === 'stage' && a.stage_id === stage.id);
  return (
    <>
      <ModalHead kicker="People on this stage" title={stage.name} sub="Assigned people cover every compliance in the stage, now and any added later." />
      <div className="modal-body modal-stack">
        <section className="panel"><h4>Assigned</h4>
          {list.length ? list.map((a) => <div key={a.id}><PersonLine a={a} onRemove={admin ? remove : null} /><div className="fact-sub" style={{ margin: '-4px 0 8px' }}>{scopeText(S, a.scope_id)}{a.person.type === 'external' && admin && <> · <a href="#" onClick={(e) => { e.preventDefault(); ui.openModal(<LinkModal personKey={a.person_key} name={a.person.name} />); }}>Make access link</a></>}</div></div>)
            : <Empty style={{ padding: 14 }}>Nobody is assigned to the whole stage.</Empty>}
        </section>
        {admin && <section className="panel"><h4>Add a person</h4><AddPerson target="stage" stageId={stage.id} /></section>}
      </div>
    </>
  );
}

/** Outside people and their access links (Users tab, Admins). */
export function OutsidePeople() {
  const S = useStore();
  const ui = useUi();
  const [links, setLinks] = useState([]);
  const load = () => api('GET', '/api/external-links').then(setLinks).catch(() => setLinks([]));
  useEffect(() => { load(); }, []);
  const people = {};
  for (const a of S.assignments || []) if (a.person.type === 'external') (people[a.person_key] = people[a.person_key] || { p: a.person, list: [] }).list.push(a);
  const withdraw = async (l) => {
    if (!window.confirm(`Withdraw ${l.name}'s link? It stops working at once.`)) return;
    try { await api('DELETE', '/api/external-links/' + l.id); ui.toast('Link withdrawn.'); load(); } catch (e) { ui.toast(e.message); }
  };
  const entries = Object.entries(people);
  return (
    <div className="card" style={{ marginBottom: 18, overflowX: 'auto' }}>
      {entries.length ? <table className="simple"><tbody>
        <tr><th>Person</th><th>Assigned to</th><th>Access link</th><th /></tr>
        {entries.map(([key, { p, list }]) => {
          const live = links.find((l) => l.person_key === key && !l.revoked && l.expires_at > new Date().toISOString());
          return (
            <tr key={key}>
              <td><b>{p.name}</b><div className="fact-sub">{[p.org, p.role, p.email, p.phone].filter(Boolean).join(' · ')}</div></td>
              <td style={{ fontSize: 12 }}>{list.map((a) => <div key={a.id}>{a.target === 'stage' ? (S.stages.find((s) => s.id === a.stage_id) || { name: a.stage_id }).name : a.compliance_id} · {scopeText(S, a.scope_id)} · {ACCESS_TXT[a.access]}</div>)}</td>
              <td style={{ fontSize: 12 }}>{live ? <>Valid until {fmtDate(live.expires_at.slice(0, 10))}<div className="fact-sub">{live.last_used ? 'Last used ' + fmtDate(live.last_used.slice(0, 10)) : 'Not used yet'}</div></> : <span className="muted">No active link</span>}</td>
              <td style={{ whiteSpace: 'nowrap' }}><button className="btn sm" type="button" onClick={() => ui.openModal(<LinkModal personKey={key} name={p.name} />)}>{live ? 'New link' : 'Make link'}</button>{live && <> <button className="btn sm" type="button" onClick={() => withdraw(live)}>Withdraw</button></>}</td>
            </tr>
          );
        })}
      </tbody></table> : <Empty style={{ padding: 14 }}>No outside people yet. Add them to a compliance (open the record → People) or to a stage (Stages tab → People).</Empty>}
    </div>
  );
}
