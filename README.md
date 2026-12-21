# PizzaHub — Server (Express + Better Auth + MongoDB + Stripe)

All PizzaHub APIs live here — including Better Auth (`/api/auth/*`). The Next.js
client makes HTTP calls to this server only; there are no Next.js API routes.

- **Client repo:** https://github.com/noushinfatema/pizzahub-client
- **Server repo:** https://github.com/noushinfatema/pizzahub-server
- **Live site:** https://pizzahub-frontend-cyan.vercel.app


## Stack / npm packages
Express 5, `better-auth` + `@better-auth/mongo-adapter`, `mongodb`, `stripe`, `multer`,
`cors`, `dotenv`, `jose`, `nodemon` (dev).

## Run locally
```bash
npm install
# .env names: MONGODB_URI, BETTER_AUTH_SECRET, BETTER_AUTH_URL, GOOGLE_CLIENT_ID,
# GOOGLE_CLIENT_SECRET, STRIPE_SECRET_KEY, STRIPE_PRICE_ID, IMGBB_API_KEY, CLIENT_URL, PORT
npm run dev     # nodemon, http://localhost:8000
npm start
npm run seed    # demo vendor + 6 pending items (server must be running)
node scripts/make-admin.js admin@pizzahub.local   # promote an existing user to admin
node scripts/smoke.js                              # end-to-end smoke test
```
Google OAuth: add redirect URI `<BETTER_AUTH_URL>/api/auth/callback/google`.
ImgBB: set `IMGBB_API_KEY` here only (never `NEXT_PUBLIC_…`); `POST /api/upload/image`
accepts multipart `image` (≤5MB, image MIME validated) and returns the ImgBB URL.

## MongoDB (single client, no topology-closed errors)
`lib/db.js` caches one `MongoClient` + connect promise on `globalThis` and never closes
it per request; Better Auth and all APIs share that client/db (`pizzahubDB`).
Collections: Better Auth `user`/`session`/`account`, plus `menuItems`, `orders`,
`transactions` (unique index on `stripeSessionId`).

## Roles & security
`role`: customer | vendor | admin; `premium` (bool) + `subscriptionPlan` are server-only
(public sign-up is forced to customer/vendor with `premium=false` via a Better Auth DB
hook — admin can never be self-registered). Middleware verifies the Better Auth session
(cookie) or a Bearer JWT (`jose`, `BETTER_AUTH_SECRET`), re-loads the user from Mongo,
then enforces roles server-side (401/403). Ownership is checked on every menu/order
mutation; prices/totals are computed from MongoDB; blocked users get 403. Admins are
promoted manually: sign up first, then `node scripts/make-admin.js <email>` or
`db.user.updateOne({email},{$set:{role:"admin"}})`.

## Stripe Premium — checkout + backend verification, NO WEBHOOKS
`POST /api/stripe/create-checkout-session` (vendor): `mode:"payment"`, `STRIPE_PRICE_ID`,
quantity 1, `customer_email`/`receipt_email` from the authenticated session, metadata
`{userId,email}` and `client_reference_id=userId`. Already-premium vendors get 409.
Success URL carries `session_id={CHECKOUT_SESSION_ID}` to the client's Payment Success
page, which calls `POST /api/stripe/verify-payment`. The server retrieves the session
from Stripe and verifies owner, mode, `payment_status==="paid"`, price id + quantity
(line items) and amount before setting `premium:true` on the Better Auth user and
writing an idempotent `transactions` record. No webhook secret/endpoint exists.
Customer orders use Demo Payment only (no Stripe).

## API summary
Auth `/api/auth/*` · Public menu `/api/menu/public|featured|:id` (search/filter/sort/pagination) ·
Vendor `/api/vendor/menu CRUD + availability`, `/api/vendor/orders`, `/api/vendor/stats` ·
Orders `/api/orders`, `/api/customer/orders[/:id/cancel]` ·
`/api/me` GET/PATCH (role/premium ignored) · Upload `/api/upload/image` ·
Admin `/api/admin/users|menu|orders|transactions|stats` · Stripe `/api/stripe/*`.
Errors are consistent `{success:false,message}` with proper status codes.
