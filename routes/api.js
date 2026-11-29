const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { query, withTransaction } = require('../src/config/database');

const router = express.Router();
const optionalText = value => typeof value === 'string' && value.trim() ? value.trim() : null;
const asyncRoute = handler => (req, res, next) => {
    Promise.resolve(handler(req, res, next)).catch(next);
};

function authRequired(req, res, next) {
    const token = req.cookies && req.cookies.token;
    if (!token) return res.status(401).json({ error: 'ابتدا وارد شوید' });

    try {
        req.user = jwt.verify(token, process.env.JWT_SECRET);
        next();
    } catch (error) {
        return res.status(401).json({ error: 'نشست منقضی شده' });
    }
}

function adminRequired(req, res, next) {
    if (!req.user || req.user.role !== 'admin') {
        return res.status(403).json({ error: 'فقط مدیر سیستم دسترسی دارد' });
    }
    next();
}

async function getTankBalances(runQuery = query) {
    const rows = await runQuery(`
        SELECT t.*,
            COALESCE(SUM(CASE WHEN m.\`type\` = 'in' THEN m.liters ELSE 0 END), 0) AS inSum,
            COALESCE(SUM(CASE WHEN m.\`type\` = 'out' THEN m.liters ELSE 0 END), 0) AS outSum
        FROM tanks t
        LEFT JOIN movements m ON m.tank_id = t.id
        GROUP BY t.id
        ORDER BY t.id
    `);

    return rows.map(tank => {
        const capacity = Number(tank.capacity);
        const initialLevel = Number(tank.initial_level);
        const inSum = Number(tank.inSum);
        const outSum = Number(tank.outSum);
        const current = initialLevel + inSum - outSum;
        return {
            ...tank,
            capacity,
            initial_level: initialLevel,
            inSum,
            outSum,
            current,
            percent: capacity ? current / capacity * 100 : 0
        };
    });
}

function validId(value) {
    const id = Number(value);
    return Number.isSafeInteger(id) && id > 0 ? id : null;
}

function validText(value, maxLength) {
    return typeof value === 'string' && value.trim().length > 0 && value.trim().length <= maxLength
        ? value.trim()
        : null;
}

function validateTank(input) {
    const name = validText(input && input.name, 100);
    const capacity = Number(input && input.capacity);
    const initialLevel = Number(input && input.initialLevel);
    if (!name || !Number.isFinite(capacity) || capacity <= 0 ||
        !Number.isFinite(initialLevel) || initialLevel < 0 || initialLevel > capacity) {
        return null;
    }
    return { name, capacity, initialLevel };
}

function validateMovement(input) {
    if (!input || !['in', 'out'].includes(input.type)) return null;
    const date = validText(input.date, 32);
    const tankId = validId(input.tankId);
    const liters = Number(input.liters);
    if (!date || !tankId || !Number.isFinite(liters) || liters <= 0) return null;

    return {
        type: input.type,
        date,
        tankId,
        liters,
        plate: optionalText(input.plate),
        driver: optionalText(input.driver),
        source: optionalText(input.source),
        notes: optionalText(input.notes)
    };
}

function isDuplicateEntry(error) {
    return error.code === 'ER_DUP_ENTRY';
}

router.post('/auth/login', asyncRoute(async (req, res) => {
    const body = req.body || {};
    if (typeof body.username !== 'string' || typeof body.password !== 'string') {
        return res.status(400).json({ error: 'نام کاربری و رمز عبور الزامی است' });
    }
    const users = await query('SELECT * FROM users WHERE username = ? LIMIT 1', [body.username.trim()]);
    const user = users[0];
    if (!user || !bcrypt.compareSync(body.password, user.password_hash)) {
        return res.status(401).json({ error: 'اطلاعات اشتباه است' });
    }
    const token = jwt.sign(
        { username: user.username, role: user.role },
        process.env.JWT_SECRET,
        { expiresIn: '7d' }
    );
    res.cookie('token', token, { httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'lax', maxAge: 604800000, path: '/' });
    res.json({ success: true, user: { username: user.username, role: user.role } });
}));

router.get('/auth/me', authRequired, (req, res) => res.json({ user: req.user }));
router.post('/auth/logout', (req, res) => {
    res.clearCookie('token');
    res.json({ success: true });
});

