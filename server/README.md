# Smart POS API

## Database setup

Create the database and tables by running `schema.sql` in MySQL. The server
also ensures the POS and authentication tables exist at startup. Configure
`DB_HOST`, `DB_USER`, `DB_PASSWORD`, and `DB_NAME` for the server.

## Create the first administrator

Set `ADMIN_NAME`, `ADMIN_EMAIL`, and `ADMIN_PASSWORD` in the server process
environment. Use a password with at least 12 characters. Then run:

```sh
npm run create-admin
```

The command refuses to create another initial administrator if one already
exists. Do not commit credentials or put them in a tracked file.

## Run the API

Set `CLIENT_ORIGIN` to the exact client origin (defaults to
`http://localhost:5173`) and start the server with `npm start`.
Authentication uses an HTTP-only session cookie and requires the database
schema to be applied first. Production deployments must use HTTPS.

## Roles

- `ADMIN`: all application sections; can list and create staff accounts.
- `SUPERVISOR`: overview, transactions, inventory, and checkout.
- `CASHIER`: checkout by default. An administrator may grant read-only Inventory
  and/or Transactions access per cashier. Staff management and Settings remain
  administrator-only.

Administrators can create cashier and supervisor accounts, enable or disable
staff access, manage cashier area permissions, add and edit products, update
stock, review and export transaction history, and edit store details. Cashier
and supervisor passwords must contain at least 12 characters. Supervisors can
adjust stock but cannot create products or staff accounts.

Checkout requests use a unique idempotency key so repeated submissions return
the original order instead of recording a second sale.

## Live M-Pesa STK Push

The checkout sends a real Daraja STK Push request and does not complete the
sale or print a receipt until the callback confirms the payment. Till / Buy
Goods is the default transaction type. M-Pesa amounts are rounded to the
nearest whole KES, with the adjustment stored and shown on the receipt.

1. Register and configure a production Daraja app and obtain its consumer key,
   consumer secret, Till shortcode, and passkey from Safaricom.
2. Deploy the API at a publicly reachable HTTPS address. The callback URL must
   point to `https://YOUR_PUBLIC_DOMAIN/api/mpesa/callback`; localhost and
   private-network callbacks are rejected.
3. Add the M-Pesa variables shown in `.env.example` to the existing `.env`
   file (or configure them in the hosting provider's secret manager). Preserve
   the existing database settings. Set `MPESA_ENV=production`,
   `MPESA_SHORTCODE_TYPE=till`, and add the credentials and callback URL.
4. Restart the API and confirm the callback can reach the deployed server
   before accepting live checkout payments.

Never commit `.env` or send Daraja credentials in chat. Do not test by initiating
a live payment. A failed payment releases its stock reservation; an uncertain
provider outcome remains reserved for reconciliation and must not be retried as
a new sale until its status is checked.
