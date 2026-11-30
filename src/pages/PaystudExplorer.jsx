import { useCallback, useEffect, useRef, useState } from "react";
import { PublicKey } from "@solana/web3.js";
import { useConnection } from "@solana/wallet-adapter-react";
import { useChain } from "../ChainContext.jsx";
import { fetchOfferAtAddress, isOfferAccountData } from "../solana/program.js";
import { PROGRAM_ID, TOKEN_SYMBOL, addrUrl, fromUnits, short, txUrl } from "../solana/config.js";
import Icon from "../icons.jsx";

const FEED_PAGE_SIZE = 50;

const formatTime = (blockTime, slot) => blockTime
  ? new Date(blockTime * 1000).toLocaleString([], { dateStyle: "medium", timeStyle: "short" })
  : `Slot ${slot}`;

const instructionTitle = (name) => name
  .split("_")
  .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
  .join(" ");

function transactionKeys(transaction) {
  const message = transaction.transaction.message;
  const staticKeys = message.staticAccountKeys || message.accountKeys || [];
  const loaded = transaction.meta?.loadedAddresses;
  return [...staticKeys, ...(loaded?.writable || []), ...(loaded?.readonly || [])];
}

function uniqueKeys(keys) {
  return [...new Map(keys.map((key) => [key.toBase58(), key])).values()];
}

async function fetchAccountInfoMap(connection, keys) {
  const unique = uniqueKeys(keys);
  const infos = [];
  for (let index = 0; index < unique.length; index += 100) {
    const batch = await connection.getMultipleAccountsInfo(unique.slice(index, index + 100), "confirmed");
    infos.push(...batch);
  }
  return new Map(unique.map((key, index) => [key.toBase58(), infos[index]]));
}

function decodeInstructions(transaction, keys, program) {
  const message = transaction.transaction.message;
  const instructions = message.compiledInstructions || message.instructions || [];
  return instructions.map((instruction, index) => {
    const accountIndexes = Array.from(instruction.accountKeyIndexes || instruction.accounts || []);
    const accountMetas = accountIndexes.map((accountIndex) => ({
      pubkey: keys[accountIndex],
      isSigner: message.isAccountSigner(accountIndex),
      isWritable: message.isAccountWritable(accountIndex),
    }));
    const programId = keys[instruction.programIdIndex];
    let decoded = null;
    let decodeError = "";
    if (programId?.equals(PROGRAM_ID)) {
      try {
        decoded = program.coder.instruction.decode(instruction.data, "base58");
      } catch (error) {
        decodeError = error?.message || String(error);
      }
    }

    let formatted = null;
    if (decoded) {
      try {
        formatted = program.coder.instruction.format(decoded, accountMetas);
      } catch (error) {
        decodeError = error?.message || String(error);
      }
    }

    return {
      index,
      programId,
      name: decoded ? instructionTitle(decoded.name) : programId?.equals(PROGRAM_ID) ? "Unrecognized PayStud instruction" : short(programId),
      args: formatted?.args || [],
      accounts: formatted?.accounts || accountMetas.map((account, accountIndex) => ({ ...account, name: `Account ${accountIndex + 1}` })),
      rawData: instruction.data,
      decodeError,
      isPayStud: !!programId?.equals(PROGRAM_ID),
    };
  });
}

function formatTokenAmount(amount, decimals) {
  const negative = amount < 0n;
  const absolute = negative ? -amount : amount;
  const divisor = 10n ** BigInt(decimals);
  const whole = (absolute / divisor).toString();
  const fraction = decimals ? (absolute % divisor).toString().padStart(decimals, "0").replace(/0+$/, "") : "";
  const sign = negative ? "−" : amount > 0n ? "+" : "";
  return `${sign}${whole}${fraction ? `.${fraction}` : ""}`;
}

