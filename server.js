require("dotenv").config();
const express = require("express");
const path = require("path");
const crypto = require("crypto");
const db = require("./db");
const { initPayment, validatePayment } = require("./sslcommerz");

const app = express();
const PORT = process.env.PORT || 3000;
const BASE_URL = (process.env.BASE_URL || `http://localhost:${PORT}`).replace(/\/$/, "");
const ADMIN_TOKEN = process.env.ADMIN_TOKEN;

app.use(express.json());
app.use(express.urlencoded({ extended: false })); // SSLCommerz posts form data to callbacks
app.use(express.static(path.join(__dirname, "public")));

// ---------- Helpers ----------
const DELIVERY = { inside: 60, outside: 120 };

function makeTranId() {
  return "GH" + Date.now() + crypto.randomBytes(3).toString("hex").toUpperCase();
}

function cleanText(v, max = 300) {
  return String(v || "").trim().slice(0, max);
}

function requireAdmin(req, res, next) {
  if (!ADMIN_TOKEN || req.get("x-admin-token") !== ADMIN_TOKEN) {
    return res.status(401).json({ ok: false, error: "Unauthorized" });
  }
  next();
}

// Shared handler for success / IPN: validate with gateway, then mark paid
async function confirmGatewayPayment(body) {
  const tranId = cleanText(body.tran_id, 64);
  const order = db.prepare("SELECT * FROM orders WHERE tran_id = ?").get(tranId);
  if (!order) return { ok: false, reason: "order_not_found" };

  if (order.payment_status === "paid") return { ok: true, order }; // idempotent

  const valid = await validatePayment({
    valId: cleanText(body.val_id, 100),
    tranId,
    amount: order.total,
  });

  if (!valid) {
    db.prepare("UPDATE orders SET payment_status = 'failed' WHERE id = ?").run(order.id);
    return { ok: false, reason: "validation_failed" };
  }

  db.prepare(`
    UPDATE orders
    SET payment_status = 'paid', order_status = 'confirmed', gateway_val_id = ?
    WHERE id = ?
  `).run(cleanText(body.val_id, 100), order.id);

  return { ok: true, order: { ...order, payment_status: "paid" } };
}

// ---------- Public API ----------

// List active products (prices come from DB, never from the browser)
app.get("/api/products", (req, res) => {
  const rows = db
    .prepare("SELECT id, name, price, icon, description FROM products WHERE active = 1 ORDER BY id")
    .all();
  res.json({ ok: true, products: rows });
});

