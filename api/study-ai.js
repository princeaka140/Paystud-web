import { createClient } from "@supabase/supabase-js";
import { createGateway } from "ai";
import { PublicKey } from "@solana/web3.js";
import { createHash, createHmac, randomUUID } from "node:crypto";
import { generateMaterial, requestSpec } from "../server/study-ai/materials.js";
import { configuredRoute, liveEstimate, PricingError } from "../server/study-ai/pricing.js";
import { checkTreasury, devnetConnection, inspectOrBroadcast, verifySignedPayment } from "../server/study-ai/payments.js";
import { STUDY_NETWORK } from "../shared/studyPayment.js";
import { advanceOrder, publicOrder, publicQuote } from "../server/study-ai/orders.js";

class RequestError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
const fail = (status, message) => { throw new RequestError(status, message); };
const hash = value => createHash("sha256").update(value).digest("hex");
const validId = id => typeof id === "string" && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id);
async function bodyOf(req) {
  const limit = 32 * 1024;
  if (Number(req.headers["content-length"]) > limit) fail(413, "Study request is too large.");
  let value = req.body;
  if (value === undefined) {
    const chunks = [];
    let size = 0;
    for await (const chunk of req) {
      size += chunk.length;
      if (size > limit) fail(413, "Study request is too large.");
      chunks.push(Buffer.from(chunk));
    }
    value = Buffer.concat(chunks).toString("utf8");
  }
  if (typeof value === "string") {
    if (Buffer.byteLength(value) > limit) fail(413, "Study request is too large.");
    try { value = JSON.parse(value); } catch { fail(400, "Invalid JSON request."); }
  }
  if (!value || Array.isArray(value) || typeof value !== "object") fail(400, "Invalid study request.");
  return value;
}

function studyStore(db, userId, wallet, secret) {
  const owned = query => query.eq("user_id", userId).eq("wallet", wallet);
  const receiptToken = row => createHmac("sha256", secret).update(JSON.stringify(["study-receipt-v1", userId, wallet, row.id, row.signature])).digest("hex");
  async function find(id) {
    if (!validId(id)) fail(400, "Invalid study request ID.");
    const { data, error } = await owned(db.from("study_ai_orders").select("*")).eq("id", id).maybeSingle();
    if (error) throw error;
    return data;
  }
  return {
    find,
    authentic: row => !!secret && row.receipt_hash === hash(receiptToken(row)),
    async reload(id) {
      return (await find(id)) || fail(404, "This purchase was not found for your wallet.");
    },
    async transition(row, changes) {
      const { data, error } = await db.rpc("advance_study_ai_receipt", {
        purchase_id: row.id, expected_status: row.status, changes, receipt_token: receiptToken(row),
      }).maybeSingle();
      if (error) throw error;
      return data;
    },
    async insert(fields) {
      const { data, error } = await db.from("study_ai_orders").insert({
        ...fields, user_id: userId, wallet, receipt_hash: hash(receiptToken(fields)),
      }).select("*").single();
      if (error?.code === "23505") return (await find(fields.id)) || fail(409, "This payment already has a receipt.");
      if (error) throw error;
      return data;
    },
    async history(kind, offset) {
      if (!["flashcards","simulation"].includes(kind) || !Number.isSafeInteger(offset) || offset < 0 || offset > 100000) fail(400, "Invalid history request.");
      const query = owned(db.from("study_ai_orders").select("id,title,kind,status,wallet,treasury,quote,created_at,expires_at,signature,message"))
        .eq("kind", kind).neq("status", "quoted").order("created_at", { ascending: false }).order("id", { ascending: false });
      const { data, error } = await query.range(offset, offset + 10);
      if (error) throw error;
      return { orders: data.slice(0, 10).map(row => publicOrder(row)), hasMore: data.length > 10 };
    },
  };
}

async function price(spec, env, selection) {
  try { return await liveEstimate(spec, env, selection); }
  catch (error) {
    if (error instanceof PricingError) throw error;
    fail(503, "Vercel AI Gateway pricing is unavailable. Try again when a price can be verified.");
  }
}

async function studyEstimate(input, env) {
  let spec;
  try { spec = await requestSpec(input.kind, input.input); } catch (error) { fail(400, error.message); }
  const quote = await price(spec, env, configuredRoute(env));
  quote.requestHash = hash(JSON.stringify([input.kind, spec.prompt, quote.model, quote.provider, quote.tier,
    quote.network, quote.mint, quote.decimals, quote.amountMicros, quote.inputTokens, quote.maxOutputTokens]));
  const order = {
    id: input.id || randomUUID(), kind: input.kind, status: "quoted", title: spec.prompt.slice(0, 72),
    wallet: input.wallet ?? null, treasury: env.STUDY_AI_TREASURY_WALLET || null, quote: publicQuote(quote),
    expiresAt: new Date(Date.now() + 10 * 60_000).toISOString(),
  };
  return { order, spec, quote };
}

