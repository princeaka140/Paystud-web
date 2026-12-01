import test from "node:test";
import assert from "node:assert/strict";
import { createHash, createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import { AddressLookupTableAccount, AddressLookupTableProgram, ComputeBudgetProgram, Connection, Keypair, Message,
  PublicKey, TransactionInstruction, TransactionMessage, VersionedTransaction } from "@solana/web3.js";
import { decodeTransferCheckedInstruction } from "@solana/spl-token";
import { requestSpec, generateMaterial, validateMaterial } from "../server/study-ai/materials.js";
import { readHtmlActivity } from "../server/study-ai/html-activity.js";
import { estimate } from "../server/study-ai/estimate.js";
import { PricingError, configuredRoute, coversGenerationRetry, estimateStudyPrice, liveEstimate, quoteFromCatalog } from "../server/study-ai/pricing.js";
import { advanceOrder, publicOrder, retryGeneration, reviewMessage } from "../server/study-ai/orders.js";
import { devnetConnection, treasuryReceived, verifySignedPayment } from "../server/study-ai/payments.js";
import { buildStudyPayment, DEFAULT_DEVNET_MINT, studyTokenAccount, studyTokenAmount } from "../shared/studyPayment.js";
import { simulate } from "../shared/studySimulation.js";
import { STUDY_FUNCTION_MS, STUDY_GENERATION_MS, STUDY_RECEIPT_GRACE_MS, remainingGenerationMs } from "../shared/studyTiming.js";
import { handleStudyAi } from "../api/study-ai.js";

const prompt = "Thermal equilibrium means two systems exchange no net heat.";
const settings = { AI_GATEWAY_MODEL: "publisher/study-a" };
const route = { ...configuredRoute(settings), provider: null };
const endpoint = (provider_name, pricing, extra = {}) => ({
  provider_name, pricing, supported_parameters: ["max_tokens", "structured_outputs"], context_length: 32768, ...extra,
});
const modelEntry = (pricing, extra = {}) => ({ id: route.model, type: "language", pricing,
  supported_parameters: ["max_tokens", "structured_outputs"], context_window: 32768, ...extra });
const lab = {
  title: "Cooling tea", description: "A cup exchanges heat with a room at constant temperature.", timeUnit: "min",
  challenge: "Compare two cooling rates.", duration: 5,
  parameters: [{ key: "k", label: "Cooling rate", unit: "1/min", min: .1, max: 1, step: .1, initial: .2 }],
  variables: [{ key: "temp", label: "Tea temperature", unit: "°C", initial: "80", rate: "20 temp - k *" }],
};
const deck = { cards: [{ q: "What is equilibrium?", a: "A state of balance." }, { q: "What sets heat flow?", a: "A temperature difference." }, { q: "What is net heat flow at equilibrium?", a: "Zero." }] };
const quizHtml = '<!doctype html><html lang="en"><head><title>Heat quiz</title></head><body><p>Net heat flow at equilibrium?</p><button>Zero</button><output></output><script>document.querySelector("button").onclick = () => { document.querySelector("output").textContent = "Correct · 1/1"; };</script></body></html>';

test("legacy catalog quotes charge the estimated text usage plus 40% before rounding", async () => {
  const requested = await requestSpec("flashcards", prompt + " 学习🌍".repeat(20));
  const spec = { ...requested, maxOutputTokens: requested.legacyMaxOutputTokens };
  assert.ok(spec.inputTokens >= Buffer.byteLength(spec.prompt) + Buffer.byteLength(spec.system) + 1024);
  const data = modelEntry({ input: "0.0000015", output: "0.000006" });
  const q = quoteFromCatalog(spec, route, data);
  assert.equal(q.modelCostMicros, Math.ceil((spec.inputTokens * 0.0000015 + spec.maxOutputTokens * 0.000006) * 1e6));
  assert.equal(q.markupPercent, 40);
  assert.equal(q.amountMicros, Math.ceil((spec.inputTokens * 1.5 + spec.maxOutputTokens * 6) * 14 / 10));
  assert.equal(q.network, "devnet");
  assert.equal(q.mint, DEFAULT_DEVNET_MINT);
  assert.equal(quoteFromCatalog({ inputTokens: 1, maxOutputTokens: 1 }, route, modelEntry({ input: 0.01, output: 0 })).amountMicros, 14000);
  await assert.rejects(requestSpec("simulation", "x".repeat(3001)));
});

test("the usage estimator bills requested dimensions and treats absent rates as unknown", () => {
  const text = { input: 0.001, output: 0.002, image: 4, service_tiers: { flex: { output: 0.001 } } };
  assert.equal(estimate(text, { inputTokens: 2, outputTokens: 3, tier: "flex" }), 0.005);
  assert.equal(estimate({}, { inputTokens: 1 }), null);
  assert.equal(estimate({ input: "0" }, { inputTokens: 1, outputTokens: 1 }), null);
  assert.equal(estimate({ input: "0" }, { inputTokens: 1 }), 0);
  assert.equal(estimate({ input: " " }, { inputTokens: 1 }), null);
  assert.equal(estimate(text, { inputTokens: -2 }), null);
  assert.equal(estimate(text, { inputTokens: 1, searches: 1 }), null);
  assert.equal(estimate(text, { inputTokens: 1, tier: "priority" }), null);
  const images = { image_dimension_quality_pricing: [{ size: "small", cost: 0.1 }, { size: "small", quality: "high", cost: 0.2 }] };
  assert.equal(estimate(images, { n: 3, size: "SMALL", quality: "high" }), 0.2 * 3);
  assert.equal(estimate(images, { n: 1, size: "large" }), null);
  assert.equal(estimate({ video_duration_pricing: [{ resolution: "hd", cost_per_second: 0.25 }] }, { resolution: "HD", durationSeconds: 2 }), 0.5);
  assert.equal(estimate({ transcription_duration_cost_per_second: 0.1 }, { durationSeconds: 5 }), 0.5);
  assert.equal(estimate({ speech_input_character_cost: 0.001 }, { characters: 500 }), 0.5);
  assert.equal(estimate({ realtime_session_duration_cost_per_second: 0.1, realtime_client_message_cost: 0.25 }, { realtimeSeconds: 5, messages: 2 }), 1);
  assert.equal(estimate({ web_search: 10 }, { searches: 2 }), 0.02);
});

test("quotes fetch the exact selected model from Vercel on each check and retain purchased settings", async t => {
  const paths = [];
  const nextEnv = { AI_GATEWAY_MODEL: "another/study-b", AI_GATEWAY_SERVICE_TIER: "priority", VITE_TOKEN_DECIMALS: "2" };
  const rates = { input: "0.000002", output: "0.000004", service_tiers: { priority: { output: "0.000008" } } };
  t.mock.method(globalThis, "fetch", async (url, init) => {
    paths.push(String(url));
    assert.equal(init.cache, "no-store");
    return Response.json({ data: [modelEntry(rates), modelEntry(rates, { id: nextEnv.AI_GATEWAY_MODEL })] });
  });
  const spec = await requestSpec("flashcards", prompt);
  const original = await liveEstimate(spec, settings);
  const fresh = await liveEstimate(spec, nextEnv);
  const resumed = await liveEstimate(spec, nextEnv, original);
  assert.equal(original.model, settings.AI_GATEWAY_MODEL);
  assert.equal(original.provider, route.provider);
  assert.equal(fresh.model, nextEnv.AI_GATEWAY_MODEL);
  assert.equal(fresh.tier, "priority");
  assert.equal(fresh.decimals, 2);
  assert.deepEqual(resumed, original);
  assert.deepEqual(paths, Array(3).fill("https://ai-gateway.vercel.sh/v1/models"));
  await assert.rejects(liveEstimate(spec, {}), /AI_GATEWAY_MODEL/);
  await assert.rejects(liveEstimate(spec, { ...settings, AI_GATEWAY_SERVICE_TIER: "typo" }), /SERVICE_TIER/);
  assert.equal(paths.length, 3);
});

test("only a compatible provider with complete published prices can be quoted", () => {
  const spec = { inputTokens: 120, maxOutputTokens: 40 };
  const fixed = (pricing, extra = {}) => quoteFromCatalog(spec, route, modelEntry(pricing, extra));
  for (const pricing of [{}, { input: 0.00001 }, { input: 0.00001, output: "-1" }, { input: null, output: 0.5 }]) {
    assert.throws(() => fixed(pricing), PricingError);
  }
  assert.equal(fixed({ input: "0", output: "0" }).amountMicros, 1120);
  assert.equal(fixed({ input: "0", output: "0.000001" }).amountMicros, 56);
  assert.throws(() => fixed({ input: 0, output: 0 }, { supported_parameters: ["max_tokens"] }), PricingError);
  assert.throws(() => fixed({ input: 0, output: 0 }, { context_window: 100 }), PricingError);
  assert.throws(() => quoteFromCatalog(spec, { ...route, tier: "flex" }, modelEntry({ input: 0, output: 0 })), PricingError);
  assert.throws(() => fixed({ input: 0, output: 0 }, { id: "different/model" }), PricingError);
  const variable = modelEntry({ input: 0.001, output: 0.002, varies_by_provider: true });
  assert.throws(() => quoteFromCatalog(spec, route, variable), PricingError);
  const candidates = [endpoint("vendor-a", { prompt: 0.005, completion: 0.005 }), endpoint("vendor-b", { prompt: 0.01, completion: 0.01 })];
  const selected = quoteFromCatalog(spec, route, variable, candidates);
  assert.equal(selected.provider, "vendor-a");
  assert.equal(selected.amountMicros, 1120000);
  assert.throws(() => quoteFromCatalog(spec, selected, variable, [candidates[1]]), PricingError);
});

test("the model reserve accounts for reachable bands, regional pricing and peak rates", () => {
  const spec = { inputTokens: 100, maxOutputTokens: 10 };
  const data = modelEntry({
    input: 0.000001, output: 0.000002,
    input_tiers: [{ min: 80, cost: 0.000002 }, { min: 10000, cost: 1 }],
    peak_pricing: { multiplier: 2 },
    regional: { us: { output: 0.000004 } },
  });
  const q = quoteFromCatalog(spec, route, data);
  assert.ok(q.modelCostMicros >= 480 && q.modelCostMicros <= 481);
  const tiny = quoteFromCatalog(spec, { ...route, decimals: 2 }, modelEntry({ input: 1e-12, output: 1e-12 }));
  assert.equal(tiny.modelCostMicros, 1);
  assert.equal(tiny.amountMicros, 10000);
  assert.equal(studyTokenAmount(tiny), 1n);
});

test("the payment connection checks the devnet genesis hash even for a custom RPC URL", async t => {
  const mock = t.mock.method(Connection.prototype, "getGenesisHash", async () => "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG");
  assert.match((await devnetConnection({})).rpcEndpoint, /devnet/);
  assert.equal((await devnetConnection({ STUDY_AI_DEVNET_RPC_URL: "https://rpc.example.test" })).rpcEndpoint, "https://rpc.example.test");
  mock.mock.mockImplementation(async () => "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d");
  await assert.rejects(devnetConnection({}), /requires Solana devnet/);
});

test("a signed devnet transfer binds the wallet, token mint, decimals, amount, treasury and unique quote", async () => {
  const payer = Keypair.generate();
  const treasury = Keypair.generate().publicKey;
  const quote = { ...route, amountMicros: 12345, decimals: 9, mint: Keypair.generate().publicKey.toBase58() };
  const order = { id: crypto.randomUUID(), wallet: payer.publicKey.toBase58(), treasury: treasury.toBase58(), quote };
  const tx = buildStudyPayment(order, Keypair.generate().publicKey.toBase58());
  const transfer = decodeTransferCheckedInstruction(tx.instructions[0]);
  assert.equal(transfer.keys.mint.pubkey.toBase58(), quote.mint);
  assert.equal(transfer.data.decimals, 9);
  assert.equal(transfer.data.amount, 12345000n);
  tx.sign(payer);
  const signed = tx.serialize().toString("base64");
  const verified = await verifySignedPayment(order, signed);
  assert.ok(verified.signature);
  assert.equal(verified.signed_payment, signed);
  for (const other of [{ id: crypto.randomUUID() }, { wallet: Keypair.generate().publicKey.toBase58() },
    { treasury: Keypair.generate().publicKey.toBase58() }, { quote: { ...quote, amountMicros: 12346 } },
    { quote: { ...quote, mint: DEFAULT_DEVNET_MINT } }, { quote: { ...quote, network: "mainnet-beta" } }, { quote: { ...quote, decimals: 6 } }]) {
    await assert.rejects(verifySignedPayment({ ...order, ...other }, signed));
  }
  const damaged = Buffer.from(signed, "base64");
  damaged[1] ^= 1;
  await assert.rejects(verifySignedPayment(order, damaged.toString("base64")), /signature could not be verified/);
  tx.add(tx.instructions[0]);
  tx.sign(payer);
  await assert.rejects(verifySignedPayment(order, tx.serialize().toString("base64")), /quoted transfer and study memo/);
  const balance = amount => ({ accountIndex: 1, owner: order.treasury, mint: quote.mint, uiTokenAmount: { amount: String(amount), decimals: 9 } });
  const receipt = { transaction: { signatures: [verified.signature], message: { accountKeys: [
    { pubkey: payer.publicKey, signer: true }, { pubkey: studyTokenAccount(treasury, quote.mint), signer: false }] } },
    meta: { err: null, preTokenBalances: [balance(1000)], postTokenBalances: [balance(12346000)] } };
  const saved = { ...order, signature: verified.signature };
  assert.ok(treasuryReceived(saved, receipt));
  receipt.meta.postTokenBalances = [{ ...balance(12346000), mint: DEFAULT_DEVNET_MINT }];
  assert.equal(treasuryReceived(saved, receipt), false);
  receipt.meta.postTokenBalances = [balance(12345999)];
  assert.equal(treasuryReceived(saved, receipt), false);
  receipt.meta.err = { failed: true };
  assert.equal(treasuryReceived(saved, receipt), false);
});

test("wallet account ordering, v0 lookup tables and Phantom assertions preserve the signed payment bytes", async () => {
  const payer = Keypair.generate();
  const order = { id: crypto.randomUUID(), wallet: payer.publicKey.toBase58(), treasury: Keypair.generate().publicKey.toBase58(),
    quote: { ...route, amountMicros: 1120, requestHash: "study-hash" } };
  const tx = buildStudyPayment(order, Keypair.generate().publicKey.toBase58());
  const message = tx.compileMessage();
  // Swap the two writable token accounts and update their instruction references.
  const swap = index => index === 1 ? 2 : index === 2 ? 1 : index;
  const reordered = new Message({ ...message, accountKeys: message.accountKeys.map((_, i) => message.accountKeys[swap(i)]),
    instructions: message.instructions.map(ix => ({ ...ix, accounts: ix.accounts.map(swap) })) });
  const sign = message => {
    const signed = new VersionedTransaction(message);
    signed.sign([payer]);
    return Buffer.from(signed.serialize()).toString("base64");
  };
  const signed = sign(reordered);
  assert.equal((await verifySignedPayment(order, signed)).signed_payment, signed);

  const assertion = new TransactionInstruction({ programId: new PublicKey("L2TExMFKdjpN9kozasaurPirfHy9P8sbXoAN1qA3S95"),
    keys: [{ pubkey: payer.publicKey, isSigner: false, isWritable: false }], data: Buffer.from([2, 0, 0, 0, 0, 0]) });
  tx.instructions.unshift(ComputeBudgetProgram.setComputeUnitLimit({ units: 100000 }), ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 1 }));
  tx.add(assertion);
  const walletMessage = new TransactionMessage({ payerKey: payer.publicKey, recentBlockhash: tx.recentBlockhash, instructions: tx.instructions });
  const keys = [studyTokenAccount(payer.publicKey, order.quote.mint), new PublicKey(order.quote.mint)];
  const table = new AddressLookupTableAccount({ key: Keypair.generate().publicKey, state: { addresses: keys } });
  const meta = Buffer.alloc(56);
  meta.writeUInt32LE(1);
  meta.writeBigUInt64LE(0xffffffffffffffffn, 4);
  const rpc = { async getMultipleAccountsInfo(tables, commitment) {
    assert.deepEqual(tables, [table.key]);
    assert.equal(commitment, "finalized");
    return [{ owner: AddressLookupTableProgram.programId, data: Buffer.concat([meta, ...keys.map(key => key.toBuffer())]) }];
  } };
  for (const tables of [[], [table]]) {
    const versioned = walletMessage.compileToV0Message(tables);
    assert.equal(versioned.addressTableLookups.length, tables.length);
    const bytes = sign(versioned);
    assert.equal((await verifySignedPayment(order, bytes, rpc)).signed_payment, bytes);
  }
  assertion.data[0] = 0;
  await assert.rejects(verifySignedPayment(order, sign(tx.compileMessage())), /unsupported Lighthouse/);
  assertion.data[0] = 2;
  assertion.keys = [{ pubkey: Keypair.generate().publicKey, isSigner: false, isWritable: true }];
  await assert.rejects(verifySignedPayment(order, sign(tx.compileMessage())), /account permissions/);
});

