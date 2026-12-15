import { useEffect, useRef, useState } from 'react';
import { useChain } from '../ChainContext.jsx';
import { useMessagingAuth } from '../useMessagingAuth.js';
import { approveStudyPayment } from '../api.js';
import { bountyRequest, listBounties, listBountyClaims } from '../communityOpportunities.js';
import { ACHIEVEMENTS, completedLearners } from '../../shared/academicBounties.js';
import { formatMicros } from '../../shared/studyPayment.js';
import { short, TOKEN_SYMBOL, txUrl } from '../solana/config.js';
import Icon from '../icons.jsx';

const blankBounty = { title: '', description: '', reward: '', achievement: 'taught_100', requirement: ACHIEVEMENTS.taught_100.requirement };

function ClaimCard({ claim, sponsor, busy, onReview, onPay, onCheck }) {
  const [note, setNote] = useState('');
  return <article className="surface opportunity-card">
    <div className="sec-head"><h2>{sponsor ? claim.claimant_name : claim.bounty.title}</h2><span className={'badge badge-' + (['approved', 'paid'].includes(claim.status) ? 'green' : 'amber')}>{claim.status === 'approved' ? 'Reward unlocked' : claim.status}</span></div>
    <p className="bounty-reward">{formatMicros(Number(claim.bounty.amount_micros))} <small>{claim.bounty.symbol}</small></p>
    <p className="opportunity-copy">{claim.evidence}</p>
    {claim.evidence_url && <a href={claim.evidence_url} target="_blank" rel="noreferrer">View achievement evidence <Icon name="external" size={14} /></a>}
    {claim.verified_students != null && <p className="muted">{claim.verified_students} distinct students verified from completed PayStud sessions.</p>}
    {claim.review_note && <p className="opportunity-copy">Sponsor review — {claim.review_note}</p>}
    {sponsor && claim.status === 'pending' && claim.bounty.status === 'open' && <>
      <label>Review note<textarea maxLength={1200} value={note} onChange={event => setNote(event.target.value)} placeholder="Record how you verified this achievement." /></label>
      <div className="opportunity-actions"><button className="btn btn-primary" type="button" disabled={busy} onClick={() => onReview(claim, true, note)}>Verify and unlock reward</button><button className="btn" type="button" disabled={busy} onClick={() => onReview(claim, false, note)}>Decline application</button></div>
    </>}
    {sponsor && claim.status === 'approved' && <><p className="muted">Pay to <span className="wallet-address">{claim.claimant_wallet}</span> on Solana devnet.</p><button className="btn btn-primary" type="button" disabled={busy} onClick={() => onPay(claim)}>Pay {formatMicros(Number(claim.bounty.amount_micros))} {claim.bounty.symbol} reward</button></>}
    {!sponsor && claim.status === 'approved' && <p className="muted">Your achievement is approved. The sponsor can now pay your reward to your connected wallet.</p>}
    {claim.status === 'paying' && <div className="opportunity-actions"><p className="muted">Reward payment is awaiting confirmation.</p>{sponsor && <button type="button" className="btn" disabled={busy} onClick={() => onCheck(claim)}>Check payout</button>}</div>}
    {claim.signature && <a href={txUrl(claim.signature)} target="_blank" rel="noreferrer">{claim.status === 'paid' ? 'View confirmed reward' : 'View payout transaction'} <Icon name="external" size={14} /></a>}
    {!sponsor && ['closed', 'awarded', 'paid'].includes(claim.bounty.status) && claim.status === 'pending' && <p className="muted">This bounty has {claim.bounty.status === 'closed' ? 'closed' : 'selected another recipient'}.</p>}
  </article>;
}