function tokenBalanceChanges(meta, keys) {
  const before = new Map((meta?.preTokenBalances || []).map((balance) => [`${balance.accountIndex}:${balance.mint}`, balance]));
  const after = new Map((meta?.postTokenBalances || []).map((balance) => [`${balance.accountIndex}:${balance.mint}`, balance]));
  const balanceKeys = new Set([...before.keys(), ...after.keys()]);

  return [...balanceKeys].flatMap((key) => {
    const previous = before.get(key);
    const current = after.get(key);
    const decimals = current?.uiTokenAmount.decimals ?? previous?.uiTokenAmount.decimals ?? 0;
    const amountBefore = BigInt(previous?.uiTokenAmount.amount || "0");
    const amountAfter = BigInt(current?.uiTokenAmount.amount || "0");
    const change = amountAfter - amountBefore;
    if (change === 0n) return [];
    const accountIndex = Number(key.split(":")[0]);
    return [{
      owner: current?.owner || previous?.owner || keys[accountIndex]?.toBase58() || "Unknown account",
      mint: current?.mint || previous?.mint,
      decimals,
      amount: formatTokenAmount(change, decimals),
    }];
  });
}

function nativeBalanceChanges(transaction, keys) {
  const meta = transaction.meta;
  if (!meta) return [];
  return keys.flatMap((address, index) => {
    const before = BigInt(meta.preBalances[index] || 0);
    const after = BigInt(meta.postBalances[index] || 0);
    const change = after - before;
    if (change === 0n) return [];
    const value = Number(change) / 1_000_000_000;
    return [{
      address,
      index,
      isSigner: transaction.transaction.message.isAccountSigner(index),
      amount: `${value > 0 ? "+" : ""}${value.toFixed(6)} SOL`,
    }];
  });
}