test("generated equations integrate over time and controls change the computed trajectory", () => {
  const first = simulate(validateMaterial("simulation", lab)).at(-1).values[0];
  const faster = simulate(lab, { k: 0.8 }).at(-1).values[0];
  assert.ok(Math.abs(first - (20 + 60 * Math.exp(-1))) < 1e-7);
  assert.ok(faster < first && faster > 20);
  assert.throws(() => simulate({ ...lab, variables: [{ ...lab.variables[0], rate: "unknown 2 *" }] }));
  assert.throws(() => validateMaterial("simulation", { ...lab, variables: [{ ...lab.variables[0], rate: "0" }] }));
  assert.throws(() => simulate(lab, { k: Infinity }));
});

function ledger(order = {}) {
  let stored = { id: crypto.randomUUID(), user_id: crypto.randomUUID(), status: "submitted", kind: "flashcards", title: "Thermal equilibrium", prompt,
    quote: { ...route, amountMicros: 12000 }, signed_payment: "private", ...order };
  let calls = 0;
  const services = {
    reload: async () => ({ ...stored }),
    transition: async (row, change) => {
      if (row.status !== stored.status) return null;
      stored = { ...stored, ...change };
      return { ...stored };
    },
    inspect: async () => "paid", price: async (_spec, selection) => ({ ...selection, amountMicros: 9000 }),
    generate: async () => { calls++; return { result: deck, usage: { inputTokens: 200, outputTokens: 60 } }; },
  };
  return { services, read: () => ({ ...stored }), calls: () => calls };
}

