const path = require('path');
const fs = require('fs');
const { databasePath, backupDatabase, closeDatabase } = require('../src/config/database');

const destination = process.argv[2]
    ? path.resolve(process.argv[2])
    : path.join(process.cwd(), 'backups', `gasoil-${new Date().toISOString().replace(/[:.]/g, '-')}.db`);

backupDatabase(destination)
    .then(() => {
        console.log(`SQLite backup created: ${destination}`);
        console.log(`Source database: ${databasePath}`);
    })
    .catch(error => {
        console.error('SQLite backup failed:', error.message);
        process.exitCode = 1;
    })
    .finally(() => closeDatabase());
