const sqlite3 = require('sqlite3').verbose();
const path = require('path');
const fs = require('fs');

const DB_DIR = path.join(__dirname, '..', '..', 'storage');
if (!fs.existsSync(DB_DIR)) {
  fs.mkdirSync(DB_DIR, { recursive: true });
}

const DB_PATH = path.join(DB_DIR, 'phoenix.db');
const db = new sqlite3.Database(DB_PATH);

// Helper to run query with promise
function run(sql, params = []) {
  return new Promise((resolve, reject) => {
    db.run(sql, params, function (err) {
      if (err) reject(err);
      else resolve({ id: this.lastID, changes: this.changes });
    });
  });
}

// Helper to query all rows
function all(sql, params = []) {
  return new Promise((resolve, reject) => {
    db.all(sql, params, (err, rows) => {
      if (err) reject(err);
      else resolve(rows);
    });
  });
}

// Helper to query single row
function get(sql, params = []) {
  return new Promise((resolve, reject) => {
    db.get(sql, params, (err, row) => {
      if (err) reject(err);
      else resolve(row);
    });
  });
}

// Initialize tables
async function initDb() {
  await run(`
    CREATE TABLE IF NOT EXISTS sites (
      id TEXT PRIMARY KEY,
      name TEXT UNIQUE,
      repo_url TEXT,
      production_branch TEXT DEFAULT 'main',
      build_command TEXT DEFAULT 'npm run build',
      publish_dir TEXT DEFAULT 'dist',
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )
  `);

  await run(`
    CREATE TABLE IF NOT EXISTS deploys (
      id TEXT PRIMARY KEY,
      site_id TEXT,
      branch TEXT,
      commit_hash TEXT,
      commit_message TEXT,
      status TEXT, -- 'pending', 'building', 'ready', 'failed'
      artifact_id TEXT,
      logs TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY(site_id) REFERENCES sites(id) ON DELETE CASCADE
    )
  `);

  await run(`
    CREATE TABLE IF NOT EXISTS custom_domains (
      id TEXT PRIMARY KEY,
      site_id TEXT,
      domain TEXT UNIQUE,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY(site_id) REFERENCES sites(id) ON DELETE CASCADE
    )
  `);

  await run(`
    CREATE TABLE IF NOT EXISTS env_vars (
      id TEXT PRIMARY KEY,
      site_id TEXT,
      key TEXT,
      value TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY(site_id) REFERENCES sites(id) ON DELETE CASCADE,
      UNIQUE(site_id, key)
    )
  `);
}

// Perform initialization
initDb()
  .then(() => console.log('Database initialized successfully.'))
  .catch((err) => console.error('Database initialization failed:', err));

module.exports = {
  db,
  run,
  all,
  get,
  initDb
};
