import { useEffect, useState } from 'react';
import { PROGRAM_ID, short, addrUrl, paystudTxPath } from '../solana/config.js';
import { formatTime } from '../solana/explorerData.js';
import Icon from '../icons.jsx';
const PROGRAM_NAMES = {
  '11111111111111111111111111111111': 'System program',
  'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA': 'Token program',
  'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL': 'Associated token program',
  'ComputeBudget111111111111111111111111111111': 'Compute budget',
  'MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr': 'Transaction memo'
};
export const programName = address => address?.equals(PROGRAM_ID) ? 'PayStud escrow' : PROGRAM_NAMES[address?.toString()] || short(address || 'Unknown');
export const sol = lamports => (Number(lamports || 0) / 1e9).toLocaleString('en-US', {
  maximumFractionDigits: 9
});
export const clusterSuffix = () => new URLSearchParams(window.location.search).get('cluster') === 'mainnet-beta' ? '?cluster=mainnet-beta' : '';
export const addressPath = address => addrUrl(address) + clusterSuffix();
export const transactionPath = signature => paystudTxPath(signature) + clusterSuffix();
export function CopyButton({
  value,
  label = 'Copy',
  compact = false
}) {
  const [state, setState] = useState('');
  useEffect(() => {
    if (!state) return;
    const timer = setTimeout(() => setState(''), 2500);
    return () => clearTimeout(timer);
  }, [state]);
  async function copy() {
    try {
      await navigator.clipboard.writeText(String(value));
      setState('Copied');
    } catch {
      setState('Copy unavailable');
    }
  }
  return <button type="button" className={'px-copy' + (compact ? ' is-compact' : '')} title={state || label} aria-label={state || label} onClick={copy}>
    <Icon name={state === 'Copied' ? 'check' : 'copy'} size={15} />
    {!compact && <span>
      {state || label}
    </span>}
    <span className="px-sr" role="status">
      {compact && state}
    </span>
  </button>;
}
export function Address({
  value,
  full = false,
  children
}) {
  const address = value?.toString() || '';
  return address ? <a className={'px-address' + (full ? ' is-full' : '')} href={addressPath(address)} title={address}>
    {children || (full ? address : short(address))}
    <Icon name="arrowUpRight" size={12} />
  </a> : <span className="muted">Unavailable</span>;
}
export function Status({
  failed,
  finalized = false
}) {
  return <span className={'px-status' + (failed ? ' is-failed' : '')}>
    <Icon name={failed ? 'help' : 'check'} size={13} />
    {failed ? 'Failed' : finalized ? 'Finalized' : 'Confirmed'}
  </span>;
}
export function Empty({
  title,
  children,
  icon = 'search'
}) {
  return <div className="px-empty">
    <span>
      <Icon name={icon} size={26} />
    </span>
    <h3>
      {title}
    </h3>
    {children && <p>
      {children}
    </p>}
  </div>;
}
export function ActivityTable({
  transactions,
  loading = false,
  error = '',
  filter = 'all',
  onRetry,
  title = 'Latest transactions',
  onFilter
}) {
  const visible = transactions.filter(item => filter === 'all' || (filter === 'failed' ? !!item.err : !item.err));
  return <section className="px-card px-activity" aria-label={title}>
    <header className="px-card-head">
      <div>
        <h2>
          {title}
        </h2>
        <p>Verified activity recorded on Solana</p>
      </div>
      {onRetry && <button className="px-icon-button" type="button" onClick={onRetry} disabled={loading} aria-label="Refresh transactions">
        <Icon name="refresh" size={17} />
      </button>}
    </header>
    {onFilter && <nav className="px-filters" aria-label="Transaction filters">
      {[['all', 'All activity'], ['success', 'Successful'], ['failed', 'Failed']].map(([value, label]) => <button type="button" key={value} onClick={() => onFilter(value)} aria-pressed={filter === value} className={filter === value ? 'is-active' : ''}>
        {label}
        {value === 'all' && <span>
          {transactions.length}
        </span>}
      </button>)}
    </nav>}
    {error && <div className="px-alert" role="alert">
      {error}
    </div>}
    {loading && !transactions.length ? <div className="px-skeleton" role="status" aria-label="Loading transactions">
      {[0, 1, 2, 3, 4].map(index => <div key={index} />)}
    </div> : visible.length ? <div className="px-table-wrap">
      <table className="px-table">
        <thead>
          <tr>
            <th>Transaction</th>
            <th>Status</th>
            <th>Block / slot</th>
            <th>Timestamp</th>
            <th>
              <span className="px-sr">Open transaction</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {visible.map(item => <tr key={item.signature}>
            <td>
              <div className="px-tx-cell">
                <span className={'px-tx-icon' + (item.err ? ' is-failed' : '')}>
                  <Icon name="partner" size={17} />
                </span>
                <div>
                  <a className="px-hash" href={transactionPath(item.signature)} title={item.signature}>{item.signature.slice(0, 10)}…{item.signature.slice(-8)}</a>
                  <small>
                    {item.memo?.includes('paystud:book:') ? 'Book Loop activity' : 'On-chain transaction'}
                  </small>
                </div>
              </div>
            </td>
            <td>
              <Status failed={!!item.err} finalized={item.confirmationStatus === 'finalized'} />
            </td>
            <td className="px-mono">
              {item.slot.toLocaleString()}
            </td>
            <td className="px-time">
              {formatTime(item.blockTime, item.slot)}
            </td>
            <td>
              <a href={transactionPath(item.signature)} className="px-row-link" aria-label={'View transaction ' + item.signature}>
                <Icon name="arrowUpRight" size={17} />
              </a>
            </td>
          </tr>)}
        </tbody>
      </table>
    </div> : <Empty title={filter === 'failed' ? 'No failed transactions in this view' : 'No transactions found'}>New activity will appear here after confirmation.</Empty>}
  </section>;
}
