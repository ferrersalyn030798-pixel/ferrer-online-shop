const express = require("express");
const { spawn } = require("child_process");
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const seedCatalog = require("./products.json");

const INITIAL_SHIPPING_FEE = 80;
const DEFAULT_PAYMENT_INSTRUCTIONS = {
  bankTransfer: "Demo instructions: replace with your verified bank transfer details.",
  gcash: "Demo instructions: replace with your verified GCash details.",
  maya: "Demo instructions: replace with your verified Maya details."
};
const DEFAULT_CONTACT = {
  email: "hello@example.com",
  phone: "+63 900 000 0000",
  hours: "Monday–Saturday, 9:00 AM–5:00 PM"
};
const ORDER_STATUSES = [
  "Pending", "Processing", "Shipped", "Out for Delivery", "Delivered", "Cancelled"
];
const PAYMENT_METHODS = ["COD", "Bank Transfer", "GCash", "Maya"];
const MAX_PRODUCTS = 99;
const FREE_SHIPPING_THRESHOLD_CENTS = 99_900;
const DEFAULT_VOUCHERS = [
  { code: "WELCOME10", kind: "percent", percent: 10, active: true },
  { code: "SAVE50", kind: "fixed", amount: 50, active: true },
  { code: "FREESHIP", kind: "freeShipping", amount: 0, active: true }
];

function atomicWrite(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temporary = `${file}.${process.pid}.${crypto.randomBytes(5).toString("hex")}.tmp`;
  try {
    fs.writeFileSync(temporary, JSON.stringify(value, null, 2), { mode: 0o600 });
    fs.renameSync(temporary, file);
  } catch (error) {
    if (fs.existsSync(temporary)) fs.unlinkSync(temporary);
    throw error;
  }
}

function loadJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    atomicWrite(file, fallback);
    return fallback;
  }
}

function blankStore() {
  return {
    users: [],
    sessions: [],
    orders: [],
    refunds: [],
    contacts: [],
    conversations: [],
    vouchers: DEFAULT_VOUCHERS.map(voucher => ({ ...voucher })),
    settings: {
      shippingFee: INITIAL_SHIPPING_FEE,
      paymentInstructions: { ...DEFAULT_PAYMENT_INSTRUCTIONS },
      contact: { ...DEFAULT_CONTACT }
    },
    productOverrides: {},
    deletedProductIds: []
  };
}

function normalizeStore(store) {
  const defaults = blankStore();
  for (const [key, value] of Object.entries(defaults)) {
    if (store[key] === undefined) store[key] = value;
  }
  if (!Array.isArray(store.vouchers)) {
    throw new Error("Saved vouchers must be a voucher list.");
  }
  for (const voucher of DEFAULT_VOUCHERS) {
    if (!store.vouchers.some(saved => saved.code === voucher.code)) {
      store.vouchers.push({ ...voucher });
    }
  }
  if (!Array.isArray(store.conversations)) {
    throw new Error("Saved seller messages must be a conversation list.");
  }
  store.settings = { ...defaults.settings, ...store.settings };
  store.settings.paymentInstructions = {
    ...DEFAULT_PAYMENT_INSTRUCTIONS,
    ...store.settings.paymentInstructions
  };
  store.settings.contact = { ...DEFAULT_CONTACT, ...store.settings.contact };
  return store;
}

function productMap(store) {
  const products = new Map(
    seedCatalog.map(product => [product.id, { ...product }])
  );
  for (const id of store.deletedProductIds) products.delete(Number(id));
  for (const [id, product] of Object.entries(store.productOverrides)) {
    const productId = Number(id);
    const original = products.get(productId);
    const merged = { ...original, ...product, id: productId };
    const imagePath = typeof merged.image === "string" &&
      /^\/assets\/products\/[a-z0-9-]+\.(jpg|jpeg|png|webp)$/i.test(merged.image)
      ? path.join(__dirname, merged.image.slice(1))
      : "";
    if (original && (!imagePath || !fs.existsSync(imagePath))) {
      merged.image = original.image;
      merged.imageAlt = original.imageAlt;
    }
    products.set(productId, merged);
  }
  return products;
}

function variantsFor(product) {
  const colors = product.colors;
  const sizes = product.sizes;
  return colors.flatMap((color, colorIndex) =>
    sizes.map((size, sizeIndex) => ({
      id: product.id * 100 + colorIndex * 10 + sizeIndex + 1,
      color: color.name,
      colorHex: color.hex,
      size
    }))
  );
}

function initialInventory() {
  const inventory = {};
  for (const product of seedCatalog) {
    inventory[product.id] = product.stock;
    for (const variant of variantsFor(product)) inventory[variant.id] = product.stock;
  }
  return inventory;
}

function validateInventory(inventory) {
  if (!inventory || typeof inventory !== "object" || Array.isArray(inventory)) {
    throw new Error("Saved inventory must be a product stock map.");
  }
  for (const [skuId, stock] of Object.entries(inventory)) {
    if (!/^\d{1,4}$/.test(skuId) || !Number.isInteger(stock) || stock < 0 || stock > 999) {
      throw new Error(`Invalid saved stock for product option ${skuId}.`);
    }
  }
  return inventory;
}

