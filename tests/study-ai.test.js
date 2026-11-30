import test from "node:test";
import assert from "node:assert/strict";
import { Connection, Keypair } from "@solana/web3.js";
import { decodeTransferCheckedInstruction } from "@solana/spl-token";
import { requestSpec, generateMaterial, validateMaterial } from "../server/study-ai/materials.js";
import { estimate } from "../server/study-ai/estimate.js";
import { PricingError, configuredRoute, liveEstimate, quoteFromCatalog } from "../server/study-ai/pricing.js";
import { advanceOrder, publicOrder } from "../server/study-ai/orders.js";
import { devnetConnection, treasuryReceived, verifySignedPayment } from "../server/study-ai/payments.js";
import { buildStudyPayment, DEFAULT_DEVNET_MINT, studyTokenAccount, studyTokenAmount } from "../shared/studyPayment.js";
import { simulate } from "../shared/studySimulation.js";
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

test("the devnet charge is the estimated text usage plus a fixed 40% before rounding", async () => {
  const spec = await requestSpec("flashcards", prompt + " 学习🌍".repeat(20));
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

test("a signed devnet transfer binds the wallet, token mint, decimals, amount, treasury and unique quote", () => {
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
  const verified = verifySignedPayment(order, signed);
  assert.ok(verified.signature);
  for (const other of [{ id: crypto.randomUUID() }, { treasury: Keypair.generate().publicKey.toBase58() }, { quote: { ...quote, amountMicros: 12346 } },
    { quote: { ...quote, mint: DEFAULT_DEVNET_MINT } }, { quote: { ...quote, network: "mainnet-beta" } }, { quote: { ...quote, decimals: 6 } }]) {
    assert.throws(() => verifySignedPayment({ ...order, ...other }, signed));
  }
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

test("generated equations integrate over time and controls change the computed trajectory", () => {
  const first = simulate(validateMaterial("simulation", lab)).at(-1).values[0];
  const faster = simulate(lab, { k: 0.8 }).at(-1).values[0];
  assert.ok(Math.abs(first - (20 + 60 * Math.exp(-1))) < 1e-7);
  assert.ok(faster < first && faster > 20);
  assert.throws(() => simulate({ ...lab, variables: [{ ...lab.variables[0], rate: "unknown 2 *" }] }));
  assert.throws(() => validateMaterial("simulation", { ...lab, variables: [{ ...lab.variables[0], rate: "0" }] }));
  assert.throws(() => simulate(lab, { k: Infinity }));
});

function ledger() {
  let stored = { id: crypto.randomUUID(), user_id: crypto.randomUUID(), status: "submitted", kind: "flashcards", title: "Thermal equilibrium", prompt,
    quote: { ...route, amountMicros: 12000 }, signed_payment: "private" };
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

test("SDK sends the purchased model, provider, tier and output cap for both study tools", async t => {
  let expected, payload, sentModel, attempts = 0;
  t.mock.method(globalThis, "fetch", async (url, init) => {
    assert.ok(String(url).endsWith("/language-model"));
    attempts++;
    payload = JSON.parse(init.body);
    sentModel = new Headers(init.headers).get("ai-language-model-id");
    return Response.json({ content: [{ type: "text", text: JSON.stringify(expected) }], finishReason: { unified: "stop" },
      usage: { inputTokens: { total: 120, noCache: 120 }, outputTokens: { total: 100, text: 100 } },
      providerMetadata: { gateway: { cost: "0.0001" } }, warnings: [] });
  });
  const otherRoute = { ...route, model: "another/lab-model", provider: "another-host", tier: "flex" };
  for (const [kind, content, quote] of [["flashcards", deck, route], ["simulation", lab, otherRoute]]) {
    expected = content;
    const spec = await requestSpec(kind, prompt);
    const result = await generateMaterial("test-key", { kind, id: crypto.randomUUID(), user_id: "test-user", quote }, spec);
    assert.deepEqual(result.result, content);
    assert.equal(result.usage.inputTokens, 120);
    assert.equal(payload.maxOutputTokens, spec.maxOutputTokens);
    assert.equal(sentModel, quote.model);
    assert.deepEqual(payload.providerOptions.gateway.only, quote.provider ? [quote.provider] : undefined);
    assert.equal(payload.providerOptions.gateway.serviceTier, quote.tier ?? undefined);
    assert.equal(payload.providerOptions.gateway.models, undefined);
    assert.equal(payload.responseFormat.type, "json");
    assert.equal(payload.tools, undefined);
  }
  assert.equal(attempts, 2);
});

test("the API rejects an unauthenticated call before contacting billing or Gateway", async () => {
  let response;
  const res = { setHeader() {}, end(body) { response = JSON.parse(body); } };
  await handleStudyAi({ method: "POST", headers: {}, body: { action: "resume" } }, res, {});
  assert.equal(res.statusCode, 401);
  assert.match(response.error, /wallet/);
});

test("public estimates use only the live Vercel catalog, without storage, credentials or a wallet", async t => {
  let outputPrice = "0.000005";
  const requests = [];
  t.mock.method(globalThis, "fetch", async (url, init) => {
    requests.push(String(url));
    assert.equal(init.cache, "no-store");
    return Response.json({ data: [modelEntry({ input: "0", output: outputPrice })] });
  });
  const res = { setHeader() {}, end(body) { this.data = JSON.parse(body); } };
  const input = { method: "POST", headers: {}, body: { action: "quote", kind: "flashcards", input: prompt, model: "ignored/client" } };
  await handleStudyAi(input, res, settings);
  assert.equal(res.statusCode, 200);
  const publicFields = ["amountMicros", "inputTokens", "maxOutputTokens", "symbol", "network", "mint", "decimals", "requestHash"];
  assert.deepEqual(Object.keys(res.data.order.quote).sort(), publicFields.sort());
  assert.ok(res.data.order.quote.inputTokens > 0);
  assert.equal(res.data.order.quote.maxOutputTokens, 2000);
  assert.equal(res.data.order.quote.amountMicros, 14000);
  outputPrice = "0.000010";
  await handleStudyAi(input, res, settings);
  assert.equal(res.data.order.quote.amountMicros, 28000);
  outputPrice = "0";
  await handleStudyAi(input, res, settings);
  assert.equal(res.data.order.quote.amountMicros, 1120);
  const receipt = publicOrder({ ...res.data.order, status: "complete", quote: { ...res.data.order.quote,
    model: route.model, provider: "private-provider", tier: "flex", modelCostMicros: 0, markupPercent: 40 } });
  assert.deepEqual(Object.keys(receipt.quote).sort(), publicFields);
  assert.deepEqual(requests, Array(3).fill("https://ai-gateway.vercel.sh/v1/models"));
});
