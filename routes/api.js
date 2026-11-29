const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { db } = require('../src/config/database');

const router = express.Router();
const optionalText = value => typeof value === 'string' && value.trim() ? value.trim() : null;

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

function getTankBalances() {
    return db.prepare(`
        SELECT t.*,
            COALESCE(SUM(CASE WHEN m.type = 'in' THEN m.liters ELSE 0 END), 0) AS inSum,
            COALESCE(SUM(CASE WHEN m.type = 'out' THEN m.liters ELSE 0 END), 0) AS outSum
        FROM tanks t
        LEFT JOIN movements m ON m.tank_id = t.id
        GROUP BY t.id
        ORDER BY t.id
    `).all().map(tank => {
        const current = tank.initial_level + tank.inSum - tank.outSum;
        return { ...tank, current, percent: tank.capacity ? current / tank.capacity * 100 : 0 };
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

router.post('/auth/login', (req, res) => {
    const body = req.body || {};
    if (typeof body.username !== 'string' || typeof body.password !== 'string') {
        return res.status(400).json({ error: 'نام کاربری و رمز عبور الزامی است' });
    }
    const user = db.prepare('SELECT * FROM users WHERE username = ?').get(body.username.trim());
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
});

router.get('/auth/me', authRequired, (req, res) => res.json({ user: req.user }));
router.post('/auth/logout', (req, res) => {
    res.clearCookie('token');
    res.json({ success: true });
});

router.get('/tanks', authRequired, (req, res) => res.json(getTankBalances()));

router.post('/tanks', authRequired, adminRequired, (req, res) => {
    const tank = validateTank(req.body);
    if (!tank) return res.status(400).json({ error: 'مشخصات مخزن نامعتبر است' });
    try {
        const result = db.prepare('INSERT INTO tanks (name, capacity, initial_level) VALUES (?, ?, ?)')
            .run(tank.name, tank.capacity, tank.initialLevel);
        res.status(201).json({ id: Number(result.lastInsertRowid) });
    } catch (error) {
        if (error.code === 'SQLITE_CONSTRAINT_UNIQUE') {
            return res.status(409).json({ error: 'نام مخزن تکراری است' });
        }
        throw error;
    }
});

router.put('/tanks/:id', authRequired, adminRequired, (req, res) => {
    const id = validId(req.params.id);
    const tank = validateTank(req.body);
    if (!id || !tank) return res.status(400).json({ error: 'مشخصات مخزن نامعتبر است' });
    const currentTank = getTankBalances().find(item => item.id === id);
    if (!currentTank) return res.status(404).json({ error: 'مخزن پیدا نشد' });
    const currentWithNewInitial = tank.initialLevel + currentTank.inSum - currentTank.outSum;
    if (currentWithNewInitial < 0 || currentWithNewInitial > tank.capacity) {
        return res.status(400).json({ error: 'ظرفیت یا موجودی اولیه با تراکنش‌های ثبت‌شده سازگار نیست' });
    }
    try {
        db.prepare('UPDATE tanks SET name = ?, capacity = ?, initial_level = ? WHERE id = ?')
            .run(tank.name, tank.capacity, tank.initialLevel, id);
        res.json({ success: true });
    } catch (error) {
        if (error.code === 'SQLITE_CONSTRAINT_UNIQUE') {
            return res.status(409).json({ error: 'نام مخزن تکراری است' });
        }
        throw error;
    }
});

router.delete('/tanks/:id', authRequired, adminRequired, (req, res) => {
    const id = validId(req.params.id);
    if (!id) return res.status(400).json({ error: 'شناسه مخزن نامعتبر است' });
    if (!db.prepare('SELECT id FROM tanks WHERE id = ?').get(id)) {
        return res.status(404).json({ error: 'مخزن پیدا نشد' });
    }
    if (db.prepare('SELECT id FROM movements WHERE tank_id = ? LIMIT 1').get(id)) {
        return res.status(409).json({ error: 'مخزن دارای تراکنش است و قابل حذف نیست' });
    }
    db.prepare('DELETE FROM tanks WHERE id = ?').run(id);
    res.json({ success: true });
});

router.get('/movements', authRequired, (req, res) => {
    const movements = db.prepare(`
        SELECT m.*, t.name AS tank_name
        FROM movements m JOIN tanks t ON t.id = m.tank_id
        ORDER BY m.id DESC
    `).all();
    res.json(movements);
});

router.post('/movements', authRequired, adminRequired, (req, res) => {
    const movement = validateMovement(req.body);
    if (!movement) return res.status(400).json({ error: 'اطلاعات تراکنش نامعتبر است' });
    try {
        const createMovement = db.transaction(() => {
            const tank = getTankBalances().find(item => item.id === movement.tankId);
            if (!tank) return { error: 'not_found' };
            if (movement.type === 'out' && movement.liters > tank.current) return { error: 'insufficient' };
            if (movement.type === 'in' && movement.liters + tank.current > tank.capacity) return { error: 'capacity' };
            const result = db.prepare(`
                INSERT INTO movements (type, date, tank_id, liters, plate, driver, source, notes, created_by)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
            `).run(
                movement.type, movement.date, movement.tankId, movement.liters,
                movement.plate, movement.driver, movement.source, movement.notes, req.user.username
            );
            return { id: Number(result.lastInsertRowid) };
        });
        const result = createMovement();
        if (result.error === 'not_found') return res.status(404).json({ error: 'مخزن پیدا نشد' });
        if (result.error === 'insufficient') return res.status(400).json({ error: 'موجودی مخزن کافی نیست' });
        if (result.error === 'capacity') return res.status(400).json({ error: 'مقدار ورودی از ظرفیت مخزن بیشتر است' });
        res.status(201).json(result);
    } catch (error) {
        throw error;
    }
});

router.delete('/movements/:id', authRequired, adminRequired, (req, res) => {
    const id = validId(req.params.id);
    if (!id) return res.status(400).json({ error: 'شناسه تراکنش نامعتبر است' });
    const removeMovement = db.transaction(() => {
        const movement = db.prepare('SELECT * FROM movements WHERE id = ?').get(id);
        if (!movement) return 'not_found';
        const tank = getTankBalances().find(item => item.id === movement.tank_id);
        const nextCurrent = tank.current + (movement.type === 'in' ? -movement.liters : movement.liters);
        if (nextCurrent < 0 || nextCurrent > tank.capacity) return 'invalid_stock';
        db.prepare('DELETE FROM movements WHERE id = ?').run(id);
        return 'ok';
    });
    const outcome = removeMovement();
    if (outcome === 'not_found') return res.status(404).json({ error: 'تراکنش پیدا نشد' });
    if (outcome === 'invalid_stock') return res.status(400).json({ error: 'حذف این تراکنش موجودی مخزن را نامعتبر می‌کند' });
    res.json({ success: true });
});

router.get('/vehicles', authRequired, (req, res) => {
    res.json(db.prepare('SELECT * FROM vehicles ORDER BY plate').all());
});

router.post('/vehicles', authRequired, adminRequired, (req, res) => {
    const plate = validText(req.body && req.body.plate, 40);
    if (!plate) return res.status(400).json({ error: 'پلاک نامعتبر است' });
    try {
        const result = db.prepare('INSERT INTO vehicles (plate) VALUES (?)').run(plate);
        res.status(201).json({ id: Number(result.lastInsertRowid), plate });
    } catch (error) {
        if (error.code === 'SQLITE_CONSTRAINT_UNIQUE') {
            return res.status(409).json({ error: 'این پلاک قبلاً ثبت شده است' });
        }
        throw error;
    }
});

router.delete('/vehicles/:id', authRequired, adminRequired, (req, res) => {
    const id = validId(req.params.id);
    if (!id) return res.status(400).json({ error: 'شناسه خودرو نامعتبر است' });
    const result = db.prepare('DELETE FROM vehicles WHERE id = ?').run(id);
    if (!result.changes) return res.status(404).json({ error: 'خودرو پیدا نشد' });
    res.json({ success: true });
});

router.get('/drivers', authRequired, (req, res) => {
    res.json(db.prepare('SELECT * FROM drivers ORDER BY name').all());
});

router.post('/drivers', authRequired, adminRequired, (req, res) => {
    const name = validText(req.body && req.body.name, 100);
    if (!name) return res.status(400).json({ error: 'نام راننده نامعتبر است' });
    try {
        const result = db.prepare('INSERT INTO drivers (name) VALUES (?)').run(name);
        res.status(201).json({ id: Number(result.lastInsertRowid), name });
    } catch (error) {
        if (error.code === 'SQLITE_CONSTRAINT_UNIQUE') {
            return res.status(409).json({ error: 'این راننده قبلاً ثبت شده است' });
        }
        throw error;
    }
});

router.delete('/drivers/:id', authRequired, adminRequired, (req, res) => {
    const id = validId(req.params.id);
    if (!id) return res.status(400).json({ error: 'شناسه راننده نامعتبر است' });
    const result = db.prepare('DELETE FROM drivers WHERE id = ?').run(id);
    if (!result.changes) return res.status(404).json({ error: 'راننده پیدا نشد' });
    res.json({ success: true });
});

router.get('/backup', authRequired, adminRequired, (req, res) => {
    res.json({
        version: 1,
        tanks: db.prepare('SELECT * FROM tanks ORDER BY id').all(),
        movements: db.prepare('SELECT * FROM movements ORDER BY id').all(),
        vehicles: db.prepare('SELECT * FROM vehicles ORDER BY id').all(),
        drivers: db.prepare('SELECT * FROM drivers ORDER BY id').all()
    });
});

router.post('/backup', authRequired, adminRequired, (req, res) => {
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
        const restore = db.transaction(() => {
            db.prepare('DELETE FROM movements').run();
            db.prepare('DELETE FROM tanks').run();
            db.prepare('DELETE FROM vehicles').run();
            db.prepare('DELETE FROM drivers').run();
            const insertTank = db.prepare('INSERT INTO tanks (id, name, capacity, initial_level) VALUES (?, ?, ?, ?)');
            tanks.forEach(tank => insertTank.run(tank.id, tank.name, tank.capacity, tank.initialLevel));
            const insertMovement = db.prepare(`
                INSERT INTO movements (id, type, date, tank_id, liters, plate, driver, source, notes, created_by)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            `);
            movements.forEach(item => insertMovement.run(
                item.id, item.type, item.date, item.tankId, item.liters,
                item.plate, item.driver, item.source, item.notes, item.createdBy
            ));
            const insertVehicle = db.prepare('INSERT INTO vehicles (id, plate) VALUES (?, ?)');
            vehicles.forEach(item => insertVehicle.run(item.id, item.plate));
            const insertDriver = db.prepare('INSERT INTO drivers (id, name) VALUES (?, ?)');
            drivers.forEach(item => insertDriver.run(item.id, item.name));
            const invalidStock = getTankBalances().some(tank => tank.current < 0 || tank.current > tank.capacity);
            if (invalidStock) throw new Error('موجودی فایل پشتیبان با ظرفیت مخزن سازگار نیست');
        });
        restore();
        res.json({ success: true });
    } catch (error) {
        if (error.message === 'موجودی فایل پشتیبان با ظرفیت مخزن سازگار نیست' ||
            error.code === 'SQLITE_CONSTRAINT_UNIQUE' ||
            error.code === 'SQLITE_CONSTRAINT_FOREIGNKEY') {
            return res.status(400).json({ error: error.message || 'داده‌های پشتیبان تکراری یا ناسازگار است' });
        }
        throw error;
    }
});

module.exports = router;
