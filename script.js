const productGrid = document.getElementById("products");
const orderSummary = document.getElementById("summary");
const orderTotal = document.getElementById("total");
const orderMessage = document.getElementById("result");
const placeOrderButton = document.getElementById("place-order");
const bagCount = document.getElementById("bag-count");

let products = [];
let quoteTimer;
let quoteSequence = 0;

function formatCurrency(value) {
  return `₱${Number(value).toFixed(2)}`;
}

function renderProducts() {
  const categories = [...new Set(products.map(product => product.category))];

  productGrid.innerHTML = categories.map(category => {
    const categoryProducts = products.filter(product => product.category === category);
    return `
      <section class="product-group" aria-labelledby="category-${category}">
        <div class="section-heading">
          <h3 id="category-${category}">${category}</h3>
          <span>${categoryProducts.length} styles</span>
        </div>
        <div class="product-grid">
          ${categoryProducts.map(product => `
            <article class="product-card">
              <div class="product-image-wrap">
                <img
                  src="${product.image}"
                  alt="${product.imageAlt}"
                  width="640"
                  height="800"
                  loading="lazy"
                >
                <span class="product-category">${category}</span>
              </div>
              <div class="product-details">
                <h4>${product.name}</h4>
                <p class="product-price">${formatCurrency(product.price)}</p>
                <div class="product-stock">
                  <span>Available</span>
                    <strong class="${product.stock === 0 ? "out-of-stock" : ""}">
                      ${product.stock === 0 ? "Out of stock" : `${product.stock} in stock`}
                    </strong>
                </div>
                <label for="quantity-${product.id}">Quantity</label>
                <input
                  id="quantity-${product.id}"
                  class="quantity-input"
                  type="number"
                  min="0"
                  max="${product.stock}"
                  step="1"
                  value="0"
                  inputmode="numeric"
                  ${product.stock === 0 ? "disabled" : ""}
                  aria-label="Quantity of ${product.name}"
                >
              </div>
            </article>
          `).join("")}
        </div>
      </section>
    `;
  }).join("");

  productGrid.querySelectorAll(".quantity-input").forEach(input => {
    input.addEventListener("input", scheduleQuote);
  });
}

function selectedItems() {
  return products
    .map(product => ({
      id: product.id,
      quantity: Number(document.getElementById(`quantity-${product.id}`).value)
    }))
    .filter(item => item.quantity !== 0);
}

function renderSummary(items, total) {
  orderSummary.replaceChildren();

  if (items.length === 0) {
    const emptyMessage = document.createElement("p");
    emptyMessage.className = "empty-bag";
    emptyMessage.textContent = "Your bag is waiting for something lovely.";
    orderSummary.append(emptyMessage);
  } else {
    const list = document.createElement("ul");
    list.className = "summary-list";

    for (const item of items) {
      const row = document.createElement("li");
      const name = document.createElement("span");
      const subtotal = document.createElement("strong");
      name.textContent = `${item.name} × ${item.quantity}`;
      subtotal.textContent = formatCurrency(item.subtotal);
      row.append(name, subtotal);
      list.append(row);
    }

    orderSummary.append(list);
  }

  orderTotal.textContent = formatCurrency(total);
}

function scheduleQuote() {
  clearTimeout(quoteTimer);
  quoteSequence += 1;
  const items = selectedItems();
  bagCount.textContent = String(items.reduce(
    (count, item) => count + (Number.isInteger(item.quantity) && item.quantity > 0 ? item.quantity : 0),
    0
  ));
  placeOrderButton.disabled = true;
  orderMessage.textContent = "";

  if (items.length === 0) {
    renderSummary([], 0);
    return;
  }

  orderSummary.textContent = "Updating your order…";
  quoteTimer = setTimeout(() => refreshQuote(items, quoteSequence), 180);
}

async function refreshQuote(items, sequence) {
  try {
    const response = await fetch("/api/quote", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ items })
    });
    const data = await response.json();

    if (sequence !== quoteSequence) return;
    if (!response.ok) {
      renderSummary([], 0);
      orderMessage.textContent = data.error || "Please check your quantities.";
      return;
    }

    renderSummary(data.items, data.total);
    placeOrderButton.disabled = data.items.length === 0;
  } catch (error) {
    if (sequence !== quoteSequence) return;
    renderSummary([], 0);
    orderMessage.textContent = "Unable to update your order. Please try again.";
  }
}

async function placeOrder() {
  const items = selectedItems();
  if (items.length === 0) return;

  placeOrderButton.disabled = true;
  orderMessage.textContent = "Confirming your order…";
  quoteSequence += 1;
  clearTimeout(quoteTimer);

  try {
    const response = await fetch("/api/order", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ items })
    });
    const data = await response.json();

    if (!response.ok) {
      orderMessage.textContent = data.error || "Your order could not be placed.";
      await refreshProducts(true);
      await refreshQuote(selectedItems(), ++quoteSequence);
      return;
    }

    for (const product of products) {
      if (data.stock[product.id] !== undefined) {
        product.stock = data.stock[product.id];
      }
    }

    renderProducts();
    renderSummary(data.items, data.total);
    bagCount.textContent = "0";
    orderMessage.textContent = `Order placed successfully. Your total is ${formatCurrency(data.total)}.`;
  } catch (error) {
    orderMessage.textContent = "Unable to connect to the store. Please try again.";
  } finally {
    placeOrderButton.disabled = selectedItems().length === 0;
  }
}

async function refreshProducts(preserveQuantities = false) {
  const quantities = preserveQuantities
    ? new Map(products.map(product => [
      product.id,
      document.getElementById(`quantity-${product.id}`)?.value ?? "0"
    ]))
    : new Map();
  const response = await fetch("/api/products");
  if (!response.ok) throw new Error("Unable to load current stock.");
  products = await response.json();
  renderProducts();
  for (const [id, quantity] of quantities) {
    const input = document.getElementById(`quantity-${id}`);
    if (input && !input.disabled) input.value = quantity;
  }
}

placeOrderButton.addEventListener("click", placeOrder);

refreshProducts().catch(error => {
  productGrid.textContent = "We couldn't load the collection. Please refresh the page.";
  orderMessage.textContent = error.message;
});
