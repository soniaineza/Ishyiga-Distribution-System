const path = require("path");
const sqlite3 = require("sqlite3").verbose();
const bcrypt = require("bcryptjs");

const dbPath = path.join(__dirname, "..", "data.sqlite");
const db = new sqlite3.Database(dbPath);

// Enable foreign keys
db.run("PRAGMA foreign_keys = ON");

// Create tables
db.serialize(() => {
  db.run(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT NOT NULL UNIQUE,
      full_name TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL CHECK(role IN ('admin', 'agent')),
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    )
  `);

  db.run(`
    CREATE TABLE IF NOT EXISTS citizens (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      national_id TEXT NOT NULL UNIQUE,
      full_name TEXT NOT NULL,
      village TEXT NOT NULL,
      sector TEXT NOT NULL,
      district TEXT NOT NULL,
      phone TEXT,
      created_by INTEGER NOT NULL,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      status TEXT NOT NULL DEFAULT 'not_received' CHECK(status IN ('not_received', 'received')),
      given_at TEXT,
      given_by INTEGER,
      FOREIGN KEY(created_by) REFERENCES users(id),
      FOREIGN KEY(given_by) REFERENCES users(id)
    )
  `, () => {
    // Initialize default users if needed
    db.get("SELECT COUNT(*) AS count FROM users", (err, row) => {
      if (row && row.count === 0) {
        const adminHash = bcrypt.hashSync("admin123", 10);
        const agentHash = bcrypt.hashSync("agent123", 10);
        
        db.run(`
          INSERT INTO users (username, full_name, password_hash, role)
          VALUES (?, ?, ?, ?)
        `, ["admin", "System Admin", adminHash, "admin"]);
        
        db.run(`
          INSERT INTO users (username, full_name, password_hash, role)
          VALUES (?, ?, ?, ?)
        `, ["agent", "Field Agent", agentHash, "agent"]);
      }
    });
  });
});

// Create wrapper methods to provide synchronous-like interface using callbacks
// We'll use a simple blocking pattern with deasync for synchronous behavior
const deasync = require('deasync');

// Wrapper for prepare().get()
db.prepare = function(sql) {
  const dbRef = this;
  return {
    get: function(params) {
      let result = null;
      let error = null;
      let done = false;
      
      const queryParams = Array.isArray(params) ? params : (params ? [params] : []);
      dbRef.get(sql, queryParams, function(err, row) {
        error = err;
        result = row;
        done = true;
      });
      
      require('deasync').loopWhile(() => !done);
      if (error) throw error;
      return result;
    },
    all: function(params) {
      let result = null;
      let error = null;
      let done = false;
      
      const queryParams = Array.isArray(params) ? params : (params ? [params] : []);
      dbRef.all(sql, queryParams, function(err, rows) {
        error = err;
        result = rows || [];
        done = true;
      });
      
      require('deasync').loopWhile(() => !done);
      if (error) throw error;
      return result;
    },
    run: function(...params) {
      let error = null;
      let done = false;
      const info = {};
      
      dbRef.run(sql, params, function(err) {
        error = err;
        info.lastID = this.lastID;
        info.changes = this.changes;
        done = true;
      });
      
      require('deasync').loopWhile(() => !done);
      if (error) throw error;
      return info;
    }
  };
};

module.exports = db;