function TransactionDetails({ details, profiles, onClose }) {
  const { transaction, signature, keys, instructions, offers, nativeChanges, tokenChanges } = details;
  const meta = transaction.meta;
  const signers = keys.filter((_, index) => transaction.transaction.message.isAccountSigner(index));

  return (
    <section className="explorer-transaction-details" aria-label="Transaction details">
      <header className="explorer-detail-header">
        <div>
          <p className="eyebrow">TRANSACTION DETAILS</p>
          <h2>{short(signature)}</h2>
          <span className={`explorer-status${meta?.err ? " is-failed" : ""}`}>{meta?.err ? "Failed" : "Confirmed"}</span>
          <p className="explorer-full-signature">{signature}</p>
        </div>
        <div className="explorer-detail-header-actions">
          <a className="btn btn-sm" href={txUrl(signature)} target="_blank" rel="noreferrer">Open hash in Solana Explorer ↗</a>
          <button className="btn btn-sm" type="button" onClick={onClose}>Back to live transactions</button>
        </div>
      </header>

      <div className="explorer-summary-grid">
        <article className="surface explorer-summary-item"><span>Slot</span><strong>{transaction.slot.toLocaleString()}</strong></article>
        <article className="surface explorer-summary-item"><span>Time</span><strong>{formatTime(transaction.blockTime, transaction.slot)}</strong></article>
        <article className="surface explorer-summary-item"><span>Network fee</span><strong>{meta ? `${(meta.fee / 1_000_000_000).toFixed(6)} SOL` : "Unavailable"}</strong></article>
        <article className="surface explorer-summary-item"><span>Compute units</span><strong>{meta?.computeUnitsConsumed?.toLocaleString() || "Unavailable"}</strong></article>
        <article className="surface explorer-summary-item"><span>Recent blockhash</span><strong className="sig">{short(transaction.transaction.message.recentBlockhash || "")}</strong></article>
      </div>

      {meta?.err && (
        <section className="surface explorer-panel">
          <h3>Execution error</h3>
          <pre className="explorer-logs">{JSON.stringify(meta.err, null, 2)}</pre>
        </section>
      )}

      <section className="surface explorer-panel">
        <div className="explorer-panel-heading">
          <div><p className="eyebrow">WHO SIGNED</p><h3>Users and fee payer</h3></div>
          <span className="muted">{signers.length} signer{signers.length === 1 ? "" : "s"}</span>
        </div>
        <div className="explorer-user-grid">
          <div><span className="explorer-field-label">Fee payer</span><a className="sig" href={addrUrl(keys[0]?.toBase58() || "")} target="_blank" rel="noreferrer">{keys[0]?.toBase58() || "Unavailable"}</a></div>
          {signers.map((signer) => (
            <div key={signer.toBase58()}><span className="explorer-field-label">Signer / user</span><a className="sig" href={addrUrl(signer.toBase58())} target="_blank" rel="noreferrer">{signer.toBase58()}</a></div>
          ))}
        </div>
      </section>

      <section className="surface explorer-panel">
        <div className="explorer-panel-heading">
          <div><p className="eyebrow">WHAT HAPPENED</p><h3>Instructions</h3></div>
          <span className="muted">{instructions.length} instruction{instructions.length === 1 ? "" : "s"}</span>
        </div>
        {instructions.length ? (
          <div className="explorer-instruction-list">
            {instructions.map((instruction) => (
              <details className="explorer-instruction" key={`${instruction.index}-${instruction.programId?.toBase58()}`} open={instruction.isPayStud}>
                <summary>
                  <span className="explorer-instruction-number">{String(instruction.index + 1).padStart(2, "0")}</span>
                  <span><strong>{instruction.name}</strong><small>{instruction.isPayStud ? "PayStud program" : `Program ${short(instruction.programId)}`}</small></span>
                </summary>
                <p className="explorer-program-address">
                  Program ID <a className="sig" href={addrUrl(instruction.programId.toBase58())} target="_blank" rel="noreferrer">{instruction.programId.toBase58()}</a>
                </p>
                {instruction.args.length > 0 && (
                  <div className="explorer-argument-list">
                    {instruction.args.map((argument) => (
                      <div key={argument.name}><span>{instructionTitle(argument.name)}</span><strong>{argument.data}</strong></div>
                    ))}
                  </div>
                )}
                {instruction.decodeError && <p className="muted">Instruction arguments could not be decoded: {instruction.decodeError}</p>}
                <div className="explorer-account-list">
                  {instruction.accounts.map((account, accountIndex) => (
                    <div className="explorer-account-row" key={`${account.pubkey.toBase58()}-${accountIndex}`}>
                      <span>{account.name || `Account ${accountIndex + 1}`}</span>
                      <a className="sig" href={addrUrl(account.pubkey.toBase58())} target="_blank" rel="noreferrer">{account.pubkey.toBase58()}</a>
                      <span className="explorer-account-flags">
                        {account.isSigner && <i>Signer</i>}
                        {account.isWritable && <i>Writable</i>}
                        {!account.isSigner && !account.isWritable && <i>Read only</i>}
                      </span>
                    </div>
                  ))}
                </div>
                <details className="explorer-raw-data"><summary>Raw instruction data</summary><code>{instruction.rawData}</code></details>
              </details>
            ))}
          </div>
        ) : <p className="muted">No top-level instructions were returned for this transaction.</p>}
      </section>

      <section className="surface explorer-panel">
        <div className="explorer-panel-heading">
          <div><p className="eyebrow">PAYMENT FLOW</p><h3>Balance changes</h3></div>
        </div>
        <div className="explorer-balance-section">
          <h4>SOL changes</h4>
          {nativeChanges.length ? nativeChanges.map((change) => (
            <div className="explorer-balance-row" key={`${change.address.toBase58()}-${change.index}`}>
              <span>{change.isSigner ? "User / signer" : "Account"}</span>
              <a className="sig" href={addrUrl(change.address.toBase58())} target="_blank" rel="noreferrer">{change.address.toBase58()}</a>
              <strong className={change.amount.startsWith("+") ? "mint" : "coral"}>{change.amount}</strong>
            </div>
          )) : <p className="muted">No SOL balance changes.</p>}
        </div>
        <div className="explorer-balance-section">
          <h4>Token changes</h4>
          {tokenChanges.length ? tokenChanges.map((change, index) => (
            <div className="explorer-balance-row" key={`${change.owner}-${change.mint}-${index}`}>
              <span>Token account owner</span>
              <a className="sig" href={addrUrl(change.owner)} target="_blank" rel="noreferrer">{change.owner}</a>
              <strong className={change.amount.startsWith("+") ? "mint" : "coral"}>{change.amount} · {short(change.mint)}</strong>
            </div>
          )) : <p className="muted">No token balance changes.</p>}
        </div>
      </section>

      {offers.length > 0 && (
        <section className="surface explorer-panel">
          <div className="explorer-panel-heading">
            <div><p className="eyebrow">PAYSTUD CONTEXT</p><h3>Related tutoring offers</h3></div>
            <span className="muted">Current on-chain state</span>
          </div>
          {offers.map((offer) => (
            <div className="explorer-offer-detail" key={offer.address.toBase58()}>
              <div className="explorer-offer-title"><span className={`explorer-status is-${offer.status}`}>{offer.status}</span><strong>{offer.topic}</strong></div>
              <dl className="explorer-detail-grid">
                <div><dt>Offer ID</dt><dd>{offer.offerId.toString()}</dd></div>
                <div><dt>Price</dt><dd>{fromUnits(offer.price)} {TOKEN_SYMBOL}</dd></div>
                <div><dt>Tutor</dt><dd>{profiles[offer.tutor.toBase58()]?.name || "Tutor"} · {short(offer.tutor)}</dd></div>
                <div><dt>Student</dt><dd>{offer.status === "open" ? "Not booked" : short(offer.student)}</dd></div>
                <div><dt>Scheduled</dt><dd>{formatTime(offer.scheduledAt, offer.scheduledAt)}</dd></div>
                <div><dt>Offer account</dt><dd><a className="sig" href={addrUrl(offer.address.toBase58())} target="_blank" rel="noreferrer">{offer.address.toBase58()}</a></dd></div>
              </dl>
            </div>
          ))}
        </section>
      )}

      <section className="surface explorer-panel">
        <div className="explorer-panel-heading">
          <div><p className="eyebrow">NETWORK TRACE</p><h3>Program logs</h3></div>
          <span className="muted">{meta?.logMessages?.length || 0} entries</span>
        </div>
        {meta?.logMessages?.length ? (
          <details className="explorer-log-details">
            <summary>Show logs</summary>
            <pre className="explorer-logs">{meta.logMessages.join("\n")}</pre>
          </details>
        ) : <p className="muted">No logs were returned for this transaction.</p>}
      </section>
    </section>
  );
}

