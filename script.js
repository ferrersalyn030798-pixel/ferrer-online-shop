const productGrid = document.getElementById("products");
const orderSummary = document.getElementById("summary");
const bagCount = document.getElementById("bag-count");
const placeOrderButton = document.getElementById("place-order");
const orderMessage = document.getElementById("result");
const dialog = document.getElementById("product-dialog");
const currency = new Intl.NumberFormat("en-PH", { style: "currency", currency: "PHP" });
const SIZE_OPTIONS = ["S", "M", "L", "XL", "2XL", "3XL"];
const STATUS_OPTIONS = ["Pending", "Processing", "Shipped", "Out for Delivery", "Delivered", "Cancelled"];
const PAYMENT_OPTIONS = ["Pending", "Pending Verification", "Paid", "Rejected", "Refunded"];
const COLOR_PALETTE = {
  black: "#242124", white: "#f4f0ed", rose: "#c66b82", pink: "#c66b82",
  beige: "#cfb99f", navy: "#39465b", olive: "#717556", sage: "#8b9b81",
  grey: "#969297", gray: "#969297", "denim blue": "#667b91",
  "light wash": "#a5b4c1", ivory: "#e9e0d1", "ivory floral": "#e9e0d1"
};
let products = [];
let settings = { shippingFee: 0, paymentInstructions: {}, contact: {} };
let vouchers = [];
let cart = new Map();
let savedBagBeforeBuyNow = null;
let buyNowMode = false;
let wishlist = loadArray("crisalyn-wishlist");
let token = sessionStorage.getItem("crisalyn-token") || "";
let user = null;
let quoteTimer;
let quoteSequence = 0;
let currentQuote = null;
let conversation = readConversation();
let activeVariantId = null;

function loadArray(key) {
  try {
    const parsed = JSON.parse(localStorage.getItem(key) || "[]");
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function readConversation() {
  try {
    const saved = JSON.parse(localStorage.getItem("crisalyn-conversation") || "null");
    return saved && typeof saved.id === "string" && typeof saved.accessToken === "string"
      ? saved
      : null;
  } catch {
    return null;
  }
}

function persistWishlist() {
  localStorage.setItem("crisalyn-wishlist", JSON.stringify(wishlist));
}

function money(value) {
  return currency.format(Number(value) || 0);
}

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, character => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  })[character]);
}

async function api(url, options = {}) {
  const headers = { ...(options.body ? { "Content-Type": "application/json" } : {}), ...options.headers };
  if (token) headers.Authorization = `Bearer ${token}`;
  const response = await fetch(url, { ...options, headers });
  let data;
  try {
    data = await response.json();
  } catch {
    data = {};
  }
  if (!response.ok) {
    if (response.status === 401 && token) {
      token = "";
      user = null;
      sessionStorage.removeItem("crisalyn-token");
      renderAccount();
    }
    const error = new Error(data.error || "The request could not be completed.");
    error.status = response.status;
    throw error;
  }
  return data;
}

function formValues(form) {
  return Object.fromEntries(new FormData(form).entries());
}

function categoryGroup(category, name = "") {
  const value = `${category} ${name}`.toLowerCase();
  if (value.includes("shirt") || value.includes("tee")) return "Shirts";
  if (value.includes("pant") || value.includes("trouser")) return "Pants";
  if (value.includes("short")) return "Shorts";
  if (value.includes("skirt")) return "Skirts";
  if (value.includes("dress")) return "Dresses";
  if (value.includes("cardigan")) return "Cardigans";
  if (value.includes("sweater")) return "Sweaters";
  if (value.includes("layer") || value.includes("jacket")) return "Jackets";
  return "Other clothing";
}

function variantFor(product, colorName, size) {
  return product.variants.find(variant =>
    variant.color === colorName && variant.size === size
  ) || product.variants[0];
}

function stockText(stock) {
  if (stock <= 0) return "Out of stock";
  if (stock <= 5) return `Only ${stock} left`;
  return `${stock} in stock`;
}

function productCard(product, compact = false) {
  const selectedColor = product.colors[0];
  const selectedSize = product.sizes[0];
  const selectedVariant = variantFor(product, selectedColor.name, selectedSize);
  const isSaved = wishlist.includes(product.id);
  return `
    <article class="product-card ${compact ? "product-card-compact" : ""}" data-product-id="${product.id}">
      <div class="product-image-wrap">
        <img src="${escapeHtml(product.image)}" alt="${escapeHtml(product.imageAlt)}" width="640" height="800" loading="lazy">
        <span class="product-category">${escapeHtml(product.category)}</span>
        ${product.newArrival ? '<span class="product-flag">New</span>' : ""}
        <button class="wishlist-button ${isSaved ? "is-saved" : ""}" type="button" data-action="wishlist" aria-label="${isSaved ? "Remove from" : "Add to"} wishlist">${isSaved ? "♥" : "♡"}</button>
      </div>
      <div class="product-details">
        <button class="product-title" type="button" data-action="details">${escapeHtml(product.name)}</button>
        <p class="product-price">${money(product.price)}</p>
        <p class="product-description">${escapeHtml(product.description)}</p>
        <div class="swatch-row" role="group" aria-label="Choose a color">
          ${product.colors.map((color, index) => `
            <button type="button" class="color-swatch ${index === 0 ? "is-selected" : ""}"
              data-action="color" data-color="${escapeHtml(color.name)}"
              style="--swatch-color:${escapeHtml(color.hex)}"
              aria-label="${escapeHtml(color.name)}" aria-pressed="${index === 0}"></button>
          `).join("")}
          <span class="selected-color">${escapeHtml(selectedColor.name)}</span>
        </div>
        <label class="size-picker">Size
          <select data-role="size" aria-label="Choose a size for ${escapeHtml(product.name)}">
            ${product.sizes.map(size => `<option value="${escapeHtml(size)}">${escapeHtml(size)}</option>`).join("")}
          </select>
        </label>
        <p class="variant-stock ${selectedVariant.stock <= 5 ? "stock-low" : ""}" data-role="stock">${stockText(selectedVariant.stock)}</p>
        <div class="card-actions">
          <button type="button" class="button button-pink buy-button" data-action="buy" ${selectedVariant.stock === 0 ? "disabled" : ""}>Buy now</button>
          <button type="button" class="button button-blue add-button" data-action="add" ${selectedVariant.stock === 0 ? "disabled" : ""}>Add to bag</button>
        </div>
      </div>
    </article>`;
}

function renderProductAreas() {
  const search = document.getElementById("search").value.trim().toLowerCase();
  const category = document.getElementById("category-filter").value;
  const maxPrice = Number(document.getElementById("price-filter").value);
  const sort = document.getElementById("sort-filter").value;
  let visible = products.filter(product =>
    (!category || categoryGroup(product.category, product.name) === category) &&
    product.price <= maxPrice &&
    (!search || `${product.name} ${product.category} ${product.description} ${product.colors.map(color => color.name).join(" ")}`.toLowerCase().includes(search))
  );
  if (sort === "price-low") visible.sort((a, b) => a.price - b.price);
  if (sort === "price-high") visible.sort((a, b) => b.price - a.price);
  if (sort === "name") visible.sort((a, b) => a.name.localeCompare(b.name));
  if (sort === "newest") visible.sort((a, b) => Number(b.newArrival) - Number(a.newArrival) || b.id - a.id);
  document.getElementById("price-label").textContent = money(maxPrice);
  document.getElementById("shop-message").textContent = `${visible.length} ${visible.length === 1 ? "style" : "styles"} to love`;
  productGrid.innerHTML = visible.length
    ? `<div class="product-grid">${visible.map(product => productCard(product)).join("")}</div>`
    : '<p class="empty-state">No styles match those filters. Try changing your search.</p>';
  document.getElementById("new-arrivals").innerHTML = products.filter(product => product.newArrival).slice(0, 4)
    .map(product => productCard(product, true)).join("");
  const bestSellers = products.filter(product => product.bestSeller).slice(0, 4);
  document.getElementById("best-sellers").innerHTML = bestSellers.length
    ? bestSellers.map(product => productCard(product, true)).join("")
    : '<p class="muted-copy">Verified best sellers will appear after paid orders are recorded.</p>';
  renderWishlist();
}

