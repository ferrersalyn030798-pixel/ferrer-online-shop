# CRISALYN'S CLOTHING STORE

A responsive pink, black, and white clothing storefront built on the existing
static HTML/CSS/JavaScript app, Node.js/Express API, local product catalog, and
GnuCOBOL order processor. Product photos, logo, and the original 15 products
remain in place.

## Requirements

- Node.js 18 or later and npm
- GnuCOBOL (`cobc`)

On Debian/Ubuntu:

```sh
sudo apt update
sudo apt install gnucobol
```

## Run locally

```sh
npm install
npm start
```

The start script compiles `backend/order.cob` and serves the shop at
`http://localhost:3000`. To provision the first administrator, supply an email
and a password with at least 12 characters on the first startup:

```sh
ADMIN_EMAIL=owner@example.com ADMIN_PASSWORD='change-this-demo-password' npm start
```

Admin registration is not public. Save the admin credentials securely. Customer
passwords are hashed with Node.js `scrypt`; bearer session tokens are stored as
hashes. The JSON data files and uploaded proof/return images are created under
`data/` and are excluded from Git.

## Store features

- Product search, clothing-category filters (including sweaters and cardigans),
  price range, sorting, new arrivals, sales-based best sellers, product detail
  dialog, color swatches, six size options, and per-color/size inventory.
- Product cards include **Buy Now** and **Add to Bag** actions. Buy Now opens
  the option/quantity dialog and continues to checkout; Add to Bag keeps the
  customer in the multi-item shopping flow.
- Multi-item shopping bag with quantity controls and a free optional paper bag.
  Voucher codes include `WELCOME10` (10% off), `SAVE50` (₱50 off), and
  `FREESHIP`; orders with a ₱999+ item subtotal also receive automatic free
  shipping. Original shipping, shipping discount, and final shipping are shown
  separately.
- Seller messaging uses a private conversation token and a protected admin
  inbox. Messages and replies are saved to the local JSON store only; they are
  not emailed or delivered through an external messaging service.
- Customer registration/sign-in, saved profile/address, private order history,
  and status tracking.
- COD, bank transfer, GCash, and Maya checkout. Online reference numbers and
  optional proof uploads are recorded as **Pending Verification**. An
  authorized admin must review and explicitly update a payment; this app never
  reports a gateway-confirmed payment.
- Admin overview, paid-order sales totals, low-stock/out-of-stock alerts,
  per-variation stock and product management, customers, order/payment review,
  voucher creation/editing/expiry/enable controls, shipping/contact/payment-
  instruction settings, seller inbox, and return/refund request decisions.
- Contact form and FAQs. Contact details and payment instructions start as
  editable placeholders.

## COBOL order processing

Node.js validates requests and resolves catalog prices, product options,
vouchers, and shipping settings. It passes the selected SKU, quantity,
available SKU stock, unit price, percentage or fixed discount, shipping fee,
free-shipping voucher flag, and ₱999 threshold to `backend/order`. COBOL
validates quantities and stock and calculates line subtotals, discounts,
original/net shipping, and the final total. The Node API only commits the
resulting stock values after COBOL accepts the order; queued order processing
prevents concurrent oversells within the running server process.

Best sellers are derived from product quantities in actual paid, non-cancelled
orders. Admin-marked bestseller products may also be featured; no sales are
seeded or fabricated.

The original `data/inventory.json` product-stock format is retained for
compatibility. New option stock is saved alongside it using variation SKU IDs.
As no per-variation counts were present in the original catalog, the initial
demo quantity for each color/size starts at that product's original sample
stock. Review and set actual counts in the admin inventory before accepting
real orders.

## Test

```sh
npm test
```

Tests compile COBOL and cover existing product images, COBOL quotes and orders,
stock persistence, invalid quantities, concurrent oversell protection,
variant-specific checkout, percentage/fixed discounts, free-shipping voucher
and threshold calculations, seller-message privacy and persistence, account
privacy, admin authorization, payment verification state, and refund-request
validation.

## Demo and deployment notes

This repository is a local/demo shop, not a production commerce deployment.
There is no bank, GCash, Maya, shipping-carrier, email, or refund-provider
integration; the editable payment/contact information is placeholder text.
Payment verification, order status changes, and refund approval are admin
actions, not external transactions. The contact form stores messages locally
for admin review. Uploads are restricted to image formats and served only to
the customer who owns the order/request or an administrator.

The store uses local JSON files, a single-process order queue, and no
multi-instance database or payment gateway. Before public production use, move
state into a transactional database, serve over HTTPS, configure backups and
operational monitoring, and integrate verified payment/shipping providers.
Stock values for the original catalog are sample/demo values; update them
through the admin inventory controls.

Product image source and license information is in
[`assets/products/ATTRIBUTION.txt`](assets/products/ATTRIBUTION.txt).
