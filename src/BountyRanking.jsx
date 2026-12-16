import { useEffect, useState } from 'react';
import { bountyPrizePlan, draftPrizePlan, ordinal, rankScores, validateScores } from '../shared/bountyRanking.js';
import { paystudAddrPath, paystudTxPath, short } from './solana/config.js';
import Icon from './icons.jsx';

const amount = value => (value / 1000000).toLocaleString([], { maximumFractionDigits: 6 });
const label = tier => tier.from === tier.to ? `${ordinal(tier.from)} place` : `${ordinal(tier.from)}–${ordinal(tier.to)} place`;

export function PrizeEditor({ rows, maxEntries, onChange, disabled }) {
  let plan;
  let error;
  try {
    plan = draftPrizePlan(rows, maxEntries);
  } catch (cause) {
    error = cause.message;
  }
  const update = (index, patch) => onChange(rows.map((row, position) =>
    position === index ? { ...row, ...patch } : row
  ));
  const addWinner = () => {
    const lastPosition = Math.max(...rows.map(row => Number(row.mode === 'range' ? row.to : row.from) || 1));
    const next = Math.min(Number(maxEntries) || 1, lastPosition + 1);
    onChange([...rows, {
      id: crypto.randomUUID(),
      mode: next > 20 ? 'range' : 'single',
      from: String(next),
      to: String(next),
      amount: '',
    }]);
  };

  return <fieldset className="bounty-prize-editor" disabled={disabled}>
    <legend>Winner distribution</legend>
    <p className="muted">Choose a position or a custom range. Each position in a range receives the same prize.</p>
    <div className="bounty-prize-rows">
      {rows.map((row, index) => {
        let allocation;
        try {
          allocation = draftPrizePlan([row], maxEntries);
        } catch { /* Show the combined validation below the editor. */ }
        return <div className="bounty-prize-row" key={row.id}>
          <label className="bounty-prize-position-picker">
            Position or range
            <select
              aria-label={`Position ${index + 1}`}
              value={row.mode === 'range' ? 'range' : row.from}
              onChange={event => {
                const selected = event.target.value;
                update(index, selected === 'range'
                  ? { mode: 'range', to: String(Math.max(Number(row.from) || 1, Number(row.to) || 1)) }
                  : { mode: 'single', from: selected, to: selected });
              }}
            >
              <option value="range">Custom range</option>
              <optgroup label="Single position">
                {Array.from({ length: 20 }, (_, position) =>
                  <option key={position} value={position + 1}>{ordinal(position + 1)} place</option>
                )}
              </optgroup>
            </select>
          </label>
          <label>
            USDC per winner
            <input
              aria-label={`Prize per winner ${index + 1}`}
              type="number"
              min="0.000001"
              max="1000000"
              step="0.000001"
              required
              value={row.amount}
              onChange={event => update(index, { amount: event.target.value })}
            />
          </label>
          <button
            className="btn btn-sm bounty-prize-remove"
            type="button"
            aria-label={`Remove prize tier ${index + 1}`}
            disabled={disabled || rows.length === 1}
            onClick={() => onChange(rows.filter((_, position) => position !== index))}
          >
            <Icon name="trash" size={16} />
          </button>
          {row.mode === 'range' && <div className="bounty-prize-range">
            <label>
              From position
              <input
                aria-label={`First position ${index + 1}`}
                type="number"
                min="1"
                max={maxEntries}
                step="1"
                required
                value={row.from}
                onChange={event => update(index, { from: event.target.value })}
              />
            </label>
            <span className="bounty-range-divider" aria-hidden="true">to</span>
            <label>
              Through position
              <input
                aria-label={`Last position ${index + 1}`}
                type="number"
                min={row.from || 1}
                max={maxEntries}
                step="1"
                required
                value={row.to}
                onChange={event => update(index, { to: event.target.value })}
              />
            </label>
          </div>}
          {allocation && <div className="bounty-tier-allocation">
            <span>{allocation.winners} {allocation.winners === 1 ? 'winner' : 'winners'}</span>
            <span>{amount(allocation.total)} USDC allocated</span>
          </div>}
        </div>;
      })}
    </div>
    <button className="btn btn-sm" type="button" disabled={rows.length >= 100} onClick={addWinner}>
      <Icon name="plus" size={16} />Add winner
    </button>
    {error
      ? <p className="bounty-validation" role="status">{error}</p>
      : <div className="bounty-prize-total">
        <span>{plan.winners.toLocaleString()} winning positions</span>
        <strong>{amount(plan.total)} <small>USDC total prize pool</small></strong>
      </div>}
  </fieldset>;
}

