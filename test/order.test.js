const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const { test } = require("node:test");
const { createApp } = require("../server");

async function closeServer(server) {
  if (!server?.listening) return;
  const closing = new Promise((resolve, reject) => {
    server.close(error => error ? reject(error) : resolve());
  });
  server.closeAllConnections();
  await closing;
}

async function startStore(inventoryFile) {
  const server = createApp({ inventoryFile }).listen(0, "127.0.0.1");
  await new Promise(resolve => server.once("listening", resolve));
  return {
    server,
    baseUrl: `http://127.0.0.1:${server.address().port}`
  };
}

async function withStore(run) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "crisalyn-shop-"));
  const inventoryFile = path.join(directory, "inventory.json");
  const servers = [];
  const start = async () => {
    const store = await startStore(inventoryFile);
    servers.push(store.server);
    return store;
  };

  try {
    await run({ inventoryFile, start });
  } finally {
    await Promise.all(servers.map(closeServer));
    fs.rmSync(directory, { recursive: true, force: true });
  }
}

function request(baseUrl, route, body, { method, token, headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    const requestBody = body === undefined ? null : JSON.stringify(body);
    const request = http.request(`${baseUrl}${route}`, {
      method: method || (requestBody === null ? "GET" : "POST"),
      agent: false,
      headers: {
        ...(requestBody === null ? {} : {
          "Content-Type": "application/json",
          "Content-Length": Buffer.byteLength(requestBody)
        }),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...headers
      }
    }, response => {
      const chunks = [];
      response.on("data", chunk => chunks.push(chunk));
      response.on("end", () => resolve({
        status: response.statusCode,
        headers: response.headers,
        body: Buffer.concat(chunks)
      }));
    });

    request.on("error", reject);
    request.end(requestBody ?? undefined);
  });
}

async function requestJson(baseUrl, route, body, options) {
  const response = await request(baseUrl, route, body, options);
  return { response, data: JSON.parse(response.body.toString("utf8")) };
}

test("all products have valid local images and COBOL quote calculations", async () => {
  await withStore(async ({ start }) => {
    const { baseUrl } = await start();
    const { response, data: products } = await requestJson(baseUrl, "/api/products");

    assert.equal(response.status, 200);
    assert.equal(products.length, 15);
    assert.equal(products.some(product => product.bestSeller), false);
    const storefront = await request(baseUrl, "/");
    assert.equal(storefront.status, 200);
    assert.match(storefront.body.toString("utf8"), /id="paper-bag"/);
    assert.match(storefront.body.toString("utf8"), /id="admin"/);
    assert.match(storefront.body.toString("utf8"), /id="message-dialog"/);
    assert.match(storefront.headers["content-security-policy"], /frame-ancestors 'none'/);

    for (const product of products) {
      const imageResponse = await request(baseUrl, product.image);
      assert.equal(imageResponse.status, 200, `${product.name} image should load`);
      assert.match(
        imageResponse.headers["content-type"],
        /^image\/jpeg$/,
        `${product.name} should be served as an image`
      );
      assert.ok(imageResponse.body.length > 0);
      assert.deepEqual([...imageResponse.body.subarray(0, 3)], [0xff, 0xd8, 0xff]);

      const quote = await requestJson(baseUrl, "/api/quote", {
        items: [{ id: product.id, quantity: 1 }]
      });
      assert.equal(quote.response.status, 200, `${product.name} quote should succeed`);
      assert.equal(quote.data.total, product.price);
      assert.equal(quote.data.items[0].subtotal, `${product.price}.00`);
    }
  });
});

test("saved product overrides keep valid original image paths when image data is missing or stale", async () => {
  await withStore(async ({ start, inventoryFile }) => {
    fs.writeFileSync(`${inventoryFile}.store.json`, JSON.stringify({
      productOverrides: {
        1: { id: 1, name: "Edited Basic T-Shirt" },
        2: { id: 2, name: "Edited Printed T-Shirt", image: "/assets/products/missing.jpg" }
      }
    }));
    const { baseUrl } = await start();
    const { data: products } = await requestJson(baseUrl, "/api/products");
    const first = products.find(product => product.id === 1);
    const second = products.find(product => product.id === 2);
    assert.equal(first.name, "Edited Basic T-Shirt");
    assert.equal(first.image, "/assets/products/basic-t-shirt.jpg");
    assert.equal(second.name, "Edited Printed T-Shirt");
    assert.equal(second.image, "/assets/products/printed-t-shirt.jpg");
    for (const product of [first, second]) {
      const image = await request(baseUrl, product.image);
      assert.equal(image.status, 200);
      assert.deepEqual([...image.body.subarray(0, 3)], [0xff, 0xd8, 0xff]);
    }
  });
});

