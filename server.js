const express = require("express");
const { spawn } = require("child_process");
const fs = require("fs");
const path = require("path");
const catalog = require("./products.json");

const catalogById = Object.fromEntries(catalog.map(product => [product.id, product]));
const initialInventory = Object.fromEntries(
  catalog.map(product => [product.id, product.stock])
);

function saveInventory(file, inventory) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temporaryFile = `${file}.${process.pid}.tmp`;

  try {
    fs.writeFileSync(temporaryFile, JSON.stringify(inventory, null, 2));
    fs.renameSync(temporaryFile, file);
  } catch (error) {
    if (fs.existsSync(temporaryFile)) fs.unlinkSync(temporaryFile);
    throw error;
  }
}

function loadInventory(file) {
  try {
    const inventory = JSON.parse(fs.readFileSync(file, "utf8"));

    for (const product of catalog) {
      const stock = inventory[product.id];
      if (!Number.isInteger(stock) || stock < 0 || stock > product.stock) {
        throw new Error(`Invalid saved stock for ${product.name}.`);
      }
    }

    return inventory;
  } catch (error) {
    if (error.code !== "ENOENT") throw error;

    const inventory = { ...initialInventory };
    saveInventory(file, inventory);
    return inventory;
  }
}

function validateItems(items, allowEmpty) {
  return (
    Array.isArray(items) &&
    (allowEmpty || items.length > 0) &&
    items.length <= 100 &&
    items.every(item =>
      item &&
      typeof item.id === "number" &&
      Number.isFinite(item.id) &&
      typeof item.quantity === "number" &&
      Number.isFinite(item.quantity)
    )
  );
}

function runCobol(input) {
  return new Promise((resolve, reject) => {
    const executable = path.join(__dirname, "backend", "order");
    const cobol = spawn(executable, [], { stdio: ["pipe", "pipe", "pipe"] });
    let output = "";
    let errorOutput = "";
    let settled = false;

    const fail = error => {
      if (settled) return;
      settled = true;
      reject(error);
    };

    cobol.stdout.on("data", data => output += data);
    cobol.stderr.on("data", data => errorOutput += data);
    cobol.on("error", fail);
    cobol.stdin.on("error", fail);
    cobol.on("close", code => {
      if (settled) return;

      const lines = output.trim().split(/\r?\n/).filter(Boolean);
      const errorLine = lines.find(line => line.startsWith("ERROR|"));
      if (errorLine) {
        settled = true;
        return resolve({ error: errorLine.slice("ERROR|".length) });
      }

      if (code !== 0) {
        return fail(new Error(errorOutput || `COBOL exited with status ${code}.`));
      }

      settled = true;
      resolve({ lines });
    });

    cobol.stdin.end(input);
  });
}

function parseCobolOutput(lines) {
  const items = [];
  const stock = {};
  let total;

  for (const line of lines) {
    const itemMatch = line.match(/^ITEM\|(\d+)\|(\d+)\|(\d+\.\d{2})$/);
    const stockMatch = line.match(/^STOCK\|(\d+)\|(\d+)$/);
    const totalMatch = line.match(/^TOTAL\|(\d+\.\d{2})$/);

    if (itemMatch) {
      const id = Number(itemMatch[1]);
      if (!catalogById[id]) throw new Error("COBOL returned an unknown product.");
      items.push({
        id,
        name: catalogById[id].name,
        quantity: Number(itemMatch[2]),
        subtotal: Number(itemMatch[3]).toFixed(2)
      });
    } else if (stockMatch) {
      const id = Number(stockMatch[1]);
      if (!catalogById[id]) throw new Error("COBOL returned unknown stock.");
      stock[id] = Number(stockMatch[2]);
    } else if (totalMatch) {
      if (total !== undefined) throw new Error("COBOL returned duplicate totals.");
      total = totalMatch[1];
    } else {
      throw new Error(`Unexpected COBOL output: ${line}`);
    }
  }

  if (items.length === 0 || total === undefined) {
    throw new Error("COBOL did not return a complete order calculation.");
  }

  return { items, stock, total: Number(total) };
}

function createApp({
  inventoryFile = path.join(__dirname, "data", "inventory.json")
} = {}) {
  const app = express();
  let inventory = loadInventory(inventoryFile);
  let orderQueue = Promise.resolve();

  app.use(express.json({ limit: "10kb" }));

  app.get("/api/products", (req, res) => {
    res.json(catalog.map(product => ({
      ...product,
      stock: inventory[product.id]
    })));
  });

  function submitToCobol(items, commit, res) {
    const operation = orderQueue.then(async () => {
      const input = items
        .map(item => `${item.id},${item.quantity},${inventory[item.id] ?? 0}`)
        .concat("END")
        .join("\n") + "\n";
      const result = await runCobol(input);

      if (result.error) return { status: 422, body: { error: result.error } };

      const calculation = parseCobolOutput(result.lines);
      const expectedStockIds = new Set(items.map(item => String(item.id)));
      if (
        Object.keys(calculation.stock).length !== expectedStockIds.size ||
        [...expectedStockIds].some(id => calculation.stock[id] === undefined)
      ) {
        throw new Error("COBOL returned an incomplete stock update.");
      }

      if (commit) {
        const nextInventory = { ...inventory, ...calculation.stock };
        saveInventory(inventoryFile, nextInventory);
        inventory = nextInventory;
      }

      return {
        status: 200,
        body: {
          items: calculation.items,
          total: calculation.total,
          ...(commit ? { stock: calculation.stock } : {})
        }
      };
    });

    orderQueue = operation.then(() => undefined, () => undefined);
    operation.then(
      result => {
        if (!res.destroyed) res.status(result.status).json(result.body);
      },
      error => {
        console.error("Order processing failed:", error);
        if (!res.destroyed) {
          res.status(500).json({ error: "Order processing failed." });
        }
      }
    );
  }

  app.post("/api/quote", (req, res) => {
    const items = req.body?.items;
    if (!validateItems(items, true)) {
      return res.status(400).json({ error: "Invalid order items." });
    }
    if (items.length === 0) return res.json({ items: [], total: 0 });
    submitToCobol(items, false, res);
  });

  app.post("/api/order", (req, res) => {
    const items = req.body?.items;
    if (!validateItems(items, false)) {
      return res.status(400).json({ error: "Invalid order items." });
    }
    submitToCobol(items, true, res);
  });

  app.get("/", (req, res) =>
    res.sendFile(path.join(__dirname, "index.html"))
  );
  app.get("/style.css", (req, res) =>
    res.sendFile(path.join(__dirname, "style.css"))
  );
  app.get("/script.js", (req, res) =>
    res.sendFile(path.join(__dirname, "script.js"))
  );
  app.use("/assets", express.static(path.join(__dirname, "assets")));

  return app;
}

if (require.main === module) {
  const app = createApp();
  app.listen(3000, () => {
    console.log("CRISALYN'S CLOTHING STORE running at http://localhost:3000");
  });
}

module.exports = { createApp };
