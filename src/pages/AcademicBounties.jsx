import { useEffect, useState } from 'react';
import { useChain } from '../ChainContext.jsx';
import { bountyDraft, bountyState, listBounties, publishBounty, joinBounty, payEntry, submitBounty, estimateBountyWrite, publishBountyScores, bountyWalletBalance, closeBounty, BOUNTY_ESCROW_NOTICE } from '../solana/academicBounties.js';
import { PrizeEditor, BountyScoreboard } from '../BountyRanking.jsx';
import BountyPortfolio from '../BountyPortfolio.jsx';
import BountyCancellation from '../BountyCancellation.jsx';
import { draftPrizePlan } from '../../shared/bountyRanking.js';
import { ChainMedia, MediaUpload } from '../ChainMedia.jsx';
import { paystudTxPath, short } from '../solana/config.js';
import Icon from '../icons.jsx';
import TxNotice from '../TxNotice.jsx';

const amount = value => (Number(value) / 1000000).toLocaleString([], { maximumFractionDigits: 6 });
const localTime = milliseconds => new Date(milliseconds - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16);
const freshDraft = () => ({ title: '', description: '', requirement: '', prizes: [{ id: crypto.randomUUID(), mode: 'single', from: '1', to: '1', amount: '10' }], maxEntries: '100', deadline: localTime(Date.now() + 7 * 86400000), paid: false, entryFee: '', banner: null, nonce: crypto.randomUUID() });
const emptyState = { joins: [], paid: new Map(), submissions: [], award: null, closed: false, full: false, scoreboard: null, reviewEndsAt: null, phase: 'open', leaderboard: [], cancellation: null };

function WriteEstimate({ connection, wallet, kind, value, disabled }) {
  const [quote, setQuote] = useState(null);
  const [error, setError] = useState('');
  const serialized = JSON.stringify(value);
  useEffect(() => {
    setQuote(null); setError('');
    if (disabled || !wallet || !connection) return;
    let active = true;
    const timer = window.setTimeout(() => {
      estimateBountyWrite(connection, wallet, kind, JSON.parse(serialized))
        .then(result => { if (active) setQuote(result); })
        .catch(() => { if (active) setError('The network fee will be calculated when you publish.'); });
    }, 400);
    return () => { active = false; window.clearTimeout(timer); };
  }, [connection, wallet, kind, serialized, disabled]);
  if (error) return <p className="muted" role="status">{error}</p>;
  return quote ? <p className="onchain-estimate" role="status"><Icon name="layers" size={16} />Estimated network fee {(quote.feeLamports / 1e9).toLocaleString([], { maximumFractionDigits: 9 })} SOL. One wallet approval for the complete upload.</p> : null;
}