test("legacy product stock is migrated into each option without losing its count", async () => {
  await withStore(async ({ start, inventoryFile }) => {
    fs.writeFileSync(inventoryFile, JSON.stringify({ 1: 12 }));
    const { baseUrl } = await start();
    const catalog = await requestJson(baseUrl, "/api/products");
    const shirt = catalog.data.find(product => product.id === 1);
    assert.equal(shirt.stock, 12);
    assert.equal(shirt.variants.find(variant => variant.id === 101).stock, 12);
    assert.equal(shirt.variants.find(variant => variant.id === 111).stock, 12);
    assert.equal(JSON.parse(fs.readFileSync(inventoryFile, "utf8"))[101], 12);
  });
});

test("COBOL calculates multi-item totals and checkout persists stock", async () => {
  await withStore(async ({ start, inventoryFile }) => {
    let store = await start();
    const { response, data } = await requestJson(store.baseUrl, "/api/order", {
      items: [
        { id: 1, quantity: 2 },
        { id: 5, quantity: 1 }
      ]
    });

    assert.equal(response.status, 200);
    assert.equal(data.total, 999);
    assert.deepEqual(data.stock, { 1: 28, 5: 24 });
    assert.deepEqual(
      data.items.map(item => item.subtotal),
      ["500.00", "499.00"]
    );

    const products = await requestJson(store.baseUrl, "/api/products");
    assert.equal(products.data.find(product => product.id === 1).stock, 28);
    assert.equal(products.data.find(product => product.id === 5).stock, 24);

    await closeServer(store.server);
    store = await start();
    const restartedProducts = await requestJson(store.baseUrl, "/api/products");
    assert.equal(restartedProducts.data.find(product => product.id === 1).stock, 28);
  });
});

test("COBOL rejects invalid quantities and overselling without changing stock", async () => {
  await withStore(async ({ start }) => {
    const { baseUrl } = await start();
    const fractional = await requestJson(baseUrl, "/api/order", {
      items: [{ id: 1, quantity: 1.5 }]
    });
    assert.equal(fractional.response.status, 422);
    assert.match(fractional.data.error, /whole number/);

    const duplicateOversell = await requestJson(baseUrl, "/api/order", {
      items: [
        { id: 1, quantity: 16 },
        { id: 1, quantity: 15 }
      ]
    });
    assert.equal(duplicateOversell.response.status, 422);
    assert.equal(duplicateOversell.data.error, "Insufficient stock");

    const oversized = await requestJson(baseUrl, "/api/order", {
      items: [{ id: 1, quantity: 31 }]
    });
    assert.equal(oversized.response.status, 422);
    assert.equal(oversized.data.error, "Insufficient stock");

    const products = await requestJson(baseUrl, "/api/products");
    assert.equal(products.data.find(product => product.id === 1).stock, 30);
  });
});

test("concurrent orders cannot consume the same stock twice", async () => {
  await withStore(async ({ start }) => {
    const { baseUrl } = await start();
    const orders = await Promise.all([
      requestJson(baseUrl, "/api/order", { items: [{ id: 1, quantity: 20 }] }),
      requestJson(baseUrl, "/api/order", { items: [{ id: 1, quantity: 20 }] })
    ]);

    assert.deepEqual(orders.map(order => order.response.status).sort(), [200, 422]);
    const products = await requestJson(baseUrl, "/api/products");
    assert.equal(products.data.find(product => product.id === 1).stock, 10);
  });
});