function createApp({
  inventoryFile = path.join(__dirname, "data", "inventory.json"),
  storeFile,
  uploadDirectory
} = {}) {
  const app = express();
  storeFile ||= inventoryFile === path.join(__dirname, "data", "inventory.json")
    ? path.join(__dirname, "data", "store.json")
    : `${inventoryFile}.store.json`;
  uploadDirectory ||= inventoryFile === path.join(__dirname, "data", "inventory.json")
    ? path.join(__dirname, "data", "uploads")
    : `${inventoryFile}.uploads`;
  const inventory = validateInventory(loadJson(inventoryFile, initialInventory()));
  let store = normalizeStore(loadJson(storeFile, blankStore()));
  let orderQueue = Promise.resolve();
  const loginAttempts = new Map();
  const writeStore = () => atomicWrite(storeFile, store);
  const saveInventory = () => atomicWrite(inventoryFile, inventory);
  const products = () => productMap(store);
  let inventoryMigrated = false;
  for (const product of products().values()) {
    const savedProductStock = inventory[product.id];
    for (const variant of variantsFor(product)) {
      if (!Number.isInteger(inventory[variant.id])) {
        inventory[variant.id] = savedProductStock ?? product.stock;
        inventoryMigrated = true;
      }
    }
    if (product.id <= 15) {
      const defaultStock = inventory[product.id * 100 + 1] ?? savedProductStock ?? product.stock;
      if (inventory[product.id] !== defaultStock) {
        inventory[product.id] = defaultStock;
        inventoryMigrated = true;
      }
    }
  }
  if (inventoryMigrated) atomicWrite(inventoryFile, inventory);
  const findVariant = skuId => {
    for (const product of products().values()) {
      const variant = variantsFor(product).find(item => item.id === skuId);
      if (variant) return { product, variant };
    }
    return null;
  };
  const refreshProductStockAlias = (product, stock) => {
    if (product.id <= 15) inventory[product.id] = stock;
  };

  app.disable("x-powered-by");
  app.use((req, res, next) => {
    if (req.path.startsWith("/api/")) res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("X-Frame-Options", "DENY");
    res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
    res.setHeader(
      "Content-Security-Policy",
      "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'; form-action 'self'"
    );
    next();
  });
  app.use(express.json({ limit: "8mb" }));

  function publicUser(user) {
    const { passwordHash, passwordSalt, ...safeUser } = user;
    return safeUser;
  }

  function findSession(req) {
    const match = req.get("authorization")?.match(/^Bearer ([A-Za-z0-9_-]+)$/);
    if (!match) return null;
    const tokenHash = crypto.createHash("sha256").update(match[1]).digest("hex");
    const session = store.sessions.find(item =>
      item.tokenHash === tokenHash && item.expiresAt > Date.now()
    );
    if (!session) return null;
    const user = store.users.find(item => item.id === session.userId);
    return user ? { session, user } : null;
  }

  function requireUser(req, res, next) {
    const authenticated = findSession(req);
    if (!authenticated) return res.status(401).json({ error: "Please sign in to continue." });
    res.setHeader("Cache-Control", "no-store");
    req.user = authenticated.user;
    req.session = authenticated.session;
    next();
  }

  function requireAdmin(req, res, next) {
    if (req.user?.role !== "admin") {
      return res.status(403).json({ error: "Administrator access is required." });
    }
    next();
  }

  function issueSession(user) {
    const token = crypto.randomBytes(32).toString("base64url");
    store.sessions = store.sessions.filter(session => session.expiresAt > Date.now());
    store.sessions.push({
      tokenHash: crypto.createHash("sha256").update(token).digest("hex"),
      userId: user.id,
      expiresAt: Date.now() + 7 * 24 * 60 * 60 * 1000
    });
    writeStore();
    return token;
  }

  function seedAdmin() {
    const email = process.env.ADMIN_EMAIL?.trim().toLowerCase();
    const password = process.env.ADMIN_PASSWORD;
    if (!email && !password) return;
    if (!email || !password || password.length < 12 ||
        !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      throw new Error("Set a valid ADMIN_EMAIL and an ADMIN_PASSWORD of at least 12 characters.");
    }
    const existing = store.users.find(user => user.email === email);
    if (existing) {
      if (existing.role !== "admin") {
        throw new Error("The configured administrator email is already registered as a customer.");
      }
      return;
    }
    const passwordSalt = crypto.randomBytes(16).toString("hex");
    const passwordHash = crypto.scryptSync(password, passwordSalt, 64).toString("hex");
    store.users.push({
      id: crypto.randomUUID(),
      name: "Store administrator",
      email,
      phone: "",
      address: "",
      role: "admin",
      passwordSalt,
      passwordHash,
      createdAt: new Date().toISOString()
    });
    writeStore();
  }
  seedAdmin();

  function bestSellerIds() {
    const unitsSold = new Map();
    for (const order of store.orders) {
      if (order.payment?.status !== "Paid" || order.status === "Cancelled") continue;
      for (const item of order.items ?? []) {
        unitsSold.set(item.id, (unitsSold.get(item.id) ?? 0) + item.quantity);
      }
    }
    return new Set([...unitsSold]
      .filter(([, quantity]) => quantity > 0)
      .sort((left, right) => right[1] - left[1] || left[0] - right[0])
      .slice(0, 4)
      .map(([id]) => id));
  }

  app.get("/api/products", (req, res) => {
    const actualBestSellers = bestSellerIds();
    res.json([...products().values()].map(product => {
      const variants = variantsFor(product).map(variant => ({
        ...variant,
        stock: inventory[variant.id] ?? product.stock
      }));
      const defaultVariant = variants[0];
      return {
        ...product,
        bestSeller: product.bestSeller === true || actualBestSellers.has(product.id),
        stock: defaultVariant?.stock ?? 0,
        stockTotal: variants.reduce((sum, variant) => sum + variant.stock, 0),
        variants
      };
    }));
  });

  app.get("/api/settings", (req, res) => {
    res.json({
      shippingFee: store.settings.shippingFee,
      paymentInstructions: store.settings.paymentInstructions,
      contact: store.settings.contact
    });
  });

  app.get("/api/vouchers", (req, res) => {
    res.json(store.vouchers
      .filter(voucher => voucher.active && (!voucher.expiresAt || Date.parse(voucher.expiresAt) > Date.now()))
      .map(voucher => ({
        code: voucher.code,
        kind: voucher.kind ?? (voucher.percent ? "percent" : "fixed"),
        percent: voucher.percent,
        amount: voucher.amount,
        expiresAt: voucher.expiresAt ?? null
      })));
  });

  function quoteRequest(body, includeShipping = false) {
    if (!Array.isArray(body?.items) || body.items.length > 100) {
      return { error: "Invalid order items." };
    }
    const merged = new Map();
    for (const item of body.items) {
      const rawId = Number(item?.skuId ?? item?.id);
      const quantity = Number(item?.quantity);
      if (!Number.isSafeInteger(rawId) || !Number.isSafeInteger(quantity) ||
          quantity < 1 || quantity > 999) {
        return { error: "Quantity must be a whole number of zero or more." };
      }
      const skuId = rawId <= MAX_PRODUCTS && products().has(rawId)
        ? rawId * 100 + 1
        : rawId;
      const found = findVariant(skuId);
      if (!found) return { error: "One of the selected product options is unavailable." };
      merged.set(skuId, (merged.get(skuId) ?? 0) + quantity);
      if (merged.get(skuId) > 999) {
        return { error: "The selected quantity is too large." };
      }
    }
    if (!merged.size) {
      return {
        items: [], subtotal: 0, discount: 0, shippingFee: 0,
        shippingDiscount: 0, shipping: 0, total: 0
      };
    }

    let voucher = null;
    let discountBps = 0;
    let fixedDiscountCents = 0;
    let freeShippingVoucher = false;
    if (body?.promoCode) {
      const code = String(body.promoCode).trim().toUpperCase();
      voucher = store.vouchers.find(item => item.code === code && item.active);
      if (!voucher) return { error: "That promo code is invalid or inactive." };
      if (voucher.expiresAt && (!Number.isFinite(Date.parse(voucher.expiresAt)) ||
          Date.parse(voucher.expiresAt) <= Date.now())) {
        return { error: "That promo code has expired." };
      }
      const kind = voucher.kind ?? (voucher.percent ? "percent" : "fixed");
      if (kind === "percent") {
        const percent = Number(voucher.percent);
        if (!Number.isFinite(percent) || percent <= 0 || percent > 90) {
          return { error: "That promo code is not configured correctly." };
        }
        discountBps = Math.round(percent * 100);
      } else if (kind === "fixed") {
        const amount = Number(voucher.amount);
        if (!Number.isFinite(amount) || amount < 0.01 || amount > 1_000_000) {
          return { error: "That promo code is not configured correctly." };
        }
        fixedDiscountCents = Math.round(amount * 100);
      }
      else if (kind === "freeShipping") freeShippingVoucher = true;
      else return { error: "That promo code is not configured correctly." };
    }
    return {
      rows: [...merged].map(([skuId, quantity]) => {
        const { product, variant } = findVariant(skuId);
        return {
          skuId,
          quantity,
          stock: inventory[skuId] ?? product.stock,
          price: Number(product.price),
          product,
          variant
        };
      }),
      discountBps,
      fixedDiscountCents,
      freeShippingVoucher,
      voucherCode: voucher?.code ?? "",
      shippingFee: includeShipping ? store.settings.shippingFee : 0,
      freeShippingThresholdCents: includeShipping ? FREE_SHIPPING_THRESHOLD_CENTS : 0
    };
  }

  function runCobol(input) {
    return new Promise((resolve, reject) => {
      const executable = path.join(__dirname, "backend", "order");
      const child = spawn(executable, [], { stdio: ["pipe", "pipe", "pipe"] });
      let output = "";
      let errorOutput = "";
      let settled = false;
      const fail = error => {
        if (settled) return;
        settled = true;
        reject(error);
      };
      child.stdout.on("data", data => output += data);
      child.stderr.on("data", data => errorOutput += data);
      child.on("error", fail);
      child.stdin.on("error", fail);
      child.on("close", code => {
        if (settled) return;
        const lines = output.trim().split(/\r?\n/).filter(Boolean);
        const errorLine = lines.find(line => line.startsWith("ERROR|"));
        if (errorLine) {
          settled = true;
          return resolve({ error: errorLine.slice(6) });
        }
        if (code !== 0) return fail(new Error(errorOutput || `COBOL exited with status ${code}.`));
        settled = true;
        resolve({ lines });
      });
      child.stdin.end(input);
    });
  }

  function parseCobolOutput(lines, rows) {
    const items = [];
    const stock = {};
    let subtotal;
    let discount;
    let shipping;
    let shippingFee;
    let shippingDiscount;
    let total;
    for (const line of lines) {
      let match = line.match(/^ITEM\|(\d+)\|(\d+)\|(\d+\.\d{2})$/);
      if (match) {
        const skuId = Number(match[1]);
        const row = rows.find(item => item.skuId === skuId);
        const found = findVariant(skuId);
        if (!row || !found) throw new Error("COBOL returned an unknown product option.");
        items.push({
          id: found.product.id,
          skuId,
          name: found.product.name,
          color: found.variant.color,
          size: found.variant.size,
          quantity: Number(match[2]),
          unitPrice: Number(found.product.price),
          subtotal: Number(match[3]).toFixed(2)
        });
        continue;
      }
      match = line.match(/^STOCK\|(\d+)\|(\d+)$/);
      if (match) {
        stock[Number(match[1])] = Number(match[2]);
        continue;
      }
      match = line.match(/^(SUBTOTAL|DISCOUNT|SHIPPING|SHIPFEE|SHIPDISC|TOTAL)\|(\d+\.\d{2})$/);
      if (match) {
        const key = match[1].toLowerCase();
        if (key === "subtotal") subtotal = Number(match[2]);
        if (key === "discount") discount = Number(match[2]);
        if (key === "shipping") shipping = Number(match[2]);
        if (key === "shipfee") shippingFee = Number(match[2]);
        if (key === "shipdisc") shippingDiscount = Number(match[2]);
        if (key === "total") total = Number(match[2]);
        continue;
      }
      throw new Error(`Unexpected COBOL output: ${line}`);
    }
    const expectedStockIds = new Set(rows.map(item => item.skuId));
    if (items.length !== rows.length ||
        Object.keys(stock).length !== expectedStockIds.size ||
        [...expectedStockIds].some(id => stock[id] === undefined) ||
        [subtotal, discount, shipping, shippingFee, shippingDiscount, total]
          .some(value => value === undefined)) {
      throw new Error("COBOL did not return a complete order calculation.");
    }
    return { items, stock, subtotal, discount, shippingFee, shippingDiscount, shipping, total };
  }

  function submitToCobol(requestedRows, {
    commit,
    discountBps = 0,
    fixedDiscountCents = 0,
    freeShippingVoucher = false,
    shippingFee = 0,
    freeShippingThresholdCents = 0
  }) {
    const operation = orderQueue.then(async () => {
      const rows = requestedRows.map(row => {
        const found = findVariant(row.skuId);
        if (!found) throw new Error("Selected product option is no longer available.");
        return { ...row, stock: inventory[row.skuId] ?? found.product.stock };
      });
      const input = rows.map(row =>
        `ITEM|${row.skuId}|${row.quantity}|${row.stock}|${Math.round(row.price * 100)}`
      ).concat(
        `META|${discountBps}|${fixedDiscountCents}|${Math.round(shippingFee * 100)}|` +
        `${freeShippingVoucher ? 1 : 0}|${freeShippingThresholdCents}`,
        "END"
      ).join("\n") + "\n";
      const result = await runCobol(input);
      if (result.error) return { error: result.error };
      const calculation = parseCobolOutput(result.lines, rows);
      if (commit) {
        for (const [skuId, stock] of Object.entries(calculation.stock)) {
          inventory[skuId] = stock;
          const found = findVariant(Number(skuId));
          if (found) refreshProductStockAlias(found.product, inventory[found.product.id * 100 + 1] ?? stock);
        }
        saveInventory();
      }
      return calculation;
    });
    orderQueue = operation.then(() => undefined, () => undefined);
    return operation;
  }

  function sendQuote(req, res, { includeShipping = false } = {}) {
    const quote = quoteRequest(req.body, includeShipping);
    if (quote.error) return res.status(400).json({ error: quote.error });
    if (!quote.rows) return res.json(quote);
    const operation = submitToCobol(quote.rows, {
      commit: false,
      discountBps: quote.discountBps,
      fixedDiscountCents: quote.fixedDiscountCents,
      freeShippingVoucher: quote.freeShippingVoucher,
      shippingFee: quote.shippingFee,
      freeShippingThresholdCents: quote.freeShippingThresholdCents
    });
    operation.then(calculation => {
      if (!res.destroyed && calculation.error) {
        res.status(422).json({ error: calculation.error });
      } else if (!res.destroyed) {
        res.json({
          ...calculation,
          voucherCode: quote.voucherCode,
          skuStocks: Object.fromEntries(quote.rows.map(row => [row.skuId, row.stock]))
        });
      }
    }, error => {
      console.error("Order quote failed:", error);
      if (!res.destroyed) res.status(500).json({ error: "Unable to calculate this order." });
    });
  }

  app.post("/api/quote", (req, res) => sendQuote(req, res));
  app.post("/api/checkout/quote", (req, res) => sendQuote(req, res, { includeShipping: true }));

  app.post("/api/auth/register", (req, res) => {
    const { name, email, password, phone = "", address = "" } = req.body ?? {};
    if (typeof name !== "string" || name.trim().length < 2 || name.trim().length > 100 ||
        typeof email !== "string" || email.length > 254 ||
        !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
        typeof password !== "string" || password.length < 8 || password.length > 200 ||
        typeof phone !== "string" || phone.length > 40 ||
        typeof address !== "string" || address.length > 500) {
      return res.status(400).json({ error: "Enter a valid name, email, password, and contact details." });
    }
    const normalizedEmail = email.trim().toLowerCase();
    if (store.users.some(user => user.email === normalizedEmail)) {
      return res.status(409).json({ error: "An account with that email already exists." });
    }
    const passwordSalt = crypto.randomBytes(16).toString("hex");
    const passwordHash = crypto.scryptSync(password, passwordSalt, 64).toString("hex");
    const user = {
      id: crypto.randomUUID(),
      name: name.trim(),
      email: normalizedEmail,
      phone: phone.trim(),
      address: address.trim(),
      role: "customer",
      passwordSalt,
      passwordHash,
      createdAt: new Date().toISOString()
    };
    store.users.push(user);
    const token = issueSession(user);
    res.status(201).json({ token, user: publicUser(user) });
  });

  app.post("/api/auth/login", (req, res) => {
    const now = Date.now();
    for (const [ip, attempt] of loginAttempts) {
      if (attempt.resetAt <= now) loginAttempts.delete(ip);
    }
    const attempt = loginAttempts.get(req.ip);
    if (attempt && attempt.failures >= 10 && attempt.resetAt > now) {
      return res.status(429).json({ error: "Too many sign-in attempts. Try again in 15 minutes." });
    }
    const email = typeof req.body?.email === "string" ? req.body.email.trim().toLowerCase() : "";
    const password = req.body?.password;
    const user = store.users.find(item => item.email === email);
    const candidate = typeof password === "string" && user
      ? crypto.scryptSync(password, user.passwordSalt, 64)
      : Buffer.alloc(64);
    const expected = user ? Buffer.from(user.passwordHash, "hex") : Buffer.alloc(64);
    if (!user || typeof password !== "string" ||
        !crypto.timingSafeEqual(candidate, expected)) {
      const current = loginAttempts.get(req.ip);
      loginAttempts.set(req.ip, {
        failures: current && current.resetAt > now ? current.failures + 1 : 1,
        resetAt: current && current.resetAt > now ? current.resetAt : now + 15 * 60 * 1000
      });
      return res.status(401).json({ error: "Email or password is incorrect." });
    }
    loginAttempts.delete(req.ip);
    res.json({ token: issueSession(user), user: publicUser(user) });
  });

  app.get("/api/auth/me", requireUser, (req, res) => res.json(publicUser(req.user)));
  app.patch("/api/auth/profile", requireUser, (req, res) => {
    const { name, phone, address } = req.body ?? {};
    if (name !== undefined && (typeof name !== "string" || name.trim().length < 2 || name.length > 100) ||
        phone !== undefined && (typeof phone !== "string" || phone.length > 40) ||
        address !== undefined && (typeof address !== "string" || address.length > 500)) {
      return res.status(400).json({ error: "Please check your profile details." });
    }
    if (name !== undefined) req.user.name = name.trim();
    if (phone !== undefined) req.user.phone = phone.trim();
    if (address !== undefined) req.user.address = address.trim();
    writeStore();
    res.json(publicUser(req.user));
  });
  app.post("/api/auth/logout", requireUser, (req, res) => {
    store.sessions = store.sessions.filter(item => item !== req.session);
    writeStore();
    res.json({ success: true });
  });

  function createOrderRecord(user, body, calculation, quote, payment) {
    const order = {
      id: `CS-${Date.now()}-${crypto.randomBytes(3).toString("hex").toUpperCase()}`,
      userId: user?.id ?? null,
      customer: {
        name: user?.name ?? String(body.customer?.name ?? "Guest customer").trim(),
        email: user?.email ?? "",
        phone: user?.phone ?? String(body.customer?.phone ?? "").trim(),
        address: user?.address ?? String(body.customer?.address ?? "").trim()
      },
      items: calculation.items,
      subtotal: calculation.subtotal,
      discount: calculation.discount,
      voucherCode: quote.voucherCode,
      shippingFee: calculation.shippingFee,
      shippingDiscount: calculation.shippingDiscount,
      shipping: calculation.shipping,
      total: calculation.total,
      status: "Pending",
      payment: {
        method: payment.method,
        status: payment.method === "COD" ? "Pending" : "Pending Verification",
        reference: payment.reference ?? "",
        proofFile: "",
        instructions: payment.method === "COD"
          ? "Pay the delivery driver upon arrival."
          : store.settings.paymentInstructions[payment.methodKey]
      },
      paperBag: body.paperBag === true,
      createdAt: new Date().toISOString()
    };
    store.orders.unshift(order);
    writeStore();
    return order;
  }

  function validatePayment(body) {
    const method = body.paymentMethod;
    if (!PAYMENT_METHODS.includes(method)) return { error: "Choose a valid payment method." };
    const methodKey = {
      "Bank Transfer": "bankTransfer",
      GCash: "gcash",
      Maya: "maya"
    }[method];
    const reference = typeof body.referenceNumber === "string"
      ? body.referenceNumber.trim().slice(0, 100)
      : "";
    if (method !== "COD" && !reference) {
      return { error: "Enter your payment reference number. Payment will remain pending verification." };
    }
    return { method, methodKey, reference };
  }

  async function processCheckout(req, res, user, requireCustomerFields) {
    const payment = validatePayment(req.body ?? {});
    if (payment.error) return res.status(400).json({ error: payment.error });
    const quote = quoteRequest(req.body, true);
    if (quote.error) return res.status(400).json({ error: quote.error });
    if (!quote.rows?.length) return res.status(400).json({ error: "Your cart is empty." });
    if (requireCustomerFields && (
      typeof req.body.customer?.name !== "string" || req.body.customer.name.trim().length < 2 ||
      req.body.customer.name.trim().length > 100 ||
      typeof req.body.customer?.phone !== "string" || req.body.customer.phone.trim().length < 5 ||
      req.body.customer.phone.trim().length > 40 ||
      typeof req.body.customer?.address !== "string" || req.body.customer.address.trim().length < 8 ||
      req.body.customer.address.trim().length > 500
    )) {
      return res.status(400).json({ error: "Enter your name, contact number, and complete delivery address." });
    }
    if (user && req.body.customer) {
      const { name, phone, address } = req.body.customer;
      if (typeof name === "string") user.name = name.trim().slice(0, 100);
      if (typeof phone === "string") user.phone = phone.trim().slice(0, 40);
      if (typeof address === "string") user.address = address.trim().slice(0, 500);
    }
    const calculation = await submitToCobol(quote.rows, {
      commit: true,
      discountBps: quote.discountBps,
      fixedDiscountCents: quote.fixedDiscountCents,
      freeShippingVoucher: quote.freeShippingVoucher,
      shippingFee: quote.shippingFee,
      freeShippingThresholdCents: quote.freeShippingThresholdCents
    });
    if (calculation.error) return res.status(422).json({ error: calculation.error });
    const order = createOrderRecord(user, req.body, calculation, quote, payment);
    res.status(201).json({
      order,
      stock: Object.fromEntries(quote.rows.map(row => [
        row.skuId,
        inventory[row.skuId]
      ]))
    });
  }

  app.post("/api/checkout", requireUser, (req, res, next) => {
    processCheckout(req, res, req.user, true).catch(next);
  });

  app.post("/api/order", (req, res, next) => {
    const payment = { method: "COD", methodKey: undefined, reference: "" };
    const quote = quoteRequest({ items: req.body?.items }, true);
    if (quote.error) {
      return res.status(quote.error.includes("whole number") ? 422 : 400)
        .json({ error: quote.error });
    }
    if (!quote.rows?.length) return res.status(400).json({ error: "Select at least one item." });
    submitToCobol(quote.rows, {
      commit: true,
      discountBps: 0,
      fixedDiscountCents: 0,
      freeShippingVoucher: false,
      shippingFee: 0,
      freeShippingThresholdCents: 0
    }).then(calculation => {
      if (calculation.error) return res.status(422).json({ error: calculation.error });
      const order = createOrderRecord(null, req.body ?? {}, calculation, quote, payment);
      res.json({
        items: calculation.items,
        total: calculation.total,
        stock: Object.fromEntries(quote.rows.map(row => [
          findVariant(row.skuId).product.id,
          inventory[row.skuId]
        ])),
        order
      });
    }).catch(next);
  });

  app.get("/api/orders", requireUser, (req, res) => {
    res.json(store.orders.filter(order => order.userId === req.user.id));
  });
  app.get("/api/orders/:id", requireUser, (req, res) => {
    const order = store.orders.find(item =>
      item.id === req.params.id && item.userId === req.user.id
    );
    if (!order) return res.status(404).json({ error: "Order not found." });
    res.json(order);
  });

  function saveUpload(dataUrl, prefix) {
    if (typeof dataUrl !== "string") return "";
    const match = dataUrl.match(/^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/);
    if (!match || match[2].length > 5_333_336) {
      throw Object.assign(new Error("Upload a JPG, PNG, or WebP image smaller than 4 MB."), { status: 400 });
    }
    const buffer = Buffer.from(match[2], "base64");
    if (!buffer.length || buffer.length > 4_000_000) {
      throw Object.assign(new Error("The uploaded image is too large."), { status: 400 });
    }
    const isJpeg = match[1] === "image/jpeg" &&
      buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
    const isPng = match[1] === "image/png" &&
      buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    const isWebp = match[1] === "image/webp" &&
      buffer.toString("ascii", 0, 4) === "RIFF" &&
      buffer.toString("ascii", 8, 12) === "WEBP";
    if (!isJpeg && !isPng && !isWebp) {
      throw Object.assign(new Error("The uploaded file is not a valid image."), { status: 400 });
    }
    fs.mkdirSync(uploadDirectory, { recursive: true });
    const extension = { "image/jpeg": ".jpg", "image/png": ".png", "image/webp": ".webp" }[match[1]];
    const filename = `${prefix}-${crypto.randomUUID()}${extension}`;
    fs.writeFileSync(path.join(uploadDirectory, filename), buffer, { flag: "wx", mode: 0o600 });
    return `/uploads/${filename}`;
  }

  app.post("/api/orders/:id/payment-proof", requireUser, (req, res, next) => {
    try {
      const order = store.orders.find(item =>
        item.id === req.params.id && item.userId === req.user.id
      );
      if (!order) return res.status(404).json({ error: "Order not found." });
      if (order.payment.method === "COD") {
        return res.status(400).json({ error: "Payment proof is not needed for COD." });
      }
      order.payment.proofFile = saveUpload(req.body?.image, "payment");
      if (order.payment.proofFile) {
        order.payment.proofFile = order.payment.proofFile.replace("/uploads/", "/api/uploads/");
      }
      order.payment.status = "Pending Verification";
      writeStore();
      res.json({ status: order.payment.status });
    } catch (error) {
      next(error);
    }
  });

  app.post("/api/orders/:id/refunds", requireUser, (req, res, next) => {
    try {
      const order = store.orders.find(item =>
        item.id === req.params.id && item.userId === req.user.id
      );
      if (!order) return res.status(404).json({ error: "Order not found." });
      const reason = typeof req.body?.reason === "string" ? req.body.reason.trim() : "";
      if (req.body?.orderNumber !== order.id || reason.length < 5 || reason.length > 1000) {
        return res.status(400).json({ error: "Enter the matching order number and a reason." });
      }
      if (store.refunds.some(refund => refund.orderId === order.id && refund.status === "Pending")) {
        return res.status(409).json({ error: "A request for this order is already being reviewed." });
      }
      const request = {
        id: crypto.randomUUID(),
        orderId: order.id,
        userId: req.user.id,
        reason,
        photo: req.body.photo ? saveUpload(req.body.photo, "return").replace("/uploads/", "/api/uploads/") : "",
        status: "Pending",
        adminNote: "",
        createdAt: new Date().toISOString()
      };
      store.refunds.unshift(request);
      writeStore();
      res.status(201).json(request);
    } catch (error) {
      next(error);
    }
  });
  app.get("/api/refunds", requireUser, (req, res) => {
    res.json(store.refunds.filter(item => item.userId === req.user.id));
  });

  app.post("/api/contact", (req, res) => {
    const { name, email, message } = req.body ?? {};
    if (typeof name !== "string" || name.trim().length < 2 ||
        typeof email !== "string" || email.length > 254 ||
        !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
        typeof message !== "string" || message.trim().length < 5 || message.length > 3000) {
      return res.status(400).json({ error: "Please check your contact form details." });
    }
    store.contacts.unshift({
      id: crypto.randomUUID(),
      name: name.trim().slice(0, 100),
      email: email.trim().slice(0, 200),
      message: message.trim(),
      createdAt: new Date().toISOString()
    });
    writeStore();
    res.status(201).json({ message: "Thanks for your message. The shop team will follow up." });
  });

  function conversationTokenMatches(req, conversation) {
    const tokenValue = req.get("X-Conversation-Token") ?? "";
    if (typeof tokenValue !== "string" || tokenValue.length > 200 ||
        typeof conversation.tokenHash !== "string") return false;
    const suppliedHash = crypto.createHash("sha256").update(tokenValue).digest();
    const savedHash = Buffer.from(conversation.tokenHash, "hex");
    return suppliedHash.length === savedHash.length &&
      crypto.timingSafeEqual(suppliedHash, savedHash);
  }

  app.post("/api/messages", (req, res) => {
    const name = typeof req.body?.name === "string" ? req.body.name.trim() : "";
    const message = typeof req.body?.message === "string" ? req.body.message.trim() : "";
    if (name.length > 100 || message.length < 2 || message.length > 2000) {
      return res.status(400).json({ error: "Enter a message (2–2,000 characters) and a name under 100 characters." });
    }
    const accessToken = crypto.randomBytes(32).toString("base64url");
    const conversation = {
      id: crypto.randomUUID(),
      customerName: name || "Store visitor",
      tokenHash: crypto.createHash("sha256").update(accessToken).digest("hex"),
      messages: [{
        sender: "customer",
        message,
        createdAt: new Date().toISOString()
      }],
      createdAt: new Date().toISOString()
    };
    store.conversations.unshift(conversation);
    writeStore();
    res.status(201).json({
      id: conversation.id,
      accessToken,
      messages: conversation.messages,
      notice: "Saved to the store's local inbox. This does not send an email or guarantee an immediate reply."
    });
  });
  app.get("/api/messages/:id", (req, res) => {
    const conversation = store.conversations.find(item => item.id === req.params.id);
    if (!conversation || !conversationTokenMatches(req, conversation)) {
      return res.status(404).json({ error: "Conversation not found." });
    }
    res.json({ id: conversation.id, messages: conversation.messages });
  });
  app.post("/api/messages/:id", (req, res) => {
    const conversation = store.conversations.find(item => item.id === req.params.id);
    if (!conversation || !conversationTokenMatches(req, conversation)) {
      return res.status(404).json({ error: "Conversation not found." });
    }
    const message = typeof req.body?.message === "string" ? req.body.message.trim() : "";
    if (message.length < 2 || message.length > 2000 || conversation.messages.length >= 100) {
      return res.status(400).json({ error: "Messages must be 2–2,000 characters; a conversation can contain up to 100 messages." });
    }
    const savedMessage = {
      sender: "customer",
      message,
      createdAt: new Date().toISOString()
    };
    conversation.messages.push(savedMessage);
    writeStore();
    res.status(201).json({
      message: savedMessage,
      notice: "Saved to the store's local inbox. This does not send an email or guarantee an immediate reply."
    });
  });

  app.get("/api/admin/summary", requireUser, requireAdmin, (req, res) => {
    const allProducts = [...products().values()];
    const stockTotal = allProducts.reduce((total, product) =>
      total + variantsFor(product).reduce((sum, variant) =>
        sum + (inventory[variant.id] ?? product.stock), 0), 0);
    res.json({
      totalProducts: allProducts.length,
      totalOrders: store.orders.length,
      totalSales: store.orders
        .filter(order => order.payment.status === "Paid" && order.status !== "Cancelled")
        .reduce((sum, order) => sum + order.total, 0),
      availableStock: stockTotal,
      lowStock: allProducts.flatMap(product => variantsFor(product)
        .map(variant => ({ ...variant, productName: product.name, stock: inventory[variant.id] ?? product.stock }))
        .filter(variant => variant.stock <= 5)),
      pendingOrders: store.orders.filter(order => order.status === "Pending").length,
      pendingPayments: store.orders.filter(order =>
        order.payment.status === "Pending Verification" || order.payment.status === "Pending"
      ).length,
      customerMessages: store.conversations.reduce((total, thread) =>
        total + thread.messages.filter(message => message.sender === "customer").length, 0)
    });
  });
  app.get("/api/admin/orders", requireUser, requireAdmin, (req, res) => res.json(store.orders));
  app.get("/api/admin/customers", requireUser, requireAdmin, (req, res) =>
    res.json(store.users.filter(user => user.role === "customer").map(publicUser))
  );
  app.patch("/api/admin/customers/:id", requireUser, requireAdmin, (req, res) => {
    const customer = store.users.find(user =>
      user.id === req.params.id && user.role === "customer"
    );
    if (!customer) return res.status(404).json({ error: "Customer not found." });
    const { name, email, phone, address } = req.body ?? {};
    if (name !== undefined && (typeof name !== "string" || name.trim().length < 2 || name.length > 100) ||
        email !== undefined && (typeof email !== "string" || email.length > 254 ||
          !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
          store.users.some(user => user.id !== customer.id &&
            user.email === email.trim().toLowerCase())) ||
        phone !== undefined && (typeof phone !== "string" || phone.length > 40) ||
        address !== undefined && (typeof address !== "string" || address.length > 500)) {
      return res.status(400).json({ error: "Check the customer profile details and email address." });
    }
    if (name !== undefined) customer.name = name.trim();
    if (email !== undefined) customer.email = email.trim().toLowerCase();
    if (phone !== undefined) customer.phone = phone.trim();
    if (address !== undefined) customer.address = address.trim();
    writeStore();
    res.json(publicUser(customer));
  });
  app.get("/api/admin/refunds", requireUser, requireAdmin, (req, res) => res.json(store.refunds));
  app.get("/api/admin/contacts", requireUser, requireAdmin, (req, res) => res.json(store.contacts));
  app.get("/api/admin/messages", requireUser, requireAdmin, (req, res) =>
    res.json(store.conversations.map(({ tokenHash, ...conversation }) => conversation))
  );
  app.post("/api/admin/messages/:id/reply", requireUser, requireAdmin, (req, res) => {
    const conversation = store.conversations.find(item => item.id === req.params.id);
    if (!conversation) return res.status(404).json({ error: "Conversation not found." });
    const message = typeof req.body?.message === "string" ? req.body.message.trim() : "";
    if (message.length < 2 || message.length > 2000 || conversation.messages.length >= 100) {
      return res.status(400).json({ error: "Replies must be 2–2,000 characters; a conversation can contain up to 100 messages." });
    }
    conversation.messages.push({
      sender: "seller",
      message,
      createdAt: new Date().toISOString()
    });
    writeStore();
    res.status(201).json({ success: true });
  });

  app.patch("/api/admin/orders/:id", requireUser, requireAdmin, (req, res) => {
    const order = store.orders.find(item => item.id === req.params.id);
    if (!order) return res.status(404).json({ error: "Order not found." });
    const { status, paymentStatus } = req.body ?? {};
    if (status !== undefined && !ORDER_STATUSES.includes(status)) {
      return res.status(400).json({ error: "Choose a valid order status." });
    }
    if (paymentStatus !== undefined &&
        !["Pending", "Pending Verification", "Paid", "Rejected", "Refunded"].includes(paymentStatus)) {
      return res.status(400).json({ error: "Choose a valid payment status." });
    }
    if (status !== undefined) order.status = status;
    if (paymentStatus !== undefined) order.payment.status = paymentStatus;
    writeStore();
    res.json(order);
  });

  app.post("/api/admin/products", requireUser, requireAdmin, (req, res) => {
    if (products().size >= MAX_PRODUCTS) return res.status(400).json({ error: "The catalog has reached its product limit." });
    const product = validateProduct(req.body);
    if (product.error) return res.status(400).json({ error: product.error });
    const id = Math.max(
      0,
      ...seedCatalog.map(product => product.id),
      ...Object.keys(store.productOverrides).map(Number),
      ...store.deletedProductIds.map(Number)
    ) + 1;
    if (id > MAX_PRODUCTS) {
      return res.status(400).json({ error: "The product ID limit has been reached." });
    }
    const added = { ...product, id, stock: product.stock };
    store.productOverrides[id] = added;
    store.deletedProductIds = store.deletedProductIds.filter(value => Number(value) !== id);
    for (const variant of variantsFor(added)) inventory[variant.id] = added.stock;
    writeStore();
    saveInventory();
    res.status(201).json(added);
  });
  app.put("/api/admin/products/:id", requireUser, requireAdmin, (req, res) => {
    const id = Number(req.params.id);
    if (!products().has(id)) return res.status(404).json({ error: "Product not found." });
    const product = validateProduct(req.body);
    if (product.error) return res.status(400).json({ error: product.error });
    const previous = products().get(id);
    const updated = { ...product, id, stock: product.stock };
    store.productOverrides[id] = updated;
    store.deletedProductIds = store.deletedProductIds.filter(value => Number(value) !== id);
    for (const variant of variantsFor(updated)) {
      inventory[variant.id] = updated.stock;
    }
    writeStore();
    saveInventory();
    res.json(updated);
  });
  app.delete("/api/admin/products/:id", requireUser, requireAdmin, (req, res) => {
    const id = Number(req.params.id);
    if (!products().has(id)) return res.status(404).json({ error: "Product not found." });
    store.deletedProductIds.push(id);
    delete store.productOverrides[id];
    writeStore();
    res.json({ success: true });
  });
  app.patch("/api/admin/variants/:skuId/stock", requireUser, requireAdmin, (req, res) => {
    const skuId = Number(req.params.skuId);
    const stock = Number(req.body?.stock);
    const found = findVariant(skuId);
    if (!found) return res.status(404).json({ error: "Product option not found." });
    if (!Number.isInteger(stock) || stock < 0 || stock > 999) {
      return res.status(400).json({ error: "Stock must be a whole number from 0 to 999." });
    }
    inventory[skuId] = stock;
    refreshProductStockAlias(
      found.product,
      inventory[found.product.id * 100 + 1] ?? found.product.stock
    );
    saveInventory();
    res.json({ skuId, stock });
  });

  app.patch("/api/admin/settings", requireUser, requireAdmin, (req, res) => {
    const { shippingFee, paymentInstructions, contact } = req.body ?? {};
    if (shippingFee !== undefined &&
        (!Number.isFinite(shippingFee) || shippingFee < 0 || shippingFee > 100000)) {
      return res.status(400).json({ error: "Shipping fee must be a non-negative amount in pesos." });
    }
    if (shippingFee !== undefined) {
      store.settings.shippingFee = Math.round(shippingFee * 100) / 100;
    }
    for (const key of ["bankTransfer", "gcash", "maya"]) {
      if (paymentInstructions?.[key] !== undefined) {
        if (typeof paymentInstructions[key] !== "string" || paymentInstructions[key].length > 1000) {
          return res.status(400).json({ error: "Payment instructions must be 1,000 characters or fewer." });
        }
        store.settings.paymentInstructions[key] = paymentInstructions[key].trim();
      }
    }
    for (const key of ["email", "phone", "hours"]) {
      if (contact?.[key] !== undefined) {
        if (typeof contact[key] !== "string" || contact[key].length > 200) {
          return res.status(400).json({ error: "Contact details must be 200 characters or fewer." });
        }
        store.settings.contact[key] = contact[key].trim();
      }
    }
    writeStore();
    res.json(store.settings);
  });
  app.get("/api/admin/vouchers", requireUser, requireAdmin, (req, res) => res.json(store.vouchers));
  app.post("/api/admin/vouchers", requireUser, requireAdmin, (req, res) => {
    const code = typeof req.body?.code === "string" ? req.body.code.trim().toUpperCase() : "";
    const kind = req.body?.kind ?? "percent";
    const percent = Number(req.body?.percent);
    const amount = Number(req.body?.amount);
    if (!/^[A-Z0-9_-]{3,30}$/.test(code) ||
        !["percent", "fixed", "freeShipping"].includes(kind) ||
        kind === "percent" && (!Number.isFinite(percent) || percent <= 0 || percent > 90) ||
        kind === "fixed" && (!Number.isFinite(amount) || amount < 0.01 || amount > 1_000_000)) {
      return res.status(400).json({ error: "Enter a valid code and discount type/amount." });
    }
    if (store.vouchers.some(voucher => voucher.code === code)) {
      return res.status(409).json({ error: "That voucher code already exists." });
    }
    const expiresAt = req.body?.expiresAt ?? null;
    if (expiresAt !== null &&
        (typeof expiresAt !== "string" || !Number.isFinite(Date.parse(expiresAt)))) {
      return res.status(400).json({ error: "Enter a valid voucher expiry date or leave it blank." });
    }
    const voucher = {
      code,
      kind,
      ...(kind === "percent" ? { percent } : {}),
      ...(kind === "fixed" ? { amount: Math.round(amount * 100) / 100 } : {}),
      active: true,
      expiresAt
    };
    store.vouchers.push(voucher);
    writeStore();
    res.status(201).json(voucher);
  });
  app.patch("/api/admin/vouchers/:code", requireUser, requireAdmin, (req, res) => {
    const voucher = store.vouchers.find(item => item.code === req.params.code.toUpperCase());
    if (!voucher) return res.status(404).json({ error: "Voucher not found." });
    const { active, kind, percent, amount, expiresAt } = req.body ?? {};
    if (active !== undefined && typeof active !== "boolean" ||
        kind !== undefined && !["percent", "fixed", "freeShipping"].includes(kind) ||
        percent !== undefined && (!Number.isFinite(percent) || percent <= 0 || percent > 90) ||
        amount !== undefined && (!Number.isFinite(amount) || amount < 0.01 || amount > 1_000_000) ||
        expiresAt !== undefined && expiresAt !== null &&
          (typeof expiresAt !== "string" || !Number.isFinite(Date.parse(expiresAt)))) {
      return res.status(400).json({ error: "Check the voucher status, discount, and expiry date." });
    }
    const currentKind = voucher.kind ?? (voucher.percent ? "percent" : "fixed");
    const nextKind = kind ?? currentKind;
    const nextPercent = percent ?? (currentKind === nextKind ? voucher.percent : undefined);
    const nextAmount = amount ?? (currentKind === nextKind ? voucher.amount : undefined);
    if (nextKind === "percent" &&
        (!Number.isFinite(nextPercent) || nextPercent <= 0 || nextPercent > 90) ||
        nextKind === "fixed" &&
          (!Number.isFinite(nextAmount) || nextAmount < 0.01 || nextAmount > 1_000_000)) {
      return res.status(400).json({ error: "Provide a valid amount for the selected voucher type." });
    }
    if (active !== undefined) voucher.active = active;
    voucher.kind = nextKind;
    if (nextKind === "percent") {
      voucher.percent = nextPercent;
      delete voucher.amount;
    } else if (nextKind === "fixed") {
      voucher.amount = Math.round(nextAmount * 100) / 100;
      delete voucher.percent;
    } else {
      delete voucher.percent;
      delete voucher.amount;
    }
    if (expiresAt !== undefined) voucher.expiresAt = expiresAt;
    writeStore();
    res.json(voucher);
  });
  app.patch("/api/admin/refunds/:id", requireUser, requireAdmin, (req, res) => {
    const refund = store.refunds.find(item => item.id === req.params.id);
    if (!refund) return res.status(404).json({ error: "Refund request not found." });
    if (!["Approved", "Rejected"].includes(req.body?.status)) {
      return res.status(400).json({ error: "Choose Approved or Rejected." });
    }
    refund.status = req.body.status;
    refund.adminNote = typeof req.body.note === "string" ? req.body.note.trim().slice(0, 1000) : "";
    refund.reviewedAt = new Date().toISOString();
    writeStore();
    res.json(refund);
  });

  app.get("/api/uploads/:filename", requireUser, (req, res, next) => {
    const filename = path.basename(req.params.filename);
    if (!/^(payment|return)-[0-9a-f-]{36}\.(jpg|png|webp)$/.test(filename)) {
      return res.status(404).json({ error: "File not found." });
    }
    const isOwner = store.orders.some(order =>
      order.userId === req.user.id && order.payment.proofFile.endsWith(filename)
    ) || store.refunds.some(refund =>
      refund.userId === req.user.id && refund.photo.endsWith(filename)
    );
    const isAdminFile = req.user.role === "admin" &&
      (store.orders.some(order => order.payment.proofFile.endsWith(filename)) ||
       store.refunds.some(refund => refund.photo.endsWith(filename)));
    if (!isOwner && !isAdminFile) return res.status(404).json({ error: "File not found." });
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Cache-Control", "private, max-age=3600");
    res.sendFile(path.join(uploadDirectory, filename), error => {
      if (error && !res.headersSent) next(error);
    });
  });
  app.use("/assets", express.static(path.join(__dirname, "assets")));
  app.get("/", (req, res) => res.sendFile(path.join(__dirname, "index.html")));
  app.get("/style.css", (req, res) => res.sendFile(path.join(__dirname, "style.css")));
  app.get("/script.js", (req, res) => res.sendFile(path.join(__dirname, "script.js")));
  app.use((error, req, res, next) => {
    if (res.headersSent) return next(error);
    console.error("Request failed:", error);
    res.status(error.status ?? 500).json({
      error: error.status ? error.message : "The request could not be completed."
    });
  });
  return app;
}