async function processRequest(req, env) {
  const input = await bodyOf(req);
  // Estimating only reads Vercel's public catalog. Nothing is saved or signed.
  if (input.action === "quote") {
    const { order } = await studyEstimate({ ...input, id: undefined }, env);
    return { order };
  }
  if (!["history", "prepare", "submit", "resume"].includes(input.action)) fail(400, "Unknown study action.");
  const token = /^Bearer (\S+)$/i.exec(req.headers.authorization || "")?.[1];
  if (!token) fail(401, "Verify your wallet to use AI study tools.");
  const url = env.SUPABASE_URL || env.VITE_SUPABASE_URL;
  const publicKey = env.VITE_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !publicKey) fail(503, "Set up PayStud wallet sign-in to authorize a purchase.");
  const db = createClient(url, publicKey, { auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: "Bearer " + token } } });
  const { data: identity, error: authError } = await db.auth.getUser(token);
  if (authError || !identity.user) fail(401, "Your session expired. Verify your wallet again.");
  const { data: profile, error } = await db.from("wallet_profiles").select("wallet_address").eq("user_id", identity.user.id).maybeSingle();
  if (error) throw error;
  const wallet = profile?.wallet_address;
  if (!wallet || wallet !== input.wallet) fail(403, "The verified wallet must match the connected wallet.");
  const apiKey = env.AI_GATEWAY_API_KEY;
  const store = studyStore(db, identity.user.id, wallet, env.STUDY_AI_RECEIPT_SECRET || apiKey);
  if (input.action === "history") return store.history(input.kind, input.offset ?? 0);
  let order = input.action === "resume" ? await store.reload(input.id) : await store.find(input.id);
  if (order && (order.quote.network !== STUDY_NETWORK || !["submitted","unconfirmed","running"].includes(order.status))) {
    return { order: publicOrder(order, true) };
  }
  if (!apiKey) fail(503, "The server’s Vercel AI Gateway key is not configured.");
  const connection = await devnetConnection(env);
  if (!order) {
    const { order: proposed, spec, quote } = await studyEstimate(input, env);
    // Prices and terms supplied by the browser only describe what the student saw.
    // Compute the payable amount independently every time.
    if (!input.expected || quote.amountMicros !== input.expected.amountMicros ||
        quote.requestHash !== input.expected.requestHash) {
      if (input.action === "prepare") return { order: proposed };
      fail(409, "The price changed. Get a fresh estimate before signing.");
    }
    let treasury;
    try { treasury = new PublicKey(env.STUDY_AI_TREASURY_WALLET || "").toBase58(); }
    catch { fail(503, "The AI receiving wallet is not configured."); }
    if (treasury === wallet) fail(400, "Use a wallet other than the receiving treasury for purchases.");
    const [credits] = await Promise.all([
      createGateway({ apiKey }).getCredits().catch(() => fail(503, "Could not verify the server’s AI Gateway account.")),
      checkTreasury(connection, treasury, quote).catch(() => fail(503, "Check the receiving devnet token account, mint and decimals.")),
    ]);
    if (!Number.isFinite(Number(credits.balance)) || Number(credits.balance) * 1e6 < quote.modelCostMicros) fail(503, "AI Gateway credit is insufficient for this request.");
    if (input.action === "prepare") return { order: proposed, blockhash: (await connection.getLatestBlockhash("finalized")).blockhash };
    let payment;
    try { payment = verifySignedPayment(proposed, input.signedPayment); } catch { fail(400, "The signed transaction does not match this quote."); }
    if (!(await connection.isBlockhashValid(payment.blockhash, { commitment: "finalized" })).value) fail(409, "The payment signature expired before submission. Approve a fresh blockhash.");
    // Persist only a signed purchase. The receipt records the approved amount and
    // route, without retaining the estimate or catalog prices.
    const { network, mint, decimals, symbol, model, provider, tier, amountMicros, requestHash } = quote;
    order = await store.insert({ id: proposed.id, kind: proposed.kind, prompt: spec.prompt, title: proposed.title, treasury,
      quote: { network, mint, decimals, symbol, model, provider, tier, amountMicros, requestHash },
      expires_at: proposed.expiresAt, status: "submitted", ...payment });
  }
  if (!store.authentic(order)) {
    return { order: publicOrder({ ...order, status: "review", message: "Keep this receipt for purchase verification." }) };
  }
  order = await advanceOrder(order, { ...store, price: (spec, route) => price(spec, env, route), inspect: row => inspectOrBroadcast(connection, row),
    generate: (row, spec) => generateMaterial(apiKey, row, spec) });
  return { order: publicOrder(order, true) };
}

export async function handleStudyAi(req, res, env) {
  res.setHeader("Cache-Control", "private, no-store");
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    res.statusCode = 405;
    return res.end(JSON.stringify({ error: "Use POST for AI study requests." }));
  }
  try {
    const result = await processRequest(req, env);
    res.statusCode = 200;
    res.end(JSON.stringify(result));
  } catch (err) {
    res.statusCode = err instanceof RequestError ? err.status : 503;
    const known = err instanceof RequestError || err instanceof PricingError;
    if (!known) console.error("AI study request failed", err.name || err.code || "dependency error");
    res.end(JSON.stringify({ error: known ? err.message : "AI billing is temporarily unavailable. Reopen an existing request to check its payment." }));
  }
}
export default function handler(req, res) { return handleStudyAi(req, res, process.env); }
