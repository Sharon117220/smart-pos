# Smart POS client

## Run locally

Install dependencies and start the Vite development server:

```sh
npm install
npm run dev
```

The client uses `http://localhost:3001/api` by default. Set `VITE_API_BASE` to
the API base URL when the server is hosted elsewhere. The API and MySQL database
must be available before staff can sign in.

## Admin and store operations

Administrators can create cashier and supervisor accounts from **Staff**, add
and edit products or adjust stock from **Inventory**, manage cashier area
permissions from **Staff**, view and export transaction history from
**Transactions**, and edit store information from **Settings**. Supervisors can
review transactions and manage stock. Cashiers always have checkout access;
administrators can optionally grant read-only Inventory and Transactions access
per cashier.

In **Checkout**, use **Hold sale** to park the current basket and start serving
the next customer. **Held sales** shows waiting baskets; resuming one parks the
current basket first if it is not empty.

After a payment is recorded, the client opens the browser print dialog with a
receipt showing store details, the saved order number, itemized totals, cashier,
and payment information. M-Pesa checkout sends a real STK prompt and waits for
server verification before completing the order or printing. Its nearest-KES
rounding adjustment and Safaricom receipt number are included on the receipt.
The layout is sized for 80 mm thermal receipt paper; cash receipts include
tendered cash and change. Each sale prints once, and checkout submissions are
protected against double-clicks and safe to retry if the server saved the sale
but the response was interrupted.