// Create an order. paymentMethod: "cod" or "online"
app.post("/api/orders", async (req, res) => {
  try {
    const b = req.body || {};
    const customer = {
      name: cleanText(b.name, 100),
      phone: cleanText(b.phone, 11),
      district: cleanText(b.district, 50),
      thana: cleanText(b.thana, 80),
      address: cleanText(b.address, 300),
    };
    const quantity = Math.min(50, Math.max(1, parseInt(b.quantity, 10) || 1));
    const paymentMethod = b.paymentMethod === "online" ? "online" : "cod";
    const deliveryArea = b.deliveryArea === "outside" ? "outside" : "inside";

    // Validation
    if (!customer.name) return res.status(400).json({ ok: false, error: "নাম লিখুন।" });
    if (!/^01[3-9]\d{8}$/.test(customer.phone)) {
      return res.status(400).json({ ok: false, error: "সঠিক মোবাইল নম্বর দিন।" });
    }
    if (!customer.district) return res.status(400).json({ ok: false, error: "জেলা নির্বাচন করুন।" });
    if (!customer.thana) return res.status(400).json({ ok: false, error: "থানা/উপজেলা লিখুন।" });
    if (!customer.address) return res.status(400).json({ ok: false, error: "ঠিকানা লিখুন।" });

    // Price comes from the database
    const product = db
      .prepare("SELECT id, name, price FROM products WHERE id = ? AND active = 1")
      .get(parseInt(b.productId, 10));
    if (!product) return res.status(400).json({ ok: false, error: "প্রোডাক্ট পাওয়া যায়নি।" });

    const subtotal = product.price * quantity;
    const deliveryCharge = DELIVERY[deliveryArea];
    const total = subtotal + deliveryCharge;
    const tranId = makeTranId();

    db.prepare(`
      INSERT INTO orders
        (tran_id, customer_name, phone, district, thana, address,
         product_id, product_name, unit_price, quantity,
         subtotal, delivery_charge, total, payment_method)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      tranId, customer.name, customer.phone, customer.district, customer.thana, customer.address,
      product.id, product.name, product.price, quantity,
      subtotal, deliveryCharge, total, paymentMethod
    );

    if (paymentMethod === "cod") {
      return res.json({ ok: true, orderId: tranId, total, paymentMethod });
    }

    // Online payment: create SSLCommerz session and send customer to the gateway
    try {
      const redirectUrl = await initPayment({
        tranId,
        amount: total,
        customer,
        baseUrl: BASE_URL,
        productName: product.name,
      });
      return res.json({ ok: true, orderId: tranId, total, paymentMethod, redirectUrl });
    } catch (err) {
      console.error(err);
      db.prepare("UPDATE orders SET payment_status = 'failed' WHERE tran_id = ?").run(tranId);
      return res.status(502).json({ ok: false, error: "পেমেন্ট শুরু করা যাচ্ছে না। আবার চেষ্টা করুন।" });
    }
  } catch (err) {
    console.error(err);
    res.status(500).json({ ok: false, error: "সার্ভার সমস্যা হয়েছে।" });
  }
});

// Order status for the result page
app.get("/api/orders/:tranId/status", (req, res) => {
  const row = db
    .prepare(`SELECT tran_id, total, payment_method, payment_status, order_status
              FROM orders WHERE tran_id = ?`)
    .get(cleanText(req.params.tranId, 64));
  if (!row) return res.status(404).json({ ok: false, error: "অর্ডার পাওয়া যায়নি।" });
  res.json({ ok: true, order: row });
});

// ---------- Payment callbacks (from SSLCommerz) ----------

app.post("/api/payment/success", async (req, res) => {
  try {
    const result = await confirmGatewayPayment(req.body);
    const tranId = cleanText(req.body.tran_id, 64);
    const status = result.ok ? "success" : "failed";
    res.redirect(`/order-status.html?order=${encodeURIComponent(tranId)}&status=${status}`);
  } catch (err) {
    console.error(err);
    res.redirect(`/order-status.html?order=${encodeURIComponent(cleanText(req.body.tran_id, 64))}&status=failed`);
  }
});

app.post("/api/payment/fail", (req, res) => {
  const tranId = cleanText(req.body.tran_id, 64);
  db.prepare("UPDATE orders SET payment_status = 'failed' WHERE tran_id = ? AND payment_status != 'paid'").run(tranId);
  res.redirect(`/order-status.html?order=${encodeURIComponent(tranId)}&status=failed`);
});

app.post("/api/payment/cancel", (req, res) => {
  const tranId = cleanText(req.body.tran_id, 64);
  db.prepare("UPDATE orders SET payment_status = 'cancelled' WHERE tran_id = ? AND payment_status != 'paid'").run(tranId);
  res.redirect(`/order-status.html?order=${encodeURIComponent(tranId)}&status=cancelled`);
});

// Instant Payment Notification: server-to-server, the reliable source of truth
app.post("/api/payment/ipn", async (req, res) => {
  try {
    await confirmGatewayPayment(req.body);
  } catch (err) {
    console.error("IPN error:", err);
  }
  res.sendStatus(200);
});

// ---------- Admin API ----------

app.get("/api/admin/orders", requireAdmin, (req, res) => {
  const rows = db.prepare("SELECT * FROM orders ORDER BY id DESC LIMIT 200").all();
  res.json({ ok: true, orders: rows });
});

app.patch("/api/admin/orders/:id", requireAdmin, (req, res) => {
  const allowed = ["pending", "confirmed", "shipped", "delivered", "cancelled"];
  const status = req.body && req.body.order_status;
  if (!allowed.includes(status)) {
    return res.status(400).json({ ok: false, error: "Invalid status" });
  }
  const info = db
    .prepare("UPDATE orders SET order_status = ? WHERE id = ?")
    .run(status, parseInt(req.params.id, 10));
  if (info.changes === 0) return res.status(404).json({ ok: false, error: "Not found" });
  res.json({ ok: true });
});

// ---------- Admin: products ----------

// Validate and normalize product input. Returns { error } or { value }.
function parseProductInput(b, { partial = false } = {}) {
  const out = {};

  if (!partial || b.name !== undefined) {
    const name = cleanText(b.name, 120);
    if (!name) return { error: "প্রোডাক্টের নাম লিখুন।" };
    out.name = name;
  }
  if (!partial || b.price !== undefined) {
    const price = Number(b.price);
    if (!Number.isInteger(price) || price <= 0 || price > 10000000) {
      return { error: "দাম একটি সঠিক পূর্ণ সংখ্যা হতে হবে (টাকায়)।" };
    }
    out.price = price;
  }
  if (!partial || b.icon !== undefined) {
    out.icon = cleanText(b.icon, 8) || "🍯";
  }
  if (!partial || b.description !== undefined) {
    out.description = cleanText(b.description, 500);
  }
  if (!partial || b.active !== undefined) {
    out.active = b.active === true || b.active === 1 || b.active === "1" ? 1 : 0;
  }
  return { value: out };
}

// List all products, including inactive ones
app.get("/api/admin/products", requireAdmin, (req, res) => {
  const rows = db
    .prepare("SELECT id, name, price, icon, description, active FROM products ORDER BY id")
    .all();
  res.json({ ok: true, products: rows });
});

// Create product
app.post("/api/admin/products", requireAdmin, (req, res) => {
  const parsed = parseProductInput(req.body || {});
  if (parsed.error) return res.status(400).json({ ok: false, error: parsed.error });

  const v = parsed.value;
  const info = db
    .prepare("INSERT INTO products (name, price, icon, description, active) VALUES (?, ?, ?, ?, ?)")
    .run(v.name, v.price, v.icon, v.description || "", v.active ?? 1);

  res.status(201).json({ ok: true, id: info.lastInsertRowid });
});

// Update product (send only the fields you want to change)
app.patch("/api/admin/products/:id", requireAdmin, (req, res) => {
  const id = parseInt(req.params.id, 10);
  const existing = db.prepare("SELECT * FROM products WHERE id = ?").get(id);
  if (!existing) return res.status(404).json({ ok: false, error: "প্রোডাক্ট পাওয়া যায়নি।" });

  const parsed = parseProductInput(req.body || {}, { partial: true });
  if (parsed.error) return res.status(400).json({ ok: false, error: parsed.error });

  const merged = { ...existing, ...parsed.value };
  db.prepare(`
    UPDATE products SET name = ?, price = ?, icon = ?, description = ?, active = ?
    WHERE id = ?
  `).run(merged.name, merged.price, merged.icon, merged.description, merged.active, id);

  res.json({ ok: true });
});

// "Delete" product: hide it from the shop. Past orders still reference it, so we don't remove the row.
app.delete("/api/admin/products/:id", requireAdmin, (req, res) => {
  const info = db
    .prepare("UPDATE products SET active = 0 WHERE id = ?")
    .run(parseInt(req.params.id, 10));
  if (info.changes === 0) return res.status(404).json({ ok: false, error: "প্রোডাক্ট পাওয়া যায়নি।" });
  res.json({ ok: true });
});

app.listen(PORT, () => {
  console.log(`Gaanghor server running on ${BASE_URL}`);
});