test("variant checkout applies WELCOME10 and shipping through COBOL", async () => {
  await withStore(async ({ start }) => {
    const { baseUrl } = await start();
    const registration = await requestJson(baseUrl, "/api/auth/register", {
      name: "Shop Customer",
      email: "customer@example.com",
      password: "A-safe-demo-password",
      phone: "+639001234567",
      address: "123 Sample Street, Manila"
    });
    assert.equal(registration.response.status, 201);

    const catalog = await requestJson(baseUrl, "/api/products");
    const whiteSmall = catalog.data[0].variants.find(variant =>
      variant.color === "White" && variant.size === "S"
    );
    assert.ok(whiteSmall);
    const quote = await requestJson(baseUrl, "/api/checkout/quote", {
      items: [{ skuId: whiteSmall.id, quantity: 2 }],
      promoCode: "welcome10"
    });
    assert.equal(quote.response.status, 200);
    assert.equal(quote.data.subtotal, 500);
    assert.equal(quote.data.discount, 50);
    assert.equal(quote.data.shipping, 80);
    assert.equal(quote.data.total, 530);

    const order = await requestJson(baseUrl, "/api/checkout", {
      items: [{ skuId: whiteSmall.id, quantity: 2 }],
      promoCode: "WELCOME10",
      paymentMethod: "GCash",
      referenceNumber: "DEMO-REFERENCE-001",
      paperBag: true,
      customer: {
        name: "Shop Customer",
        phone: "+639001234567",
        address: "123 Sample Street, Manila"
      }
    }, { token: registration.data.token });
    assert.equal(order.response.status, 201);
    assert.equal(order.data.order.total, 530);
    assert.equal(order.data.order.shippingFee, 80);
    assert.equal(order.data.order.shippingDiscount, 0);
    assert.equal(order.data.order.shipping, 80);
    assert.equal(order.data.order.payment.status, "Pending Verification");
    assert.equal(order.data.order.paperBag, true);
    assert.equal(order.data.stock[whiteSmall.id], 28);

    const updatedCatalog = await requestJson(baseUrl, "/api/products");
    const updatedWhiteSmall = updatedCatalog.data[0].variants.find(variant =>
      variant.id === whiteSmall.id
    );
    const untouchedBlackSmall = updatedCatalog.data[0].variants.find(variant =>
      variant.color === "Black" && variant.size === "S"
    );
    assert.equal(updatedWhiteSmall.stock, 28);
    assert.equal(untouchedBlackSmall.stock, 30);
  });
});

test("COBOL applies fixed discounts, voucher free shipping, and the automatic threshold", async () => {
  await withStore(async ({ start }) => {
    const { baseUrl } = await start();
    const listedVouchers = await requestJson(baseUrl, "/api/vouchers");
    assert.deepEqual(
      listedVouchers.data.map(voucher => voucher.code).sort(),
      ["FREESHIP", "SAVE50", "WELCOME10"]
    );

    const fixed = await requestJson(baseUrl, "/api/checkout/quote", {
      items: [{ skuId: 101, quantity: 2 }],
      promoCode: "SAVE50"
    });
    assert.equal(fixed.response.status, 200);
    assert.equal(fixed.data.subtotal, 500);
    assert.equal(fixed.data.discount, 50);
    assert.equal(fixed.data.shippingFee, 80);
    assert.equal(fixed.data.shippingDiscount, 0);
    assert.equal(fixed.data.shipping, 80);
    assert.equal(fixed.data.total, 530);

    const freeShipVoucher = await requestJson(baseUrl, "/api/checkout/quote", {
      items: [{ skuId: 101, quantity: 2 }],
      promoCode: "FREESHIP"
    });
    assert.equal(freeShipVoucher.response.status, 200);
    assert.equal(freeShipVoucher.data.discount, 0);
    assert.equal(freeShipVoucher.data.shippingFee, 80);
    assert.equal(freeShipVoucher.data.shippingDiscount, 80);
    assert.equal(freeShipVoucher.data.shipping, 0);
    assert.equal(freeShipVoucher.data.total, 500);

    const threshold = await requestJson(baseUrl, "/api/checkout/quote", {
      items: [{ skuId: 101, quantity: 4 }]
    });
    assert.equal(threshold.response.status, 200);
    assert.equal(threshold.data.subtotal, 1000);
    assert.equal(threshold.data.shippingFee, 80);
    assert.equal(threshold.data.shippingDiscount, 80);
    assert.equal(threshold.data.shipping, 0);
    assert.equal(threshold.data.total, 1000);
  });
});