function renderWishlist() {
  const saved = products.filter(product => wishlist.includes(product.id));
  document.getElementById("wishlist-items").innerHTML = saved.length
    ? `<div class="product-grid">${saved.map(product => productCard(product, true)).join("")}</div>`
    : '<p class="muted-copy">Save a favourite with the heart button and it will be waiting here.</p>';
}

function selectedVariantFromCard(card) {
  const product = products.find(item => item.id === Number(card.dataset.productId));
  if (!product) return null;
  const color = card.querySelector(".color-swatch.is-selected")?.dataset.color || product.colors[0].name;
  const size = card.querySelector('[data-role="size"]')?.value || product.sizes[0];
  return { product, variant: variantFor(product, color, size) };
}

function updateCardVariant(card) {
  const selected = selectedVariantFromCard(card);
  if (!selected) return;
  const { variant } = selected;
  const stock = card.querySelector('[data-role="stock"]');
  stock.textContent = stockText(variant.stock);
  stock.classList.toggle("stock-low", variant.stock <= 5);
  card.querySelector('[data-action="buy"]').disabled = variant.stock === 0;
  card.querySelector('[data-action="add"]').disabled = variant.stock === 0;
  card.querySelector(".selected-color").textContent = variant.color;
}

function addToCart(skuId, quantity = 1, checkoutNow = false) {
  if (!Number.isInteger(quantity) || quantity < 1) {
    orderMessage.textContent = "Choose a whole-number quantity greater than zero.";
    return;
  }
  const found = products.flatMap(product => product.variants.map(variant => ({ product, variant })))
    .find(item => item.variant.id === skuId);
  if (!found || found.variant.stock < 1) {
    orderMessage.textContent = "That option is out of stock.";
    return;
  }
  if (!checkoutNow && buyNowMode) restoreSavedBag(false);
  const next = checkoutNow ? quantity : (cart.get(skuId) || 0) + quantity;
  if (next > found.variant.stock) {
    orderMessage.textContent = `Only ${found.variant.stock} of that color and size are available.`;
    return;
  }
  if (checkoutNow) {
    if (!buyNowMode) savedBagBeforeBuyNow = new Map(cart);
    cart = new Map();
    buyNowMode = true;
    document.getElementById("buy-now-note").classList.remove("hidden");
  }
  cart.set(skuId, next);
  orderMessage.textContent = `${quantity} × ${found.product.name} added to your bag.`;
  scheduleQuote();
  document.getElementById(checkoutNow ? "checkout-form" : "order")
    .scrollIntoView({ behavior: "smooth", block: "nearest" });
  if (checkoutNow && !user) {
    document.getElementById("checkout-auth-note").textContent =
      "Sign in or create an account to finish checkout and track your order.";
    document.getElementById("account").scrollIntoView({ behavior: "smooth", block: "start" });
  }
}

function restoreSavedBag(refresh = true) {
  if (savedBagBeforeBuyNow) cart = new Map(savedBagBeforeBuyNow);
  savedBagBeforeBuyNow = null;
  buyNowMode = false;
  document.getElementById("buy-now-note").classList.add("hidden");
  if (refresh) scheduleQuote();
}

function cartRows() {
  return [...cart].map(([skuId, quantity]) => {
    for (const product of products) {
      const variant = product.variants.find(item => item.id === skuId);
      if (variant) return { skuId, quantity, product, variant };
    }
    return null;
  }).filter(Boolean);
}

function updateCartCount() {
  const count = [...cart.values()].reduce((sum, quantity) => sum + quantity, 0);
  bagCount.textContent = String(count);
  placeOrderButton.disabled = !user || count === 0 || !currentQuote;
}

function renderCart() {
  const rows = cartRows();
  if (!rows.length) {
    orderSummary.innerHTML = '<p class="empty-bag">Your bag is waiting for something lovely.</p>';
    updateCartCount();
    return;
  }
  orderSummary.innerHTML = `<ul class="summary-list">${rows.map(row => `
    <li class="summary-item">
      <img src="${escapeHtml(row.product.image)}" alt="" width="58" height="70">
      <div class="summary-product"><strong>${escapeHtml(row.product.name)}</strong><small>${escapeHtml(row.variant.color)} · Size ${escapeHtml(row.variant.size)}</small><small>${money(row.product.price)} each</small></div>
      <div class="quantity-controls" aria-label="Quantity">
        <button type="button" data-cart-action="minus" data-sku="${row.skuId}" aria-label="Decrease quantity">−</button>
        <span>${row.quantity}</span>
        <button type="button" data-cart-action="plus" data-sku="${row.skuId}" aria-label="Increase quantity">+</button>
      </div>
      <strong class="line-total">${money(row.product.price * row.quantity)}</strong>
      <button type="button" class="remove-item" data-cart-action="remove" data-sku="${row.skuId}" aria-label="Remove ${escapeHtml(row.product.name)}">×</button>
    </li>`).join("")}</ul>`;
  updateCartCount();
}

function scheduleQuote() {
  clearTimeout(quoteTimer);
  const sequence = ++quoteSequence;
  currentQuote = null;
  renderCart();
  if (!cart.size) {
    renderTotals({
      subtotal: 0, discount: 0, shippingFee: 0,
      shippingDiscount: 0, shipping: 0, total: 0
    });
    updateCartCount();
    return;
  }
  renderTotals(null);
  quoteTimer = setTimeout(() => refreshQuote(sequence), 180);
}

function renderTotals(quote) {
  const values = quote || {
    subtotal: 0, discount: 0, shippingFee: 0,
    shippingDiscount: 0, shipping: 0, total: 0
  };
  document.getElementById("subtotal").textContent = money(values.subtotal);
  document.getElementById("discount").textContent = `−${money(values.discount)}`;
  document.getElementById("shipping-fee").textContent = money(values.shippingFee);
  document.getElementById("shipping-discount").textContent = `−${money(values.shippingDiscount)}`;
  document.getElementById("shipping").textContent = money(values.shipping);
  document.getElementById("total").textContent = money(values.total);
}

async function refreshQuote(sequence = ++quoteSequence) {
  if (!cart.size) return;
  try {
    const quote = await api("/api/checkout/quote", {
      method: "POST",
      body: JSON.stringify({
        items: [...cart].map(([skuId, quantity]) => ({ skuId, quantity })),
        promoCode: document.getElementById("promo-code").value.trim()
      })
    });
    if (sequence !== quoteSequence) return;
    currentQuote = quote;
    renderTotals(quote);
    document.getElementById("voucher-message").textContent = quote.voucherCode
      ? `${quote.voucherCode} applied${quote.discount ? ` — ${money(quote.discount)} off` : ""}${quote.shippingDiscount ? ` — ${money(quote.shippingDiscount)} shipping saved` : ""}.`
      : "";
    document.getElementById("voucher-message").classList.remove("error-message");
    placeOrderButton.disabled = !user || !cart.size;
  } catch (error) {
    if (sequence !== quoteSequence) return;
    currentQuote = null;
    renderTotals({
      subtotal: 0, discount: 0, shippingFee: 0,
      shippingDiscount: 0, shipping: 0, total: 0
    });
    document.getElementById("voucher-message").textContent = error.message;
    document.getElementById("voucher-message").classList.add("error-message");
    placeOrderButton.disabled = true;
  }
}

