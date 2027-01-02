const { DatabaseSync } = require("node:sqlite");
const fs = require("fs");
const path = require("path");

const dataDir = path.join(__dirname, "data");
fs.mkdirSync(dataDir, { recursive: true });

const db = new DatabaseSync(path.join(dataDir, "shop.db"));
db.exec("PRAGMA journal_mode = WAL;");
db.exec("PRAGMA foreign_keys = ON;");

db.exec(`
  CREATE TABLE IF NOT EXISTS products (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    price INTEGER NOT NULL,
    icon TEXT,
    description TEXT,
    active INTEGER NOT NULL DEFAULT 1
  );

  CREATE TABLE IF NOT EXISTS orders (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    tran_id TEXT UNIQUE NOT NULL,
    customer_name TEXT NOT NULL,
    phone TEXT NOT NULL,
    district TEXT NOT NULL,
    thana TEXT NOT NULL,
    address TEXT NOT NULL,
    product_id INTEGER NOT NULL,
    product_name TEXT NOT NULL,
    unit_price INTEGER NOT NULL,
    quantity INTEGER NOT NULL,
    subtotal INTEGER NOT NULL,
    delivery_charge INTEGER NOT NULL,
    total INTEGER NOT NULL,
    payment_method TEXT NOT NULL,
    payment_status TEXT NOT NULL DEFAULT 'unpaid',
    order_status TEXT NOT NULL DEFAULT 'pending',
    gateway_val_id TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
    FOREIGN KEY (product_id) REFERENCES products(id)
  );

  CREATE INDEX IF NOT EXISTS idx_orders_status ON orders(order_status);
`);

// শুরুতে প্রোডাক্ট না থাকলে প্রাথমিক প্রোডাক্ট যোগ হবে
const count = db.prepare("SELECT COUNT(*) AS c FROM products").get().c;
if (Number(count) === 0) {
  const insert = db.prepare(
    "INSERT INTO products (name, price, icon, description) VALUES (?, ?, ?, ?)"
  );
  db.exec("BEGIN");
  try {
    insert.run(
      "গরান ফুলের মধু", 1650, "🍯",
      "সুন্দরবনের গরান ফুলের নির্যাস থেকে সংগ্রহ করা খাঁটি মধু। ১০০% প্রাকৃতিক, ঘন ও সুস্বাদু।"
    );
    insert.run(
      "মিক্সড ফুলের মধু", 1550, "🍯",
      "বিভিন্ন প্রাকৃতিক ফুলের নির্যাস থেকে মৌমাছির সংগ্রহ করা মিক্সড ফুলের মধু। স্বাদ, ঘ্রাণ ও গুণে অনন্য।"
    );
    insert.run(
      "গাছ পাকা তেঁতুল", 320, "🌰",
      "টক-মিষ্টি স্বাদের খাঁটি তেঁতুল। বাড়ানোর কোনো রাসায়নিক ছাড়াই প্রাকৃতিকভাবে পাকানো।"
    );
    db.exec("COMMIT");
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
}

module.exports = db;
