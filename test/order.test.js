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

function request(baseUrl, route, body) {
  return new Promise((resolve, reject) => {
    const requestBody = body === undefined ? null : JSON.stringify(body);
    const request = http.request(`${baseUrl}${route}`, {
      method: requestBody === null ? "GET" : "POST",
      agent: false,
      headers: requestBody === null
        ? {}
        : { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(requestBody) }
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

async function requestJson(baseUrl, route, body) {
  const response = await request(baseUrl, route, body);
  return { response, data: JSON.parse(response.body.toString("utf8")) };
}

test("all products have valid local images and COBOL quote calculations", async () => {
  await withStore(async ({ start }) => {
    const { baseUrl } = await start();
    const { response, data: products } = await requestJson(baseUrl, "/api/products");

    assert.equal(response.status, 200);
    assert.equal(products.length, 15);

    for (const product of products) {
      const imageResponse = await request(baseUrl, product.image);
      assert.equal(imageResponse.status, 200, `${product.name} image should load`);
      assert.match(
        imageResponse.headers["content-type"],
        /^image\/(jpeg|svg\+xml)/,
        `${product.name} should be served as an image`
      );
      assert.ok(imageResponse.body.length > 0);

      const quote = await requestJson(baseUrl, "/api/quote", {
        items: [{ id: product.id, quantity: 1 }]
      });
      assert.equal(quote.response.status, 200, `${product.name} quote should succeed`);
      assert.equal(quote.data.total, product.price);
      assert.equal(quote.data.items[0].subtotal, `${product.price}.00`);
    }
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
    store = await startStore(inventoryFile);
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