router.get('/tanks', authRequired, asyncRoute(async (req, res) => {
    res.json(await getTankBalances());
}));

router.post('/tanks', authRequired, adminRequired, asyncRoute(async (req, res) => {
    const tank = validateTank(req.body);
    if (!tank) return res.status(400).json({ error: 'مشخصات مخزن نامعتبر است' });
    try {
        const result = await query(
            'INSERT INTO tanks (name, capacity, initial_level) VALUES (?, ?, ?)',
            [tank.name, tank.capacity, tank.initialLevel]
        );
        res.status(201).json({ id: Number(result.insertId) });
    } catch (error) {
        if (isDuplicateEntry(error)) {
            return res.status(409).json({ error: 'نام مخزن تکراری است' });
        }
        throw error;
    }
}));

router.put('/tanks/:id', authRequired, adminRequired, asyncRoute(async (req, res) => {
    const id = validId(req.params.id);
    const tank = validateTank(req.body);
    if (!id || !tank) return res.status(400).json({ error: 'مشخصات مخزن نامعتبر است' });

    try {
        const outcome = await withTransaction(async runQuery => {
            const tanks = await runQuery('SELECT id FROM tanks WHERE id = ? FOR UPDATE', [id]);
            if (tanks.length === 0) return 'not_found';

            const currentTank = (await getTankBalances(runQuery)).find(item => item.id === id);
            const currentWithNewInitial = tank.initialLevel + currentTank.inSum - currentTank.outSum;
            if (currentWithNewInitial < 0 || currentWithNewInitial > tank.capacity) {
                return 'invalid_stock';
            }

            await runQuery(
                'UPDATE tanks SET name = ?, capacity = ?, initial_level = ? WHERE id = ?',
                [tank.name, tank.capacity, tank.initialLevel, id]
            );
            return 'ok';
        });
        if (outcome === 'not_found') return res.status(404).json({ error: 'مخزن پیدا نشد' });
        if (outcome === 'invalid_stock') {
            return res.status(400).json({ error: 'ظرفیت یا موجودی اولیه با تراکنش‌های ثبت‌شده سازگار نیست' });
        }
        res.json({ success: true });
    } catch (error) {
        if (isDuplicateEntry(error)) {
            return res.status(409).json({ error: 'نام مخزن تکراری است' });
        }
        throw error;
    }
}));

router.delete('/tanks/:id', authRequired, adminRequired, asyncRoute(async (req, res) => {
    const id = validId(req.params.id);
    if (!id) return res.status(400).json({ error: 'شناسه مخزن نامعتبر است' });
    const outcome = await withTransaction(async runQuery => {
        const tanks = await runQuery('SELECT id FROM tanks WHERE id = ? FOR UPDATE', [id]);
        if (tanks.length === 0) return 'not_found';
        const movements = await runQuery(
            'SELECT id FROM movements WHERE tank_id = ? LIMIT 1',
            [id]
        );
        if (movements.length > 0) return 'has_movements';
        await runQuery('DELETE FROM tanks WHERE id = ?', [id]);
        return 'ok';
    });
    if (outcome === 'not_found') return res.status(404).json({ error: 'مخزن پیدا نشد' });
    if (outcome === 'has_movements') {
        return res.status(409).json({ error: 'مخزن دارای تراکنش است و قابل حذف نیست' });
    }
    res.json({ success: true });
}));

router.get('/movements', authRequired, asyncRoute(async (req, res) => {
    const movements = await query(`
        SELECT m.*, t.name AS tank_name
        FROM movements m JOIN tanks t ON t.id = m.tank_id
        ORDER BY m.id DESC
    `);
    res.json(movements);
}));