test("concurrent submissions and later reopens consume a paid order exactly once", async () => {
  const db = ledger();
  await Promise.all(Array.from({ length: 6 }, () => advanceOrder(db.read(), db.services)));
  const done = await advanceOrder(db.read(), db.services);
  assert.equal(db.calls(), 1);
  assert.equal(done.status, "complete");
  assert.deepEqual(publicOrder(done, true).result, deck);
  assert.equal(done.prompt, null);
  assert.ok(!("signed_payment" in publicOrder(done)));
});

test("a metered flashcard request saves usable cards and settles the original Gateway call", async t => {
  const quote = { ...route, billing: "metered", basePicoUsd: "800000000", amountMicros: 1120000 };
  const db = ledger({ quote });
  const generated = { deck: "Heat flow", flashcards: [
    { question: " What sets heat flow? ", answer: " A temperature difference. " },
    { front: "What is net heat flow at equilibrium?", back: 0 },
    { term: "What sets heat flow?", definition: "A temperature difference." },
    { question: "An unfinished card" },
  ] };
  const gateway = t.mock.method(globalThis, "fetch", async (url, init) => {
    assert.ok(String(url).endsWith("/language-model"));
    assert.equal(JSON.parse(init.body).maxOutputTokens, undefined);
    return Response.json({ content: [{ type: "text", text: ["Here are your cards.", "```json", JSON.stringify(generated), "```"].join("\n") }],
      finishReason: { unified: "stop" }, usage: { inputTokens: { total: 106 }, outputTokens: { total: 816 } }, warnings: [] });
  });
  const services = { ...db.services, price: async () => quote,
    generate: (order, spec) => generateMaterial("test-key", order, spec), resolveUsage: async usage => usage,
    settle: order => db.services.transition(order, { status: order.settlement.outcome,
      settlement: { ...order.settlement, finalized: true, signature: "test-settlement" } }),
  };
  await advanceOrder(db.read(), services);
  const receipt = publicOrder(await advanceOrder(db.read(), services), true);
  assert.equal(receipt.status, "complete");
  assert.deepEqual(receipt.result, { cards: [
    { q: "What sets heat flow?", a: "A temperature difference." }, { q: "What is net heat flow at equilibrium?", a: "0" },
  ] });
  assert.deepEqual(receipt.tokens, { input: 106, output: 816 });
  assert.equal(receipt.settlement.chargedMicros, 457);
  assert.equal(receipt.settlement.refundMicros, 1119543);
  assert.equal(gateway.mock.callCount(), 1);
});