test("seller messages are private, persisted locally, and available to the admin inbox", async () => {
  await withStore(async ({ start }) => {
    const previousEmail = process.env.ADMIN_EMAIL;
    const previousPassword = process.env.ADMIN_PASSWORD;
    process.env.ADMIN_EMAIL = "messages-owner@example.com";
    process.env.ADMIN_PASSWORD = "A-longer-messages-admin-password";
    let store;
    try {
      store = await start();
    } finally {
      if (previousEmail === undefined) delete process.env.ADMIN_EMAIL;
      else process.env.ADMIN_EMAIL = previousEmail;
      if (previousPassword === undefined) delete process.env.ADMIN_PASSWORD;
      else process.env.ADMIN_PASSWORD = previousPassword;
    }

    const opened = await requestJson(store.baseUrl, "/api/messages", {
      name: "Inbox Customer",
      message: "Do you have this in another size?"
    });
    assert.equal(opened.response.status, 201);
    assert.match(opened.data.notice, /local inbox/);
    assert.match(opened.data.notice, /does not send an email/);

    const privateRead = await requestJson(
      store.baseUrl, `/api/messages/${opened.data.id}`, undefined
    );
    assert.equal(privateRead.response.status, 404);
    const customerRead = await requestJson(
      store.baseUrl,
      `/api/messages/${opened.data.id}`,
      undefined,
      { headers: { "X-Conversation-Token": opened.data.accessToken } }
    );
    assert.equal(customerRead.response.status, 200);
    assert.equal(customerRead.data.messages[0].sender, "customer");

    const customer = await requestJson(store.baseUrl, "/api/auth/register", {
      name: "Inbox Customer",
      email: "inbox-customer@example.com",
      password: "A-safe-demo-password"
    });
    const deniedInbox = await requestJson(
      store.baseUrl, "/api/admin/messages", undefined, { token: customer.data.token }
    );
    assert.equal(deniedInbox.response.status, 403);
    const admin = await requestJson(store.baseUrl, "/api/auth/login", {
      email: "messages-owner@example.com",
      password: "A-longer-messages-admin-password"
    });
    const inbox = await requestJson(
      store.baseUrl, "/api/admin/messages", undefined, { token: admin.data.token }
    );
    assert.equal(inbox.data.length, 1);
    assert.equal(inbox.data[0].customerName, "Inbox Customer");
    assert.equal("tokenHash" in inbox.data[0], false);

    const reply = await requestJson(
      store.baseUrl,
      `/api/admin/messages/${opened.data.id}/reply`,
      { message: "Yes, please tell us which size you need." },
      { token: admin.data.token }
    );
    assert.equal(reply.response.status, 201);
    await closeServer(store.server);
    store = await start();
    const persistedThread = await requestJson(
      store.baseUrl,
      `/api/messages/${opened.data.id}`,
      undefined,
      { headers: { "X-Conversation-Token": opened.data.accessToken } }
    );
    assert.equal(persistedThread.data.messages.length, 2);
    assert.equal(persistedThread.data.messages[1].sender, "seller");
  });
});