function openProductDetails(product, selectedSkuId) {
  const selected = product.variants.find(variant => variant.id === selectedSkuId) || product.variants[0];
  activeVariantId = selected?.id ?? null;
  document.getElementById("dialog-content").innerHTML = `
    <img class="dialog-image" src="${escapeHtml(product.image)}" alt="${escapeHtml(product.imageAlt)}">
    <div><p class="eyebrow"><span></span> ${escapeHtml(product.category)}</p><h2>${escapeHtml(product.name)}</h2>
    <p class="product-price">${money(product.price)}</p><p>${escapeHtml(product.description)}</p>
    <form id="product-modal-form" data-product-id="${product.id}">
      <div class="modal-color-options" role="group" aria-label="Choose a color">
        ${product.colors.map(color => `<button type="button" class="color-swatch modal-swatch ${selected.color === color.name ? "is-selected" : ""}" data-modal-color="${escapeHtml(color.name)}" style="--swatch-color:${escapeHtml(color.hex)}" aria-label="${escapeHtml(color.name)}" aria-pressed="${selected.color === color.name}"></button><span class="sr-only">${escapeHtml(color.name)}</span>`).join("")}
      </div>
      <label>Size<select name="size">${product.sizes.map(size => `<option value="${escapeHtml(size)}" ${selected.size === size ? "selected" : ""}>${escapeHtml(size)}</option>`).join("")}</select></label>
      <label>Quantity<input name="quantity" type="number" min="1" max="${selected.stock}" value="1" required></label>
      <p class="variant-stock ${selected.stock <= 5 ? "stock-low" : ""}" data-modal-stock>${stockText(selected.stock)}</p>
      <p class="product-modal-status" aria-live="polite"></p>
      <div class="modal-actions"><button type="button" class="button button-pink" data-modal-action="buy" ${selected.stock === 0 ? "disabled" : ""}>Buy now</button><button type="button" class="button button-blue" data-modal-action="add" ${selected.stock === 0 ? "disabled" : ""}>Add to bag</button></div>
    </form></div>`;
  dialog.showModal();
}

function updateModalVariant() {
  const form = document.getElementById("product-modal-form");
  if (!form) return null;
  const product = products.find(item => item.id === Number(form.dataset.productId));
  const color = form.querySelector(".modal-swatch.is-selected")?.dataset.modalColor;
  const size = form.elements.size.value;
  const variant = product && variantFor(product, color, size);
  if (!product || !variant) return null;
  activeVariantId = variant.id;
  const stock = form.querySelector("[data-modal-stock]");
  stock.textContent = stockText(variant.stock);
  stock.classList.toggle("stock-low", variant.stock <= 5);
  form.elements.quantity.max = String(variant.stock);
  form.elements.quantity.value = String(Math.max(1, Math.min(Number(form.elements.quantity.value) || 1, variant.stock || 1)));
  form.querySelectorAll("[data-modal-action]").forEach(button => {
    button.disabled = variant.stock === 0;
  });
  return { product, variant };
}

function voucherDescription(voucher) {
  const kind = voucher.kind || (voucher.percent ? "percent" : "fixed");
  if (kind === "percent") return `${voucher.percent}% off`;
  if (kind === "fixed") return `${money(voucher.amount)} off`;
  return "Free shipping";
}

function renderVouchers() {
  const available = vouchers.filter(voucher => voucher.active !== false);
  const cards = available.map(voucher =>
    `<button type="button" class="voucher-card" data-voucher-code="${escapeHtml(voucher.code)}"><strong>${escapeHtml(voucher.code)}</strong><span>${escapeHtml(voucherDescription(voucher))}</span></button>`
  ).join("");
  document.getElementById("voucher-list").innerHTML =
    `${cards}<p class="automatic-shipping-note">Automatic free shipping at ₱999 order subtotal.</p>`;
  document.getElementById("checkout-vouchers").innerHTML = available.map(voucher =>
    `<button type="button" class="voucher-chip" data-voucher-code="${escapeHtml(voucher.code)}">${escapeHtml(voucher.code)} · ${escapeHtml(voucherDescription(voucher))}</button>`
  ).join("");
}

function renderAccount() {
  const authForms = document.getElementById("auth-forms");
  const details = document.getElementById("account-details");
  authForms.classList.toggle("hidden", Boolean(user));
  details.classList.toggle("hidden", !user);
  document.getElementById("checkout-auth-note").textContent = user
    ? `Signed in as ${user.email}. Your saved details are ready to use.`
    : "Sign in or create an account before checkout so you can track your order.";
  if (!user) {
    document.getElementById("admin").classList.add("hidden");
    document.getElementById("admin-nav-link").classList.add("hidden");
    placeOrderButton.disabled = true;
    return;
  }
  document.getElementById("welcome-user").textContent = `Hello, ${user.name}`;
  const profile = document.getElementById("profile-form");
  profile.elements.name.value = user.name || "";
  profile.elements.phone.value = user.phone || "";
  profile.elements.address.value = user.address || "";
  document.getElementById("checkout-form").elements.customerName.value = user.name || "";
  document.getElementById("checkout-form").elements.phone.value = user.phone || "";
  document.getElementById("checkout-form").elements.address.value = user.address || "";
  placeOrderButton.disabled = !cart.size || !currentQuote;
  refreshAccountData().catch(error => {
    document.getElementById("order-history").textContent = error.message;
  });
  if (user.role === "admin") {
    document.getElementById("admin-nav-link").classList.remove("hidden");
    document.getElementById("admin").classList.remove("hidden");
    refreshAdmin().catch(error => {
      document.getElementById("admin-metrics").textContent = error.message;
    });
  } else {
    document.getElementById("admin-nav-link").classList.add("hidden");
    document.getElementById("admin").classList.add("hidden");
  }
}

async function refreshAccountData() {
  const [orders, refunds] = await Promise.all([api("/api/orders"), api("/api/refunds")]);
  const history = document.getElementById("order-history");
  history.innerHTML = orders.length ? orders.map(order => `
    <article class="order-history-card">
      <div><strong>${escapeHtml(order.id)}</strong><span>${new Date(order.createdAt).toLocaleDateString()}</span></div>
      <p>${order.items.map(item => `${escapeHtml(item.name)} · ${escapeHtml(item.color)} / ${escapeHtml(item.size)} × ${item.quantity}`).join("<br>")}${order.paperBag ? "<br>Free paper bag · ₱0.00" : ""}</p>
      <div class="order-history-meta"><span>Order: <strong>${escapeHtml(order.status)}</strong></span><span>Payment: <strong>${escapeHtml(order.payment.status)}</strong></span><span>Method: <strong>${escapeHtml(order.payment.method)}</strong></span><span>Reference: <strong>${escapeHtml(order.payment.reference || "Not required")}</strong></span><span>Subtotal: <strong>${money(order.subtotal)}</strong></span><span>Discount: <strong>−${money(order.discount)}</strong></span><span>Original shipping: <strong>${money(order.shippingFee ?? order.shipping)}</strong></span><span>Shipping discount: <strong>−${money(order.shippingDiscount)}</strong></span><span>Shipping: <strong>${money(order.shipping)}</strong></span><span>Total: <strong>${money(order.total)}</strong></span></div>
      ${order.payment.method !== "COD" ? `<p class="muted-copy">${escapeHtml(order.payment.instructions || "")}</p><label class="proof-upload">Upload / replace proof<input type="file" accept="image/jpeg,image/png,image/webp" data-proof-order="${escapeHtml(order.id)}"></label>` : ""}
      ${order.payment.proofFile ? `<button type="button" class="text-button" data-private-file="${escapeHtml(order.payment.proofFile)}">View uploaded payment proof</button>` : ""}
    </article>`).join("") : '<p class="muted-copy">Your orders and their tracking status will appear here.</p>';
  document.getElementById("refund-history").innerHTML = refunds.map(refund =>
    `<p class="refund-status">Request for ${escapeHtml(refund.orderId)}: <strong>${escapeHtml(refund.status)}</strong>${refund.adminNote ? ` — ${escapeHtml(refund.adminNote)}` : ""}</p>`
  ).join("");
}

function statusSelect(value, options, attrs) {
  return `<select ${attrs}>${options.map(option => `<option value="${escapeHtml(option)}" ${value === option ? "selected" : ""}>${escapeHtml(option)}</option>`).join("")}</select>`;
}

