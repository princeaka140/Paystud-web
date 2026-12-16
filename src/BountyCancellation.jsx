import { bountyCancellation } from '../shared/bountyRanking.js';
import { paystudTxPath } from './solana/config.js';
import Icon from './icons.jsx';

const amount = value => (value / 1000000).toLocaleString([], { maximumFractionDigits: 6 });
const percent = value => value.toLocaleString([], { maximumFractionDigits: 2 });

export default function BountyCancellation({ bounty, detail, now, disabled, loading, onClose }) {
  if (detail.award) return null;
  if (detail.cancellation) {
    return <section className="surface bounty-cancel-panel" aria-label="Bounty cancellation">
      <div className="bounty-section-heading">
        <Icon name="lock" size={20} />
        <div><h2>Bounty closed</h2><p>This campaign is closed to entries and submissions.</p></div>
      </div>
      <a className="sig" href={paystudTxPath(detail.cancellation.signature)}>View cancellation receipt</a>
    </section>;
  }
  const eligibility = bountyCancellation(bounty, detail, now);
  const conditions = [
    {
      label: 'Entries below 40% of capacity',
      value: `${eligibility.entries} of ${eligibility.capacity} places · ${percent(eligibility.entryPercent)}%`,
      met: eligibility.entriesBelowLimit,
    },
    {
      label: 'Submissions below 30% of joined entries',
      value: `${eligibility.submissions} of ${eligibility.entries} joined entries · ${percent(eligibility.submissionPercent)}%`,
      met: eligibility.submissionsBelowLimit,
    },
    {
      label: 'Campaign younger than 10 days',
      value: eligibility.knownAge
        ? `Cancellation window ends ${new Date(eligibility.closesAt * 1000).toLocaleString()}`
        : 'Checking the on-chain creation time',
      met: eligibility.withinTenDays,
    },
  ];

  return <section className="surface bounty-cancel-panel" aria-label="Bounty cancellation">
    <div className="bounty-section-heading">
      <Icon name="lock" size={20} />
      <div><h2>Close bounty</h2><p>All three conditions must be met at the time of cancellation.</p></div>
    </div>
    <ul className="bounty-cancel-conditions">
      {conditions.map(condition => <li key={condition.label} className={condition.met ? 'is-met' : ''}>
        <Icon name={condition.met ? 'check' : 'lock'} size={17} />
        <div><strong>{condition.label}</strong><span>{condition.value}</span></div>
        <span className="bounty-condition-status">{loading ? 'Checking' : condition.met ? 'Met' : 'Locked'}</span>
      </li>)}
    </ul>
    {loading ? <p className="muted" role="status">Checking finalized campaign records.</p> : eligibility.eligible && bounty.value.escrow && <div className="bounty-cancel-action">
      <div><strong>Escrow refund · {amount(bounty.value.reward)} USDC</strong><p>The funded prize pool returns to your wallet when this close transaction settles.</p></div>
      <button className="btn" type="button" disabled={disabled} onClick={onClose}>
        <Icon name="lock" size={16} />Close bounty
      </button>
    </div>}
    {!loading && eligibility.eligible && !bounty.value.escrow && <p className="bounty-funding-notice"><Icon name="lock" size={17} /><span>This historical bounty cannot be closed because it has no escrow balance.</span></p>}
  </section>;
}