test("customer account data is private and admin verification is role protected", async () => {
  await withStore(async ({ start }) => {
    const previousEmail = process.env.ADMIN_EMAIL;
    const previousPassword = process.env.ADMIN_PASSWORD;
    process.env.ADMIN_EMAIL = "owner@example.com";
    process.env.ADMIN_PASSWORD = "A-longer-admin-demo-password";
    let store;
    try {
      store = await start();
    } finally {
      if (previousEmail === undefined) delete process.env.ADMIN_EMAIL;
      else process.env.ADMIN_EMAIL = previousEmail;
      if (previousPassword === undefined) delete process.env.ADMIN_PASSWORD;
      else process.env.ADMIN_PASSWORD = previousPassword;
    }

    const customer = await requestJson(store.baseUrl, "/api/auth/register", {
      name: "First Customer",
      email: "first@example.com",
      password: "A-safe-demo-password"
    });
    const deniedAdmin = await requestJson(store.baseUrl, "/api/admin/summary", undefined, {
      token: customer.data.token
    });
    assert.equal(deniedAdmin.response.status, 403);

    const invalidReference = await requestJson(store.baseUrl, "/api/checkout", {
      items: [{ skuId: 101, quantity: 1 }],
      paymentMethod: "Maya",
      customer: { name: "First Customer", phone: "09123456789", address: "A complete sample address" }
    }, { token: customer.data.token });
    assert.equal(invalidReference.response.status, 400);

    const otherCustomer = await requestJson(store.baseUrl, "/api/auth/register", {
      name: "Second Customer",
      email: "second@example.com",
      password: "Another-safe-password"
    });
    const adminLogin = await requestJson(store.baseUrl, "/api/auth/login", {
      email: "owner@example.com",
      password: "A-longer-admin-demo-password"
    });
    assert.equal(adminLogin.data.user.role, "admin");
    const disabledVoucher = await requestJson(
      store.baseUrl,
      "/api/admin/vouchers/SAVE50",
      { active: false },
      { method: "PATCH", token: adminLogin.data.token }
    );
    assert.equal(disabledVoucher.data.active, false);
    const disabledQuote = await requestJson(store.baseUrl, "/api/checkout/quote", {
      items: [{ skuId: 101, quantity: 1 }],
      promoCode: "SAVE50"
    });
    assert.equal(disabledQuote.response.status, 400);
    const expiredVoucher = await requestJson(
      store.baseUrl,
      "/api/admin/vouchers",
      {
        code: "EXPIRED10",
        kind: "percent",
        percent: 10,
        expiresAt: new Date(Date.now() - 60_000).toISOString()
      },
      { token: adminLogin.data.token }
    );
    assert.equal(expiredVoucher.response.status, 201);
    const expiredQuote = await requestJson(store.baseUrl, "/api/checkout/quote", {
      items: [{ skuId: 101, quantity: 1 }],
      promoCode: "EXPIRED10"
    });
    assert.equal(expiredQuote.response.status, 400);
    const editedVoucher = await requestJson(
      store.baseUrl,
      "/api/admin/vouchers/SAVE50",
      { active: true, kind: "fixed", amount: 25, expiresAt: null },
      { method: "PATCH", token: adminLogin.data.token }
    );
    assert.equal(editedVoucher.response.status, 200);
    const editedVoucherQuote = await requestJson(store.baseUrl, "/api/checkout/quote", {
      items: [{ skuId: 101, quantity: 1 }],
      promoCode: "SAVE50"
    });
    assert.equal(editedVoucherQuote.response.status, 200);
    assert.equal(editedVoucherQuote.data.discount, 25);

    const newProduct = await requestJson(store.baseUrl, "/api/admin/products", {
      name: "Test Layer",
      category: "Jackets",
      price: 600,
      stock: 5,
      image: "/assets/products/denim-jacket.jpg",
      description: "A product used for admin CRUD testing.",
      colors: [{ name: "Black", hex: "#242124" }, { name: "Navy", hex: "#39465b" }],
      sizes: ["S", "M"],
      newArrival: true,
      bestSeller: false
    }, { token: adminLogin.data.token });
    assert.equal(newProduct.response.status, 201);
    assert.equal(newProduct.data.id, 16);
    const editedProduct = await requestJson(
      store.baseUrl,
      `/api/admin/products/${newProduct.data.id}`,
      { ...newProduct.data, price: 650, stock: 4, bestSeller: true },
      { method: "PUT", token: adminLogin.data.token }
    );
    assert.equal(editedProduct.response.status, 200);
    assert.equal(editedProduct.data.price, 650);
    assert.equal(editedProduct.data.bestSeller, true);
    const deletedProduct = await requestJson(
      store.baseUrl,
      `/api/admin/products/${newProduct.data.id}`,
      {},
      { method: "DELETE", token: adminLogin.data.token }
    );
    assert.equal(deletedProduct.response.status, 200);

    const shippingUpdate = await requestJson(
      store.baseUrl,
      "/api/admin/settings",
      { shippingFee: 95.5 },
      { method: "PATCH", token: adminLogin.data.token }
    );
    assert.equal(shippingUpdate.response.status, 200);
    assert.equal(shippingUpdate.data.shippingFee, 95.5);

    const placed = await requestJson(store.baseUrl, "/api/checkout", {
      items: [{ skuId: 101, quantity: 1 }],
      paymentMethod: "Bank Transfer",
      referenceNumber: "TRANSFER-DEMO-1",
      customer: { name: "First Customer", phone: "09123456789", address: "A complete sample address" }
    }, { token: customer.data.token });
    assert.equal(placed.response.status, 201);
    assert.equal(placed.data.order.payment.status, "Pending Verification");

    const proofImage = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/r9sAAAAASUVORK5CYII=";
    const proof = await requestJson(
      store.baseUrl,
      `/api/orders/${placed.data.order.id}/payment-proof`,
      { image: proofImage },
      { token: customer.data.token }
    );
    assert.equal(proof.response.status, 200);
    assert.equal(proof.data.status, "Pending Verification");
    const ownerOrder = await requestJson(
      store.baseUrl, `/api/orders/${placed.data.order.id}`, undefined,
      { token: customer.data.token }
    );
    const privateProof = await request(
      store.baseUrl, ownerOrder.data.payment.proofFile, undefined,
      { token: customer.data.token }
    );
    assert.equal(privateProof.status, 200);
    const deniedProof = await request(
      store.baseUrl, ownerOrder.data.payment.proofFile, undefined,
      { token: otherCustomer.data.token }
    );
    assert.equal(deniedProof.status, 404);

    const privateOrder = await requestJson(
      store.baseUrl, `/api/orders/${placed.data.order.id}`, undefined,
      { token: otherCustomer.data.token }
    );
    assert.equal(privateOrder.response.status, 404);
    const adminSummary = await requestJson(store.baseUrl, "/api/admin/summary", undefined, {
      token: adminLogin.data.token
    });
    assert.equal(adminSummary.data.pendingPayments, 1);
    assert.equal(adminSummary.data.totalSales, 0);

    const variantStock = await requestJson(
      store.baseUrl,
      "/api/admin/variants/111/stock",
      { stock: 0 },
      { method: "PATCH", token: adminLogin.data.token }
    );
    assert.equal(variantStock.response.status, 200);
    assert.equal(variantStock.data.stock, 0);
    const lowStock = await requestJson(store.baseUrl, "/api/admin/summary", undefined, {
      token: adminLogin.data.token
    });
    assert.ok(lowStock.data.lowStock.some(variant => variant.id === 111));

    const verified = await requestJson(
      store.baseUrl,
      `/api/admin/orders/${placed.data.order.id}`,
      { paymentStatus: "Paid", status: "Delivered" },
      { method: "PATCH", token: adminLogin.data.token }
    );
    assert.equal(verified.response.status, 200);
    assert.equal(verified.data.payment.status, "Paid");
    const paidSales = await requestJson(store.baseUrl, "/api/admin/summary", undefined, {
      token: adminLogin.data.token
    });
    assert.equal(paidSales.data.totalSales, placed.data.order.total);
    const paidBestSellers = await requestJson(store.baseUrl, "/api/products");
    assert.equal(paidBestSellers.data.find(product => product.id === 1).bestSeller, true);

    const refund = await requestJson(
      store.baseUrl,
      `/api/orders/${placed.data.order.id}/refunds`,
      { orderNumber: placed.data.order.id, reason: "The delivered item needs a return." },
      { token: customer.data.token }
    );
    assert.equal(refund.response.status, 201);
    const reviewedRefund = await requestJson(
      store.baseUrl,
      `/api/admin/refunds/${refund.data.id}`,
      { status: "Approved", note: "Return request approved for review." },
      { method: "PATCH", token: adminLogin.data.token }
    );
    assert.equal(reviewedRefund.response.status, 200);
    assert.equal(reviewedRefund.data.status, "Approved");
  });
});