async function refreshAdmin() {
  const [summary, orders, customers, refunds, vouchers, messages] = await Promise.all([
    api("/api/admin/summary"), api("/api/admin/orders"), api("/api/admin/customers"),
    api("/api/admin/refunds"), api("/api/admin/vouchers"), api("/api/admin/messages")
  ]);
  document.getElementById("admin-metrics").innerHTML = [
    ["Products", summary.totalProducts], ["Orders", summary.totalOrders],
    ["Paid sales", money(summary.totalSales)], ["Available stock", summary.availableStock],
    ["Pending orders", summary.pendingOrders], ["Pending payments", summary.pendingPayments],
    ["Customer messages", summary.customerMessages]
  ].map(([label, value]) => `<article class="metric-card"><span>${escapeHtml(label)}</span><strong>${escapeHtml(value)}</strong></article>`).join("");
  const low = summary.lowStock.filter(item => item.stock <= 5);
  const imageOptions = [...new Set(products.map(product => product.image))].map(image =>
    `<option value="${escapeHtml(image)}">${escapeHtml(products.find(product => product.image === image).name)}</option>`
  ).join("");
  document.getElementById("admin-products").innerHTML = `
    <p class="stock-alert">${low.length ? `${low.length} variation(s) are low or out of stock.` : "No low-stock alerts."}</p>
    <div class="admin-product-list">${products.map(product => `<div class="admin-product-entry"><div class="admin-product-row"><span><strong>${escapeHtml(product.name)}</strong><small>${product.stockTotal} total · ${product.variants.filter(item => item.stock === 0).length} out of stock</small></span><button class="text-button danger-text" data-admin-action="delete-product" data-id="${product.id}">Delete product</button></div><div class="admin-variant-list">${product.variants.map(variant => `<div><span>${escapeHtml(variant.color)} · ${escapeHtml(variant.size)}</span><input type="number" min="0" max="999" value="${variant.stock}" aria-label="Stock for ${escapeHtml(product.name)} ${escapeHtml(variant.color)} ${escapeHtml(variant.size)}" data-variant-stock="${variant.id}"><button type="button" class="text-button" data-admin-action="save-variant-stock" data-id="${variant.id}">Update</button></div>`).join("")}</div><details class="admin-product-edit"><summary>Edit product details &amp; pricing</summary><form class="edit-product-form" data-id="${product.id}"><label>Name<input name="name" required maxlength="100" value="${escapeHtml(product.name)}"></label><label>Category<input name="category" required maxlength="40" value="${escapeHtml(product.category)}"></label><label>Description<input name="description" maxlength="1000" value="${escapeHtml(product.description)}"></label><label>Price (₱)<input name="price" type="number" min="0.01" step="0.01" required value="${product.price}"></label><label>Set all variation stocks<input name="stock" type="number" min="0" max="999" required value="${product.stock}"></label><label>Product image<select name="image">${imageOptions.replace(`value="${escapeHtml(product.image)}"`, `value="${escapeHtml(product.image)}" selected`)}</select></label><label>Colors (name|hex, comma-separated)<input name="colors" value="${escapeHtml(product.colors.map(color => `${color.name}|${color.hex}`).join(", "))}"></label><label>Sizes (comma-separated)<input name="sizes" value="${escapeHtml(product.sizes.join(", "))}"></label><label class="check-label"><input name="newArrival" type="checkbox" ${product.newArrival ? "checked" : ""}> New arrival</label><label class="check-label"><input name="bestSeller" type="checkbox" ${product.bestSeller ? "checked" : ""}> Best seller</label><button class="button button-light" type="submit">Save product</button><p class="form-message" aria-live="polite"></p></form></details></div>`).join("")}</div>
    ${low.slice(0, 12).map(item => `<p class="low-stock-row">${escapeHtml(item.productName)} · ${escapeHtml(item.color)} / ${escapeHtml(item.size)} — ${stockText(item.stock)}</p>`).join("")}`;
  document.getElementById("admin-orders").innerHTML = orders.length ? orders.map(order => `
    <article class="admin-record"><strong>${escapeHtml(order.id)}</strong><p>${escapeHtml(order.customer.name)} · ${money(order.total)}</p><span>${escapeHtml(order.payment.method)} · Reference: ${escapeHtml(order.payment.reference || "Not required")}</span><label>Status ${statusSelect(order.status, STATUS_OPTIONS, `data-order-status="${escapeHtml(order.id)}"`)}</label><label>Payment ${statusSelect(order.payment.status, PAYMENT_OPTIONS, `data-payment-status="${escapeHtml(order.id)}"`)}</label><span>${order.payment.proofFile ? `<button class="text-button" type="button" data-private-file="${escapeHtml(order.payment.proofFile)}">View proof</button>` : "No proof uploaded"}</span><button class="button button-light" data-admin-action="save-order" data-id="${escapeHtml(order.id)}">Update order</button></article>`).join("") : '<p class="muted-copy">No orders yet.</p>';
  document.getElementById("admin-customers").innerHTML = customers.length ? customers.map(customer =>
    `<article class="admin-record customer-record" data-customer-id="${escapeHtml(customer.id)}"><label>Name<input value="${escapeHtml(customer.name)}" data-customer-field="name"></label><label>Email<input type="email" value="${escapeHtml(customer.email)}" data-customer-field="email"></label><label>Phone<input value="${escapeHtml(customer.phone || "")}" data-customer-field="phone"></label><label>Saved address<textarea rows="2" data-customer-field="address">${escapeHtml(customer.address || "")}</textarea></label><button class="button button-light" data-admin-action="save-customer" data-id="${escapeHtml(customer.id)}">Save customer</button></article>`
  ).join("") : '<p class="muted-copy">No customer accounts yet.</p>';
  document.getElementById("admin-refunds").innerHTML = refunds.length ? refunds.map(refund =>
    `<article class="admin-record"><strong>${escapeHtml(refund.orderId)}</strong><p>${escapeHtml(refund.reason)}</p>${refund.photo ? `<button class="text-button" type="button" data-private-file="${escapeHtml(refund.photo)}">View supporting photo</button>` : ""}<p>Status: ${escapeHtml(refund.status)}</p>${refund.status === "Pending" ? `<button class="button button-light" data-admin-action="refund-approved" data-id="${escapeHtml(refund.id)}">Approve</button> <button class="button button-light" data-admin-action="refund-rejected" data-id="${escapeHtml(refund.id)}">Reject</button>` : ""}</article>`
  ).join("") : '<p class="muted-copy">No return requests.</p>';
  document.getElementById("admin-vouchers").innerHTML = `<h4>Vouchers</h4>${vouchers.map(voucher =>
    `<div class="voucher-admin"><strong>${escapeHtml(voucher.code)}</strong><span>${escapeHtml(voucherDescription(voucher))}</span><label>Discount type<select data-voucher-kind="${escapeHtml(voucher.code)}"><option value="percent" ${(voucher.kind || (voucher.percent ? "percent" : "fixed")) === "percent" ? "selected" : ""}>Percent off</option><option value="fixed" ${(voucher.kind || (voucher.percent ? "percent" : "fixed")) === "fixed" ? "selected" : ""}>Fixed amount off</option><option value="freeShipping" ${voucher.kind === "freeShipping" ? "selected" : ""}>Free shipping</option></select></label><label>Value<input type="number" min="0.01" max="1000000" step="0.01" value="${escapeHtml(voucher.kind === "percent" || !voucher.kind && voucher.percent ? voucher.percent : voucher.amount ?? "")}" data-voucher-value="${escapeHtml(voucher.code)}" ${voucher.kind === "freeShipping" ? "disabled" : ""}></label><label>Expires<input type="datetime-local" value="${escapeHtml(dateTimeLocalValue(voucher.expiresAt))}" data-voucher-expiry="${escapeHtml(voucher.code)}"></label><span>${voucher.active ? "Active" : "Inactive"}</span><button class="button button-light" data-admin-action="save-voucher" data-code="${escapeHtml(voucher.code)}">Save voucher</button><button class="text-button" data-admin-action="toggle-voucher" data-code="${escapeHtml(voucher.code)}" data-active="${!voucher.active}">${voucher.active ? "Deactivate" : "Activate"}</button></div>`
  ).join("")}`;
  document.getElementById("admin-messages").innerHTML = messages.length
    ? messages.map(thread => `<article class="seller-inbox-thread"><h4>${escapeHtml(thread.customerName)} <small>${new Date(thread.createdAt).toLocaleString()}</small></h4><div class="thread-messages">${thread.messages.map(message => `<p class="thread-message ${message.sender === "seller" ? "seller-message" : "customer-message"}"><strong>${message.sender === "seller" ? "Seller" : "Customer"}</strong><span>${escapeHtml(message.message)}</span><small>${new Date(message.createdAt).toLocaleString()}</small></p>`).join("")}</div><form class="admin-reply-form" data-id="${escapeHtml(thread.id)}"><label>Reply<textarea name="message" rows="2" required minlength="2" maxlength="2000"></textarea></label><button class="button button-yellow" type="submit">Save reply</button><p class="form-message" aria-live="polite"></p></form></article>`).join("")
    : '<p class="muted-copy">No customer messages yet.</p>';
  fillSettingsForm();
}

