# Gasoil Fuel Management

Persian-language fuel tank management application built with Node.js, Express, and MySQL. The existing frontend and `/api` routes are retained.

## Local development

1. Use Node.js 22 (the supported deployment target).
2. Create a MySQL database and a dedicated user with permission to create and modify tables in it.
3. Copy `.env.example` to `.env`. Set the MySQL connection values, a private `JWT_SECRET`, `ADMIN_PASSWORD`, and `BOSS_PASSWORD`.
4. Install dependencies: `npm ci`.
5. Start the application: `npm start`.
6. Open `http://localhost:3000` (set `PORT` to override the port).

The application creates its MySQL tables and starter tanks at startup. It creates the initial `admin` and `boss` accounts only if they do not already exist. Existing password hashes are not overwritten on restart.

The previous SQLite file at `database/gasoil.db` is left untouched and is not imported. The app now reads and writes only the configured MySQL database.

## Configuration

Set these variables in `.env` for local development and in the service environment for deployment:

| Variable | Purpose | Default |
| --- | --- | --- |
| `NODE_ENV` | Runtime mode; enables secure cookies and production checks | — |
| `PORT` | HTTP port | `3000` |
| `JWT_SECRET` | Session token signing secret | Development-only fallback outside production |
| `ADMIN_PASSWORD` | Initial admin account password | Development-only fallback outside production |
| `BOSS_PASSWORD` | Initial boss account password | Development-only fallback outside production |
| `DB_HOST` | MySQL server host | `localhost` |
| `DB_PORT` | MySQL server port | `3306` |
| `DB_USER` | MySQL user | Required |
| `DB_PASSWORD` | MySQL password | Required |
| `DB_NAME` | Existing MySQL database name | Required |
| `ENDPOINT` | S3-compatible service endpoint | Optional |
| `BUCKET_NAME` | Bucket for SQL backup uploads | Optional |
| `ACCESS_KEY` | S3 access key | Optional |
| `SECRET_KEY` | S3 secret key | Optional |

Use long, unique secrets and passwords in production. Create the database itself before starting the application; startup creates tables but does not create a MySQL server or database.

Set all four S3 variables together to enable backup uploads. If they are unset, SQL backups are saved locally only. Never commit real access keys or secrets.

## Chabokan Node.js deployment

1. Deploy the project root (the directory containing `package.json`) to a Chabokan Node.js service.
2. Select Node.js 22 (the package supports Node.js 20 through 24).
3. Install from `package-lock.json` with `npm ci`; no custom install command or registry mirror is required.
4. Set the start command to `npm start`. The app has no separate build or Prisma step; it serves its static frontend directly.
5. Create a MySQL database and user in your hosting panel, then set `DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASSWORD`, and `DB_NAME` to the provided values.
6. Set `NODE_ENV=production` and a long random `JWT_SECRET` (at least 32 characters).
7. Set `ADMIN_PASSWORD` and `BOSS_PASSWORD` before first startup if the initial accounts do not yet exist.
8. Chabokan supplies `PORT` (default `3000`); the server reads it and binds to `0.0.0.0`. If you change the port in the dashboard, use the same supplied `PORT`.
9. Verify `/api/health` returns `{"status":"ok","database":"mysql"}`.

## Backups

- Run `npm run db:backup` to write a timestamped SQL dump under `backups/`, or pass an output path as an argument.
- When all S3 variables are configured, the same backup is also uploaded to `s3://<BUCKET_NAME>/backups/<filename>`. The local copy is retained; an upload error is reported without deleting it.
- SQL dumps include user password hashes. Store them securely.
- Restore a dump using a MySQL client into an empty database. The dump uses `CREATE TABLE IF NOT EXISTS` and does not clear existing tables.
- The authenticated admin JSON endpoints remain available at `/api/backup` (GET exports; POST restores tank, movement, vehicle, and driver records). User accounts are not included in this JSON backup.
