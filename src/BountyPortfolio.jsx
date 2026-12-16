import { bountyPrizePlan } from '../shared/bountyRanking.js';
import { PrizeBreakdown } from './BountyRanking.jsx';
import { ChainMedia } from './ChainMedia.jsx';
import { paystudAddrPath, paystudTxPath, short } from './solana/config.js';
import Icon from './icons.jsx';

const amount = value => (value / 1000000).toLocaleString([], { maximumFractionDigits: 6 });
const date = value => new Date(value * 1000).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });

export default function BountyPortfolio({ bounty, detail, profiles, now, children }) {
  const { value } = bounty;
  const plan = bountyPrizePlan(value);
  const sponsor = profiles[bounty.actor]?.name || value.sponsorName;
  const ended = now >= value.deadline;
  const status = detail.cancellation ? 'Cancelled' : detail.award ? 'Awarded' : ended ? 'Entries closed' : 'Accepting entries';
  const milestones = [
    ...(bounty.blockTime ? [{ label: 'Campaign published', value: date(bounty.blockTime) }] : []),
    { label: 'Submissions close', value: date(value.deadline) },
    { label: 'Score review', value: detail.reviewEndsAt ? `Until ${date(detail.reviewEndsAt)}` : '20 hours after scores are published' },
  ];

  return <article className="surface bounty-portfolio">
    <header className={`bounty-portfolio-hero${value.banner ? ' has-banner' : ''}`}>
      {value.banner && <ChainMedia file={value.banner} banner />}
      <div className="bounty-portfolio-hero-content">
        <span className="bounty-portfolio-status"><span aria-hidden="true" />{status}</span>
        <h1>{value.title}</h1>
        <a className="bounty-portfolio-sponsor" href={paystudAddrPath(bounty.actor)}>
          <Icon name="users" size={16} />Sponsored by {sponsor}<Icon name="arrowUpRight" size={15} />
        </a>
      </div>
    </header>
    <div className="bounty-portfolio-layout">
      <div className="bounty-portfolio-main">
        <section className="bounty-brief-section">
          <h2>About the bounty</h2>
          <p className="bounty-long-text">{value.description}</p>
        </section>
        <section className="bounty-brief-section bounty-requirements">
          <div className="bounty-section-heading"><Icon name="check" size={20} /><h2>What to submit</h2></div>
          <p className="bounty-long-text">{value.requirement}</p>
        </section>
        <PrizeBreakdown value={value} />
        <section className="bounty-timeline-section">
          <h2>Campaign timeline</h2>
          <ol className="bounty-timeline">
            {milestones.map(milestone => <li key={milestone.label}>
              <span className="bounty-timeline-dot" aria-hidden="true" />
              <div><strong>{milestone.label}</strong><span>{milestone.value}</span></div>
            </li>)}
          </ol>
        </section>
      </div>
      <aside className="bounty-portfolio-aside" aria-label="Campaign overview">
        <div className="bounty-pool-summary">
          <div className="bounty-pool-title"><Icon name="star" size={20} /><span>Total prize pool</span></div>
          <strong className="bounty-pool-amount">{amount(value.reward)} <small>USDC</small></strong>
          <span className="bounty-pool-winners">{plan.winners} winning {plan.winners === 1 ? 'position' : 'positions'}</span>
          <dl className="bounty-campaign-facts">
            <div><dt>Entry fee</dt><dd>{value.entryFee ? `${amount(value.entryFee)} USDC` : 'Free'}</dd></div>
            <div><dt>Submissions</dt><dd>{detail.submissions.length}</dd></div>
            <div><dt>Closes</dt><dd>{date(value.deadline)}</dd></div>
            <div><dt>Escrow status</dt><dd>{value.escrow ? 'Funded' : 'Legacy record'}</dd></div>
          </dl>
          <div className="bounty-entry-progress">
            <div><strong>{detail.joins.length} / {value.maxEntries} entries</strong><span>{Math.max(0, value.maxEntries - detail.joins.length)} places left</span></div>
            <progress max={value.maxEntries} value={detail.joins.length} aria-label="Bounty entry progress" />
          </div>
          {children}
          <p className="bounty-pool-funding"><Icon name="lock" size={15} />{value.escrow ? 'Prize pool locked in PayStud escrow.' : 'This legacy campaign has an unfunded prize pool.'}</p>
          <a className="sig" href={paystudTxPath(bounty.signature)}>View on-chain bounty <Icon name="external" size={13} /></a>
        </div>
        <div className="bounty-creator-card">
          <span className="bounty-sponsor-avatar" aria-hidden="true">{sponsor.slice(0, 1).toUpperCase()}</span>
          <div><span>Campaign creator</span><strong>{sponsor}</strong><a className="sig" href={paystudAddrPath(bounty.actor)}>{short(bounty.actor)}<Icon name="arrowUpRight" size={13} /></a></div>
        </div>
      </aside>
    </div>
  </article>;
}
