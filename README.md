# Gasoil Fuel Management

Persian-language fuel tank management application built with JavaScript, Node.js, and Express.

## Local development

1. Use Node.js 20 or newer.
2. Copy `.env.example` to `.env` and set a private `JWT_SECRET`, `ADMIN_PASSWORD`, and `BOSS_PASSWORD`.
3. Install dependencies with `npm ci`.
4. Start with `npm start`.
5. Open `http://localhost:3000` (set `PORT` to override the port).

## Storage and data loss

The application has no database. Users, tanks, movements, vehicles, and drivers are held only in server memory. They reset to the initial state whenever the server restarts or redeploys. Multiple server instances do not share data. Export a JSON backup from the admin interface before stopping the server if you need to retain records.

## Configuration and deployment

Set `PORT` and `JWT_SECRET` in the environment. In production, also set `ADMIN_PASSWORD` and `BOSS_PASSWORD`; all three secrets must be configured before startup. Use long, unique values and never commit real secrets.

Deploy the directory containing `package.json`, install with `npm ci`, and use `npm start` as the start command. The service must run one server instance because in-memory data is not shared between instances. `/api/health` reports `{"status":"ok","storage":"memory"}`.

## JSON backups

The admin interface can export and restore tanks, movements, vehicles, and drivers as a JSON file using `/api/backup`. The backup does not include user accounts; configure account passwords with environment variables.
