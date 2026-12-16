import { useEffect, useMemo, useRef, useState } from 'react';
import { Connection, PublicKey, clusterApiUrl } from '@solana/web3.js';
import { useConnection } from '@solana/wallet-adapter-react';
import { useChain } from '../ChainContext.jsx';
import { fetchOfferAtAddress, getProgram, isOfferAccountData } from '../solana/program.js';
import { PROGRAM_ID, PAYMENT_MINT, TOKEN_SYMBOL, fromUnits } from '../solana/config.js';
import { transactionKeys, uniqueKeys, fetchAccountInfoMap, decodeInstructions, nativeBalanceChanges, tokenBalanceChanges } from '../solana/explorerData.js';
import { Address, ActivityTable, CopyButton, Empty, addressPath, transactionPath, sol } from './ExplorerUi.jsx';
import ExplorerTransaction from './ExplorerTransaction.jsx';
import Icon from '../icons.jsx';
import './PaystudExplorer.css';
export default function PaystudExplorer({
  signature = '',
  address = '',
  onOpenTransaction,
  onCloseTransaction,
  onNavigate
}) {
  const {
    connection: walletConnection
  } = useConnection();
  const chain = useChain();
  const mainnet = new URLSearchParams(window.location.search).get('cluster') === 'mainnet-beta';
  const connection = useMemo(() => mainnet ? new Connection(clusterApiUrl('mainnet-beta'), 'confirmed') : walletConnection, [mainnet, walletConnection]);
  const program = useMemo(() => getProgram(connection), [connection]);
  const network = mainnet ? 'Solana Mainnet' : 'Solana Devnet';
  const [transactions, setTransactions] = useState([]);
  const [before, setBefore] = useState(null);
  const [hasMore, setHasMore] = useState(false);
  const [loadingFeed, setLoadingFeed] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [feedError, setFeedError] = useState('');
  const [query, setQuery] = useState(signature || address);
  const [filter, setFilter] = useState('all');
  const [searchError, setSearchError] = useState('');
  const [searchResult, setSearchResult] = useState(null);
  const [details, setDetails] = useState(null);
  const [lookupError, setLookupError] = useState('');
  const [loadingLookup, setLoadingLookup] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);
  const [updated, setUpdated] = useState(null);
  const searchInput = useRef(null);
  const refreshFeed = useRef(() => {});
  const pageGeneration = useRef(0);
  const pendingOfferMatches = useRef(null);
  const offers = [...(chain.offers || []), ...(chain.bookOffers || [])];
  useEffect(() => {
    const shortcut = event => {
      if (event.key === '/' && !event.ctrlKey && !event.metaKey && !event.altKey && !/INPUT|TEXTAREA|SELECT/.test(event.target.tagName) && !event.target.isContentEditable) {
        event.preventDefault();
        searchInput.current?.focus();
      }
    };
    window.addEventListener('keydown', shortcut);
    return () => window.removeEventListener('keydown', shortcut);
  }, []);
  useEffect(() => {
    if (signature || address) return;
    let active = true,
      busy = false,
      lastRefresh = 0,
      firstPage = true;
    const generation = ++pageGeneration.current;
    setTransactions([]);
    setBefore(null);
    setHasMore(false);
    setLoadingFeed(true);
    setFeedError('');
    const refresh = async (background = false) => {
      if (busy || !active || background && (document.hidden || Date.now() - lastRefresh < 15000)) return;
      busy = true;
      lastRefresh = Date.now();
      try {
        const latest = await connection.getSignaturesForAddress(PROGRAM_ID, {
          limit: 50
        }, 'confirmed');
        if (!active) return;
        setTransactions(current => {
          const next = new Map(current.map(item => [item.signature, item]));
          latest.forEach(item => next.set(item.signature, item));
          return [...next.values()].sort((a, b) => b.slot - a.slot);
        });
        if (firstPage) {
          setBefore(latest.at(-1)?.signature || null);
          setHasMore(latest.length === 50);
          firstPage = false;
        }
        setFeedError('');
        setUpdated(new Date());
      } catch (error) {
        if (active) setFeedError('Could not load transactions. ' + error.message);
      } finally {
        busy = false;
        if (active) setLoadingFeed(false);
      }
    };
    refreshFeed.current = () => refresh();
    refresh();
    const timer = setInterval(() => refresh(true), 15000);
    const focus = () => refresh(true);
    window.addEventListener('focus', focus);
    document.addEventListener('visibilitychange', focus);
    return () => {
      active = false;
      if (pageGeneration.current === generation) pageGeneration.current++;
      clearInterval(timer);
      window.removeEventListener('focus', focus);
      document.removeEventListener('visibilitychange', focus);
    };
  }, [connection, signature, address]);
  useEffect(() => {
    let active = true;
    ++pageGeneration.current;
    setQuery(signature || address);
    setDetails(null);
    setSearchResult(pendingOfferMatches.current);
    pendingOfferMatches.current = null;
    setLookupError('');
    setSearchError('');
    setFeedError('');
    if (!signature && !address) {
      setLoadingLookup(false);
      return () => {
        active = false;
      };
    }
    setLoadingLookup(true);
    (async () => {
      try {
        if (signature) {
          if (!/^[1-9A-HJ-NP-Za-km-z]{64,88}$/.test(signature)) throw new Error('Enter a valid Solana transaction signature.');
          const transaction = await connection.getTransaction(signature, {
            commitment: 'confirmed',
            maxSupportedTransactionVersion: 0
          });
          if (!transaction) throw new Error('Transaction not found on ' + network + '. It may still be confirming.');
          const keys = transactionKeys(transaction);
          const result = {
            signature,
            transaction,
            keys,
            instructions: decodeInstructions(transaction, keys, program),
            offers: [],
            nativeChanges: nativeBalanceChanges(transaction, keys),
            tokenChanges: tokenBalanceChanges(transaction.meta, keys),
            program,
            connection,
            network
          };
          if (!active) return;
          setDetails(result);
          setLoadingLookup(false);
          const [statusResult, accountResult] = await Promise.allSettled([connection.getSignatureStatuses([signature], {
            searchTransactionHistory: true
          }), fetchAccountInfoMap(connection, keys)]);
          result.status = statusResult.status === 'fulfilled' ? statusResult.value.value[0] : null;
          if (accountResult.status === 'fulfilled') {
            const addresses = uniqueKeys(keys).filter(key => {
              const account = accountResult.value.get(key.toString());
              return account?.owner.equals(PROGRAM_ID) && isOfferAccountData(account.data);
            });
            const related = await Promise.allSettled(addresses.map(key => fetchOfferAtAddress(program, key)));
            result.offers = related.filter(item => item.status === 'fulfilled').map(item => item.value);
            result.relatedError = related.some(item => item.status === 'rejected');
          } else result.relatedError = true;
          if (active) setDetails({
            ...result
          });
        } else {
          const key = new PublicKey(address);
          const [account, activity] = await Promise.all([connection.getAccountInfo(key, 'confirmed'), connection.getSignaturesForAddress(key, {
            limit: 25
          }, 'confirmed')]);
          let offer = null;
          if (account?.owner.equals(PROGRAM_ID) && isOfferAccountData(account.data)) offer = await fetchOfferAtAddress(program, key);
          if (active) setSearchResult({
            type: 'address',
            address: key,
            account,
            signatures: activity,
            offer,
            hasMore: activity.length === 25
          });
        }
      } catch (error) {
        if (active) setLookupError(error.message || 'This record could not be loaded.');
      } finally {
        if (active) setLoadingLookup(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [signature, address, connection, program, network, refreshKey]);
  async function loadOlder() {
    if (loadingMore) return;
    const generation = pageGeneration.current;
    const account = searchResult?.type === 'address' ? searchResult : null;
    const cursor = account ? account.signatures.at(-1)?.signature : before;
    if (!cursor) return;
    setLoadingMore(true);
    try {
      const older = await connection.getSignaturesForAddress(account?.address || PROGRAM_ID, {
        limit: 25,
        before: cursor
      }, 'confirmed');
      if (generation !== pageGeneration.current) return;
      if (account) setSearchResult(current => current?.address?.equals(account.address) ? {
        ...current,
        signatures: [...new Map([...current.signatures, ...older].map(item => [item.signature, item])).values()],
        hasMore: older.length === 25
      } : current);else if (generation === pageGeneration.current) {
        setTransactions(current => [...new Map([...current, ...older].map(item => [item.signature, item])).values()]);
        setBefore(older.at(-1)?.signature || null);
        setHasMore(older.length === 25);
      }
    } catch (error) {
      if (generation === pageGeneration.current) setFeedError('Could not load older transactions. ' + error.message);
    } finally {
      setLoadingMore(false);
    }
  }
  function navigateLink(event) {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const link = event.target.closest('a[href]');
    if (!link || link.target === '_blank' || !onNavigate) return;
    const url = new URL(link.href);
    if (url.origin === location.origin && /^\/paystud-explorer(?:\/|$)/i.test(url.pathname)) {
      event.preventDefault();
      onNavigate(url.pathname + url.search);
    }
  }
  function search(event) {
    event.preventDefault();
    setSearchError('');
    const value = query.trim();
    if (!value) {
      setSearchError('Enter a transaction signature, wallet, account address, or offer ID.');
      return;
    }
    const matches = mainnet ? [] : offers.filter(offer => offer.offerId.toString() === value);
    if (matches.length) {
      const result = { type: 'offer-id', offers: matches };
      if (signature || address) {
        pendingOfferMatches.current = result;
        onCloseTransaction();
      } else {
        setSearchResult(result);
      }
      return;
    }
    if (/^[1-9A-HJ-NP-Za-km-z]{64,88}$/.test(value)) {
      if (value === signature) setRefreshKey(key => key + 1);else if (onNavigate) onNavigate(transactionPath(value));else onOpenTransaction(value);
      return;
    }
    try {
      const key = new PublicKey(value);
      if (key.toString() === address) setRefreshKey(key => key + 1);else if (onNavigate) onNavigate(addressPath(key.toString()));else window.location.assign(addressPath(key.toString()));
    } catch {
      setSearchError(/^\d+$/.test(value) ? 'No PayStud offer found for that ID.' : 'Enter a valid Solana transaction signature or account address.');
    }
  }
  const successful = transactions.filter(item => !item.err).length;
  const latestSlot = transactions[0]?.slot;
  const openOffers = mainnet ? null : offers.filter(offer => offer.status === 'open').length;
  const chart = Array.from({
    length: 12
  }, (_, index) => {
    const end = Date.now() / 1000 - (11 - index) * 7200;
    return transactions.filter(item => item.blockTime > end - 7200 && item.blockTime <= end).length;
  });
  const chartMax = Math.max(...chart, 1);
  const accountResult = searchResult?.type === 'address' ? searchResult : null;
  return <div className={'px-explorer' + (signature || address ? ' is-detail' : '')} onClick={navigateLink}>
    <header className="px-hero">
      <div className="px-hero-top">
        <a href="/Paystud-Explorer" className="px-explorer-brand"><Icon name="layers" size={19} />PayStud Explorer</a>
        <span className="px-network">
          <i />
          {network}
        </span>
      </div>
      <div className="px-hero-copy">
        <h1>Explore the PayStud<br />blockchain.</h1>
        <p>Follow payments, books, and learning rewards on Solana.</p>
      </div>
      <div className="px-orbit" aria-hidden="true">
        <div />
        <div />
        <span>
          <Icon name="layers" size={65} />
        </span>
        <i />
        <b />
      </div>
      <form className="px-search" onSubmit={search}>
        <label htmlFor="explorer-query" className="px-sr">Search transactions, addresses, or offer IDs</label>
        <Icon name="search" size={21} />
        <input id="explorer-query" ref={searchInput} value={query} onChange={event => setQuery(event.target.value)} placeholder="Search transaction, wallet, account, or offer ID" spellCheck="false" autoComplete="off" />
        <kbd>/</kbd>
        <button type="submit">Search<Icon name="arrow" size={17} /></button>
      </form>
    </header>
    {searchError && <div className="px-alert" role="alert">
      {searchError}
    </div>}
    {(signature || address) && <div className="px-breadcrumb">
      <a href="/Paystud-Explorer"><Icon name="back" size={15} />Explorer</a>
      <Icon name="chevron" size={12} />
      <span>
        {signature ? 'Transaction' : 'Account details'}
      </span>
      <button type="button" className="px-icon-button" onClick={() => setRefreshKey(key => key + 1)} disabled={loadingLookup} aria-label="Refresh record">
        <Icon name="refresh" size={16} />
      </button>
    </div>}
    {loadingLookup && <div className="px-card px-loading" role="status"><span className="px-spinner" />Loading blockchain record…</div>}
    {lookupError && <div className="px-card">
      <Empty title="Record unavailable">
        {lookupError}
      </Empty>
      <div className="px-centered">
        <button type="button" className="px-secondary" onClick={() => setRefreshKey(key => key + 1)}><Icon name="refresh" size={16} />Try again</button>
      </div>
    </div>}
    {details && <ExplorerTransaction key={details.signature} details={details} profiles={chain.profiles || {}} />}
    {searchResult?.type === 'offer-id' && <section className="px-card">
      <header className="px-card-head">
        <h2>Matching offers</h2>
        <span className="px-count">
          {searchResult.offers.length}
        </span>
      </header>
      <div className="px-related">
        {searchResult.offers.map(offer => <article key={offer.address.toString()}>
          <div>
            <h3>
              {offer.topic.replace(/^BookLoop:/, '')}
            </h3>
            <Address value={offer.address} />
          </div>
          <strong>
            {fromUnits(offer.price)}{' '}{TOKEN_SYMBOL}
          </strong>
        </article>)}
      </div>
    </section>}
    {accountResult && <section className="px-account-view">
      <header className="px-detail-heading">
        <div>
          <div className="px-overline">
            {accountResult.offer?.topic.startsWith('BookLoop:') ? 'BOOK LOOP' : accountResult.account?.executable ? 'PROGRAM' : 'ACCOUNT'}
          </div>
          <h2>
            {accountResult.offer ? accountResult.offer.topic.replace(/^BookLoop:/, '') : 'Account details'}
          </h2>
          <p>Current state and recent on-chain activity</p>
        </div>
        <CopyButton value={accountResult.address} label="Copy address" />
      </header>
      <div className="px-signature">
        <Icon name="wallet" size={20} />
        <code>
          {accountResult.address.toString()}
        </code>
        <CopyButton value={window.location.href} compact label="Copy account link" />
      </div>
      <section className="px-card">
        <dl className="px-facts">
          <div>
            <dt>SOL balance</dt>
            <dd className="px-account-balance">
              {sol(accountResult.account?.lamports)}{' '}<small>SOL</small>
            </dd>
          </div>
          <div>
            <dt>Owner program</dt>
            <dd>
              {accountResult.account ? <Address value={accountResult.account.owner} full /> : 'No account data currently stored'}
            </dd>
          </div>
          <div>
            <dt>Data size</dt>
            <dd>{accountResult.account?.data.length.toLocaleString() || 0} bytes</dd>
          </div>
          <div>
            <dt>Executable</dt>
            <dd>
              {accountResult.account?.executable ? 'Yes' : 'No'}
            </dd>
          </div>
          {accountResult.offer && <>
            <div>
              <dt>Current offer state</dt>
              <dd>
                <span className="px-count">
                  {accountResult.offer.status}
                </span>
              </dd>
            </div>
            <div>
              <dt>Contribution / price</dt>
              <dd>
                {fromUnits(accountResult.offer.price)}{' '}{TOKEN_SYMBOL}
              </dd>
            </div>
            <div>
              <dt>Giver / tutor</dt>
              <dd>
                <Address value={accountResult.offer.tutor} full />
              </dd>
            </div>
            <div>
              <dt>Offer ID</dt>
              <dd className="px-mono">
                {accountResult.offer.offerId.toString()}
              </dd>
            </div>
          </>}
        </dl>
      </section>
      <ActivityTable transactions={accountResult.signatures} title="Account transactions" error={feedError} />
      {accountResult.hasMore && <div className="px-centered">
        <button className="px-secondary" type="button" onClick={loadOlder} disabled={loadingMore}>
          {loadingMore ? 'Loading…' : 'Load older transactions'}
          <Icon name="chevron" size={15} />
        </button>
      </div>}
    </section>}
    {!signature && !address && <>
      <div className="px-stats">
        {[['Transactions loaded', loadingFeed ? '—' : transactions.length.toLocaleString(), 'partner', 'PayStud program activity'], ['Successful', loadingFeed ? '—' : successful.toLocaleString(), 'shield', transactions.length ? (successful / transactions.length * 100).toFixed(1) + '% of loaded transactions' : 'Confirmed executions'], ['Latest block / slot', latestSlot?.toLocaleString() || '—', 'layers', 'From the latest loaded transaction'], ['Open offers', openOffers === null ? '—' : openOffers.toLocaleString(), 'book', 'Tutoring and Book Loop']].map(([label, value, icon, caption]) => <article className="px-stat" key={label}>
          <span>
            <Icon name={icon} size={17} />
            {label}
          </span>
          <strong>
            {value}
          </strong>
          <small>
            {caption}
          </small>
        </article>)}
      </div>
      <div className="px-dashboard">
        <div>
          <div className="px-section-title">
            <div>
              <span className="px-live-dot" />
              <h2>On-chain activity</h2>
            </div>
            <span className="px-muted">
              {updated ? 'Updated ' + updated.toLocaleTimeString([], {
                hour: '2-digit',
                minute: '2-digit'
              }) : 'Connecting to Solana'}
            </span>
          </div>
          <ActivityTable transactions={transactions} loading={loadingFeed} error={feedError} filter={filter} onFilter={setFilter} onRetry={() => refreshFeed.current()} />
          {hasMore && <div className="px-centered">
            <button type="button" className="px-secondary" onClick={loadOlder} disabled={loadingMore}>
              {loadingMore ? 'Loading…' : 'Load older transactions'}
              <Icon name="chevron" size={15} />
            </button>
          </div>}
        </div>
        <aside className="px-sidebar">
          <section className="px-card">
            <header className="px-card-head">
              <div>
                <h3>Activity pulse</h3>
                <p>Loaded transactions · past 24 hours</p>
              </div>
              <Icon name="bolt" size={18} />
            </header>
            <div className="px-chart" aria-label="Loaded transactions grouped into two-hour periods">
              {chart.map((count, index) => <div key={index} tabIndex={0} aria-label={String(24 - index * 2) + ' to ' + String(22 - index * 2) + ' hours ago, ' + count + ' transactions'} title={count + ' transactions'}>
                <i style={{
                  height: Math.max(count ? 8 : 2, count / chartMax * 100) + '%'
                }} />
              </div>)}
            </div>
            <div className="px-chart-labels">
              <span>24h ago</span>
              <span>Now</span>
            </div>
          </section>
          <section className="px-card">
            <header className="px-card-head">
              <h3>Network details</h3>
              <span className="px-live-dot" />
            </header>
            <dl className="px-network-facts">
              <div>
                <dt>Network</dt>
                <dd>
                  {network}
                </dd>
              </div>
              <div>
                <dt>Program</dt>
                <dd>
                  <Address value={PROGRAM_ID} />
                </dd>
              </div>
              <div>
                <dt>Payment token</dt>
                <dd>
                  <Address value={PAYMENT_MINT}>
                    {TOKEN_SYMBOL}
                  </Address>
                </dd>
              </div>
              <div>
                <dt>Auto refresh</dt>
                <dd>Every 15 seconds</dd>
              </div>
            </dl>
          </section>
          <section className="px-wallet-card">
            <span className="px-wallet-icon">
              <Icon name="wallet" size={22} />
            </span>
            <h3>Your on-chain trail</h3>
            <p>
              {chain.publicKey ? 'View the transactions associated with your connected wallet.' : 'Search any wallet address to inspect its balance and transaction history.'}
            </p>
            {chain.publicKey ? <a href={addressPath(chain.publicKey.toString())}>View my wallet<Icon name="arrowUpRight" size={16} /></a> : <button type="button" onClick={() => searchInput.current?.focus()}>Search a wallet<Icon name="arrow" size={16} /></button>}
          </section>
        </aside>
      </div>
    </>}
    <footer className="px-footer">
      <span><Icon name="shield" size={15} />Data sourced directly from Solana</span>
      <span>
        {network}
        {!mainnet && ' · Test network'}
      </span>
    </footer>
  </div>;
}
