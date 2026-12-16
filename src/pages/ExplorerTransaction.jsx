import { useState } from 'react';
import { PAYMENT_MINT, TOKEN_SYMBOL, fromUnits } from '../solana/config.js';
import { transactionInstructions, formatTime, instructionTitle } from '../solana/explorerData.js';
import { Address, CopyButton, Empty, Status, programName, sol } from './ExplorerUi.jsx';
import Icon from '../icons.jsx';
import ExplorerContent from './ExplorerContent.jsx';
export default function ExplorerTransaction({
  details,
  profiles
}) {
  const [section, setSection] = useState('overview');
  const {
    transaction,
    signature,
    keys,
    instructions,
    offers,
    nativeChanges,
    tokenChanges,
    status
  } = details;
  const meta = transaction.meta;
  const message = transaction.transaction.message;
  const signers = keys.filter((_, index) => message.isAccountSigner(index));
  const allInstructions = transactionInstructions(details);
  function download() {
    const blob = new Blob([JSON.stringify({
      network: details.network,
      signature,
      transaction,
      status
    }, (_, value) => typeof value === 'bigint' ? value.toString() : value, 2)], {
      type: 'application/json'
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'paystud-' + signature.slice(0, 12) + '.json';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  const tabs = [['overview', 'Overview'], ['content', 'Content'], ['instructions', 'Instructions', allInstructions.length], ['accounts', 'Accounts', keys.length], ['balances', 'Balance changes', nativeChanges.length + tokenChanges.length], ['logs', 'Program logs']];
  return <section className="px-detail" aria-label="Transaction details">
    <header className="px-detail-heading">
      <div>
        <div className="px-overline">TRANSACTION</div>
        <h2>Transaction details <Status failed={!!meta?.err} finalized={status?.confirmationStatus === 'finalized'} /></h2>
        <p>
          {formatTime(transaction.blockTime, transaction.slot)}
        </p>
      </div>
      <div className="px-actions">
        <a className="px-secondary" href={'https://explorer.solana.com/tx/' + encodeURIComponent(signature) + (details.network === 'Solana Mainnet' ? '' : '?cluster=devnet')} target="_blank" rel="noreferrer">View on Solana <Icon name="external" size={15} /></a>
        <CopyButton value={window.location.href} label="Copy link" />
        <button type="button" className="px-secondary" onClick={download}><Icon name="save" size={15} />Export JSON</button>
      </div>
    </header>
    <div className="px-signature">
      <Icon name="shield" size={20} />
      <code>
        {signature}
      </code>
      <CopyButton value={signature} label="Copy transaction signature" compact />
    </div>
    <div className="px-stats px-detail-stats">
      {[['Block / slot', transaction.slot.toLocaleString(), 'layers'], ['Network fee', meta ? sol(meta.fee) + ' SOL' : 'Unavailable', 'token'], ['Compute units', meta?.computeUnitsConsumed?.toLocaleString() ?? 'Unavailable', 'bolt'], ['Signers', String(signers.length), 'users']].map(([label, value, icon]) => <article className="px-stat" key={label}>
        <span>
          <Icon name={icon} size={16} />
          {label}
        </span>
        <strong>
          {value}
        </strong>
      </article>)}
    </div>
    <nav className="px-tabs" aria-label="Transaction sections">
      {tabs.map(([value, label, count]) => <button type="button" key={value} aria-pressed={section === value} className={section === value ? 'is-active' : ''} onClick={() => setSection(value)}>
        {label}
        {count !== undefined && <span>
          {count}
        </span>}
      </button>)}
    </nav>
    {meta?.err && <div className="px-alert" role="alert">
      <strong>Transaction execution failed</strong>
      <pre>
        {JSON.stringify(meta.err, null, 2)}
      </pre>
    </div>}
    {['overview', 'content'].includes(section) && <ExplorerContent details={details} instructions={allInstructions} />}
    {section === 'overview' && <div className="px-detail-columns">
      <section className="px-card">
        <header className="px-card-head">
          <h3>Transaction overview</h3>
          <Icon name="layers" size={19} />
        </header>
        <dl className="px-facts">
          <div>
            <dt>Status</dt>
            <dd>
              <Status failed={!!meta?.err} finalized={status?.confirmationStatus === 'finalized'} />
            </dd>
          </div>
          <div>
            <dt>Timestamp</dt>
            <dd>
              {transaction.blockTime ? new Date(transaction.blockTime * 1000).toUTCString() : 'Unavailable'}
            </dd>
          </div>
          <div>
            <dt>Fee payer</dt>
            <dd>
              <Address value={keys[0]} full />
              <CopyButton value={keys[0]} compact label="Copy fee payer" />
            </dd>
          </div>
          <div>
            <dt>Transaction version</dt>
            <dd>
              {transaction.version === 0 ? 'Version 0' : 'Legacy'}
            </dd>
          </div>
          <div>
            <dt>Instruction count</dt>
            <dd>{instructions.length} outer · {allInstructions.length - instructions.length} inner</dd>
          </div>
          <div>
            <dt>Recent blockhash</dt>
            <dd>
              <code className="px-break">
                {message.recentBlockhash}
              </code>
              <CopyButton value={message.recentBlockhash} compact label="Copy blockhash" />
            </dd>
          </div>
          <div>
            <dt>Confirmation</dt>
            <dd>
              {status?.confirmationStatus === 'finalized' ? 'Finalized on Solana' : status?.confirmationStatus || 'Confirmed on Solana'}
            </dd>
          </div>
        </dl>
      </section>
      <aside className="px-card">
        <header className="px-card-head">
          <h3>Participants</h3>
          <span className="px-count">
            {signers.length}
          </span>
        </header>
        <div className="px-participants">
          {signers.map((signer, index) => <div key={signer.toString()}>
            <span className="px-avatar">
              <Icon name="wallet" size={19} />
            </span>
            <div>
              <strong>
                {profiles[signer.toString()]?.name || (index === 0 ? 'Fee payer' : 'Signer')}
              </strong>
              <Address value={signer} />
              <small>
                {index === 0 ? 'Signed and paid the network fee' : 'Authorized this transaction'}
              </small>
            </div>
          </div>)}
        </div>
      </aside>
      {!!offers.length && <section className="px-card px-wide">
        <header className="px-card-head">
          <h3>Related PayStud activity</h3>
          <Icon name="book" size={19} />
        </header>
        <div className="px-related">
          {offers.map(offer => <article key={offer.address.toString()}>
            <div>
              <span className="px-overline">
                {offer.topic.startsWith('BookLoop:') ? 'BOOK LOOP' : 'TUTORING'}
              </span>
              <h4>
                {offer.topic.replace(/^BookLoop:/, '')}
              </h4>
              <Address value={offer.address} />
            </div>
            <div>
              <strong>
                {fromUnits(offer.price)}{' '}{TOKEN_SYMBOL}
              </strong>
              <span className="px-label">Current state · {offer.status}</span>
            </div>
          </article>)}
        </div>
      </section>}
      {details.relatedError && <p className="px-muted px-wide" role="status">Related offer accounts could not be loaded.</p>}
    </div>}
    {section === 'instructions' && <section className="px-card">
      <header className="px-card-head">
        <div>
          <h3>Instruction details</h3>
          <p>Programs called and accounts used by this transaction</p>
        </div>
      </header>
      <div className="px-instructions">
        {allInstructions.map((instruction, index) => <details key={index} className={'px-instruction' + (instruction.parent !== undefined ? ' is-inner' : '')} open={instruction.isPayStud}>
          <summary>
            <span className="px-instruction-index">
              {instruction.parent !== undefined ? String(instruction.parent + 1) + '.' + (instruction.index + 1) : String(instruction.index + 1).padStart(2, '0')}
            </span>
            <span>
              <strong>
                {instruction.isPayStud ? instruction.name : programName(instruction.programId)}
              </strong>
              <small>
                {instruction.parent !== undefined ? 'Inner instruction' : instruction.isPayStud ? 'PayStud program' : 'Solana program'}
              </small>
            </span>
            <Icon name="chevron" size={16} />
          </summary>
          <div className="px-instruction-body">
            <div className="px-inline-fact">
              <span>Program</span>
              <Address value={instruction.programId} full />
            </div>
            {instruction.args.length > 0 && <dl className="px-facts">
              {instruction.args.map(argument => <div key={argument.name}>
                <dt>
                  {instructionTitle(argument.name)}
                </dt>
                <dd className="px-break">
                  {String(argument.data)}
                </dd>
              </div>)}
            </dl>}
            {instruction.memoText && <div className="px-memo-text"><h4>Memo content</h4><pre>{instruction.memoText}</pre></div>}
            <h4>Accounts</h4>
            {instruction.accounts.map((account, accountIndex) => <div className="px-instruction-account" key={accountIndex}>
              <span>
                {account.name || 'Account ' + (accountIndex + 1)}
              </span>
              <Address value={account.pubkey} full />
              <span className="px-account-flags">
                {account.isSigner && <i>Signer</i>}
                {account.isWritable && <i>Writable</i>}
              </span>
            </div>)}
            {instruction.decodeError && <p className="px-muted">Instruction data could not be decoded with the current PayStud IDL.</p>}
            <details className="px-raw">
              <summary>Raw instruction data</summary>
              <pre>
                {typeof instruction.rawData === 'string' ? instruction.rawData : Array.from(instruction.rawData || []).map(byte => byte.toString(16).padStart(2, '0')).join(' ') || 'No data'}
              </pre>
            </details>
          </div>
        </details>)}
      </div>
    </section>}
    {section === 'accounts' && <section className="px-card">
      <header className="px-card-head">
        <div>
          <h3>Transaction accounts</h3>
          <p>Balances immediately before and after execution</p>
        </div>
      </header>
      <div className="px-table-wrap">
        <table className="px-table">
          <thead>
            <tr>
              <th>Account</th>
              <th>Permissions</th>
              <th>Before · SOL</th>
              <th>After · SOL</th>
            </tr>
          </thead>
          <tbody>
            {keys.map((key, index) => <tr key={key.toString()}>
              <td>
                <Address value={key} />
                <small className="px-label">
                  {index === 0 ? 'Fee payer' : 'Account ' + (index + 1)}
                </small>
              </td>
              <td>
                <span className="px-account-flags">
                  {message.isAccountSigner(index) && <i>Signer</i>}
                  <i>
                    {message.isAccountWritable(index) ? 'Writable' : 'Read only'}
                  </i>
                </span>
              </td>
              <td className="px-mono">
                {meta ? sol(meta.preBalances[index]) : 'Unavailable'}
              </td>
              <td className="px-mono">
                {meta ? sol(meta.postBalances[index]) : 'Unavailable'}
              </td>
            </tr>)}
          </tbody>
        </table>
      </div>
    </section>}
    {section === 'balances' && <div className="px-balance-sections">
      <section className="px-card">
        <header className="px-card-head">
          <h3>Token balance changes</h3>
          <span className="px-count">
            {tokenChanges.length}
          </span>
        </header>
        {tokenChanges.length ? <div className="px-table-wrap">
          <table className="px-table">
            <thead>
              <tr>
                <th>Owner</th>
                <th>Token mint</th>
                <th>Change</th>
              </tr>
            </thead>
            <tbody>
              {tokenChanges.map((change, index) => <tr key={index}>
                <td>
                  <Address value={change.owner} />
                </td>
                <td>
                  <Address value={change.mint} />
                </td>
                <td className={'px-mono ' + (change.amount.startsWith('-') ? 'px-negative' : 'px-positive')}>
                  {change.amount}{' '}{change.mint === PAYMENT_MINT.toString() ? TOKEN_SYMBOL : 'tokens'}
                </td>
              </tr>)}
            </tbody>
          </table>
        </div> : <Empty title="No token balance changes" icon="token" />}
      </section>
      <section className="px-card">
        <header className="px-card-head">
          <div>
            <h3>SOL balance changes</h3>
            <p>Includes network fees, account funding, and rent</p>
          </div>
        </header>
        {nativeChanges.length ? <div className="px-table-wrap">
          <table className="px-table">
            <thead>
              <tr>
                <th>Account</th>
                <th>Change</th>
              </tr>
            </thead>
            <tbody>
              {nativeChanges.map(change => <tr key={change.address.toString()}>
                <td>
                  <Address value={change.address} />
                </td>
                <td className={'px-mono ' + (change.amount.startsWith('-') ? 'px-negative' : 'px-positive')}>
                  {change.amount}
                </td>
              </tr>)}
            </tbody>
          </table>
        </div> : <Empty title="No SOL balance changes" icon="token" />}
      </section>
    </div>}
    {section === 'logs' && <section className="px-card">
      <header className="px-card-head">
        <div>
          <h3>Program execution logs</h3>
          <p>{meta?.logMessages?.length || 0} log entries</p>
        </div>
        {!!meta?.logMessages?.length && <CopyButton value={meta.logMessages.join('\n')} label="Copy logs" />}
      </header>
      {meta?.logMessages?.length ? <div className="px-logs">
        {meta.logMessages.map((log, index) => <div className={/failed|error/i.test(log) ? 'is-error' : /success$/i.test(log) ? 'is-success' : ''} key={index}>
          <span>
            {String(index + 1).padStart(2, '0')}
          </span>
          <code>
            {log}
          </code>
        </div>)}
      </div> : <Empty title="No program logs available" icon="layers" />}
    </section>}
  </section>;
}