export default function PaystudExplorer({ signature, onOpenTransaction, onCloseTransaction }) {
  const { connection } = useConnection();
  const { offers: liveOffers, profiles, readProgram } = useChain();
  const [transactions, setTransactions] = useState([]);
  const [before, setBefore] = useState(null);
  const [hasMore, setHasMore] = useState(false);
  const [loadingFeed, setLoadingFeed] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [feedError, setFeedError] = useState("");
  const [query, setQuery] = useState("");
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState("");
  const [searchResult, setSearchResult] = useState(null);
  const [selectedTransaction, setSelectedTransaction] = useState(null);
  const [transactionDetailError, setTransactionDetailError] = useState("");
  const [loadingSignature, setLoadingSignature] = useState("");
  const feedRequestInFlight = useRef(false);
  const lastFeedRefreshAt = useRef(0);
  const transactionRequestInFlight = useRef(false);

  const loadLatest = useCallback(async (background = false) => {
    if (feedRequestInFlight.current || document.hidden) return;
    const now = Date.now();
    if (background && now - lastFeedRefreshAt.current < 15_000) return;
    feedRequestInFlight.current = true;
    lastFeedRefreshAt.current = now;
    try {
      const latest = await connection.getSignaturesForAddress(PROGRAM_ID, { limit: FEED_PAGE_SIZE }, "confirmed");
      setTransactions((current) => {
        const known = new Set(current.map((item) => item.signature));
        return [...latest.filter((item) => !known.has(item.signature)), ...current]
          .sort((a, b) => (b.blockTime || 0) - (a.blockTime || 0));
      });
      setBefore((current) => current || latest[latest.length - 1]?.signature || null);
      setHasMore(latest.length === FEED_PAGE_SIZE);
      setFeedError("");
    } catch (error) {
      setFeedError(`Couldn't load live transactions from devnet. ${error?.message || "Check your connection and try again."}`);
    } finally {
      feedRequestInFlight.current = false;
      setLoadingFeed(false);
    }
  }, [connection]);

  useEffect(() => {
    if (signature) return undefined;
    loadLatest();
    const timer = window.setInterval(() => loadLatest(true), 15_000);
    const onFocus = () => loadLatest(true);
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onFocus);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onFocus);
    };
  }, [loadLatest, signature]);

  useEffect(() => {
    if (signature) return undefined;
    let subscriptionId;
    let debounceId;
    try {
      subscriptionId = connection.onLogs(PROGRAM_ID, () => {
        window.clearTimeout(debounceId);
        debounceId = window.setTimeout(() => loadLatest(true), 500);
      }, "confirmed");
    } catch (error) {
      setFeedError(`Live transaction notifications are unavailable; automatic refresh continues every 15 seconds. ${error?.message || String(error)}`);
    }
    return () => {
      window.clearTimeout(debounceId);
      if (subscriptionId !== undefined) {
        connection.removeOnLogsListener(subscriptionId).catch((error) => {
          console.error("Could not remove PayStud log subscription.", error);
        });
      }
    };
  }, [connection, loadLatest, signature]);

  const loadOlder = async () => {
    if (!before || loadingMore) return;
    setLoadingMore(true);
    setFeedError("");
    try {
      const older = await connection.getSignaturesForAddress(PROGRAM_ID, { limit: FEED_PAGE_SIZE, before }, "confirmed");
      setTransactions((current) => {
        const known = new Set(current.map((item) => item.signature));
        return [...current, ...older.filter((item) => !known.has(item.signature))];
      });
      setBefore(older[older.length - 1]?.signature || null);
      setHasMore(older.length === FEED_PAGE_SIZE);
    } catch (error) {
      setFeedError(`Couldn't load older transactions. ${error?.message || "Try again."}`);
    } finally {
      setLoadingMore(false);
    }
  };

  const openTransaction = useCallback(async (signature) => {
    if (transactionRequestInFlight.current) return;
    transactionRequestInFlight.current = true;
    setLoadingSignature(signature);
    setTransactionDetailError("");
    setSearchError("");
    setSelectedTransaction(null);
    setQuery(signature);

    try {
      const transaction = await connection.getTransaction(signature, {
        commitment: "confirmed",
        maxSupportedTransactionVersion: 0,
      });
      if (!transaction) {
        setTransactionDetailError("Transaction not found on devnet. Check the signature and try again.");
        return;
      }

      const keys = transactionKeys(transaction);
      const accountInfoMap = await fetchAccountInfoMap(connection, keys);
      const offerAddresses = uniqueKeys(keys).filter((address) => {
        const account = accountInfoMap.get(address.toBase58());
        return account?.owner.equals(PROGRAM_ID) && isOfferAccountData(account.data);
      });
      const [relatedOffers, instructions] = await Promise.all([
        Promise.all(offerAddresses.map((address) => fetchOfferAtAddress(readProgram, address))),
        Promise.resolve(decodeInstructions(transaction, keys, readProgram)),
      ]);
      setSelectedTransaction({
        signature,
        transaction,
        keys,
        instructions,
        offers: relatedOffers,
        nativeChanges: nativeBalanceChanges(transaction, keys),
        tokenChanges: tokenBalanceChanges(transaction.meta, keys),
      });
    } catch (error) {
      setTransactionDetailError(`Couldn't load full transaction details. ${error?.message || String(error)}`);
    } finally {
      transactionRequestInFlight.current = false;
      setLoadingSignature("");
    }
  }, [connection, readProgram]);

  useEffect(() => {
    if (!signature) {
      setSelectedTransaction(null);
      setTransactionDetailError("");
      return;
    }
    setQuery(signature);
    openTransaction(signature);
  }, [signature, openTransaction]);

  const search = async (event) => {
    event.preventDefault();
    const value = query.trim();
    if (!value) {
      setSearchError("Enter a transaction signature, offer ID, wallet, or account address.");
      return;
    }
    setSearching(true);
    setSearchError("");
    setTransactionDetailError("");
    setSearchResult(null);
    setSelectedTransaction(null);

    try {
      const matchingOffers = liveOffers.filter((offer) => offer.offerId.toString() === value);
      if (matchingOffers.length) {
        if (signature) onCloseTransaction();
        setSearchResult({ type: "offer-id", offers: matchingOffers });
        return;
      }
      if (value.length > 50) {
        if (value === signature) await openTransaction(value);
        else onOpenTransaction(value);
        return;
      }

      if (signature) onCloseTransaction();
      let address;
      try {
        address = new PublicKey(value);
      } catch {
        setSearchError("Enter a valid Solana transaction signature, offer ID, or wallet/account address.");
        return;
      }
      const [account, signatures] = await Promise.all([
        connection.getAccountInfo(address, "confirmed"),
        connection.getSignaturesForAddress(address, { limit: 25 }, "confirmed"),
      ]);
      const offer = account?.owner.equals(PROGRAM_ID) && isOfferAccountData(account.data)
        ? await fetchOfferAtAddress(readProgram, address)
        : null;
      setSearchResult({ type: "address", address, account, signatures, offer });
    } catch (error) {
      setSearchError(`Couldn't search devnet. ${error?.message || String(error)}`);
    } finally {
      setSearching(false);
    }
  };

  return (
    <div className="paystud-explorer page">
      <header className="explorer-intro">
        <div className="explorer-title-group">
          <span className="explorer-title-icon"><Icon name="layers" size={26} /></span>
          <div><h1>Blockchain explorer</h1>
            <p>Inspect PayStud transactions, participants, instructions, and balance changes.</p>
          </div>
        </div>
        <span className="explorer-network-pill"><i /> Solana Devnet</span>
      </header>

      <section className="surface explorer-search">
        <form onSubmit={search}>
          <label className="field-label" htmlFor="explorer-query">Search by transaction signature, offer ID, wallet, or account address</label>
          <div className="explorer-search-row">
            <input id="explorer-query" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Paste a signature or address" spellCheck="false" />
            <button className="btn btn-primary" type="submit" disabled={searching || !query.trim()}>
              <Icon name="search" size={16} />{searching ? "Searching…" : "Search"}
            </button>
          </div>
          <p className="explorer-search-hint">Search a transaction signature for decoded activity, or an address to view its account and recent transactions.</p>
        </form>
        {searchError && <p className="lookup-error" role="alert">{searchError}</p>}
      </section>

      {transactionDetailError && <p className="lookup-error" role="alert">{transactionDetailError}</p>}
      {loadingSignature && <p className="muted" role="status">Loading full transaction details…</p>}
      {selectedTransaction && <TransactionDetails details={selectedTransaction} profiles={profiles} onClose={onCloseTransaction} />}

      {searchResult?.type === "offer-id" && (
        <section className="explorer-results">
          <div className="explorer-section-heading"><div><p className="eyebrow">SEARCH RESULTS</p><h2>Offer ID</h2></div><span className="explorer-count">{searchResult.offers.length} result{searchResult.offers.length === 1 ? "" : "s"}</span></div>
          <div className="surface explorer-result-list">
            {searchResult.offers.map((offer) => (
              <button className="explorer-tx-row explorer-offer-row" key={offer.address.toBase58()} type="button" onClick={() => setQuery(offer.address.toBase58())}>
                <span className="explorer-status">{offer.status}</span>
                <span className="explorer-tx-main"><strong>{offer.topic}</strong><small>Offer account · {short(offer.address)}</small></span>
                <span className="explorer-row-meta">{fromUnits(offer.price)} {TOKEN_SYMBOL}</span>
                <span className="explorer-row-arrow" aria-hidden="true">→</span>
              </button>
            ))}
          </div>
        </section>
      )}

      {searchResult?.type === "address" && (
        <section className="explorer-results">
          <div className="explorer-section-heading"><div><p className="eyebrow">ADDRESS LOOKUP</p><h2>Account details</h2></div><a className="btn btn-sm" href={addrUrl(searchResult.address.toBase58())} target="_blank" rel="noreferrer">Open in Solana Explorer ↗</a></div>
          <div className="surface explorer-panel">
            <p className="explorer-address-value">{searchResult.address.toBase58()}</p>
            {searchResult.account ? (
              <div className="explorer-summary-grid">
                <article className="surface explorer-summary-item"><span>Owner program</span><strong className="sig">{short(searchResult.account.owner)}</strong></article>
                <article className="surface explorer-summary-item"><span>Balance</span><strong>{(searchResult.account.lamports / 1_000_000_000).toFixed(6)} SOL</strong></article>
                <article className="surface explorer-summary-item"><span>Data size</span><strong>{searchResult.account.data.length.toLocaleString()} bytes</strong></article>
                <article className="surface explorer-summary-item"><span>Executable</span><strong>{searchResult.account.executable ? "Yes" : "No"}</strong></article>
              </div>
            ) : <p className="muted">No account data is currently stored at this address.</p>}
            {searchResult.offer && (
              <div className="explorer-related-offer">
                <span className={`explorer-status is-${searchResult.offer.status}`}>{searchResult.offer.status}</span>
                <strong>{searchResult.offer.topic}</strong>
                <span>{fromUnits(searchResult.offer.price)} {TOKEN_SYMBOL} · Offer ID {searchResult.offer.offerId.toString()}</span>
              </div>
            )}
          </div>
          <div className="explorer-section-heading"><div><p className="eyebrow">ADDRESS ACTIVITY</p><h2>Recent transactions</h2></div><span className="explorer-count">{searchResult.signatures.length}</span></div>
          {searchResult.signatures.length ? (
            <div className="surface explorer-result-list">
              {searchResult.signatures.map((transaction) => (
                <button className="explorer-tx-row" key={transaction.signature} type="button" onClick={() => onOpenTransaction(transaction.signature)} disabled={!!loadingSignature}>
                  <span className={`explorer-status${transaction.err ? " is-failed" : ""}`}>{transaction.err ? "Failed" : "Confirmed"}</span>
                  <span className="explorer-tx-main"><strong>{short(transaction.signature)}</strong><small>Slot {transaction.slot.toLocaleString()}</small></span>
                  <span className="explorer-row-meta">{formatTime(transaction.blockTime, transaction.slot)}</span>
                  <span className="explorer-row-arrow" aria-hidden="true">{loadingSignature === transaction.signature ? "…" : "→"}</span>
                </button>
              ))}
            </div>
          ) : <p className="muted">No recent transactions found for this address.</p>}
        </section>
      )}

      {!signature && <section className="explorer-feed">
        <div className="explorer-section-heading">
          <div><p className="eyebrow">LIVE ON-CHAIN</p><h2>PayStud program transactions</h2></div>
          <span className="explorer-network-pill"><i /> Live · refreshes every 15 seconds</span>
        </div>
        {feedError && <p className="coral" role="alert">{feedError}</p>}
        {loadingFeed && <p className="muted" role="status">Loading transactions from Solana devnet…</p>}
        {!loadingFeed && !feedError && transactions.length === 0 && <p className="muted">No program transactions have been recorded yet.</p>}
        {transactions.length > 0 && (
          <div className="surface explorer-result-list explorer-feed-list">
            {transactions.map((transaction) => (
              <button className="explorer-tx-row" key={transaction.signature} type="button" onClick={() => onOpenTransaction(transaction.signature)} disabled={!!loadingSignature}>
                <span className={`explorer-status${transaction.err ? " is-failed" : ""}`}>{transaction.err ? "Failed" : "Confirmed"}</span>
                <span className="explorer-tx-main"><strong>{short(transaction.signature)}</strong><small>PayStud program · Slot {transaction.slot.toLocaleString()}</small></span>
                <span className="explorer-row-meta">{formatTime(transaction.blockTime, transaction.slot)}</span>
                <span className="explorer-row-arrow" aria-hidden="true">{loadingSignature === transaction.signature ? "…" : "→"}</span>
              </button>
            ))}
          </div>
        )}
        {hasMore && (
          <button className="bc-load-more" type="button" disabled={loadingMore} onClick={loadOlder}>
            {loadingMore ? "Loading…" : "Load older transactions"}
          </button>
        )}
      </section>}
    </div>
  );
}