router.post('/movements', authRequired, adminRequired, asyncRoute(async (req, res) => {
    const movement = validateMovement(req.body);
    if (!movement) return res.status(400).json({ error: 'اطلاعات تراکنش نامعتبر است' });

    const result = await withTransaction(async runQuery => {
        const lockedTank = await runQuery(
            'SELECT id FROM tanks WHERE id = ? FOR UPDATE',
            [movement.tankId]
        );
        if (lockedTank.length === 0) return { error: 'not_found' };

        const tank = (await getTankBalances(runQuery)).find(item => item.id === movement.tankId);
        if (!tank) return { error: 'not_found' };
        if (movement.type === 'out' && movement.liters > tank.current) return { error: 'insufficient' };
        if (movement.type === 'in' && movement.liters + tank.current > tank.capacity) return { error: 'capacity' };

        const insert = await runQuery(`
            INSERT INTO movements (\`type\`, \`date\`, tank_id, liters, plate, driver, source, notes, created_by)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        `, [
            movement.type, movement.date, movement.tankId, movement.liters,
            movement.plate, movement.driver, movement.source, movement.notes, req.user.username
        ]);
        return { id: Number(insert.insertId) };
    });

    if (result.error === 'not_found') return res.status(404).json({ error: 'مخزن پیدا نشد' });
    if (result.error === 'insufficient') return res.status(400).json({ error: 'موجودی مخزن کافی نیست' });
    if (result.error === 'capacity') return res.status(400).json({ error: 'مقدار ورودی از ظرفیت مخزن بیشتر است' });
    res.status(201).json(result);
}));

router.delete('/movements/:id', authRequired, adminRequired, asyncRoute(async (req, res) => {
    const id = validId(req.params.id);
    if (!id) return res.status(400).json({ error: 'شناسه تراکنش نامعتبر است' });

    const outcome = await withTransaction(async runQuery => {
        const movements = await runQuery(
            'SELECT * FROM movements WHERE id = ? FOR UPDATE',
            [id]
        );
        const movement = movements[0];
        if (!movement) return 'not_found';

        await runQuery('SELECT id FROM tanks WHERE id = ? FOR UPDATE', [movement.tank_id]);
        const tank = (await getTankBalances(runQuery)).find(item => item.id === movement.tank_id);
        const nextCurrent = tank.current +
            (movement.type === 'in' ? -Number(movement.liters) : Number(movement.liters));
        if (nextCurrent < 0 || nextCurrent > tank.capacity) return 'invalid_stock';

        await runQuery('DELETE FROM movements WHERE id = ?', [id]);
        return 'ok';
    });

    if (outcome === 'not_found') return res.status(404).json({ error: 'تراکنش پیدا نشد' });
    if (outcome === 'invalid_stock') {
        return res.status(400).json({ error: 'حذف این تراکنش موجودی مخزن را نامعتبر می‌کند' });
    }
    res.json({ success: true });
}));

router.get('/vehicles', authRequired, asyncRoute(async (req, res) => {
    res.json(await query('SELECT * FROM vehicles ORDER BY plate'));
}));

router.post('/vehicles', authRequired, adminRequired, asyncRoute(async (req, res) => {
    const plate = validText(req.body && req.body.plate, 40);
    if (!plate) return res.status(400).json({ error: 'پلاک نامعتبر است' });
    try {
        const result = await query('INSERT INTO vehicles (plate) VALUES (?)', [plate]);
        res.status(201).json({ id: Number(result.insertId), plate });
    } catch (error) {
        if (isDuplicateEntry(error)) {
            return res.status(409).json({ error: 'این پلاک قبلاً ثبت شده است' });
        }
        throw error;
    }
}));

router.delete('/vehicles/:id', authRequired, adminRequired, asyncRoute(async (req, res) => {
    const id = validId(req.params.id);
    if (!id) return res.status(400).json({ error: 'شناسه خودرو نامعتبر است' });
    const result = await query('DELETE FROM vehicles WHERE id = ?', [id]);
    if (!result.affectedRows) return res.status(404).json({ error: 'خودرو پیدا نشد' });
    res.json({ success: true });
}));

router.get('/drivers', authRequired, asyncRoute(async (req, res) => {
    res.json(await query('SELECT * FROM drivers ORDER BY name'));
}));

router.post('/drivers', authRequired, adminRequired, asyncRoute(async (req, res) => {
    const name = validText(req.body && req.body.name, 100);
    if (!name) return res.status(400).json({ error: 'نام راننده نامعتبر است' });
    try {
        const result = await query('INSERT INTO drivers (name) VALUES (?)', [name]);
        res.status(201).json({ id: Number(result.insertId), name });
    } catch (error) {
        if (isDuplicateEntry(error)) {
            return res.status(409).json({ error: 'این راننده قبلاً ثبت شده است' });
        }
        throw error;
    }
}));