function dateTimeLocalValue(value) {
  if (!value) return "";
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return "";
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000)
    .toISOString().slice(0, 16);
}

function fillSettingsForm() {
  const form = document.getElementById("settings-form");
  form.elements.shippingFee.value = settings.shippingFee;
  form.elements.bankTransfer.value = settings.paymentInstructions.bankTransfer || "";
  form.elements.gcash.value = settings.paymentInstructions.gcash || "";
  form.elements.maya.value = settings.paymentInstructions.maya || "";
  form.elements.contactEmail.value = settings.contact.email || "";
  form.elements.contactPhone.value = settings.contact.phone || "";
  form.elements.contactHours.value = settings.contact.hours || "";
}

function updatePaymentInstructions() {
  const method = document.getElementById("payment-method").value;
  const field = document.getElementById("reference-field");
  const proof = document.getElementById("proof-field");
  const key = { "Bank Transfer": "bankTransfer", GCash: "gcash", Maya: "maya" }[method];
  field.classList.toggle("hidden", !key);
  proof.classList.toggle("hidden", !key);
  const instructions = method === "COD"
    ? "Pay the delivery driver upon arrival."
    : settings.paymentInstructions[key] || "Instructions will be provided by the store.";
  document.getElementById("payment-instructions").innerHTML = `<strong>${method === "COD" ? "Cash on Delivery" : "Payment instructions"}</strong><p>${escapeHtml(instructions)}</p>${key ? "<small>Online payments are not confirmed automatically. Your status stays Pending Verification until reviewed by an admin.</small>" : ""}`;
  document.querySelector('[name="referenceNumber"]').required = Boolean(key);
}

function renderSellerMessages(messages) {
  const container = document.getElementById("seller-conversation");
  container.innerHTML = messages.length
    ? messages.map(message => `<p class="thread-message ${message.sender === "seller" ? "seller-message" : "customer-message"}"><strong>${message.sender === "seller" ? "Seller" : "You"}</strong><span>${escapeHtml(message.message)}</span><small>${new Date(message.createdAt).toLocaleString()}</small></p>`).join("")
    : '<p class="muted-copy">Start a conversation about products, orders, payments, shipping, or returns.</p>';
  container.scrollTop = container.scrollHeight;
}

async function loadSellerConversation() {
  if (!conversation) return;
  const thread = await api(`/api/messages/${encodeURIComponent(conversation.id)}`, {
    headers: { "X-Conversation-Token": conversation.accessToken }
  });
  renderSellerMessages(thread.messages);
}

function openMessageDialog() {
  if (user && !document.querySelector("#seller-message-form [name=name]").value) {
    document.querySelector("#seller-message-form [name=name]").value = user.name;
  }
  document.getElementById("message-dialog").showModal();
  if (conversation) {
    loadSellerConversation().catch(error => {
      conversation = null;
      localStorage.removeItem("crisalyn-conversation");
      renderSellerMessages([]);
      setFormMessage(document.getElementById("seller-message-form"), error.message, true);
    });
  }
}

document.getElementById("open-messages").addEventListener("click", openMessageDialog);
document.querySelector(".message-close").addEventListener("click", () =>
  document.getElementById("message-dialog").close()
);
document.getElementById("message-dialog").addEventListener("click", event => {
  if (event.target === event.currentTarget) event.currentTarget.close();
});
document.getElementById("seller-message-form").addEventListener("submit", async event => {
  event.preventDefault();
  const form = event.currentTarget;
  const values = formValues(form);
  try {
    let response;
    if (!conversation) {
      response = await api("/api/messages", {
        method: "POST",
        body: JSON.stringify({ name: values.name, message: values.message })
      });
      conversation = { id: response.id, accessToken: response.accessToken };
      localStorage.setItem("crisalyn-conversation", JSON.stringify(conversation));
      renderSellerMessages(response.messages);
    } else {
      response = await api(`/api/messages/${encodeURIComponent(conversation.id)}`, {
        method: "POST",
        headers: { "X-Conversation-Token": conversation.accessToken },
        body: JSON.stringify({ message: values.message })
      });
      await loadSellerConversation();
    }
    form.elements.message.value = "";
    setFormMessage(form, response.notice || "Message saved to the store inbox.");
    if (user?.role === "admin") refreshAdmin().catch(error => console.error("Could not refresh admin inbox:", error));
  } catch (error) {
    setFormMessage(form, error.message, true);
  }
});
document.getElementById("refresh-messages").addEventListener("click", async () => {
  const form = document.getElementById("seller-message-form");
  try {
    await loadSellerConversation();
    setFormMessage(form, conversation ? "Conversation refreshed." : "No conversation to refresh.");
  } catch (error) {
    setFormMessage(form, error.message, true);
  }
});

document.getElementById("voucher-form").elements.kind.addEventListener("change", event => {
  const kind = event.target.value;
  const percentField = document.querySelector('[data-voucher-field="percent"]');
  const amountField = document.querySelector('[data-voucher-field="amount"]');
  percentField.classList.toggle("hidden", kind !== "percent");
  amountField.classList.toggle("hidden", kind !== "fixed");
  percentField.querySelector("input").required = kind === "percent";
  amountField.querySelector("input").required = kind === "fixed";
});

function fileAsDataUrl(fileInput) {
  const file = fileInput?.files?.[0];
  if (!file) return Promise.resolve("");
  if (!["image/jpeg", "image/png", "image/webp"].includes(file.type) || file.size > 4_000_000) {
    throw new Error("Choose a JPG, PNG, or WebP image smaller than 4 MB.");
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error("The selected image could not be read."));
    reader.readAsDataURL(file);
  });
}

function setFormMessage(form, message, isError = false) {
  const element = form.querySelector(".form-message");
  if (!element) return;
  element.textContent = message;
  element.classList.toggle("error-message", isError);
}