test("flashcards accept alternate deck shapes and keep empty answers out of the study view", () => {
  const card = { q: "Why does heat flow?", a: "There is a temperature difference." };
  for (const response of [[card], card, { deck: { flashcards: [{ term: card.q, definition: card.a }] } }]) {
    assert.deepEqual(validateMaterial("flashcards", response), { cards: [card] });
  }
  assert.throws(() => validateMaterial("flashcards", { cards: [{ front: card.q, back: " " }] }), /missing a usable answer/);
  assert.throws(() => validateMaterial("flashcards", { cards: [] }), /no question-and-answer cards/);
});

test("a paid quiz saves the generated HTML and reopens with one metered Gateway call", async t => {
  const quote = { ...route, billing: "metered", activityFormat: "html", basePicoUsd: "800000000", amountMicros: 1120000 };
  const db = ledger({ kind: "simulation", quote, prompt: "Make a quiz on thermal equilibrium." });
  const gateway = t.mock.method(globalThis, "fetch", async (url, init) => {
    assert.ok(String(url).endsWith("/language-model"));
    const request = JSON.parse(init.body);
    assert.equal(request.responseFormat, undefined);
    assert.equal(request.maxOutputTokens, undefined);
    return Response.json({ content: [{ type: "text", text: ["```html", quizHtml, "```"].join("\n") }], finishReason: { unified: "stop" },
      usage: { inputTokens: { total: 500 }, outputTokens: { total: 3000 } }, warnings: [] });
  });
  const services = { ...db.services, price: async () => quote, resolveUsage: async usage => usage,
    generate: (order, spec) => generateMaterial("test-key", order, spec),
    settle: order => db.services.transition(order, { status: order.settlement.outcome, settlement: { ...order.settlement, finalized: true } }),
  };
  await advanceOrder(db.read(), services);
  const receipt = publicOrder(await advanceOrder(db.read(), services), true);
  assert.equal(receipt.status, "complete");
  assert.equal(receipt.title, "Heat quiz");
  assert.deepEqual(receipt.result, { format: "html", title: "Heat quiz", html: quizHtml });
  assert.equal(receipt.settlement.chargedMicros, 1680);
  assert.equal(gateway.mock.callCount(), 1);
});

test("activity validation catches incomplete documents, static pages, remote scripts and broken JavaScript", () => {
  assert.throws(() => readHtmlActivity(quizHtml.slice(0, -7)), /incomplete HTML/);
  assert.throws(() => readHtmlActivity("<html><body>A worksheet</body></html>"), /without interactive JavaScript/);
  assert.throws(() => readHtmlActivity(quizHtml.replace("<script>", '<script src="lesson.js">')), /separate script/);
  assert.throws(() => readHtmlActivity(quizHtml.replace("<script>", "<script>const = ;")), /syntax error/);
});

test("an unusable Gateway deck reports the missing answer and retains usage from a single call", async t => {
  const spec = await requestSpec("flashcards", prompt);
  const order = { kind: "flashcards", id: crypto.randomUUID(), user_id: "student", quote: { ...route, billing: "metered" } };
  const gateway = t.mock.method(globalThis, "fetch", async () => Response.json({
    content: [{ type: "text", text: JSON.stringify({ flashcards: [{ question: "What is thermal equilibrium?" }] }) }],
    finishReason: { unified: "stop" }, usage: { inputTokens: { total: 106 }, outputTokens: { total: 816 } }, warnings: [],
  }));
  await assert.rejects(generateMaterial("test-key", order, spec), error => {
    assert.match(error.message, /Flashcard 1 is missing a usable answer/);
    assert.equal(error.usage.inputTokens, 106);
    assert.equal(error.usage.outputTokens, 816);
    return true;
  });
  assert.equal(gateway.mock.callCount(), 1);
});

