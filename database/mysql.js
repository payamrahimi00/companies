const fs = require('fs');
const path = require('path');
const mysql = require('mysql');

let pool;

function getPool() {
  if (pool) return pool;

  const requiredConfig = ['DB_USER', 'DB_PASSWORD', 'DB_NAME'];
  const missingConfig = requiredConfig.filter((key) => process.env[key] === undefined);
  if (missingConfig.length > 0) {
    throw new Error(`Missing required MySQL configuration: ${missingConfig.join(', ')}`);
  }

  const port = Number(process.env.DB_PORT || 3306);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('DB_PORT must be an integer between 1 and 65535.');
  }

  pool = mysql.createPool({
    connectionLimit: 10,
    host: process.env.DB_HOST || 'localhost',
    port,
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    database: process.env.DB_NAME,
    charset: 'utf8mb4',
    dateStrings: true,
  });

  return pool;
}

function queryWithConnection(connection, sql, parameters = []) {
  return new Promise((resolve, reject) => {
    connection.query(sql, parameters, (error, results) => {
      if (error) {
        reject(error);
        return;
      }
      resolve(results);
    });
  });
}

function query(sql, parameters = []) {
  return queryWithConnection(getPool(), sql, parameters);
}

function getConnection(databasePool) {
  return new Promise((resolve, reject) => {
    databasePool.getConnection((error, connection) => {
      if (error) {
        reject(error);
        return;
      }
      resolve(connection);
    });
  });
}

function runTransactionCommand(connection, command) {
  return new Promise((resolve, reject) => {
    connection[command]((error) => {
      if (error) {
        reject(error);
        return;
      }
      resolve();
    });
  });
}

async function withTransaction(callback) {
  const connection = await getConnection(getPool());
  try {
    await runTransactionCommand(connection, 'beginTransaction');
    const result = await callback((sql, parameters = []) =>
      queryWithConnection(connection, sql, parameters)
    );
    await runTransactionCommand(connection, 'commit');
    return result;
  } catch (error) {
    try {
      await runTransactionCommand(connection, 'rollback');
    } catch (rollbackError) {
      rollbackError.cause = error;
      throw rollbackError;
    }
    throw error;
  } finally {
    connection.release();
  }
}

async function connectDatabase() {
  await query('SELECT 1');
}

function closeDatabase() {
  if (!pool) return Promise.resolve();
  const activePool = pool;
  pool = undefined;

  return new Promise((resolve, reject) => {
    activePool.end((error) => {
      if (error) {
        reject(error);
        return;
      }
      resolve();
    });
  });
}

async function backupDatabase(destination) {
  const tables = ['users', 'tanks', 'vehicles', 'drivers', 'movements'];
  const dump = await withTransaction(async (runQuery) => {
    const statements = ['SET FOREIGN_KEY_CHECKS = 0;'];

    for (const table of tables) {
      const createResult = await runQuery(`SHOW CREATE TABLE \`${table}\``);
      const createStatement = createResult[0]['Create Table']
        .replace(/^CREATE TABLE /, 'CREATE TABLE IF NOT EXISTS ');
      statements.push(`${createStatement};`);

      const rows = await runQuery(`SELECT * FROM \`${table}\``);
      for (const row of rows) {
        const columns = Object.keys(row);
        const columnList = columns.map((column) => mysql.escapeId(column)).join(', ');
        const values = columns.map((column) => mysql.escape(row[column])).join(', ');
        statements.push(
          `INSERT INTO \`${table}\` (${columnList}) VALUES (${values});`
        );
      }
    }

    statements.push('SET FOREIGN_KEY_CHECKS = 1;');
    return `${statements.join('\n\n')}\n`;
  });

  const target = path.resolve(destination);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, dump, { encoding: 'utf8', flag: 'wx' });
}

module.exports = {
  backupDatabase,
  closeDatabase,
  connectDatabase,
  databaseName: process.env.DB_NAME,
  query,
  withTransaction,
};