function validateProduct(body) {
  const name = typeof body?.name === "string" ? body.name.trim() : "";
  const category = typeof body?.category === "string" ? body.category.trim() : "";
  const price = Number(body?.price);
  const image = typeof body?.image === "string" ? body.image.trim() : "";
  const description = typeof body?.description === "string" ? body.description.trim() : "";
  const colors = body?.colors;
  const sizes = body?.sizes;
  const stock = Number(body?.stock ?? 10);
  if (name.length < 2 || name.length > 100 || category.length < 2 || category.length > 40 ||
      !Number.isFinite(price) || price < 0.01 || price > 999999 ||
      !Number.isInteger(stock) || stock < 0 || stock > 999 ||
      !image.startsWith("/assets/products/") ||
      !Array.isArray(colors) || colors.length < 1 || colors.length > 9 ||
      colors.some(color => typeof color?.name !== "string" ||
        color.name.length > 30 || !/^#[0-9a-f]{6}$/i.test(color.hex)) ||
      !Array.isArray(sizes) || sizes.length < 1 || sizes.length > 9 ||
      sizes.some(size => typeof size !== "string" || size.length > 10) ||
      colors.length * sizes.length > 90 || description.length > 1000) {
    return { error: "Check the product name, category, price, stock, image, colors, sizes, and description." };
  }
  if (!/^\/assets\/products\/[a-z0-9-]+\.(jpg|jpeg|png|webp)$/i.test(image) ||
      !fs.existsSync(path.join(__dirname, image.replace(/^\//, "")))) {
    return { error: "Choose an existing store product image." };
  }
  const colorNames = colors.map(color => color.name.trim().toLowerCase());
  const normalizedSizes = sizes.map(size => size.trim().toLowerCase());
  if (new Set(colorNames).size !== colorNames.length ||
    new Set(normalizedSizes).size !== normalizedSizes.length ||
    colors.some(color => !color.name.trim()) || sizes.some(size => !size.trim())) {
  return { error: "Product colors and sizes must be unique and non-empty." };
  }
  return {
    name,
    category,
    price: Math.round(price * 100) / 100,
    stock,
    image,
    imageAlt: name,
    description,
    colors,
    sizes,
    newArrival: body.newArrival === true,
    bestSeller: body.bestSeller === true
  };
}

if (require.main === module) {
  const app = createApp();
  const port = Number(process.env.PORT) || 3000;
  app.listen(port, () => {
    console.log(`CRISALYN'S CLOTHING STORE running at http://localhost:${port}`);
  });
}

module.exports = { createApp };
