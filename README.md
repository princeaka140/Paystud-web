# PayStud web

React + Vite frontend for [Paystud](https://github.com/Emmai-dg1/PayStud), connected to the Paystud escrow program on Solana devnet.

- Program ID: `DsfJSf1GFf1v2M2oxYYFRcLtNoKTFkRcnhT8vwtQPa1v`
- Backend repo (Anchor program, tests): add the link to your backend repo here

## Run it

    npm install
    cp .env.example .env     # optional, defaults work on devnet
    npm run dev

Set your Solana wallet to **Devnet**. AI study purchases and tutoring use the same configured devnet SPL token. The wallet pays transaction fees in devnet SOL.

## Book Loop and academic bounties

Book Loop uses the existing PayStud program on devnet. Givers choose the 0.05 USDC minimum contribution or a custom price of at least 0.05 USDC. Listing publishes an offer and its public details in a signed transaction memo. The first recipient to reserve locks payment in escrow using `book_session`. The giver uses `mark_delivered` at pickup, and the recipient uses `confirm_complete` to release payment. Open listings can be withdrawn with `cancel_offer`. Existing refund and 72-hour release rules apply. A giver without a profile creates one in the same transaction. Book completions are excluded from tutor counts and teaching achievements in the app.

Academic bounties are single-recipient rewards funded by their sponsors. A sponsor posts the reward and the evidence required, reviews applications, then approves a devnet token transfer from their wallet. Teaching bounties require completed PayStud sessions with 100 distinct students, verified against finalized program accounts. First class honours and custom achievements require sponsor review of the submitted evidence. Evidence is visible to the applicant and sponsor.

Apply `supabase/migrations/20261215000000_book_loop_and_academic_bounties.sql` after the existing migrations. Configure `SUPABASE_SERVICE_ROLE_KEY` as a server-only variable in Vercel or `.env.local`, along with the existing Supabase project settings. Wallet sign-in must be enabled. Bounty payouts use the configured devnet payment mint and decimals. A sponsor may need devnet SOL to initialize the recipient’s token account. Book Loop needs no database migration for its listings or payments. Pickup chat uses the existing private session messaging setup.

Run `node --test` for the database, permission, payment and study tests. Setting `STUDY_BROWSER_EXECUTABLE` to a Chrome or Edge executable also runs the browser flows.

## Paid AI study tools

Study → Flashcards generates question-and-answer decks from a topic or notes. Under **Simulations & quizzes**, describe an activity such as exploring a tide pool or taking a moon-phase quiz. The AI writes its HTML, CSS and JavaScript. PayStud saves the document with the purchase and opens it in a sandboxed browser frame. Controls, scoring and restarts run locally. Older numerical labs open in their original equation viewer.

### Enable billing

1. In the server environment, set `AI_GATEWAY_MODEL` to the Gateway's `publisher/model` ID and `STUDY_AI_BASE_PRICE_USD` to the base USD rate per bundle. The default is `0.0008`. Flashcards require structured output. HTML activities use text generation. Optionally set `AI_GATEWAY_SERVICE_TIER` to `flex` or `priority` when the model supports it.
2. To enable purchases, set `AI_GATEWAY_API_KEY`, `STUDY_AI_TREASURY_WALLET`, `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY`. Enable Solana Web3 sign-in, add the app origin to Auth redirect URLs, and apply the Supabase migrations in order through `20261201000001_metered_study_settlement.sql`. The receipt ledger uses the signed-in wallet and the project's publishable key. By default, the server derives receipt authorization tokens from the Gateway key. Set a stable private `STUDY_AI_RECEIPT_SECRET` before taking purchases if you rotate that key.
3. Set the treasury to your receiving wallet's public address and initialize its associated token account on devnet. The server and wallet use `VITE_PAYMENT_MINT`, `VITE_TOKEN_DECIMALS` and `VITE_TOKEN_SYMBOL`. Leaving the mint blank selects Circle's six-decimal devnet USDC. The server uses `VITE_RPC_URL` or the optional private `STUDY_AI_DEVNET_RPC_URL`. It checks the devnet genesis hash and verifies the mint and decimals on-chain.
4. Deploy the repository to Vercel with its Vite frontend and `api/study-ai.js` Node function. For local development, put the server settings in an ignored `.env.local` and run `npm run dev`. Keep the Gateway key and receipt secret in server-only variables.

### Metered pricing

Flashcards and HTML activities use the same metered rate. One bundle covers 1,000 input tokens and 2,000 output tokens. The charge scales with the larger fraction used, includes 40% markup and rounds up once at payment precision. With the default base rate, a full bundle costs **0.00112 devnet USDC**.

Before checkout, the server checks Gateway pricing and model capacity, then shows the estimated cost, token counts and refundable reserve. New metered generations use the model’s native output capacity. The confirmed token count determines the final charge, and settlement returns the unused reserve to the student’s wallet.

Checkout recalculates the total before preparing and accepting the signed devnet transfer. It stores a receipt before broadcasting, verifies the receiving account's finalized increase, and fulfills the signed purchase at its approved amount. A database compare-and-set and a unique payment signature prevent duplicate generation across retries. Older catalog-priced receipts for a different model retain their original pricing checks.

### Receipts and recovery

Students can reopen a saved deck, simulation or quiz under **Previous purchases**. A metered receipt shows the usage charge and the amount returned to the wallet. Eligible older fixed-price receipts offer **Generate with this payment** after a failed generation. That action confirms the original transfer and checks current Gateway rates before claiming one additional attempt.

For a receipt that still needs support, match the request ID in `study_ai_orders` to the Gateway request tag. The receipt's `usage` records the finish reason and available token counts for generation failures. Review charged failures and issue any refund from the treasury wallet.

The study API allows up to four minutes for one Gateway generation within a five-minute Vercel invocation. It reserves time to save the result. A timeout receipt records the elapsed time and whether PayStud's own deadline expired. A student can reopen the receipt while a generation is running.

Run `node --test` for the pricing, payment, concurrency, SDK and activity tests. Set `STUDY_BROWSER_EXECUTABLE` to a Chrome or Edge executable to include the browser interaction test. The tests use local Gateway fixtures.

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