test("pending, failed and underfunded receipts cannot reach the model", async () => {
  for (const status of ["waiting", "failed", "unconfirmed", "review"]) {
    const db = ledger();
    await advanceOrder(db.read(), { ...db.services, inspect: async () => status });
    assert.equal(db.calls(), 0);
    if (status === "unconfirmed") {
      await advanceOrder(db.read(), db.services);
      assert.equal(db.calls(), 1, "a late finalized receipt can still fulfill the original request");
    }
  }
  for (const change of [{ amountMicros: 12001 }, { model: "elsewhere/other" }, { provider: "new-host" }, { tier: "flex" },
    { network: "mainnet-beta" }, { mint: Keypair.generate().publicKey.toBase58() }, { decimals: 2 }]) {
    const db = ledger();
    const row = await advanceOrder(db.read(), { ...db.services, price: async (_spec, saved) => ({ ...saved, amountMicros: 9000, ...change }) });
    assert.equal(row.status, "review");
    assert.equal(db.calls(), 0);
  }
});

test("a missing live price holds payment and a removed provider goes to review without inference", async () => {
  const db = ledger();
  await assert.rejects(advanceOrder(db.read(), { ...db.services, price: async () => { throw Error("pricing service unavailable"); } }));
  assert.equal(db.read().status, "submitted");
  const reviewed = await advanceOrder(db.read(), { ...db.services, price: async () => { throw new PricingError("provider removed"); } });
  assert.equal(reviewed.status, "review");
  assert.equal(db.calls(), 0);
});

test("orders from a previous network can be read without broadcasting a payment on devnet", async () => {
  const db = ledger();
  const old = { ...db.read(), signature: "previous-signature", quote: { model: route.model, amountMicros: 12000 } };
  const row = await advanceOrder(old, { ...db.services, inspect: () => assert.fail("queried devnet for an old receipt") });
  assert.equal(publicOrder(row).status, "review");
  assert.equal(publicOrder({ ...row, status: "quoted", signature: null }).status, "expired");
  assert.equal(publicOrder({ ...row, status: "complete", result: deck }, true).result, deck);
  assert.equal(db.calls(), 0);
});

test("an uncertain provider failure remains reconcilable without a second model call", async () => {
  const db = ledger();
  let attempts = 0;
  const services = { ...db.services, generate: async () => { attempts++; throw Error("Provider timed out"); } };
  await advanceOrder(db.read(), services);
  const retry = await advanceOrder(db.read(), services);
  assert.equal(retry.status, "review");
  assert.equal(attempts, 1);
});

test("an old reviewed purchase accepts replacement notes only after confirming payment and covered usage", async () => {
  const row = { ...ledger().read(), status: "review", started_at: new Date().toISOString(), signature: "original",
    prompt: "heeeeeeeeeeeeeeeeeeeeeeeeeeeeeee", message: reviewMessage };
  assert.equal(publicOrder(row, true).retryInput, "");
  assert.match(publicOrder(row, true).message, /without a saved result/);
  let calls = 0;
  const services = { inspect: async () => "paid", retryPrice: async () => ({ ...route, modelCostMicros: 0 }),
    transition: async (prior, change) => ({ ...prior, ...change, recovery_started_at: new Date().toISOString() }),
    generate: async (_order, spec) => { calls++; assert.equal(spec.prompt, prompt); return { result: deck, usage: {} }; } };
  await assert.rejects(retryGeneration(row, row.prompt, services), /study topic/);
  await assert.rejects(retryGeneration(row, prompt, { ...services, inspect: async () => "unconfirmed" }), /payment could not be confirmed/);
  await assert.rejects(retryGeneration(row, prompt, { ...services, retryPrice: async () => ({ ...route, modelCostMicros: 1 }) }), /usage check/);
  assert.equal(calls, 0);
  const recovered = await retryGeneration(row, prompt, services);
  assert.equal(recovered.status, "complete");
  assert.deepEqual(publicOrder(recovered, true).result, deck);
  assert.equal(recovered.signature, row.signature);
  assert.equal(calls, 1);
  for (const ineligible of [{ started_at: null }, { signature: null }, { recovery_started_at: new Date().toISOString() }]) {
    const ineligibleRow = { ...row, ...ineligible };
    assert.equal(publicOrder(ineligibleRow, true).retryInput, undefined);
    assert.equal(await retryGeneration(ineligibleRow, prompt, services), ineligibleRow);
  }
  assert.equal(calls, 1);
});

test("both generations fit within the original payment including the 40% markup", () => {
  const quote = { ...route, amountMicros: 1120 };
  const next = { ...route, modelCostMicros: 300 };
  assert.equal(coversGenerationRetry(quote, "0.0005", next), true);
  assert.equal(coversGenerationRetry(quote, "0.000501", next), false);
  for (const unknown of [null, undefined, "", "NaN", "-0.1"]) assert.equal(coversGenerationRetry(quote, unknown, next), false);
  assert.equal(coversGenerationRetry(quote, null, { ...next, modelCostMicros: 0 }), true);
  assert.equal(coversGenerationRetry(quote, "0", { ...next, model: "other/route" }), false);
});

test("SDK honors the purchased route for both tools and caps output only on legacy receipts", async t => {
  let expected, payload, sentModel, attempts = 0;
  t.mock.method(globalThis, "fetch", async (url, init) => {
    assert.ok(String(url).endsWith("/language-model"));
    attempts++;
    payload = JSON.parse(init.body);
    sentModel = new Headers(init.headers).get("ai-language-model-id");
    return Response.json({ content: [{ type: "text", text: expected.format === "html" ? expected.html : JSON.stringify(expected) }], finishReason: { unified: "stop" },
      usage: { inputTokens: { total: 120, noCache: 120 }, outputTokens: { total: 100, text: 100 } },
      providerMetadata: { gateway: { cost: "0.0001" } }, warnings: [] });
  });
  const otherRoute = { ...route, model: "another/lab-model", provider: "another-host", tier: "flex" };
  for (const [kind, content, quote] of [
    ["flashcards", deck, { ...route, billing: "metered" }],
    ["simulation", { format: "html", title: "Heat quiz", html: quizHtml }, { ...otherRoute, billing: "metered", activityFormat: "html" }],
    ["flashcards", deck, { ...route, maxOutputTokens: 1200 }], ["simulation", lab, otherRoute],
  ]) {
    expected = content;
    const spec = await requestSpec(kind, prompt, quote.activityFormat ?? "equations");
    const result = await generateMaterial("test-key", { kind, id: crypto.randomUUID(), user_id: "test-user", quote }, spec);
    assert.deepEqual(result.result, content);
    assert.equal(result.usage.inputTokens, 120);
    const expectedLimit = quote.billing === "metered" ? undefined : quote.maxOutputTokens ?? spec.legacyMaxOutputTokens;
    assert.equal(payload.maxOutputTokens, expectedLimit);
    assert.equal(sentModel, quote.model);
    assert.deepEqual(payload.providerOptions.gateway.only, quote.provider ? [quote.provider] : undefined);
    assert.equal(payload.providerOptions.gateway.serviceTier, quote.tier ?? undefined);
    assert.equal(payload.providerOptions.gateway.models, undefined);
    assert.equal(payload.responseFormat?.type, quote.activityFormat === "html" ? undefined : "json");
    assert.equal(payload.tools, undefined);
  }
  assert.equal(attempts, 4);
});