export function PrizeBreakdown({ value, compact = false }) {
  const plan = bountyPrizePlan(value);
  return <section className={`bounty-prizes${compact ? ' is-compact' : ''}`} aria-label="Prize distribution">
    {!compact && <div className="sec-head"><h2>Prize distribution</h2><span className="muted">{plan.winners.toLocaleString()} winning {plan.winners === 1 ? 'position' : 'positions'}</span></div>}
    <div className="bounty-prize-grid">{(compact ? plan.prizes.slice(0, 3) : plan.prizes).map(tier => <div className={`bounty-prize-card${tier.from === 1 ? ' is-first' : ''}`} key={tier.from}>
      <span className="bounty-prize-position"><Icon name={tier.from === 1 ? 'star' : 'users'} size={18} />{label(tier)}</span>
      <strong>{amount(tier.amount)} <small>USDC{tier.from !== tier.to ? ' each' : ''}</small></strong>
      {!compact && tier.from !== tier.to && <span className="muted">{tier.to - tier.from + 1} winners · {amount(tier.amount * (tier.to - tier.from + 1))} USDC allocated</span>}
    </div>)}</div>
    {compact && plan.prizes.length > 3 && <span className="muted">+{plan.prizes.length - 3} more prize tiers</span>}
  </section>;
}

function ReviewWindow({ endsAt }) {
  const [now, setNow] = useState(Date.now() / 1000);
  useEffect(() => {
    if (!endsAt) return;
    const timer = window.setInterval(() => setNow(Date.now() / 1000), 1000);
    return () => window.clearInterval(timer);
  }, [endsAt]);
  const remaining = Math.max(0, Math.ceil(endsAt - now));
  const hours = Math.floor(remaining / 3600);
  const minutes = Math.floor(remaining % 3600 / 60);
  const seconds = remaining % 60;
  return <div className="bounty-review-window" role="status">
    <div className="bounty-review-icon"><Icon name="clock" size={25} /></div>
    <div><strong>{remaining ? 'Creator review window' : 'Scores are locked'}</strong><p>{remaining ? 'Scores and disqualifications can be revised until the countdown ends.' : 'The public leaderboard is final.'}</p><span>Closes {new Date(endsAt * 1000).toLocaleString()}</span></div>
    <time className="bounty-countdown" dateTime={new Date(endsAt * 1000).toISOString()}>{[hours, minutes, seconds].map(part => String(part).padStart(2, '0')).join(' · ')}</time>
  </div>;
}