test("voucher errors, order history, and refund decisions are validated", async () => {
  await withStore(async ({ start }) => {
    const { baseUrl } = await start();
    const account = await requestJson(baseUrl, "/api/auth/register", {
      name: "Return Customer",
      email: "returns@example.com",
      password: "A-safe-demo-password"
    });
    const badVoucher = await requestJson(baseUrl, "/api/checkout/quote", {
      items: [{ skuId: 101, quantity: 1 }],
      promoCode: "NOT-A-VOUCHER"
    });
    assert.equal(badVoucher.response.status, 400);

    const order = await requestJson(baseUrl, "/api/checkout", {
      items: [{ skuId: 101, quantity: 1 }],
      paymentMethod: "COD",
      customer: { name: "Return Customer", phone: "09123456789", address: "A complete sample address" }
    }, { token: account.data.token });
    assert.equal(order.response.status, 201);
    const missingReason = await requestJson(
      baseUrl,
      `/api/orders/${order.data.order.id}/refunds`,
      { orderNumber: order.data.order.id, reason: "no" },
      { token: account.data.token }
    );
    assert.equal(missingReason.response.status, 400);
    const request = await requestJson(
      baseUrl,
      `/api/orders/${order.data.order.id}/refunds`,
      { orderNumber: order.data.order.id, reason: "The item arrived damaged." },
      { token: account.data.token }
    );
    assert.equal(request.response.status, 201);
    assert.equal(request.data.status, "Pending");
    assert.equal(request.data.orderId, order.data.order.id);
  });
});
