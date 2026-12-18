const fs = require('fs');
const path = require('path');
const initSqlJs = require('sql.js');

const DB_PATH = process.env.DATABASE_PATH || path.join(__dirname, 'orders.sqlite');
let database;

async function initializeDatabase({ initialAllowedEmails = [] } = {}) {
  const SQL = await initSqlJs();

  if (fs.existsSync(DB_PATH)) {
    const fileBuffer = fs.readFileSync(DB_PATH);
    database = new SQL.Database(new Uint8Array(fileBuffer));
  } else {
    database = new SQL.Database();
  }

  database.run(`
    CREATE TABLE IF NOT EXISTS orders (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      customer_name TEXT NOT NULL,
      email TEXT NOT NULL,
      phone TEXT NOT NULL,
      total REAL NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      payment_method TEXT NOT NULL DEFAULT 'cash',
      location TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS order_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      order_id INTEGER NOT NULL,
      product_name TEXT NOT NULL,
      quantity INTEGER NOT NULL,
      price REAL NOT NULL,
      FOREIGN KEY(order_id) REFERENCES orders(id)
    );

    CREATE TABLE IF NOT EXISTS allowed_emails (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      email TEXT NOT NULL COLLATE NOCASE UNIQUE,
      added_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS user_accounts (
      email TEXT PRIMARY KEY COLLATE NOCASE,
      password_salt TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS app_settings (
      setting_key TEXT PRIMARY KEY,
      setting_value TEXT NOT NULL
    );

  `);

  const initialAccountsSeeded = database.exec(
    "SELECT setting_value FROM app_settings WHERE setting_key = 'initial_accounts_seeded'"
  );
  if (!initialAccountsSeeded.length) {
    initialAllowedEmails.forEach((email) => {
      database.run('INSERT OR IGNORE INTO allowed_emails (email) VALUES (?)', [
        String(email).trim().toLowerCase()
      ]);
    });
    database.run(
      "INSERT INTO app_settings (setting_key, setting_value) VALUES ('initial_accounts_seeded', 'true')"
    );
  }

  const orderInfo = database.exec('PRAGMA table_info(orders)');
  const existingColumns = orderInfo[0]?.values?.map((row) => row[1]) || [];

  if (!existingColumns.includes('payment_method')) {
    database.run("ALTER TABLE orders ADD COLUMN payment_method TEXT NOT NULL DEFAULT 'cash'");
  }

  if (!existingColumns.includes('location')) {
    database.run('ALTER TABLE orders ADD COLUMN location TEXT');
  }

  database.run("UPDATE orders SET payment_method = 'cash' WHERE payment_method IS NULL OR payment_method = ''");
  database.run("UPDATE orders SET location = 'Not provided' WHERE location IS NULL OR TRIM(location) = ''");

  saveDatabase();
  return database;
}

function saveDatabase() {
  if (!database) {
    return;
  }

  const data = database.export();
  fs.writeFileSync(DB_PATH, Buffer.from(data));
}

function getDb() {
  if (!database) {
    throw new Error('Database is not initialized yet.');
  }

  return database;
}

module.exports = {
  initializeDatabase,
  getDb,
  saveDatabase
};
