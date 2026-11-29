# Gasoil Fuel Management

Persian-language fuel tank management application built with Node.js, Express, and SQLite (`better-sqlite3`). The existing frontend and `/api` routes are retained.

## Local development

1. Use a supported Node.js LTS version (Node.js 22 is the recommended deployment target).
2. Copy `.env.example` to `.env` and set a private `JWT_SECRET`, `ADMIN_PASSWORD`, and `BOSS_PASSWORD`.
3. Install dependencies: `npm ci`.
4. Start the application: `npm start`.
5. Open `http://localhost` (the default port is 80; set `PORT` to override it).

The database is created automatically at `database/gasoil.db` unless `DATABASE_PATH` is set. Relative `DATABASE_PATH` values are resolved from the project root. Existing database files are not reset during startup.

## Chabokan Node.js deployment

1. Create a Chabokan Node.js service and deploy the project root (the directory containing `package.json`).
2. Use Node.js 22 where available. Let Chabokan install dependencies from `package-lock.json`; do not upload Windows `node_modules` to the Linux host.
3. The start command is `npm start` (package script: `node index.js`). Do not start a second copy with PM2 unless Chabokan explicitly requires it.
4. Create/configure a permanent storage path in Chabokan using its permanent-path instructions. Mount it at a path available to the service, for example `/app-data` (use the actual mount path shown by Chabokan).
5. Set `DATABASE_PATH` to an absolute file path inside that permanent mount, for example `/app-data/gasoil.db`. Do not assume `/app-data` exists; use the actual configured mount path.
6. Configure these service environment variables:
   - `NODE_ENV=production`
   - `DATABASE_PATH=<absolute path inside Chabokan permanent storage>`
   - `JWT_SECRET=<long random secret, at least 32 characters>`
   - `ADMIN_PASSWORD=<strong initial admin password>` (only needed if the admin account does not already exist in the database)
   - `BOSS_PASSWORD=<strong initial boss password>` (only needed if the boss account does not already exist in the database)
7. Chabokan supplies `PORT`; the server reads it and binds to `0.0.0.0`.
8. Verify `https://your-domain/api/health` returns `{"status":"ok","database":"sqlite"}`.

SQLite does not require MySQL connection variables (`DB_HOST`, `DB_PORT`, `DB_USERNAME`, or `DB_PASSWORD`). Do not add MySQL packages or `NODE_OPTIONS=--openssl-legacy-provider` unless a specific, observed error requires investigation.

## Data durability and backups

- The SQLite database must live on Chabokan permanent storage. Deploying to ephemeral application storage can lose data when the service is rebuilt.
- The application uses SQLite WAL mode. Do not manually copy only `gasoil.db` while the database is running; use SQLite's online backup API or stop the service cleanly before copying the database and its WAL sidecars together.
- The authenticated admin JSON backup endpoints remain available at `/api/backup` (GET exports; POST restores). Store exported backups securely. Restore replaces tank, movement, vehicle, and driver records.
- For a consistent native SQLite snapshot, run `npm run db:backup` (or `npm run db:backup -- /secure/path/gasoil-backup.db`).
- Existing users/password hashes are not included in JSON backups. Configure initial account passwords before first database creation. Existing account hashes are not overwritten on restart.

## Deployment notes

- `better-sqlite3` is a native module. Install dependencies on the target Linux runtime rather than transferring a local Windows `node_modules` directory.
- The frontend is served by Express from `public`, so same-origin API requests do not need CORS configuration.
- `ERR_OSSL_EVP` and 502 errors must be diagnosed from actual service logs. Do not enable the OpenSSL legacy provider as a default workaround.
# companies
