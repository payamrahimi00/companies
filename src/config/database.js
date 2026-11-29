const Database = require('better-sqlite3');
const fs = require('fs');
const path = require('path');

// Relative DATABASE_PATH values are resolved from the project root (cwd).
const projectRoot = path.resolve(__dirname, '..', '..');
const configuredPath = process.env.DATABASE_PATH && process.env.DATABASE_PATH.trim();
const databasePath = configuredPath
    ? (path.isAbsolute(configuredPath) ? configuredPath : path.resolve(projectRoot, configuredPath))
    : path.join(projectRoot, 'database', 'gasoil.db');

fs.mkdirSync(path.dirname(databasePath), { recursive: true });

// Fail early with a clear message if the persistent directory is not writable.
try {
    fs.accessSync(path.dirname(databasePath), fs.constants.R_OK | fs.constants.W_OK);
} catch (error) {
    throw new Error(`SQLite database directory is not readable/writable: ${path.dirname(databasePath)} (${error.message})`);
}

const busyTimeout = Math.max(0, Number(process.env.SQLITE_BUSY_TIMEOUT || 5000));
const db = new Database(databasePath, { timeout: busyTimeout });

db.pragma('foreign_keys = ON');
db.pragma(`busy_timeout = ${busyTimeout}`);
db.pragma('journal_mode = WAL');
db.pragma('synchronous = NORMAL');

function backupDatabase(destination) {
    const target = path.resolve(destination);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    return db.backup(target);
}

module.exports = {
    db,
    databasePath,
    backupDatabase,
    closeDatabase: () => {
        if (db.open) db.close();
    }
};