export function BountyScoreboard({ bounty, detail, wallet, profiles, disabled, loading, onSave }) {
  const [rows, setRows] = useState([]);
  const [now, setNow] = useState(Date.now() / 1000);
  const [savedId, setSavedId] = useState(null);
  const submissionKey = detail.submissions.map(item => `${item.actor}:${item.id}`).join('|');
  const scoreboardId = detail.scoreboard?.id || null;
  useEffect(() => {
    const saved = new Map((detail.scoreboard?.value.scores || []).map(row => [row.wallet, row]));
    setRows(detail.submissions.map(item => saved.get(item.actor) || { wallet: item.actor, submissionId: item.id, score: '', disqualified: false, reason: '' }));
    setSavedId(scoreboardId);
  }, [bounty.id, submissionKey, scoreboardId]);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now() / 1000), 1000);
    return () => window.clearInterval(timer);
  }, []);
  const mine = bounty.actor === wallet;
  const ended = now >= bounty.value.deadline;
  const final = !!detail.reviewEndsAt && now >= detail.reviewEndsAt;
  const editable = mine && ended && !final && !detail.closed;
  const update = (index, patch) => setRows(current => current.map((row, position) => position === index ? { ...row, ...patch } : row));
  let scores;
  let validation;
  try {
    scores = validateScores(rows.map(row => ({ ...row, score: row.disqualified ? 0 : row.score === '' ? NaN : Number(row.score) })), detail.submissions);
  } catch (cause) { validation = cause.message; }
  const { prizes } = bountyPrizePlan(bounty.value);
  const preview = scores ? rankScores(scores, detail.submissions, prizes) : [];
  const leaderboard = detail.leaderboard || [];
  const dirty = !detail.scoreboard || JSON.stringify(scores) !== JSON.stringify(validateScores(detail.scoreboard.value.scores, detail.submissions));
  const payoutTotal = leaderboard.reduce((sum, row) => sum + row.prize, 0);
  if (detail.cancellation) return null;
  return <section className="bounty-results" aria-label={mine ? 'Creator dashboard' : 'Campaign leaderboard'}>
    {mine && <div className="surface surface-pad bounty-creator-dashboard">
      <div className="sec-head"><div><span className="bounty-eyebrow">Campaign management</span><h2>Creator dashboard</h2></div><Icon name="shield" size={26} /></div>
      <div className="bounty-dashboard-stats"><div><span>Participants</span><strong>{detail.joins.length}<small> / {bounty.value.maxEntries}</small></strong></div><div><span>Submissions</span><strong>{detail.submissions.length}</strong></div><div><span>Prize pool</span><strong>{amount(bounty.value.reward)} <small>USDC</small></strong></div><div><span>Escrow funding</span><strong className={bounty.value.escrow ? 'bounty-funded' : 'bounty-unfunded'}>{bounty.value.escrow ? 'Funded' : 'Legacy'}</strong></div></div>
      {!ended && <p className="muted">Scoring opens {new Date(bounty.value.deadline * 1000).toLocaleString()}. Review incoming submissions below. Your prize pool stays locked in escrow until the review window ends.</p>}
    </div>}
    {detail.reviewEndsAt && <ReviewWindow endsAt={detail.reviewEndsAt} />}
    {mine && ended && !detail.award && <form className="surface surface-pad bounty-score-form" onSubmit={async event => {
      event.preventDefault();
      if (scores && editable && !loading && savedId === scoreboardId) await onSave(scores);
    }}>
      <div className="sec-head"><div><span className="bounty-eyebrow">{final ? 'Final results' : detail.scoreboard ? '20-hour review' : 'Campaign ended'}</span><h2>{final ? 'Scoring complete' : 'Score the submissions'}</h2></div><span className="badge">{detail.submissions.length} wallets</span></div>
      <p className="muted">Rankings follow the highest score. Ties use the earliest submission slot, then wallet address. The first published scoreboard starts one 20-hour review window. Edits keep the original deadline.</p>
      <div className="bounty-score-list">{rows.map((row, index) => <div className={`bounty-score-row${row.disqualified ? ' is-disqualified' : ''}`} key={row.wallet}>
        <div className="bounty-score-identity"><strong>{profiles[row.wallet]?.name || short(row.wallet)}</strong><a href={paystudAddrPath(row.wallet)} className="sig">{row.wallet}</a><a className="text-btn" href={`#submission-${row.submissionId}`}>View submission</a></div>
        <label>Score<input aria-label={`Score for ${row.wallet}`} type="number" step="any" min="0" max="1000000000" required={!row.disqualified} disabled={disabled || loading || !editable || row.disqualified} value={row.score} onChange={event => update(index, { score: event.target.value })} /></label>
        <label className="bounty-disqualify"><input type="checkbox" checked={row.disqualified} disabled={disabled || loading || !editable} onChange={event => update(index, { disqualified: event.target.checked })} />Disqualify</label>
        {row.disqualified && <label className="bounty-disqualification-reason">Public reason (optional)<textarea aria-label={`Disqualification reason for ${row.wallet}`} maxLength={1000} disabled={disabled || loading || !editable} value={row.reason} onChange={event => update(index, { reason: event.target.value })} rows={2} /></label>}
      </div>)}</div>
      {editable && !!rows.length && <><p className="muted">{validation || `Projected distribution ${amount(preview.reduce((sum, row) => sum + row.prize, 0))} USDC across ${preview.filter(row => row.prize).length} wallets.`}</p><button className="btn btn-primary" type="submit" disabled={disabled || loading || !!validation || !dirty}>{disabled ? 'Saving scores…' : detail.scoreboard ? 'Update on-chain scores' : 'Publish scores · start 20-hour review'}</button></>}
      {!rows.length && <p className="muted">This campaign received no eligible submissions.</p>}
    </form>}
    {ended && !detail.award && <div className="surface bounty-leaderboard">
      <div className="bounty-leaderboard-heading"><div><span className="bounty-eyebrow">{final ? 'Final standings' : detail.scoreboard ? 'Under review' : 'Awaiting creator scores'}</span><h2>Leaderboard</h2></div><Icon name="star" size={25} /></div>
      {!leaderboard.length ? <div className="empty-state"><Icon name="users" size={25} /><strong>Results will appear here</strong><p>The creator publishes scores after reviewing the submitted work.</p></div> : <>
        <div className="bounty-leaderboard-table"><table><thead><tr><th scope="col">Rank</th><th scope="col">Participant</th><th scope="col">Score</th><th scope="col">Prize</th></tr></thead><tbody>{leaderboard.map(row => <tr key={row.wallet} className={row.disqualified ? 'is-disqualified' : row.rank <= 3 ? `bounty-rank-${row.rank}` : ''}><td><span className="bounty-rank-number">{row.rank ? ordinal(row.rank) : 'DQ'}</span></td><td><a href={paystudAddrPath(row.wallet)}>{profiles[row.wallet]?.name || short(row.wallet)}</a><span className="bounty-leaderboard-wallet">{row.wallet}</span>{row.disqualified && <span className="bounty-dq-reason">{row.reason}</span>}</td><td>{row.disqualified ? '—' : row.score.toLocaleString([], { maximumFractionDigits: 8 })}</td><td>{row.prize ? <strong>{amount(row.prize)} <small>USDC</small></strong> : '—'}</td></tr>)}</tbody></table></div>
        <div className="bounty-results-footer"><span>{final ? 'Final prize allocation' : 'Provisional prize allocation'} <strong>{amount(payoutTotal)} USDC</strong></span><a className="sig" href={paystudTxPath(detail.scoreboard.signature)}>View signed scores <Icon name="external" size={13} /></a></div>
      </>}
      <p className="bounty-funding-notice"><Icon name="lock" size={17} /><span>{bounty.value.escrow ? 'The prize pool is locked in PayStud escrow. Eligible winner payments are released after the 20-hour review window.' : 'This historical campaign predates escrow funding and cannot make automatic prize payouts.'}</span></p>
    </div>}
  </section>;
}