async function loadStore() {
  const productResponse = await api("/api/products");
  const [settingsResult, vouchersResult] = await Promise.allSettled([
    api("/api/settings"), api("/api/vouchers")
  ]);
  const startupWarnings = [];
  products = productResponse;
  if (settingsResult.status === "fulfilled") {
    settings = settingsResult.value;
  } else {
    startupWarnings.push(`Store settings unavailable: ${settingsResult.reason.message}`);
  }
  if (vouchersResult.status === "fulfilled") {
    vouchers = vouchersResult.value;
    renderVouchers();
  } else {
    vouchers = [];
    document.getElementById("voucher-list").textContent =
      `Promotions unavailable: ${vouchersResult.reason.message}`;
    document.getElementById("checkout-vouchers").replaceChildren();
    startupWarnings.push(`Promotions unavailable: ${vouchersResult.reason.message}`);
  }
  currentQuote = null;
  const priceFilter = document.getElementById("price-filter");
  priceFilter.max = String(Math.max(2000, ...products.map(product => product.price)));
  if (Number(priceFilter.value) < Number(priceFilter.max)) priceFilter.value = priceFilter.max;
  const categorySelect = document.getElementById("category-filter");
  const selectedCategory = categorySelect.value;
  categorySelect.replaceChildren(new Option("All categories", ""));
  [...new Set([
    "Shirts", "Pants", "Shorts", "Skirts", "Dresses", "Jackets",
    "Sweaters", "Cardigans", "Other clothing",
    ...products.map(product => categoryGroup(product.category, product.name))
  ])].sort()
    .forEach(category => categorySelect.add(new Option(category, category)));
  if ([...categorySelect.options].some(option => option.value === selectedCategory)) {
    categorySelect.value = selectedCategory;
  }
  document.getElementById("contact-details").textContent =
    [settings.contact.email, settings.contact.phone, settings.contact.hours]
      .filter(Boolean).join(" · ") || "Store contact details are unavailable.";
  const imageSelect = document.querySelector("#product-form [name=image]");
  imageSelect.replaceChildren();
  for (const [image, product] of [...new Map(products.map(product => [product.image, product])).entries()]) {
    imageSelect.add(new Option(product.name, image));
  }
  renderProductAreas();
  renderCart();
  updatePaymentInstructions();
  if (cart.size) scheduleQuote();
  if (startupWarnings.length) {
    document.getElementById("shop-message").textContent +=
      ` · ${startupWarnings.join(" · ")}`;
  }
}

productGrid.addEventListener("click", event => {
  const button = event.target.closest("button");
  if (!button) return;
  const card = button.closest(".product-card");
  if (!card) return;
  const product = products.find(item => item.id === Number(card.dataset.productId));
  if (!product) return;
  const action = button.dataset.action;
  if (action === "color") {
    card.querySelectorAll(".color-swatch").forEach(swatch => {
      const selected = swatch === button;
      swatch.classList.toggle("is-selected", selected);
      swatch.setAttribute("aria-pressed", String(selected));
    });
    updateCardVariant(card);
  }
  if (action === "add") {
    const selected = selectedVariantFromCard(card);
    if (selected) addToCart(selected.variant.id);
  }
  if (action === "buy") {
    const selected = selectedVariantFromCard(card);
    if (selected) openProductDetails(product, selected.variant.id);
  }
  if (action === "wishlist") {
    wishlist = wishlist.includes(product.id)
      ? wishlist.filter(id => id !== product.id)
      : [...wishlist, product.id];
    persistWishlist();
    renderProductAreas();
  }
  if (action === "details") openProductDetails(product);
});

document.addEventListener("change", event => {
  if (event.target.matches(".product-card [data-role=size]")) {
    updateCardVariant(event.target.closest(".product-card"));
  }
});

document.getElementById("new-arrivals").addEventListener("click", forwardProductClick);
document.getElementById("best-sellers").addEventListener("click", forwardProductClick);
document.getElementById("wishlist-items").addEventListener("click", forwardProductClick);
function forwardProductClick(event) {
  const button = event.target.closest("button");
  const card = button?.closest(".product-card");
  if (!button || !card) return;
  if (button.dataset.action === "wishlist") {
    const productId = Number(card.dataset.productId);
    wishlist = wishlist.includes(productId) ? wishlist.filter(id => id !== productId) : [...wishlist, productId];
    persistWishlist();
    renderProductAreas();
    return;
  }
  const product = products.find(item => item.id === Number(card.dataset.productId));
  if ((button.dataset.action === "details" || button.dataset.action === "buy") && product) {
    const selected = selectedVariantFromCard(card);
    openProductDetails(product, selected?.variant.id);
  }
  if (button.dataset.action === "add" && product) {
    const selected = selectedVariantFromCard(card);
    if (selected) addToCart(selected.variant.id);
  }
}
document.querySelector(".dialog-close").addEventListener("click", () => dialog.close());
dialog.addEventListener("click", event => {
  if (event.target === dialog) dialog.close();
  if (event.target.closest('a[href="#shop"]')) dialog.close();
  const swatch = event.target.closest("[data-modal-color]");
  if (swatch) {
    document.querySelectorAll(".modal-swatch").forEach(button => {
      const selected = button === swatch;
      button.classList.toggle("is-selected", selected);
      button.setAttribute("aria-pressed", String(selected));
    });
    updateModalVariant();
  }
  const action = event.target.closest("[data-modal-action]")?.dataset.modalAction;
  if (action) {
    const selected = updateModalVariant();
    const form = document.getElementById("product-modal-form");
    const quantity = Number(form?.elements.quantity.value);
    if (!selected || !Number.isInteger(quantity) || quantity < 1 ||
        quantity > selected.variant.stock) {
      form.querySelector(".product-modal-status").textContent =
        "Choose a valid quantity within the available stock.";
      return;
    }
    if (action === "buy") {
      dialog.close();
      addToCart(selected.variant.id, quantity, true);
    } else {
      addToCart(selected.variant.id, quantity);
      form.querySelector(".product-modal-status").textContent =
        `${quantity} × ${selected.product.name} added to your bag.`;
    }
  }
});
dialog.addEventListener("change", event => {
  if (event.target.matches("#product-modal-form [name=size]")) updateModalVariant();
});

document.getElementById("search").addEventListener("input", renderProductAreas);
document.getElementById("category-filter").addEventListener("change", renderProductAreas);
document.getElementById("price-filter").addEventListener("input", renderProductAreas);
document.getElementById("sort-filter").addEventListener("change", renderProductAreas);
document.getElementById("apply-voucher").addEventListener("click", () => refreshQuote());
document.getElementById("promo-code").addEventListener("change", () => refreshQuote());
document.addEventListener("click", event => {
  const voucherButton = event.target.closest("[data-voucher-code]");
  if (!voucherButton) return;
  document.getElementById("promo-code").value = voucherButton.dataset.voucherCode;
  refreshQuote();
});
document.getElementById("paper-bag").addEventListener("change", event => {
  document.getElementById("paper-bag").setAttribute("aria-label", event.target.checked ? "Free paper bag added" : "Add a free paper bag");
});
document.getElementById("cancel-buy-now").addEventListener("click", () => restoreSavedBag());
document.getElementById("payment-method").addEventListener("change", updatePaymentInstructions);

orderSummary.addEventListener("click", event => {
  const button = event.target.closest("[data-cart-action]");
  if (!button) return;
  const skuId = Number(button.dataset.sku);
  const action = button.dataset.cartAction;
  if (action === "remove") cart.delete(skuId);
  if (action === "minus") {
    const quantity = (cart.get(skuId) || 0) - 1;
    if (quantity <= 0) cart.delete(skuId);
    else cart.set(skuId, quantity);
  }
  if (action === "plus") {
    const row = cartRows().find(item => item.skuId === skuId);
    if (row && cart.get(skuId) < row.variant.stock) cart.set(skuId, cart.get(skuId) + 1);
    else orderMessage.textContent = "That is the available stock for this option.";
  }
  scheduleQuote();
});

document.getElementById("login-form").addEventListener("submit", async event => {
  event.preventDefault();
  const form = event.currentTarget;
  try {
    const result = await api("/api/auth/login", { method: "POST", body: JSON.stringify(formValues(form)) });
    token = result.token;
    user = result.user;
    sessionStorage.setItem("crisalyn-token", token);
    form.reset();
    setFormMessage(form, "You're signed in.");
    renderAccount();
    scheduleQuote();
    if (buyNowMode) {
      document.getElementById("checkout-form").scrollIntoView({ behavior: "smooth", block: "start" });
    }
  } catch (error) {
    setFormMessage(form, error.message, true);
  }
});

