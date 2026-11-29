require('dotenv').config();
const express = require('express');
const cookieParser = require('cookie-parser');
const path = require('path');
const { closeDatabase, connectDatabase, databaseName } = require('./database/mysql');
const initDatabase = require('./src/config/initDatabase');

if (process.env.NODE_ENV === 'production' && !process.env.JWT_SECRET) {
    throw new Error('JWT_SECRET must be configured in production.');
}
if (!process.env.JWT_SECRET) {
    console.warn('WARNING: Using a development-only JWT secret. Configure JWT_SECRET before deployment.');
    process.env.JWT_SECRET = 'development-only-secret-change-me';
}

const app = express();
const PORT = Number(process.env.PORT) || 3000;
app.disable('x-powered-by');
if (process.env.NODE_ENV === 'production') app.set('trust proxy', 1);

app.use(express.json({ limit: '10mb' }));
app.use(cookieParser());
app.use(express.static(path.join(__dirname, 'public')));

app.get('/api/health', (req, res) => {
    res.json({ status: 'ok', database: 'mysql' });
});

app.use('/api', require('./routes/api'));
app.use('/api', (req, res) => res.status(404).json({ error: 'مسیر API پیدا نشد' }));

app.get('/login', (req, res) => res.sendFile(path.join(__dirname, 'public', 'login.html')));
app.get('*', (req, res) => res.sendFile(path.join(__dirname, 'public', 'index.html')));

app.use((error, req, res, next) => {
    console.error('Request failed:', error.message);
    if (res.headersSent) return next(error);
    res.status(500).json({ error: 'خطای داخلی سرور' });
});

async function startServer() {
    await connectDatabase();
    await initDatabase();

    const server = app.listen(PORT, '0.0.0.0', () => {
        console.log(`Gasoil server listening on ${PORT}`);
        console.log(`MySQL database initialized: ${databaseName}`);
    });

    let shuttingDown = false;
    function shutdown(signal) {
        if (shuttingDown) return;
        shuttingDown = true;
        console.log(`${signal} received; shutting down gracefully.`);
        server.close(async () => {
            try {
                await closeDatabase();
                process.exit(0);
            } catch (error) {
                console.error('Error closing MySQL:', error.message);
                process.exit(1);
            }
        });
        setTimeout(() => process.exit(1), 10000).unref();
    }

    process.on('SIGTERM', () => shutdown('SIGTERM'));
    process.on('SIGINT', () => shutdown('SIGINT'));
}

startServer().catch(async error => {
    console.error('Failed to start server:', error.message);
    try {
        await closeDatabase();
    } catch (closeError) {
        console.error('Error closing MySQL after startup failure:', closeError.message);
    }
    process.exitCode = 1;
});