test("simulation generation distinguishes output limits, invalid JSON, missing fields and unrunnable equations", async t => {
  const spec = await requestSpec("simulation", "Compare two cooling rates for a cup of tea.", "equations");
  const order = { kind: "simulation", id: crypto.randomUUID(), user_id: "test-user", quote: route };
  const variable = lab.variables[0];
  const withVariable = changes => ({ ...lab, variables: [{ ...variable, ...changes }] });
  let body, finish, tokens;
  const calls = t.mock.method(globalThis, "fetch", async () => Response.json({
    content: [{ type: "text", text: body }], finishReason: finish,
    usage: { inputTokens: { total: 110 }, outputTokens: { total: tokens, reasoning: 20 } },
    providerMetadata: { gateway: { cost: "0" } }, warnings: [],
  }));
  const cases = [
    ['{"variables":[', { unified: "length" }, /output limit/],
    ['{"variables":[', { unified: "other", raw: "MAX_TOKENS" }, /output limit/],
    ['{"variables":[', { unified: "stop" }, /unreadable JSON/],
    ["", { unified: "stop" }, /no final simulation/],
    [JSON.stringify({ title: "Tea" }), { unified: "stop" }, /invalid or missing simulation field \(description\)/],
    [JSON.stringify(withVariable({ rate: "unknown 2 *" })), { unified: "stop" }, /unknown name/],
    [JSON.stringify(withVariable({ initial: 20 })), { unified: "stop" }, /never change/],
  ];
  for (const [text, finishReason, message] of cases) {
    body = text;
    finish = finishReason;
    tokens = finishReason.unified === "stop" ? 90 : spec.legacyMaxOutputTokens;
    await assert.rejects(generateMaterial("test-key", order, spec), error => {
      assert.match(error.message, message);
      assert.equal(error.usage.finishReason, finish.unified);
      assert.equal(error.usage.outputTokens, tokens);
      assert.equal(error.usage.reasoningTokens, 20);
      return true;
    });
  }
  body = JSON.stringify(withVariable({ initial: 80 }));
  const generated = await generateMaterial("test-key", order, spec);
  assert.deepEqual(generated.result, lab);
  assert.equal(calls.mock.callCount(), cases.length + 1);

  const legacy = { ...order, status: "review", message: "Payment confirmed. The model did not return a usable simulation.",
    usage: { finishReason: "stop", errorType: "AI_NoObjectGeneratedError", outputTokens: 90 } };
  const read = publicOrder(legacy, true);
  assert.match(read.message, /structured simulation/);
  assert.equal(read.usage, undefined);
});

test("a slow simulation can finish past 45 seconds and a real deadline aborts a single Gateway call", async t => {
  const spec = await requestSpec("simulation", prompt);
  const order = { kind: "simulation", id: crypto.randomUUID(), user_id: "test-user", quote: route };
  const timers = [];
  t.mock.method(AbortSignal, "timeout", ms => {
    const controller = new AbortController();
    timers.push({ ms, controller });
    return controller.signal;
  });
  let providerLatency = 75_000;
  const fetches = t.mock.method(globalThis, "fetch", async (_url, init) => {
    for (const timer of timers) {
      if (timer.ms <= providerLatency) timer.controller.abort(new DOMException("Deadline elapsed", "TimeoutError"));
    }
    init.signal.throwIfAborted();
    return Response.json({ content: [{ type: "text", text: quizHtml }], finishReason: { unified: "stop" },
      usage: { inputTokens: { total: 200 }, outputTokens: { total: 1100 } }, warnings: [] });
  });
  const generation = await generateMaterial("test-key", order, spec);
  assert.equal(generation.result.html, quizHtml);
  assert.equal(timers[0].ms, STUDY_GENERATION_MS);
  providerLatency = STUDY_GENERATION_MS + 1;
  await assert.rejects(generateMaterial("test-key", order, spec), error => {
    assert.match(error.message, /available generation time/);
    assert.equal(error.usage.deadlineExpired, true);
    assert.equal(error.usage.timeoutMs, STUDY_GENERATION_MS);
    return true;
  });
  assert.equal(fetches.mock.callCount(), 2);
});

test("receipt checks respect the full invocation and reserve time to save the result", async () => {
  const config = JSON.parse(readFileSync(new URL("../vercel.json", import.meta.url), "utf8"));
  assert.equal(config.functions["api/study-ai.js"].maxDuration * 1000, STUDY_FUNCTION_MS);
  assert.equal(remainingGenerationMs(0, 0), STUDY_GENERATION_MS);
  assert.equal(remainingGenerationMs(0, 90_000), STUDY_FUNCTION_MS - STUDY_RECEIPT_GRACE_MS - 90_000);
  assert.equal(remainingGenerationMs(0, STUDY_FUNCTION_MS), 0);
  const db = ledger();
  const deferred = await advanceOrder(db.read(), { ...db.services, hasGenerationTime: () => false });
  assert.equal(deferred.status, "submitted");
  const running = { ...deferred, status: "running", started_at: new Date(Date.now() - 210_000).toISOString() };
  assert.equal(await advanceOrder(running, { transition: () => assert.fail("interrupted an active generation") }), running);
  assert.equal(db.calls(), 0);
  const finished = await advanceOrder(db.read(), db.services);
  assert.equal(finished.status, "complete");
  assert.equal(db.calls(), 1);
});

test("the API rejects an unauthenticated call before contacting billing or Gateway", async () => {
  let response;
  const res = { setHeader() {}, end(body) { response = JSON.parse(body); } };
  await handleStudyAi({ method: "POST", headers: {}, body: { action: "resume" } }, res, {});
  assert.equal(res.statusCode, 401);
  assert.match(response.error, /wallet/);
});