document.getElementById("register-form").addEventListener("submit", async event => {
  event.preventDefault();
  const form = event.currentTarget;
  const values = formValues(form);
  try {
    const result = await api("/api/auth/register", {
      method: "POST",
      body: JSON.stringify({ name: values.name, email: values.email, password: values.password, phone: values.phone, address: values.address })
    });
    token = result.token;
    user = result.user;
    sessionStorage.setItem("crisalyn-token", token);
    form.reset();
    renderAccount();
    scheduleQuote();
    if (buyNowMode) {
      document.getElementById("checkout-form").scrollIntoView({ behavior: "smooth", block: "start" });
    }
  } catch (error) {
    setFormMessage(form, error.message, true);
  }
});

document.getElementById("sign-out").addEventListener("click", async () => {
  let revokeError = "";
  try {
    await api("/api/auth/logout", { method: "POST", body: "{}" });
  } catch (error) {
    revokeError = ` Local sign-out completed, but the server session could not be revoked: ${error.message}`;
  }
  token = "";
  user = null;
  sessionStorage.removeItem("crisalyn-token");
  renderAccount();
  if (revokeError) document.getElementById("result").textContent = revokeError;
});

document.getElementById("profile-form").addEventListener("submit", async event => {
  event.preventDefault();
  const form = event.currentTarget;
  try {
    user = await api("/api/auth/profile", { method: "PATCH", body: JSON.stringify(formValues(form)) });
    document.getElementById("checkout-form").elements.customerName.value = user.name;
    document.getElementById("checkout-form").elements.phone.value = user.phone;
    document.getElementById("checkout-form").elements.address.value = user.address;
    setFormMessage(form, "Your profile is saved.");
  } catch (error) {
    setFormMessage(form, error.message, true);
  }
});

document.getElementById("checkout-form").addEventListener("submit", async event => {
  event.preventDefault();
  if (!user || !cart.size || !currentQuote) return;
  const form = event.currentTarget;
  placeOrderButton.disabled = true;
  orderMessage.textContent = "Checking stock and placing your order…";
  try {
    const values = formValues(form);
    const proof = await fileAsDataUrl(form.elements.proof);
    const response = await api("/api/checkout", {
      method: "POST",
      body: JSON.stringify({
        items: [...cart].map(([skuId, quantity]) => ({ skuId, quantity })),
        promoCode: document.getElementById("promo-code").value.trim(),
        paymentMethod: values.paymentMethod,
        referenceNumber: values.referenceNumber,
        paperBag: document.getElementById("paper-bag").checked,
        customer: { name: values.customerName, phone: values.phone, address: values.address }
      })
    });
    let proofIssue = "";
    if (proof) {
      try {
        await api(`/api/orders/${encodeURIComponent(response.order.id)}/payment-proof`, {
          method: "POST", body: JSON.stringify({ image: proof })
        });
      } catch (error) {
        proofIssue = ` Order placed, but the proof upload failed: ${error.message}`;
      }
    }
    for (const [skuId, stock] of Object.entries(response.stock || {})) {
      const product = products.find(item => item.variants.some(variant => variant.id === Number(skuId)));
      const variant = product?.variants.find(item => item.id === Number(skuId));
      if (variant) variant.stock = stock;
      if (product) product.stockTotal = product.variants.reduce((sum, item) => sum + item.stock, 0);
    }
    user = { ...user, name: values.customerName, phone: values.phone, address: values.address };
    document.getElementById("profile-form").elements.name.value = user.name;
    document.getElementById("profile-form").elements.phone.value = user.phone;
    document.getElementById("profile-form").elements.address.value = user.address;
    if (buyNowMode) restoreSavedBag(false);
    else cart.clear();
    document.getElementById("promo-code").value = "";
    form.elements.referenceNumber.value = "";
    form.elements.proof.value = "";
    document.getElementById("paper-bag").checked = false;
    currentQuote = null;
    renderProductAreas();
    scheduleQuote();
    orderMessage.textContent = response.order.payment.status === "Pending Verification"
      ? `Order ${response.order.id} placed. Payment is Pending Verification; it has not been marked as paid.${proofIssue}`
      : `Order ${response.order.id} placed. Total: ${money(response.order.total)}.${proofIssue}`;
    await refreshAccountData();
  } catch (error) {
    orderMessage.textContent = error.message;
    placeOrderButton.disabled = !user || !cart.size || !currentQuote;
    if (error.status === 422) {
      try {
        await loadStore();
        scheduleQuote();
      } catch (refreshError) {
        orderMessage.textContent = `${error.message} ${refreshError.message}`;
      }
    }
  }
});

document.getElementById("order-history").addEventListener("change", async event => {
  const orderId = event.target.dataset.proofOrder;
  if (!orderId) return;
  try {
    const image = await fileAsDataUrl(event.target);
    if (!image) return;
    const result = await api(`/api/orders/${encodeURIComponent(orderId)}/payment-proof`, {
      method: "POST", body: JSON.stringify({ image })
    });
    event.target.insertAdjacentHTML("afterend", `<small class="proof-status">${escapeHtml(result.status)}</small>`);
  } catch (error) {
    event.target.insertAdjacentHTML("afterend", `<small class="error-message">${escapeHtml(error.message)}</small>`);
  }
});

document.getElementById("order-history").addEventListener("click", async event => {
  const button = event.target.closest("[data-private-file]");
  if (!button) return;
  try {
    const response = await fetch(button.dataset.privateFile, {
      headers: { Authorization: `Bearer ${token}` }
    });
    if (!response.ok) throw new Error("The private upload could not be opened.");
    const blobUrl = URL.createObjectURL(await response.blob());
    window.open(blobUrl, "_blank", "noopener");
    window.setTimeout(() => URL.revokeObjectURL(blobUrl), 60_000);
  } catch (error) {
    orderMessage.textContent = error.message;
  }
});

document.getElementById("refund-form").addEventListener("submit", async event => {
  event.preventDefault();
  const form = event.currentTarget;
  try {
    const values = formValues(form);
    const photo = await fileAsDataUrl(form.elements.photo);
    const result = await api(`/api/orders/${encodeURIComponent(values.orderNumber)}/refunds`, {
      method: "POST", body: JSON.stringify({ orderNumber: values.orderNumber, reason: values.reason, photo })
    });
    setFormMessage(form, `Request submitted. Status: ${result.status}.`);
    form.reset();
    await refreshAccountData();
  } catch (error) {
    setFormMessage(form, error.message, true);
  }
});

document.getElementById("contact-form").addEventListener("submit", async event => {
  event.preventDefault();
  const form = event.currentTarget;
  try {
    const result = await api("/api/contact", { method: "POST", body: JSON.stringify(formValues(form)) });
    setFormMessage(form, result.message);
    form.reset();
  } catch (error) {
    setFormMessage(form, error.message, true);
  }
});

