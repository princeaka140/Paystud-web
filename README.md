# PayStud web

React + Vite frontend for [Paystud](https://github.com/Emmai-dg1/PayStud), connected to the Paystud escrow program on Solana devnet.

- Program ID: `DsfJSf1GFf1v2M2oxYYFRcLtNoKTFkRcnhT8vwtQPa1v`
- Backend repo (Anchor program, tests): add the link to your backend repo here

## Run it

    npm install
    cp .env.example .env     # optional, defaults work on devnet
    npm run dev

Set your Solana wallet to **Devnet**. AI study purchases and tutoring use the same configured devnet SPL token. The wallet pays transaction fees in devnet SOL.

## Paid AI study tools

Study → Flashcards generates question-and-answer decks from notes. Study → Simulation labs generates a numerical model with its own parameters, state variables, equations, units and experiment. The browser integrates the equations with a fourth-order Runge–Kutta solver. Sliders, playback, scrubbing and saved material run locally after purchase.

### Enable billing

1. To enable estimates, set `AI_GATEWAY_MODEL` in the server environment to the exact catalog ID of a text model that supports structured output. Use `publisher/model` format. Optionally set `AI_GATEWAY_SERVICE_TIER` to `flex` or `priority` for a model that publishes that tier. A blank tier uses standard pricing.
2. To enable purchases, set `AI_GATEWAY_API_KEY`, `STUDY_AI_TREASURY_WALLET`, `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY`. Enable Solana Web3 sign-in, add the app origin to Auth redirect URLs, and apply the Supabase migrations in order through `20261130000001_study_ai_receipts.sql`. The receipt ledger uses the signed-in wallet and the project's publishable key. By default, the server derives receipt authorization tokens from the Gateway key. Set a stable private `STUDY_AI_RECEIPT_SECRET` before taking purchases if you rotate that key.
3. Set the treasury to your receiving wallet's public address and initialize its associated token account on devnet. The server and wallet use `VITE_PAYMENT_MINT`, `VITE_TOKEN_DECIMALS` and `VITE_TOKEN_SYMBOL`. Leaving the mint blank selects Circle's six-decimal devnet USDC. The server uses `VITE_RPC_URL` or the optional private `STUDY_AI_DEVNET_RPC_URL`. It checks the devnet genesis hash and verifies the mint and decimals on-chain.
4. Deploy the repository to Vercel with its Vite frontend and `api/study-ai.js` Node function. For local development, put the server settings in an ignored `.env.local` and run `npm run dev`. Keep the Gateway key and receipt secret in server-only variables.

### How the fixed price is set

Every estimate fetches `GET https://ai-gateway.vercel.sh/v1/models` and passes the configured model's live rates to the usage estimator. For prices marked as provider-dependent, the API also checks Vercel's provider listings and pins the priced provider for the purchase. Estimates are transient and work before wallet sign-in. The purchase receipt is created after the user signs a transfer.

The input estimate counts UTF-8 bytes in the notes, instructions and schema, plus a 1,024-token formatting allowance. The output budget reserves the full limit of 2,000 tokens for cards or 2,600 for labs. The estimate covers the chosen provider's applicable text rates, context bands, regional rates and published peak multiplier. Missing prices block the purchase.

The server adds 40% to the usage estimate and rounds the result up to the supported payment precision. An explicitly zero-cost estimate uses a $0.0008 base, giving a total of 0.00112 devnet USDC with six-decimal tokens. Each quoted USD maps to one devnet test token. The student sees the total and the input and output token allowances. Devnet transfers have no monetary value. Live model calls spend real credits from your Vercel account.

The API stores the signed devnet transfer before broadcasting it. It verifies the payer, quote-specific transaction and the receiving account's finalized increase in the quoted token. It fetches Vercel prices again before preparing the payment, accepting the signature and claiming the order for one Gateway call. A database compare-and-set and a unique payment signature prevent duplicate generation across retries.

### Receipts and recovery

Students can reopen a completed deck or lab under **Previous purchases** for free. A missing response can be recovered by checking the same request ID. Orders in `review` require operator reconciliation. Match the devnet signature and wallet to the row in `study_ai_orders` and the request ID in Gateway's request tags. Review charged failures and issue any refund from the treasury wallet. A post-payment price increase beyond the reserve also goes to review before any model spend.

Run `node --test tests/study-ai*.test.js` for the pricing, payment, concurrency, SDK and simulation tests. Tests use local fixtures and exercise the installed SDK without incurring inference spend.

## How the screens map to the program

| Screen / button | Program instruction |
|---|---|
| Teach → Create tutor profile | `create_profile` |
| Teach → Post session | `create_offer` (also creates the tutor's token account if missing) |
| Teach → Cancel offer | `cancel_offer` |
| Find a tutor → Book | `book_session` (price locks in the escrow vault) |
| Teach → Mark session as delivered | `mark_delivered` |
| Find a tutor → Confirm and release payment | `confirm_complete` |
| Teach → Claim payment (after 72h) | `claim_after_timeout` |
| Cancel and refund / reclaim after no-show / Refund student | `refund` |
| Find a tutor → Submit rating | `leave_rating` |

Offers, ratings and balances are read directly from the chain. The wallet is the account, so there is no email or password.

## Getting test tokens

Sessions are priced in devnet USDC by default.

1. Get devnet SOL for fees from https://faucet.solana.com.
2. Get devnet USDC from the Circle faucet (https://faucet.circle.com, choose Solana Devnet).

To use your own test token instead, set `VITE_PAYMENT_MINT`, `VITE_TOKEN_DECIMALS` and `VITE_TOKEN_SYMBOL` in `.env`.

## Trying the full flow

A tutor cannot book their own session, so use two wallets (two browser profiles, or two accounts in one wallet).

1. Wallet A: Teach, create a profile, post a session starting a few minutes from now.
2. Wallet B: Find a tutor, book it (needs devnet USDC and SOL).
3. After the start time: wallet A marks it delivered, wallet B confirms and releases payment, then rates.
4. For the refund path: book a session, then cancel before it starts.

## Data sources

Home balances and session counts, tutor profiles, and session offers are read from
Solana devnet and refreshed every 15 seconds. The study streak is tracked per wallet
in the current browser. Study questions, Resources, and Explore run in the browser.
AI flashcards and custom simulations use Vercel AI Gateway and devnet wallet billing.
Public study groups and chat messages sync live and persist in Supabase.

# Public study groups

Groups are shared across browsers using Supabase Postgres and Realtime; chat messages
are public community content, not Solana transactions. Members verify wallet ownership
with a signature before creating, joining, or messaging. To enable them:

1. Enable the Solana Web3 provider in Supabase Auth.
2. Add the exact frontend URL (including its trailing slash) to Supabase Auth's
   Redirect URLs. Add each local, LAN, or production origin that users will open.
3. Configure `VITE_SUPABASE_URL` and a Supabase publishable key in `.env.local`.
4. Apply `supabase/migrations/20261128000000_private_messaging.sql`, then
   `supabase/migrations/20261128000001_backfill_web3_wallet_profiles.sql`,
   `supabase/migrations/20261128000002_grant_session_chat_service_role.sql`,
   `supabase/migrations/20261128000003_tutor_chat_message_requests.sql`, then
   `supabase/migrations/20261129000000_shared_study_groups.sql`.
5. Ensure Realtime is enabled for the project's `supabase_realtime` publication.

Existing groups from this browser are imported once after the remote project is
configured. Message history remains in Supabase and older messages can be loaded in
the group chat. Never expose a Supabase secret/service-role key in a `VITE_` variable.

# Private messaging

Study-partner matching and private DMs use Supabase. Tutor-session chats are available
once an on-chain offer is booked and remain available after completion. For a first
message, the sender submits a request; the recipient can accept it to open the chat
or decline it. The initial message becomes the first message in the chat after acceptance.

1. Enable the Solana Web3 provider in Supabase Auth.
2. Add the exact frontend URL (including its trailing slash) to Supabase Auth's
   Redirect URLs. Add each local, LAN, or production origin that users will open.
3. Set `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` in `.env.local`.
4. Apply `supabase/migrations/20261128000000_private_messaging.sql`, then
   `supabase/migrations/20261128000001_backfill_web3_wallet_profiles.sql`, then
   `supabase/migrations/20261128000002_grant_session_chat_service_role.sql`, then
   `supabase/migrations/20261128000003_tutor_chat_message_requests.sql`.
5. Link the Supabase CLI to this project, then deploy
   `supabase/functions/open-session-chat` with `supabase functions deploy open-session-chat`.

The browser only uses the publishable key. Never expose a Supabase service-role key
in a `VITE_` variable or client-side code. The Edge Function verifies the booked
session on devnet before creating its private conversation.
