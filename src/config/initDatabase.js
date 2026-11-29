const bcrypt = require('bcryptjs');
const { query } = require('./database');

async function initDatabase() {
    await query(`
        CREATE TABLE IF NOT EXISTS users (
            id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
            username VARCHAR(191) NOT NULL UNIQUE,
            password_hash VARCHAR(255) NOT NULL,
            role VARCHAR(32) NOT NULL
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
    `);
    await query(`
        CREATE TABLE IF NOT EXISTS tanks (
            id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
            name VARCHAR(100) NOT NULL UNIQUE,
            capacity DOUBLE NOT NULL,
            initial_level DOUBLE NOT NULL DEFAULT 0
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
    `);
    await query(`
        CREATE TABLE IF NOT EXISTS vehicles (
            id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
            plate VARCHAR(40) NOT NULL UNIQUE
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
    `);
    await query(`
        CREATE TABLE IF NOT EXISTS drivers (
            id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
            name VARCHAR(100) NOT NULL UNIQUE
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
    `);
    await query(`
        CREATE TABLE IF NOT EXISTS movements (
            id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
            \`type\` VARCHAR(8) NOT NULL,
            \`date\` VARCHAR(32) NOT NULL,
            tank_id INT UNSIGNED NOT NULL,
            liters DOUBLE NOT NULL,
            plate VARCHAR(40),
            driver VARCHAR(100),
            source TEXT,
            notes TEXT,
            created_by VARCHAR(191),
            created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
            INDEX idx_movements_tank_id (tank_id),
            INDEX idx_movements_date (\`date\`),
            INDEX idx_movements_type (\`type\`),
            CONSTRAINT fk_movements_tank
                FOREIGN KEY (tank_id) REFERENCES tanks(id)
                ON UPDATE CASCADE ON DELETE RESTRICT
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
    `);

    const accounts = [
        { username: 'admin', env: 'ADMIN_PASSWORD', role: 'admin', devPassword: 'admin1234' },
        { username: 'boss', env: 'BOSS_PASSWORD', role: 'boss', devPassword: 'boss1234' }
    ];

    for (const account of accounts) {
        const existing = await query(
            'SELECT 1 FROM users WHERE username = ? LIMIT 1',
            [account.username]
        );
        if (existing.length > 0) continue;

        const password = process.env[account.env] ||
            (process.env.NODE_ENV === 'production' ? '' : account.devPassword);
        if (!password) {
            throw new Error(`Missing ${account.env}: required to create the initial ${account.username} account`);
        }

        await query(
            'INSERT INTO users (username, password_hash, role) VALUES (?, ?, ?)',
            [account.username, bcrypt.hashSync(password, 12), account.role]
        );
    }

    const tankCount = await query('SELECT COUNT(*) AS count FROM tanks');
    if (Number(tankCount[0].count) === 0) {
        await query('INSERT INTO tanks (name, capacity) VALUES (?, ?)', ['مخزن ۱', 5000]);
        await query('INSERT INTO tanks (name, capacity) VALUES (?, ?)', ['مخزن ۲', 5000]);
    }

    await query('SELECT 1');
}

module.exports = initDatabase;