router.delete('/drivers/:id', authRequired, adminRequired, asyncRoute(async (req, res) => {
    const id = validId(req.params.id);
    if (!id) return res.status(400).json({ error: 'شناسه راننده نامعتبر است' });
    const result = await query('DELETE FROM drivers WHERE id = ?', [id]);
    if (!result.affectedRows) return res.status(404).json({ error: 'راننده پیدا نشد' });
    res.json({ success: true });
}));

router.get('/backup', authRequired, adminRequired, asyncRoute(async (req, res) => {
    const [tanks, movements, vehicles, drivers] = await Promise.all([
        query('SELECT * FROM tanks ORDER BY id'),
        query('SELECT * FROM movements ORDER BY id'),
        query('SELECT * FROM vehicles ORDER BY id'),
        query('SELECT * FROM drivers ORDER BY id')
    ]);
    res.json({ version: 1, tanks, movements, vehicles, drivers });
}));

router.post('/backup', authRequired, adminRequired, asyncRoute(async (req, res) => {
    const backup = req.body;
    if (!backup || backup.version !== 1 ||
        !Array.isArray(backup.tanks) || !Array.isArray(backup.movements) ||
        !Array.isArray(backup.vehicles) || !Array.isArray(backup.drivers)) {
        return res.status(400).json({ error: 'ساختار فایل پشتیبان معتبر نیست' });
    }

    const tanks = backup.tanks.map(item => {
        const tank = validateTank({
            name: item.name,
            capacity: item.capacity,
            initialLevel: item.initial_level
        });
        const id = validId(item.id);
        return tank && id ? { ...tank, id } : null;
    });
    const movements = backup.movements.map(item => {
        const movement = validateMovement({
            type: item.type,
            date: item.date,
            tankId: item.tank_id,
            liters: item.liters,
            plate: item.plate,
            driver: item.driver,
            source: item.source,
            notes: item.notes
        });
        const id = validId(item.id);
        return movement && id ? { ...movement, id, createdBy: optionalText(item.created_by) } : null;
    });
    const vehicles = backup.vehicles.map(item => {
        const plate = validText(item.plate, 40);
        const id = validId(item.id);
        return plate && id ? { id, plate } : null;
    });
    const drivers = backup.drivers.map(item => {
        const name = validText(item.name, 100);
        const id = validId(item.id);
        return name && id ? { id, name } : null;
    });
    if ([...tanks, ...movements, ...vehicles, ...drivers].some(item => !item)) {
        return res.status(400).json({ error: 'داده‌های فایل پشتیبان نامعتبر است' });
    }

    try {
        await withTransaction(async runQuery => {
            await runQuery('DELETE FROM movements');
            await runQuery('DELETE FROM tanks');
            await runQuery('DELETE FROM vehicles');
            await runQuery('DELETE FROM drivers');

            for (const tank of tanks) {
                await runQuery(
                    'INSERT INTO tanks (id, name, capacity, initial_level) VALUES (?, ?, ?, ?)',
                    [tank.id, tank.name, tank.capacity, tank.initialLevel]
                );
            }
            for (const item of movements) {
                await runQuery(`
                    INSERT INTO movements
                        (id, \`type\`, \`date\`, tank_id, liters, plate, driver, source, notes, created_by)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                `, [
                    item.id, item.type, item.date, item.tankId, item.liters,
                    item.plate, item.driver, item.source, item.notes, item.createdBy
                ]);
            }
            for (const item of vehicles) {
                await runQuery('INSERT INTO vehicles (id, plate) VALUES (?, ?)', [item.id, item.plate]);
            }
            for (const item of drivers) {
                await runQuery('INSERT INTO drivers (id, name) VALUES (?, ?)', [item.id, item.name]);
            }

            const balances = await getTankBalances(runQuery);
            if (balances.some(tank => tank.current < 0 || tank.current > tank.capacity)) {
                throw new Error('موجودی فایل پشتیبان با ظرفیت مخزن سازگار نیست');
            }
        });
        res.json({ success: true });
    } catch (error) {
        if (error.message === 'موجودی فایل پشتیبان با ظرفیت مخزن سازگار نیست' ||
            error.code === 'ER_DUP_ENTRY' ||
            error.code === 'ER_NO_REFERENCED_ROW_2') {
            return res.status(400).json({ error: error.message || 'داده‌های پشتیبان تکراری یا ناسازگار است' });
        }
        throw error;
    }
}));

module.exports = router;
