const bcrypt = require('bcryptjs');
const { db } = require('./database');

function initDatabase() {
    db.exec(`
        CREATE TABLE IF NOT EXISTS users (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            username TEXT UNIQUE NOT NULL,
            password_hash TEXT NOT NULL,
            role TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS tanks (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT UNIQUE NOT NULL,
            capacity REAL NOT NULL,
            initial_level REAL NOT NULL DEFAULT 0
        );
        CREATE TABLE IF NOT EXISTS movements (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            type TEXT NOT NULL,
            date TEXT NOT NULL,
            tank_id INTEGER NOT NULL REFERENCES tanks(id),
            liters REAL NOT NULL,
            plate TEXT,
            driver TEXT,
            source TEXT,
            notes TEXT,
            created_by TEXT,
            created_at TEXT DEFAULT CURRENT_TIMESTAMP
        );
        CREATE TABLE IF NOT EXISTS vehicles (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            plate TEXT UNIQUE NOT NULL
        );
        CREATE TABLE IF NOT EXISTS drivers (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT UNIQUE NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_movements_tank_id ON movements(tank_id);
        CREATE INDEX IF NOT EXISTS idx_movements_date ON movements(date);
        CREATE INDEX IF NOT EXISTS idx_movements_type ON movements(type);
    `);

    // Only create starter accounts when they do not already exist. Existing
    // password hashes are never replaced during deployment or restart.
    const userExists = db.prepare('SELECT 1 FROM users WHERE username = ?');
    const insertUser = db.prepare(
        'INSERT INTO users (username, password_hash, role) VALUES (?, ?, ?)'
    );

    for (const account of [
        { username: 'admin', env: 'ADMIN_PASSWORD', role: 'admin', devPassword: 'admin1234' },
        { username: 'boss', env: 'BOSS_PASSWORD', role: 'boss', devPassword: 'boss1234' }
    ]) {
        if (userExists.get(account.username)) continue;
        const password = process.env[account.env] || (process.env.NODE_ENV === 'production' ? '' : account.devPassword);
        if (!password) {
            throw new Error(`Missing ${account.env}: required to create the initial ${account.username} account`);
        }
        insertUser.run(account.username, bcrypt.hashSync(password, 12), account.role);
    }

    if (db.prepare('SELECT COUNT(*) AS count FROM tanks').get().count === 0) {
        const insertTank = db.prepare('INSERT INTO tanks (name, capacity) VALUES (?, ?)');
        insertTank.run('مخزن ۱', 5000);
        insertTank.run('مخزن ۲', 5000);
    }

    const integrity = db.pragma('quick_check', { simple: true });
    if (integrity !== 'ok') throw new Error(`SQLite integrity check failed: ${integrity}`);
}

module.exports = initDatabase;