export default function AcademicBounties({ active = true }) {
  const { publicKey, myProfile, profiles = {}, readProgram, program, busy: chainBusy, act } = useChain();
  const wallet = publicKey?.toBase58() || '';
  const connection = readProgram?.provider.connection;
  const [bounties, setBounties] = useState([]);
  const [summaries, setSummaries] = useState({});
  const [selected, setSelected] = useState(null);
  const [detail, setDetail] = useState(emptyState);
  const [view, setView] = useState('all');
  const [search, setSearch] = useState('');
  const [creating, setCreating] = useState(false);
  const [draft, setDraft] = useState(freshDraft);
  const [submission, setSubmission] = useState(() => ({ description: '', files: [], nonce: crypto.randomUUID() }));
  const [submitting, setSubmitting] = useState(false);
  const [loading, setLoading] = useState(true);
  const [detailsLoading, setDetailsLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [receipt, setReceipt] = useState('');
  const [revision, setRevision] = useState(0);
  const [walletBalance, setWalletBalance] = useState(null);
  const [balanceError, setBalanceError] = useState('');
  const [now, setNow] = useState(Date.now() / 1000);
  const disabled = busy || chainBusy;
  const sponsorName = myProfile?.name || short(wallet || 'Student');

  useEffect(() => {
    if (!active || !connection) return;
    let mounted = true;
    setLoading(true);
    setError('');
    const load = async () => {
      const rows = await listBounties(connection);
      if (!mounted) return;
      setBounties(rows);
      const result = {};
      for (let offset = 0; offset < rows.length; offset += 3) {
        const batch = rows.slice(offset, offset + 3);
        const states = await Promise.all(batch.map(row => bountyState(connection, row)));
        batch.forEach((row, index) => { result[row.id] = states[index]; });
      }
      if (mounted) setSummaries(result);
    };
    load().catch(cause => { if (mounted) setError(cause.message || 'Could not load bounties from the blockchain.'); }).finally(() => { if (mounted) setLoading(false); });
    return () => { mounted = false; };
  }, [active, connection, revision]);

  useEffect(() => {
    if (!selected || !connection || !active) return;
    let mounted = true;
    setDetailsLoading(true);
    setError('');
    bountyState(connection, selected).then(state => {
      if (mounted) { setDetail(state); setSummaries(current => ({ ...current, [selected.id]: state })); }
    }).catch(cause => { if (mounted) setError(cause.message); }).finally(() => { if (mounted) setDetailsLoading(false); });
    return () => { mounted = false; };
  }, [selected, connection, active, revision]);

  useEffect(() => {
    if (!active) return;
    const refresh = () => { if (!document.hidden && !busy) setRevision(value => value + 1); };
    const timer = window.setInterval(refresh, 60_000);
    window.addEventListener('focus', refresh);
    return () => { window.clearInterval(timer); window.removeEventListener('focus', refresh); };
  }, [active, busy]);


  useEffect(() => {
    if (!creating || !connection || !wallet) return;
    let mounted = true;
    setWalletBalance(null);
    setBalanceError('');
    bountyWalletBalance(connection, wallet).then(balance => { if (mounted) setWalletBalance(balance); })
      .catch(() => { if (mounted) setBalanceError('Wallet balance is unavailable. Refresh to retry.'); });
    return () => { mounted = false; };
  }, [creating, connection, wallet, revision]);

  useEffect(() => {
    if (!selected || !active) return;
    setNow(Date.now() / 1000);
    const timer = window.setInterval(() => setNow(Date.now() / 1000), 1000);
    return () => window.clearInterval(timer);
  }, [selected, active]);

  const perform = async (label, operation) => {
    if (disabled || !program) return;
    setBusy(true); setError(''); setNotice(''); setReceipt(''); setProgress(null);
    try {
      let failure;
      const signature = await act(label, '', async writer => {
        try { return await operation(writer, { onProgress: setProgress }); }
        catch (cause) { failure = cause; throw cause; }
      });
      if (failure) throw failure;
      if (!signature) return;
      setReceipt(signature);
      setNotice(label);
      setRevision(value => value + 1);
      return signature;
    } catch (cause) {
      setError(cause.message);
      if (cause.signature) setReceipt(cause.signature);
    } finally { setBusy(false); setProgress(null); }
  };
  const open = bounty => {
    setSelected(bounty); setCreating(false); setSubmitting(false); setDetail(emptyState); setError(''); setNotice('');
    window.scrollTo(0, 0);
  };
  const mine = selected?.actor === wallet;
  const joined = detail.joins.find(row => row.actor === wallet);
  const paid = !!joined && (!selected?.value.entryFee || detail.paid.has(joined.id));
  const ownSubmission = detail.submissions.find(row => row.actor === wallet);
  const expired = selected && selected.value.deadline <= now;
  const closed = detail.closed || expired;
  const shown = bounties.filter(bounty => {
    const state = summaries[bounty.id];
    const matchesView = view === 'all' || (view === 'mine' ? bounty.actor === wallet : !!state?.joins.some(join => join.actor === wallet));
    return matchesView && `${bounty.value.title} ${bounty.value.description} ${profiles[bounty.actor]?.name || bounty.value.sponsorName}`.toLowerCase().includes(search.trim().toLowerCase());
  });
  let draftPlan;
  try { draftPlan = draftPrizePlan(draft.prizes, draft.maxEntries); } catch { draftPlan = null; }
  let preparedDraft;
  try { preparedDraft = bountyDraft({ ...draft, sponsorName }); } catch { preparedDraft = null; }

  return <div className="page academic-bounties">
    <header className="page-head">{!selected && <div><h1>Academic bounties</h1><p className="muted">Discover student challenges, share your work, and earn rewards.</p></div>}<div className="bounty-header-actions">{selected ? <button className="btn" type="button" disabled={disabled} onClick={() => { setSelected(null); setError(''); }}>Back to bounties</button> : <button className="btn btn-primary" type="button" disabled={disabled} onClick={() => setCreating(value => !value)}><Icon name="plus" size={16} />{creating ? 'Close form' : 'Sponsor a bounty'}</button>}<button className="btn" type="button" disabled={disabled || loading || detailsLoading} onClick={() => setRevision(value => value + 1)} aria-label="Refresh bounties"><Icon name="refresh" size={16} /></button></div></header>
    <TxNotice />
    {error && <div className="bounty-feedback is-error" role="alert"><p>{error}</p><button className="btn btn-sm" type="button" disabled={disabled} onClick={() => setRevision(value => value + 1)}>Refresh records</button></div>}
    {notice && <p className="mint" role="status">{notice}</p>}
    {receipt && <a className="sig" href={paystudTxPath(receipt)}>View blockchain receipt <Icon name="external" size={13} /></a>}
    {progress && <div className="surface surface-pad" role="status"><strong>{progress.phase === 'preparing' ? 'Calculating upload fee' : progress.phase === 'approval' ? 'Approve your upload in your wallet' : 'Saving to the blockchain'}</strong><p>{progress.phase === 'approval' ? `Estimated total network fee ${(progress.feeLamports / 1e9).toLocaleString([], { maximumFractionDigits: 9 })} SOL. Approve the complete batch once.` : progress.phase === 'preparing' ? 'Preparing your upload and checking existing records.' : `${Math.round(progress.completed / progress.total * 100)}% complete. Keep this page open while the upload finishes automatically.`}</p><progress value={progress.completed} max={progress.total} aria-label="On-chain upload progress" /></div>}
    {creating && !selected && <form className="surface opportunity-form bounty-create" onSubmit={async event => {
      event.preventDefault();
      if (!preparedDraft) return setError('Complete the bounty details, reward, entry limit, and deadline.');
      const signature = await perform('Bounty published on-chain', (writer, options) => publishBounty(writer, { ...draft, sponsorName }, options));
      if (signature) { setCreating(false); setDraft(freshDraft()); }
    }}>
      <header className="bounty-create-heading">
        <span className="bounty-form-icon"><Icon name="star" size={24} /></span>
        <div><h2>Create a student bounty</h2><p className="muted">Build your challenge, set the prizes, and open it to students.</p></div>
      </header>
      <div className="bounty-create-layout">
        <div className="bounty-create-fields">
          <fieldset className="bounty-form-section" disabled={disabled}>
            <legend>Challenge details</legend>
            <MediaUpload label="Bounty banner" imagesOnly files={draft.banner ? [draft.banner] : []} disabled={disabled} onChange={files => setDraft({ ...draft, banner: files[0] || null })} />
            <label>Bounty title<input name="title" required maxLength={120} value={draft.title} onChange={event => setDraft({ ...draft, title: event.target.value })} placeholder="Give your challenge a title" /></label>
            <label>Description<textarea name="description" required rows={6} maxLength={12000} value={draft.description} onChange={event => setDraft({ ...draft, description: event.target.value })} placeholder="Introduce the challenge and explain the outcome you want." /></label>
            <label>Submission requirements<textarea name="requirement" required rows={4} maxLength={6000} value={draft.requirement} onChange={event => setDraft({ ...draft, requirement: event.target.value })} placeholder="Explain what students must demonstrate and how submissions will be judged." /></label>
          </fieldset>
          <PrizeEditor rows={draft.prizes} maxEntries={draft.maxEntries} disabled={disabled} onChange={prizes => setDraft({ ...draft, prizes })} />
          <fieldset className="bounty-form-section" disabled={disabled}>
            <legend>Campaign settings</legend>
            <div className="opportunity-fields">
              <label>Maximum entries<input name="maxEntries" type="number" required min="1" max="10000" step="1" value={draft.maxEntries} onChange={event => setDraft({ ...draft, maxEntries: event.target.value })} /></label>
              <label>Submission deadline<input name="deadline" type="datetime-local" required value={draft.deadline} onChange={event => setDraft({ ...draft, deadline: event.target.value })} /></label>
            </div>
            <fieldset className="bounty-entry-toggle"><legend>Entry fee</legend>
              {[[false, 'Free'], [true, 'Paid']].map(([value, label]) => <label key={label} className={draft.paid === value ? 'is-selected' : ''}>
                <input type="radio" name="entryMode" checked={draft.paid === value} onChange={() => setDraft({ ...draft, paid: value })} />{label}
              </label>)}
            </fieldset>
            {draft.paid && <label>Entry price in devnet USDC<input name="entryFee" type="number" required min="0.000001" step="0.000001" max="1000000" value={draft.entryFee} onChange={event => setDraft({ ...draft, entryFee: event.target.value })} /></label>}
          </fieldset>
        </div>
        <aside className="bounty-create-summary" aria-label="Publication summary">
          <div className="bounty-section-heading"><Icon name="wallet" size={20} /><h3>Funding summary</h3></div>
          <div className="bounty-create-total"><span>Total prize pool</span><strong>{draftPlan ? amount(draftPlan.total) : '—'} <small>USDC</small></strong></div>
          <dl className="bounty-campaign-facts">
            <div><dt>Winning positions</dt><dd>{draftPlan?.winners ?? '—'}</dd></div>
            <div><dt>Maximum entries</dt><dd>{draft.maxEntries || '—'}</dd></div>
            <div><dt>Entry fee</dt><dd>{draft.paid ? `${draft.entryFee || '0'} USDC` : 'Free'}</dd></div>
            <div><dt>Wallet balance</dt><dd>{!wallet ? 'Connect wallet' : walletBalance === null ? '—' : `${amount(walletBalance)} USDC`}</dd></div>
          </dl>
          {balanceError && <p className="bounty-validation">{balanceError}</p>}
          {draftPlan && walletBalance !== null && walletBalance < draftPlan.total && <p className="bounty-validation">Add {amount(draftPlan.total - walletBalance)} USDC to cover the full prize pool.</p>}
          <p className="bounty-funding-notice" role="status"><Icon name="lock" size={18} /><span>{BOUNTY_ESCROW_NOTICE}</span></p>
          <button className="btn btn-primary" type="submit" disabled={disabled || !wallet || !preparedDraft || !draftPlan || walletBalance === null || !!balanceError || walletBalance < draftPlan.total}><Icon name="lock" size={16} />Fund escrow &amp; publish</button>
        </aside>
      </div>
    </form>}
    {!selected ? <>
      <div className="opportunity-toolbar"><div className="opportunity-tabs" role="group" aria-label="Bounty views">{[['all', 'All bounties'], ['joined', 'Joined'], ['mine', 'My sponsorships']].map(([value, label]) => <button className="btn btn-sm" type="button" key={value} aria-pressed={view === value} onClick={() => setView(value)}>{label}</button>)}</div><input type="search" aria-label="Search bounties" placeholder="Search challenges and sponsors" value={search} onChange={event => setSearch(event.target.value)} /></div>
      {loading && <p className="muted" role="status">Reading bounties and entries from the blockchain…</p>}
      <div className="bounty-gallery">{shown.map(bounty => {
        const state = summaries[bounty.id];
        const ended = !!state?.closed || bounty.value.deadline <= Date.now() / 1000;
        const firstPrize = bounty.value.prizes?.[0]?.amount ?? bounty.value.reward;
        const statusLabel = state?.cancellation ? 'Cancelled' : state?.award ? 'Awarded' : ended ? 'Closed' : state?.full ? 'Full' : 'Open';
        return <article className="surface bounty-teaser" key={bounty.id}>
          <button className="bounty-teaser-image" type="button" onClick={() => open(bounty)} aria-label={`View ${bounty.value.title}`}>
            {bounty.value.banner ? <ChainMedia file={bounty.value.banner} banner /> : <span className="bounty-teaser-placeholder"><Icon name="cap" size={25} /></span>}
          </button>
          <div className="bounty-teaser-content">
            <div className="bounty-teaser-meta"><span className={`badge ${ended ? '' : 'badge-green'}`}>{statusLabel}</span><span>{bounty.value.entryFee ? `${amount(bounty.value.entryFee)} USDC entry` : 'Free entry'}</span></div>
            <h2><button className="text-btn" type="button" onClick={() => open(bounty)}>{bounty.value.title}</button></h2>
            <p>{bounty.value.description}</p>
            <div className="bounty-teaser-footer">
              <div className="bounty-teaser-pool"><span>Total prize pool</span><strong>{amount(bounty.value.reward)} <small>USDC</small></strong><em>Top prize {amount(firstPrize)} USDC</em></div>
              <button className="btn btn-primary" type="button" onClick={() => open(bounty)}>View<Icon name="arrowUpRight" size={14} /></button>
            </div>
            <div className="bounty-teaser-progress"><div><span>{state ? state.joins.length : '…'} / {bounty.value.maxEntries} entries</span><span>{bounty.value.escrow ? 'Escrow funded' : 'Legacy bounty'}</span></div><progress max={bounty.value.maxEntries} value={state?.joins.length || 0} aria-label={`Entries for ${bounty.value.title}`} /></div>
          </div>
        </article>;
      })}</div>
      {!loading && !shown.length && !error && <div className="surface empty-state"><span className="empty-icon"><Icon name="cap" size={25} /></span><strong>{view === 'joined' ? 'Your next challenge awaits' : view === 'mine' ? 'Sponsor your first student challenge' : 'No bounties found'}</strong><p>{view === 'joined' ? 'Open a bounty to view its requirements and join.' : 'Published on-chain bounties will appear here.'}</p></div>}
    </> : <>
      <BountyPortfolio bounty={selected} detail={detail} profiles={profiles} now={now}>
          {detailsLoading && <p className="muted" role="status">Checking finalized entries…</p>}
          {mine ? <p className="muted">Manage participants, scores, and results in your creator dashboard below.</p> : !joined ? <div className="bounty-join-actions"><button className="btn btn-primary" type="button" disabled={disabled || detailsLoading || !!error || closed || detail.full} onClick={async () => {
            const signature = await perform('Bounty entry recorded. Refreshing finalized admission.', (writer, options) => joinBounty(writer, selected, options));
            if (signature) setSubmitting(!selected.value.entryFee);
          }}>{closed ? 'Bounty closed' : detail.full ? 'All entries filled' : 'Join bounty'}</button><p className="muted">{selected.value.entryFee ? 'Join first. Your entry fee is requested after your place is confirmed.' : 'Free entry. Your wallet only pays the network fee.'}</p></div> : !paid ? <div className="bounty-join-actions"><strong>Your place is admitted</strong><p className="muted">Payment includes SOL network fees and rent for an on-chain payment receipt.</p><button className="btn btn-primary" type="button" disabled={disabled || detailsLoading || !!error || closed} onClick={() => perform('Entry fee confirmed on-chain', (writer, options) => payEntry(writer, selected, options))}>Pay {amount(selected.value.entryFee)} USDC entry fee</button></div> : <div className="bounty-join-actions"><span className="badge badge-green">Joined</span><button className="btn btn-primary" type="button" disabled={disabled || detailsLoading || closed || !!error} onClick={() => {
            setSubmitting(true); setSubmission({ description: ownSubmission?.value.description || '', files: ownSubmission?.value.files || [], nonce: crypto.randomUUID() });
          }}>{ownSubmission ? 'Update submission' : 'Submit your work'}</button></div>}
      </BountyPortfolio>
      {submitting && joined && paid && !closed && <form className="surface opportunity-form" onSubmit={async event => {
        event.preventDefault();
        const signature = await perform('Submission saved on-chain', (writer, options) => submitBounty(writer, selected, submission, options));
        if (signature) setSubmitting(false);
      }}><div className="sec-head"><h2>Your submission</h2><button className="text-btn" type="button" disabled={disabled} onClick={() => setSubmitting(false)}>Close</button></div>
        <label>Describe your work<textarea name="submissionDescription" required rows={7} maxLength={12000} value={submission.description} onChange={event => setSubmission({ ...submission, description: event.target.value })} placeholder="Describe your achievement or solution and how it meets the requirements." /></label>
        <MediaUpload label="Images and video demos" multiple files={submission.files} disabled={disabled} onChange={files => setSubmission({ ...submission, files })} />
        <p className="muted">Your description and files are public blockchain records. Review them before submitting.</p>
        <WriteEstimate connection={connection} wallet={wallet} kind="bounty-submission" value={{ bountyId: selected.id, joinId: joined.id, ...submission }} disabled={!submission.description.trim()} />
        <button className="btn btn-primary" type="submit" disabled={disabled || !submission.description.trim()}>{disabled ? 'Saving…' : 'Submit work on-chain'}</button>
      </form>}
      <BountyScoreboard bounty={selected} detail={detail} wallet={wallet} profiles={profiles} disabled={disabled} loading={detailsLoading || !!error} onSave={scores => perform('Scores recorded on-chain', (writer, options) => publishBountyScores(writer, selected, scores, options))} />
      {mine && <BountyCancellation
        bounty={selected} detail={detail} now={now}
        disabled={disabled} loading={detailsLoading || !!error}
        onClose={() => perform('Bounty closed on-chain', (writer, options) => closeBounty(writer, selected, options))}
      />}
      <section><div className="sec-head"><h2>Submissions</h2><span className="count-pill">{detail.submissions.length}</span></div><div className="bounty-submissions">{detail.submissions.map(item => <article className="surface surface-pad" id={`submission-${item.id}`} key={item.id}><div className="sec-head"><h3>{profiles[item.actor]?.name || short(item.actor)}</h3>{detail.award?.recipient === item.actor && <span className="badge badge-green">Winner</span>}</div><p className="bounty-long-text">{item.value.description}</p><div className="attachment-previews">{item.value.files.map((file, index) => <ChainMedia key={index} file={file} />)}</div><div className="opportunity-actions"><a className="sig" href={paystudTxPath(item.signature)}>View submission receipt</a></div></article>)}</div>{!detailsLoading && !detail.submissions.length && <div className="surface empty-state"><Icon name="inbox" size={25} /><strong>No submissions yet</strong><p>Work submitted by admitted entrants will appear here.</p></div>}</section>
      {detail.award && <div className="surface surface-pad bounty-award"><Icon name="star" size={23} /><strong>{amount(selected.value.reward)} USDC awarded to {profiles[detail.award.recipient]?.name || short(detail.award.recipient)}</strong><a className="sig" href={paystudTxPath(detail.award.signature)}>View reward payment</a></div>}
    </>}
  </div>;
}
