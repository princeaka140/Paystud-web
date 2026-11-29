# PayStud web

React + Vite frontend for [Paystud](https://github.com/Emmai-dg1/PayStud), connected to the Paystud escrow program on Solana devnet.

- Program ID: `DsfJSf1GFf1v2M2oxYYFRcLtNoKTFkRcnhT8vwtQPa1v`
- Backend repo (Anchor program, tests): add the link to your backend repo here

## Run it

    npm install
    cp .env.example .env     # optional, defaults work on devnet
    npm run dev

You need a Solana wallet (Phantom or Solflare) switched to **Devnet**.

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
in the current browser. Study questions, flashcards, Resources, and Explore remain
frontend-only. Public study groups and chat messages sync live and persist in Supabase.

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
