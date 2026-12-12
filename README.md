# CRISALYN'S CLOTHING STORE

A fashion boutique storefront connected to a Node.js/Express API and a COBOL
order processor. COBOL remains responsible for product quantity validation,
stock checks, line subtotals, and order totals. Successful checkout stock is
persisted to `data/inventory.json`.

## Requirements

- Node.js 18 or later and npm
- GnuCOBOL (`cobc`)

On Debian/Ubuntu, install GnuCOBOL with:

```sh
sudo apt update
sudo apt install gnucobol
```

## Run

```sh
npm install
npm start
```

The start script compiles `backend/order.cob` and launches the store at
`http://localhost:3000`. Product photos are stored locally in
`assets/products`, so they do not depend on a remote image service at runtime.
Image source and license details are listed in
[`assets/products/ATTRIBUTION.txt`](assets/products/ATTRIBUTION.txt).
To reset the demo inventory to the original sample quantities, stop the server
and remove `data/inventory.json`.

## Test

```sh
npm test
```

The tests compile COBOL and check all 15 product images and price calculations,
multi-item orders, invalid quantities, stock updates across restarts, and
concurrent oversell protection.