export default function AcademicBounties({ active = true }) {
  const chain = useChain();
  const auth = useMessagingAuth();
  const wallet = chain.publicKey?.toBase58() || '';
  const name = chain.myProfile?.name || (wallet ? short(wallet) : 'Student');
  const learners = completedLearners(chain.offers, wallet);
  const [view, setView] = useState('open');
  const [search, setSearch] = useState('');
  const [bounties, setBounties] = useState([]);
  const [claims, setClaims] = useState([]);
  const [selected, setSelected] = useState(null);
  const [applying, setApplying] = useState(null);
  const [creating, setCreating] = useState(false);
  const [draft, setDraft] = useState(blankBounty);
  const [evidence, setEvidence] = useState('');
  const [evidenceUrl, setEvidenceUrl] = useState('');
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [hasMore, setHasMore] = useState(false);
  const [revision, setRevision] = useState(0);
  const version = useRef(0);
  const working = useRef(false);

  useEffect(() => {
    const current = ++version.current;
    setBounties([]); setClaims([]); setHasMore(false);
    if (!active) return;
    if ((selected || view === 'applications') && !auth.session) { setLoading(false); return; }
    setLoading(true);
    const timer = setTimeout(async () => {
      try {
        const rows = selected || view === 'applications' ? await listBountyClaims({ wallet, bountyId: selected?.id }) : await listBounties({ wallet, view, search });
        if (version.current !== current) return;
        if (selected || view === 'applications') setClaims(rows); else setBounties(rows);
        setHasMore(rows.length === 25); setError('');
      } catch (failure) { if (version.current === current) setError(failure.message); }
      finally { if (version.current === current) setLoading(false); }
    }, 250);
    return () => { clearTimeout(timer); version.current++; };
  }, [active, wallet, auth.session, view, search, selected, revision]);

  async function perform(action) {
    if (working.current) return;
    working.current = true; setBusy(true); setError(''); setNotice('');
    try {
      const session = auth.session || await auth.signIn();
      if (!session) return;
      await action(session);
      setRevision(value => value + 1);
    } catch (failure) { setError(failure.message); }
    finally { working.current = false; setBusy(false); }
  }
  function changeView(next) {
    setView(next); setSelected(null); setApplying(null); setEvidence(''); setEvidenceUrl(''); setNotice('');
  }
  async function more() {
    if (loading) return;
    const current = version.current; setLoading(true);
    try {
      const privateView = selected || view === 'applications';
      const rows = privateView ? await listBountyClaims({ wallet, bountyId: selected?.id, offset: claims.length }) : await listBounties({ wallet, view, search, offset: bounties.length });
      if (current !== version.current) return;
      if (privateView) setClaims(previous => [...previous, ...rows]); else setBounties(previous => [...previous, ...rows]);
      setHasMore(rows.length === 25);
    } catch (failure) { if (current === version.current) setError(failure.message); }
    finally { if (current === version.current) setLoading(false); }
  }
  const review = (claim, approve, note) => perform(async session => {
    await bountyRequest(session, wallet, 'review', { bountyId: claim.bounty_id, claimId: claim.id, approve, note });
    setNotice(approve ? 'Achievement verified. You can now pay the unlocked reward.' : 'Application declined.');
  });
  const pay = claim => perform(async session => {
    const fields = { bountyId: claim.bounty_id, claimId: claim.id };
    const prepared = await bountyRequest(session, wallet, 'prepare_payment', fields);
    if (!prepared.blockhash) { setNotice(prepared.message || 'Check the existing reward payment.'); return; }
    const order = prepared.order;
    if (order.wallet !== wallet || order.treasury !== claim.claimant_wallet || order.quote.amountMicros !== Number(claim.bounty.amount_micros) ||
        order.quote.mint !== claim.bounty.mint || order.quote.decimals !== claim.bounty.decimals || order.quote.network !== 'devnet') throw Error('The reward payment changed. Refresh this application before paying.');
    const signedPayment = await approveStudyPayment(auth.wallet, order, prepared.blockhash);
    const result = await bountyRequest(session, wallet, 'submit_payment', { ...fields, signedPayment });
    setNotice(result.message || 'Reward payment submitted.');
  });
  const check = claim => perform(async session => {
    const result = await bountyRequest(session, wallet, 'check_payment', { bountyId: claim.bounty_id, claimId: claim.id });
    setNotice(result.claim.status === 'paid' ? 'The reward is confirmed in the student’s wallet.' : result.message || 'Payment has not been submitted yet.');
  });
  function updateDraft(event) {
    const { name: field, value } = event.target;
    setDraft(previous => ({ ...previous, [field]: value, ...(field === 'achievement' ? { requirement: ACHIEVEMENTS[value].requirement } : {}) }));
  }

  return <div className="page opportunities-page">
    <header className="page-head"><div><h1>Academic bounties</h1><p className="muted">Earn rewards for academic achievements, or sponsor the next student milestone.</p></div><button className="btn btn-primary" type="button" disabled={busy} onClick={() => setCreating(!creating)}><Icon name="plus" size={16} />{creating ? 'Close form' : 'Sponsor a bounty'}</button></header>
    <div className="surface achievement-progress"><span className="tile-icon tone-violet"><Icon name="cap" size={23} /></span><div><strong>{learners} / 100 students taught</strong><p className="muted">Different students with completed PayStud sessions. Reach 100 to apply for teaching bounties.</p><progress max={100} value={Math.min(learners, 100)} aria-label="Progress toward teaching 100 students" /></div></div>
    {creating && <form className="surface opportunity-form" onSubmit={event => { event.preventDefault(); perform(async session => {
      await bountyRequest(session, wallet, 'create', { ...draft, name }); setDraft(blankBounty); setCreating(false); changeView('mine'); setNotice('Your bounty is open for eligible students.');
    }); }}>
      <h2>Reward an academic achievement</h2><div className="opportunity-fields">
        <label>Bounty title<input name="title" maxLength={120} required value={draft.title} onChange={updateDraft} placeholder="Celebrate outstanding graduates" /></label>
        <label>Reward in devnet {TOKEN_SYMBOL}<input name="reward" inputMode="decimal" required value={draft.reward} onChange={updateDraft} placeholder="10" /></label>
        <label className="field-wide">Achievement<select name="achievement" value={draft.achievement} onChange={updateDraft}>{Object.entries(ACHIEVEMENTS).map(([key, achievement]) => <option key={key} value={key}>{achievement.label}</option>)}</select></label>
        <label className="field-wide">About this bounty<textarea required name="description" maxLength={2000} value={draft.description} onChange={updateDraft} /></label>
        <label className="field-wide">Required achievement and evidence<textarea required name="requirement" maxLength={1200} value={draft.requirement} onChange={updateDraft} placeholder="Describe the achievement and the evidence you will verify." /></label>
      </div><p className="muted">One recipient per bounty. As the sponsor, you review the evidence and pay the approved reward from your wallet.</p><button className="btn btn-primary" type="submit" disabled={busy}>{busy ? 'Publishing…' : 'Publish bounty'}</button>
    </form>}
    <div className="opportunity-toolbar"><div className="opportunity-tabs" role="group" aria-label="Academic bounty views">{[['open', 'Find bounties'], ['mine', 'My sponsorships'], ['applications', 'My applications']].map(([key, label]) => <button key={key} className="btn" type="button" aria-pressed={view === key} disabled={busy} onClick={() => changeView(key)}>{label}</button>)}</div>
      {!selected && view !== 'applications' && <input type="search" aria-label="Search bounty titles" placeholder="Search bounty titles…" maxLength={120} value={search} onChange={event => setSearch(event.target.value)} />}
      <button type="button" className="btn btn-sm" disabled={loading || busy} onClick={() => setRevision(value => value + 1)}><Icon name="refresh" size={14} />Refresh</button></div>
    {selected && <div className="sec-head"><h2>Applications for {selected.title}</h2><button className="text-btn" type="button" onClick={() => setSelected(null)}>Back to sponsorships</button></div>}
    {(selected || view === 'applications') && !auth.session && <div className="surface surface-pad"><p>Verify your wallet to see achievement evidence and rewards.</p><button className="btn btn-primary" type="button" disabled={auth.loading} onClick={auth.signIn}>Verify wallet</button></div>}
    {(error || auth.error) && <p className="coral" role="alert">{error || auth.error}</p>}{notice && <p className="mint" role="status">{notice}</p>}{loading && <p className="muted" role="status">Loading academic bounties…</p>}
    {applying && <form className="surface opportunity-form" onSubmit={event => { event.preventDefault(); perform(async session => {
      await bountyRequest(session, wallet, 'apply', { bountyId: applying.id, name, evidence, evidenceUrl }); changeView('applications'); setNotice('Your achievement was submitted for sponsor verification.');
    }); }}><div className="sec-head"><h2>Apply for {applying.title}</h2><button className="text-btn" type="button" onClick={() => setApplying(null)}>Cancel</button></div><p className="opportunity-copy">{applying.requirement}</p>
      <label>Your achievement evidence<textarea required maxLength={3000} value={evidence} onChange={event => setEvidence(event.target.value)} placeholder="Include the achievement, institution, date, and how it can be verified." /></label><label>Supporting link<input type="url" maxLength={2000} value={evidenceUrl} onChange={event => setEvidenceUrl(event.target.value)} placeholder="https://" /></label>
      <p className="muted">Your evidence is shared with this bounty’s sponsor. The reward unlocks when the sponsor verifies your achievement.</p><button type="submit" className="btn btn-primary" disabled={busy || !evidence.trim()}>{busy ? 'Submitting…' : 'Submit achievement'}</button></form>}
    {!selected && view !== 'applications' && <div className="opportunity-grid">{bounties.map(bounty => <article className="surface opportunity-card" key={bounty.id}>
      <div className="opportunity-card-top"><span className="tile-icon tone-violet"><Icon name="cap" size={24} /></span><span className="badge">{bounty.status}</span></div><div><p className="eyebrow">{ACHIEVEMENTS[bounty.achievement].label}</p><h2>{bounty.title}</h2></div><p className="bounty-reward">{formatMicros(Number(bounty.amount_micros))} <small>{bounty.symbol}</small></p><p className="opportunity-copy">{bounty.description}</p><p className="opportunity-copy bounty-requirement">{bounty.requirement}</p><p className="muted">Sponsored by {bounty.sponsor_name} · Devnet</p>
      <div className="opportunity-actions">{bounty.sponsor_wallet === wallet ? <><button className="btn" type="button" disabled={busy} onClick={() => setSelected(bounty)}>Review applications</button>{bounty.status === 'open' && <button className="text-btn" type="button" disabled={busy} onClick={() => perform(async session => { await bountyRequest(session, wallet, 'close', { bountyId: bounty.id }); setNotice('Bounty closed.'); })}>Close bounty</button>}</> : <button className="btn btn-primary" type="button" disabled={busy || (bounty.achievement === 'taught_100' && learners < 100)} onClick={() => { setApplying(bounty); setEvidence(''); setEvidenceUrl(''); }}>{bounty.achievement === 'taught_100' && learners < 100 ? 'Unlock at 100 students' : 'Submit achievement'}</button>}</div>
    </article>)}</div>}
    {(selected || view === 'applications') && <div className="opportunity-stack">{claims.map(claim => <ClaimCard key={claim.id} claim={claim} sponsor={!!selected} busy={busy} onReview={review} onPay={pay} onCheck={check} />)}</div>}
    {!loading && !bounties.length && !claims.length && (!(selected || view === 'applications') || auth.session) && !error && <div className="surface empty-state"><span className="empty-icon"><Icon name="cap" size={24} /></span><strong>{selected ? 'No applications yet' : view === 'applications' ? 'Your achievements start here' : view === 'mine' ? 'Sponsor a student milestone' : 'No open bounties found'}</strong><p>{view === 'applications' ? 'Find a bounty and submit evidence of your achievement.' : 'New rewards will appear here as sponsors publish them.'}</p></div>}
    {hasMore && <button className="btn" type="button" disabled={loading || busy} onClick={more}>Load more</button>}
  </div>;
}