test("obvious filler is rejected before a quote or wallet approval", async t => {
  const outbound = t.mock.method(globalThis, "fetch", () => assert.fail("unexpected external request"));
  const res = { setHeader() {}, end(body) { this.data = JSON.parse(body); } };
  for (const input of ["heyee ehehe", " Hi! Hello! ", "heeeeeeeeeeeeeeeeeeeeeeeeeeeeeee", ".................!!!!........"]) {
    await handleStudyAi({ method: "POST", headers: {}, body: { action: "quote", kind: "flashcards", input } }, res, settings);
    assert.equal(res.statusCode, 400);
    assert.match(res.data.error, /study topic/);
    assert.equal(res.data.order, undefined);
  }
  for (const input of ["热量从高温物体流向低温物体。", "Hey, help me study heat transfer", "pH", "AI"]) {
    assert.equal((await requestSpec("flashcards", input)).prompt, input);
  }
  assert.equal(outbound.mock.callCount(), 0);
});

test("reopening a settled greeting shows how to start a deck and preserves the receipt", () => {
  const saved = { ...ledger().read(), status: "review", prompt: "heyee ehehe", quote: { ...route, billing: "metered" },
    message: "The model returned missing or invalid fields for your flashcard deck.",
    usage: { outputIssue: "schema", inputTokens: 106, outputTokens: 816 },
    settlement: { finalized: true, chargedMicros: 457, refundMicros: 1119543, signature: "test-settlement" } };
  const receipt = publicOrder(saved, true);
  assert.match(receipt.message, /Start a new request with a study topic/);
  assert.equal(receipt.result, undefined);
  assert.equal(receipt.retryInput, undefined);
  assert.deepEqual(receipt.settlement, saved.settlement);
  assert.equal(publicOrder({ ...saved, prompt }, true).message, saved.message);
});

test("checkout identifies an unavailable Supabase receipt table before requesting a payment", async t => {
  const wallet = Keypair.generate().publicKey.toBase58();
  const userId = crypto.randomUUID();
  const requested = [];
  t.mock.method(globalThis, "fetch", async url => {
    const path = new URL(url).pathname;
    requested.push(path);
    if (path === "/auth/v1/user") return Response.json({ id: userId });
    if (path === "/rest/v1/wallet_profiles") return Response.json([{ wallet_address: wallet }]);
    if (path === "/rest/v1/study_ai_orders") return Response.json({ code: "PGRST205", message: "Table missing from schema cache" }, { status: 404 });
    throw Error("Unexpected external request.");
  });
  const res = { setHeader() {}, end(body) { this.data = JSON.parse(body); } };
  await handleStudyAi({ method: "POST", headers: { authorization: "Bearer test-session" },
    body: { action: "prepare", wallet, id: crypto.randomUUID() } }, res, {
    ...settings, VITE_SUPABASE_URL: "https://receipt-test.example", VITE_SUPABASE_PUBLISHABLE_KEY: "test-publishable-key",
  });
  assert.equal(res.statusCode, 503);
  assert.match(res.data.error, /Supabase study purchase migrations/);
  assert.deepEqual(requested, ["/auth/v1/user", "/rest/v1/wallet_profiles", "/rest/v1/study_ai_orders"]);
});

test("a saved fixed-price payment survives an incomplete deck and fulfills one explicit retry on its receipt", async t => {
  const payer = Keypair.generate();
  const wallet = payer.publicKey.toBase58();
  const treasury = Keypair.generate().publicKey;
  const mint = new PublicKey(DEFAULT_DEVNET_MINT);
  const recipient = studyTokenAccount(treasury, mint);
  const userId = crypto.randomUUID();
  const blockhash = Keypair.generate().publicKey.toBase58();
  const env = { ...settings, AI_GATEWAY_API_KEY: "test-key", VITE_SUPABASE_URL: "https://test.example",
    VITE_SUPABASE_PUBLISHABLE_KEY: "test-public", STUDY_AI_TREASURY_WALLET: treasury.toBase58() };
  let row, sent, generations = 0, inserts = 0;
  t.mock.method(globalThis, "fetch", async (url, init) => {
    const path = new URL(url).pathname;
    if (path === "/auth/v1/user") return Response.json({ id: userId });
    if (path === "/rest/v1/wallet_profiles") return Response.json([{ wallet_address: wallet }]);
    if (path === "/rest/v1/study_ai_orders") {
      if (init.method === "POST") {
        inserts++;
        row = { ...JSON.parse(init.body), recovery_started_at: null };
        return Response.json(row);
      }
      return Response.json(row ? [row] : []);
    }
    if (path === "/rest/v1/rpc/advance_study_ai_receipt") {
      const { expected_status, changes } = JSON.parse(init.body);
      if (row.status !== expected_status) return Response.json([]);
      if (expected_status === "review") {
        assert.equal(row.recovery_started_at, null);
        row.recovery_started_at = new Date().toISOString();
      }
      if (expected_status === "running") assert.equal(changes.expected_recovery_started_at ?? null, row.recovery_started_at);
      row = { ...row, ...changes };
      return Response.json([row]);
    }
    if (path === "/v1/models") return Response.json({ data: [modelEntry({ input: "0", output: "0" })] });
    if (path.endsWith("/language-model")) {
      generations++;
      const content = generations === 1 ? '{"cards":[' : ["```json", JSON.stringify(deck), "```"].join("\n");
      return Response.json({ content: [{ type: "text", text: content }], finishReason: { unified: generations === 1 ? "length" : "stop" },
        usage: { inputTokens: { total: 120 }, outputTokens: { total: 50 } }, providerMetadata: { gateway: { cost: "0" } }, warnings: [] });
    }
    assert.fail("Unexpected external request: " + path);
  });
  const mockRpc = (method, fn) => t.mock.method(Connection.prototype, method, fn);
  mockRpc("getGenesisHash", async () => "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG");
  mockRpc("isBlockhashValid", async () => ({ value: true }));
  mockRpc("getSignatureStatuses", async () => ({ value: [null] }));
  const broadcast = mockRpc("sendRawTransaction", async raw => { sent = raw.toString("base64"); return row.signature; });
  mockRpc("getParsedTransaction", async sig => {
    if (!sent) return null;
    assert.equal(sig, row.signature);
    const balance = amount => ({ accountIndex: 1, owner: treasury.toBase58(), mint: mint.toBase58(), uiTokenAmount: { amount, decimals: 6 } });
    return { transaction: { signatures: [sig], message: { accountKeys: [{ pubkey: payer.publicKey, signer: true }, { pubkey: recipient }] } },
      meta: { err: null, preTokenBalances: [balance("0")], postTokenBalances: [balance("1120")] } };
  });
  async function api(action, fields = {}, expectedStatus = 200) {
    const res = { setHeader() {}, end(body) { this.data = JSON.parse(body); } };
    await handleStudyAi({ method: "POST", headers: { authorization: "Bearer test-session" }, body: { action, wallet, ...fields } }, res, env);
    assert.equal(res.statusCode, expectedStatus, res.data.error);
    return res.data;
  }
  // New purchases are metered. Start from the signed receipt an older checkout saved.
  const order = { id: crypto.randomUUID(), wallet, treasury: treasury.toBase58(), kind: "flashcards", prompt,
    title: prompt, status: "submitted", quote: { ...route, fixedPrice: true, amountMicros: 1120, maxOutputTokens: 2000 } };
  const tx = buildStudyPayment(order, blockhash);
  tx.instructions.unshift(ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 1 }));
  tx.sign(payer);
  const signedPayment = tx.serialize().toString("base64");
  const payment = await verifySignedPayment(order, signedPayment);
  const proof = createHmac("sha256", env.AI_GATEWAY_API_KEY)
    .update(JSON.stringify(["study-receipt-v1", userId, wallet, order.id, payment.signature])).digest("hex");
  row = { ...order, ...payment, user_id: userId, recovery_started_at: null, receipt_hash: createHash("sha256").update(proof).digest("hex") };
  assert.equal((await api("resume", { id: order.id })).order.status, "submitted");
  assert.equal(sent, signedPayment);
  const reviewed = (await api("resume", { id: order.id })).order;
  assert.equal(reviewed.status, "review");
  assert.match(reviewed.message, /output limit/);
  assert.equal(row.usage.gatewayCostUsd, "0");
  assert.equal(reviewed.retryInput, prompt);
  assert.equal(reviewed.usage, undefined);
  await api("resume", { id: order.id });
  assert.equal(generations, 1);
  await api("retry", { id: order.id, input: "heeeeeeeeeeeeeeeeeeeeeeeeeeeeeee" }, 400);
  const retry = { id: order.id, input: prompt + " At equilibrium the temperatures are equal." };
  await Promise.all([api("retry", retry), api("retry", retry)]);
  const completed = (await api("resume", { id: order.id })).order;
  assert.equal(completed.status, "complete");
  assert.equal(completed.signature, reviewed.signature);
  assert.deepEqual(completed.result, deck);
  assert.equal(row.usage.previousAttempt.finishReason, "length");
  await api("retry", retry);
  assert.equal(generations, 2);
  assert.equal(inserts, 0);
  assert.equal(broadcast.mock.callCount(), 1);
});