document.getElementById("admin").addEventListener("click", async event => {
  const fileButton = event.target.closest("[data-private-file]");
  if (fileButton) {
    try {
      const response = await fetch(fileButton.dataset.privateFile, {
        headers: { Authorization: `Bearer ${token}` }
      });
      if (!response.ok) throw new Error("The private upload could not be opened.");
      const blobUrl = URL.createObjectURL(await response.blob());
      window.open(blobUrl, "_blank", "noopener");
      window.setTimeout(() => URL.revokeObjectURL(blobUrl), 60_000);
    } catch (error) {
      window.alert(error.message);
    }
    return;
  }
  const button = event.target.closest("[data-admin-action]");
  if (!button) return;
  const action = button.dataset.adminAction;
  try {
    if (action === "save-order") {
      const id = button.dataset.id;
      await api(`/api/admin/orders/${encodeURIComponent(id)}`, {
        method: "PATCH",
        body: JSON.stringify({
          status: document.querySelector(`[data-order-status="${CSS.escape(id)}"]`).value,
          paymentStatus: document.querySelector(`[data-payment-status="${CSS.escape(id)}"]`).value
        })
      });
    }
    if (action === "save-product") {
      const id = Number(button.dataset.id);
      const product = products.find(item => item.id === id);
      await api(`/api/admin/products/${id}`, {
        method: "PUT",
        body: JSON.stringify({
          ...product,
          price: Number(document.querySelector(`[data-edit-price="${id}"]`).value),
          stock: Number(document.querySelector(`[data-edit-stock="${id}"]`).value)
        })
      });
      await loadStore();
    }
    if (action === "save-variant-stock") {
      const skuId = Number(button.dataset.id);
      const stock = Number(document.querySelector(`[data-variant-stock="${skuId}"]`).value);
      await api(`/api/admin/variants/${skuId}/stock`, {
        method: "PATCH", body: JSON.stringify({ stock })
      });
      await loadStore();
    }
    if (action === "save-customer") {
      const customer = button.closest(".customer-record");
      const values = Object.fromEntries([...customer.querySelectorAll("[data-customer-field]")].map(input =>
        [input.dataset.customerField, input.value]
      ));
      await api(`/api/admin/customers/${encodeURIComponent(button.dataset.id)}`, {
        method: "PATCH", body: JSON.stringify(values)
      });
    }
    if (action === "delete-product") {
      if (!window.confirm("Remove this product from the storefront?")) return;
      await api(`/api/admin/products/${button.dataset.id}`, { method: "DELETE" });
      await loadStore();
    }
    if (action === "toggle-voucher") {
      await api(`/api/admin/vouchers/${encodeURIComponent(button.dataset.code)}`, {
        method: "PATCH", body: JSON.stringify({ active: button.dataset.active === "true" })
      });
    }
    if (action === "save-voucher") {
      const code = button.dataset.code;
      const kind = document.querySelector(`[data-voucher-kind="${CSS.escape(code)}"]`).value;
      const value = Number(document.querySelector(`[data-voucher-value="${CSS.escape(code)}"]`).value);
      const expiry = document.querySelector(`[data-voucher-expiry="${CSS.escape(code)}"]`).value;
      await api(`/api/admin/vouchers/${encodeURIComponent(button.dataset.code)}`, {
        method: "PATCH",
        body: JSON.stringify({
          kind,
          ...(kind === "percent" ? { percent: value } : {}),
          ...(kind === "fixed" ? { amount: value } : {}),
          expiresAt: expiry ? new Date(expiry).toISOString() : null
        })
      });
    }
    if (action === "refund-approved" || action === "refund-rejected") {
      const approved = action === "refund-approved";
      await api(`/api/admin/refunds/${button.dataset.id}`, {
        method: "PATCH", body: JSON.stringify({ status: approved ? "Approved" : "Rejected" })
      });
    }
    if (action === "toggle-voucher" || action === "save-voucher") {
      await loadStore();
      scheduleQuote();
    }
    await refreshAdmin();
  } catch (error) {
    window.alert(error.message);
  }
});

document.getElementById("admin-vouchers").addEventListener("change", event => {
  const select = event.target.closest("[data-voucher-kind]");
  if (!select) return;
  const input = document.querySelector(
    `[data-voucher-value="${CSS.escape(select.dataset.voucherKind)}"]`
  );
  const isFreeShipping = select.value === "freeShipping";
  input.disabled = isFreeShipping;
  input.min = select.value === "percent" ? "1" : "0.01";
  input.max = select.value === "percent" ? "90" : "1000000";
  if (isFreeShipping) input.value = "";
  else if (!input.value || Number(input.value) < Number(input.min)) {
    input.value = select.value === "percent" ? "10" : "50";
  }
});

document.getElementById("admin").addEventListener("submit", async event => {
  const replyForm = event.target.closest(".admin-reply-form");
  if (replyForm) {
    event.preventDefault();
    try {
      await api(`/api/admin/messages/${encodeURIComponent(replyForm.dataset.id)}/reply`, {
        method: "POST",
        body: JSON.stringify({ message: replyForm.elements.message.value })
      });
      replyForm.reset();
      await refreshAdmin();
    } catch (error) {
      setFormMessage(replyForm, error.message, true);
    }
    return;
  }
  const form = event.target.closest(".edit-product-form");
  if (!form) return;
  event.preventDefault();
  const values = formValues(form);
  const colors = values.colors.split(",").map(value => value.trim()).filter(Boolean).map(value => {
    const [rawName, rawHex] = value.split("|");
    const name = rawName.trim();
    return {
      name,
      hex: rawHex?.trim() || COLOR_PALETTE[name.toLowerCase()] || "#c66b82"
    };
  });
  const sizes = values.sizes.split(",").map(size => size.trim()).filter(Boolean);
  try {
    await api(`/api/admin/products/${form.dataset.id}`, {
      method: "PUT",
      body: JSON.stringify({
        ...values,
        colors,
        sizes,
        price: Number(values.price),
        stock: Number(values.stock),
        newArrival: form.elements.newArrival.checked,
        bestSeller: form.elements.bestSeller.checked
      })
    });
    await loadStore();
    await refreshAdmin();
  } catch (error) {
    setFormMessage(form, error.message, true);
  }
});

document.getElementById("product-form").addEventListener("submit", async event => {
  event.preventDefault();
  const form = event.currentTarget;
  const values = formValues(form);
  const colors = values.colors.split(",").map(name => name.trim()).filter(Boolean).map(name => ({
    name,
    hex: COLOR_PALETTE[name.toLowerCase()] || "#c66b82"
  }));
  const sizes = values.sizes.split(",").map(size => size.trim()).filter(Boolean);
  try {
    await api("/api/admin/products", {
      method: "POST",
      body: JSON.stringify({
        ...values,
        price: Number(values.price),
        stock: Number(values.stock),
        colors,
        sizes,
        newArrival: form.elements.newArrival.checked,
        bestSeller: form.elements.bestSeller.checked
      })
    });
    form.reset();
    form.elements.kind.dispatchEvent(new Event("change"));
    form.elements.stock.value = "10";
    await loadStore();
    await refreshAdmin();
    setFormMessage(form, "Product added to the catalog.");
  } catch (error) {
    setFormMessage(form, error.message, true);
  }
});

document.getElementById("settings-form").addEventListener("submit", async event => {
  event.preventDefault();
  const form = event.currentTarget;
  const values = formValues(form);
  try {
    settings = await api("/api/admin/settings", {
      method: "PATCH",
      body: JSON.stringify({
        shippingFee: Number(values.shippingFee),
        paymentInstructions: {
          bankTransfer: values.bankTransfer,
          gcash: values.gcash,
          maya: values.maya
        },
        contact: {
          email: values.contactEmail,
          phone: values.contactPhone,
          hours: values.contactHours
        }
      })
    });
    updatePaymentInstructions();
    document.getElementById("contact-details").textContent =
      `${settings.contact.email} · ${settings.contact.phone} · ${settings.contact.hours}`;
    scheduleQuote();
    setFormMessage(form, "Store settings saved.");
  } catch (error) {
    setFormMessage(form, error.message, true);
  }
});

document.getElementById("voucher-form").addEventListener("submit", async event => {
  event.preventDefault();
  const form = event.currentTarget;
  const values = formValues(form);
  const kind = values.kind;
  try {
    await api("/api/admin/vouchers", {
      method: "POST",
      body: JSON.stringify({
        code: values.code,
        kind,
        ...(kind === "percent" ? { percent: Number(values.percent) } : {}),
        ...(kind === "fixed" ? { amount: Number(values.amount) } : {}),
        expiresAt: values.expiresAt ? new Date(values.expiresAt).toISOString() : null
      })
    });
    form.reset();
    await refreshAdmin();
    await loadStore();
    scheduleQuote();
    setFormMessage(form, "Voucher created.");
  } catch (error) {
    setFormMessage(form, error.message, true);
  }
});

async function initialize() {
  try {
    await loadStore();
    if (token) {
      try {
        user = await api("/api/auth/me");
      } catch {
        token = "";
        sessionStorage.removeItem("crisalyn-token");
      }
    }
    renderAccount();
    updateCartCount();
  } catch (error) {
    productGrid.textContent = "We couldn't load the collection. Please refresh the page.";
    orderMessage.textContent = error.message;
  }
}

initialize();
