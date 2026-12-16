import { useEffect, useState } from 'react';
import { bountyAddress, readDocument, readDocuments } from '../solana/chainDocuments.js';
import { instructionTitle, transactionInstructions } from '../solana/explorerData.js';
import { ChainMedia } from '../ChainMedia.jsx';
import Icon from '../icons.jsx';

function Payload({ value }) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return <pre className="px-content-text">{JSON.stringify(value, null, 2)}</pre>;
  }
  return (
    <dl className="px-content-fields">
      {Object.entries(value).map(([name, data]) => {
        if (data == null) return null;
        let content;
        if (name === 'banner') {
          content = <div className="px-content-media"><ChainMedia file={data} banner /></div>;
        } else if (name === 'files' && Array.isArray(data)) {
          content = <div className="px-content-media-list">{data.map((file, index) => (
            <div className="px-content-media" key={index}><ChainMedia file={file} /></div>
          ))}</div>;
        } else if (['reward', 'entryFee'].includes(name) && Number.isSafeInteger(data)) {
          content = `${(data / 1e6).toLocaleString([], { maximumFractionDigits: 6 })} USDC`;
        } else if (name === 'deadline' && Number.isSafeInteger(data)) {
          content = new Date(data * 1000).toLocaleString();
        } else {
          content = typeof data === 'object' ? <pre>{JSON.stringify(data, null, 2)}</pre> : String(data);
        }
        return <div key={name}><dt>{instructionTitle(name)}</dt><dd>{content}</dd></div>;
      })}
    </dl>
  );
}

function DocumentContent({ record, details }) {
  const [document, setDocument] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    let active = true;
    setDocument(null);
    setLoading(true);
    setError('');
    const load = async () => {
      if (details.transaction.meta?.err) throw Error('This transaction failed. Its payload was not published.');
      const manifest = { ...record, signature: details.signature, slot: details.transaction.slot, blockTime: details.transaction.blockTime };
      const result = record.op === 'chunk'
        ? (await readDocuments(details.connection, bountyAddress(record.id))).find(item => item.id === record.id)
        : await readDocument(details.connection, manifest);
      if (!result) throw Error('This upload has not been committed yet. Its complete content will appear after publishing finishes.');
      if (active) setDocument(result);
    };
    load()
      .catch(cause => { if (active) setError(cause.message || 'The on-chain content could not be loaded.'); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [record, details.connection, details.signature, details.transaction, revision]);
  return (
    <article className="px-document">
      <header>
        <span className="px-overline">{instructionTitle(document?.kind || record.kind || 'On-chain upload')}</span>
        <code>{record.id}</code>
      </header>
      {loading && <p className="px-muted" role="status">Loading and verifying on-chain content...</p>}
      {error && <div role="status"><p className="px-muted">{error}</p><button className="px-secondary" type="button" onClick={() => setRevision(value => value + 1)}>Retry content</button></div>}
      {!loading && !error && document && <>
        <Payload value={document.value} />
        <details className="px-raw">
          <summary>Raw JSON payload</summary>
          <pre>{JSON.stringify({ kind: document.kind, actor: document.actor, value: document.value }, null, 2)}</pre>
        </details>
      </>}
    </article>
  );
}

function TransactionFields({ args }) {
  return (
    <article className="px-document px-transaction-fields" aria-label="Transaction fields">
      <dl className="px-content-fields">
        {args.map((argument, index) => (
          <div key={`${argument.name}-${index}`}>
            <dt>{instructionTitle(argument.name)}</dt>
            <dd>{String(argument.data)}</dd>
          </div>
        ))}
      </dl>
    </article>
  );
}

function MemoContent({ instruction }) {
  let parsed;
  try {
    parsed = JSON.parse(instruction.memoText.replace(/^paystud:book:v1:/, ''));
  } catch { /* Ordinary memo text is displayed as written. */ }
  return (
    <article className="px-document">
      <header><span className="px-overline">Memo content</span></header>
      {parsed !== undefined ? <Payload value={parsed} /> : <p className="px-content-text">{instruction.memoText}</p>}
    </article>
  );
}

export default function ExplorerContent({ details, instructions = transactionInstructions(details) }) {
  const content = instructions.filter(instruction =>
    instruction.memoText || (instruction.isPayStud && instruction.args.length > 0)
  );
  return (
    <details className="px-card px-transaction-content" open aria-label="Transaction content">
      <summary className="px-card-head px-content-summary" aria-label="Toggle transaction content">
        <div><h3>Transaction content</h3><p>Text, files, and fields attached to this transaction</p></div>
        <span className="px-content-chevron"><Icon name="chevron" size={18} /></span>
      </summary>
      <div className="px-content-body">
        {content.length === 0 && <p className="px-muted" role="status">No user content was attached to this transaction.</p>}
        {content.map(instruction => {
          const key = `${instruction.parent ?? 'top'}-${instruction.index}`;
          if (instruction.chainRecord) return <DocumentContent key={key} record={instruction.chainRecord} details={details} />;
          if (instruction.memoText) return <MemoContent key={key} instruction={instruction} />;
          return <TransactionFields key={key} args={instruction.args} />;
        })}
      </div>
    </details>
  );
}