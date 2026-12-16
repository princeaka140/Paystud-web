import bs58 from 'bs58';
import { decodeChainRecord } from './chainDocuments.js';
import { PROGRAM_ID, short } from "./config.js";



const formatTime = (blockTime, slot) => blockTime
  ? new Date(blockTime * 1000).toLocaleString([], { dateStyle: "medium", timeStyle: "short" })
  : `Slot ${slot}`;

const instructionTitle = (name) => name
  .replace(/([a-z])([A-Z])/g, "$1 $2")
  .split(/[_ ]/)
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
        decoded = program.coder.instruction.decode(typeof instruction.data === "string" ? instruction.data : Buffer.from(instruction.data), "base58");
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

    let memoText = '';
    const memoPrograms = ['MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr', 'Memo1UhkJRfHyvLMcVucJwxXeuD728EqVDDwQDxFMNo'];
    if (memoPrograms.includes(programId?.toBase58())) {
      try { memoText = Buffer.from(typeof instruction.data === 'string' ? bs58.decode(instruction.data) : instruction.data).toString('utf8'); }
      catch { decodeError = 'The memo could not be decoded.'; }
    }
    const signers = keys.filter((_, keyIndex) => message.isAccountSigner(keyIndex)).map(key => key.toBase58());
    return {
      index,
      memoText,
      chainRecord: decodeChainRecord(memoText, signers),
      programId,
      name: decoded ? instructionTitle(decoded.name) : programId?.equals(PROGRAM_ID) ? "Unrecognized PayStud instruction" : short(programId || "Unknown"),
      args: formatted?.args || [],
      accounts: formatted?.accounts || accountMetas.map((account, accountIndex) => ({ ...account, name: `Account ${accountIndex + 1}` })),
      rawData: instruction.data,
      decodeError,
      isPayStud: !!programId?.equals(PROGRAM_ID),
    };
  });
}

function transactionInstructions(details) {
  const message = details.transaction.transaction.message;
  const inner = (details.transaction.meta?.innerInstructions || []).flatMap(group =>
    decodeInstructions({
      transaction: {
        message: {
          instructions: group.instructions,
          isAccountSigner: index => message.isAccountSigner(index),
          isAccountWritable: index => message.isAccountWritable(index),
        },
      },
    }, details.keys, details.program).map(instruction => ({ ...instruction, parent: group.index }))
  );
  return details.instructions.flatMap(instruction => [
    instruction,
    ...inner.filter(item => item.parent === instruction.index),
  ]);
}

function formatTokenAmount(amount, decimals) {
  const negative = amount < 0n;
  const absolute = negative ? -amount : amount;
  const divisor = 10n ** BigInt(decimals);
  const whole = (absolute / divisor).toString();
  const fraction = decimals ? (absolute % divisor).toString().padStart(decimals, "0").replace(/0+$/, "") : "";
  const sign = negative ? "-" : amount > 0n ? "+" : "";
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
      amount: `${formatTokenAmount(change, 9)} SOL`,
    }];
  });
}


export { transactionInstructions, formatTime, instructionTitle, transactionKeys, uniqueKeys, fetchAccountInfoMap, decodeInstructions, formatTokenAmount, tokenBalanceChanges, nativeBalanceChanges };