test("public metered quotes separate the estimated charge from the reserve and keep the rate private", async t => {
  const catalog = t.mock.method(globalThis, "fetch", async url => {
    assert.equal(String(url), "https://ai-gateway.vercel.sh/v1/models");
    return Response.json({ data: [modelEntry({ input: "0", output: "0" }, { context_window: 1000000 })] });
  });
  const res = { setHeader() {}, end(body) { this.data = JSON.parse(body); } };
  const input = { method: "POST", headers: {}, body: { action: "quote", kind: "flashcards", input: prompt, model: "ignored/client", amountMicros: 1 } };
  await handleStudyAi(input, res, settings);
  assert.equal(res.statusCode, 200);
  const publicFields = ["amountMicros", "estimatedMicros", "billing", "inputTokens", "estimatedOutputTokens", "symbol", "network", "mint", "decimals", "requestHash"];
  assert.deepEqual(Object.keys(res.data.order.quote).sort(), publicFields.sort());
  assert.ok(res.data.order.quote.inputTokens > 0);
  assert.equal(res.data.order.quote.estimatedOutputTokens, 2000);
  assert.equal(res.data.order.quote.estimatedMicros, 1120);
  assert.equal(res.data.order.quote.amountMicros, 1120000);
  const firstHash = res.data.order.quote.requestHash;
  await handleStudyAi(input, res, { ...settings, STUDY_AI_BASE_PRICE_USD: "0.01" });
  assert.equal(res.statusCode, 200);
  assert.equal(res.data.order.quote.estimatedMicros, 14000);
  assert.notEqual(res.data.order.quote.requestHash, firstHash);
  await handleStudyAi({ ...input, body: { ...input.body, kind: "simulation" } }, res, { ...settings, STUDY_AI_BASE_PRICE_USD: ".002" });
  assert.equal(res.data.order.quote.amountMicros, 2800000);
  assert.equal(res.data.order.quote.estimatedOutputTokens, 2000);
  const receipt = publicOrder({ ...res.data.order, status: "complete", quote: { ...res.data.order.quote,
    model: route.model, provider: "private-provider", tier: "flex", modelCostMicros: 0, markupPercent: 40 } });
  assert.deepEqual(Object.keys(JSON.parse(JSON.stringify(receipt.quote))).sort(), publicFields);
  assert.equal(catalog.mock.callCount(), 3);
});

test("legacy fixed-price receipts validate USD, round once, and preserve signed prices on retries", async t => {
  const spec = await requestSpec("simulation", prompt);
  const outbound = t.mock.method(globalThis, "fetch", () => { throw Error("Unexpected fetch"); });
  for (const usd of ["typo", "-0.01", "NaN", "Infinity"]) {
    await assert.rejects(estimateStudyPrice(spec, { ...settings, STUDY_AI_BASE_PRICE_USD: usd }, route), PricingError);
  }
  for (const usd of ["0", "", "0.0008"]) {
    assert.equal((await estimateStudyPrice(spec, { ...settings, STUDY_AI_BASE_PRICE_USD: usd }, route)).amountMicros, 1120);
  }
  const original = await estimateStudyPrice(spec, { ...settings, STUDY_AI_BASE_PRICE_USD: "0.0000025" }, route);
  assert.equal(original.amountMicros, 4);
  const receipt = { ...route, fixedPrice: true, amountMicros: original.amountMicros };
  const currentEnv = { AI_GATEWAY_MODEL: "another/study-b", STUDY_AI_BASE_PRICE_USD: "0.1" };
  assert.deepEqual(await estimateStudyPrice(spec, currentEnv, receipt), receipt);
  assert.equal((await estimateStudyPrice(spec, settings, { ...route, decimals: 2 })).amountMicros, 10000);
  assert.equal(outbound.mock.callCount(), 0);
});
