const bcrypt = require('bcryptjs');

const accounts = [
    { username: 'admin', env: 'ADMIN_PASSWORD', role: 'admin', devPassword: 'admin1234' },
    { username: 'boss', env: 'BOSS_PASSWORD', role: 'boss', devPassword: 'boss1234' }
];

const users = accounts.map(account => {
    const password = process.env[account.env] ||
        (process.env.NODE_ENV === 'production' ? '' : account.devPassword);
    if (!password) {
        throw new Error(`Missing ${account.env}: required to create the ${account.username} account`);
    }

    return {
        username: account.username,
        role: account.role,
        password_hash: bcrypt.hashSync(password, 12)
    };
});

const state = {
    users,
    tanks: [
        { id: 1, name: 'مخزن ۱', capacity: 5000, initial_level: 0 },
        { id: 2, name: 'مخزن ۲', capacity: 5000, initial_level: 0 }
    ],
    movements: [],
    vehicles: [],
    drivers: [],
    nextIds: { tanks: 3, movements: 1, vehicles: 1, drivers: 1 }
};

module.exports = state;
