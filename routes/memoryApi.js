const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const state = require('../src/config/memoryStore');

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

function tankBalances() {
    return state.tanks.map(tank => {
        const tankMovements = state.movements.filter(movement => movement.tank_id === tank.id);
        const inSum = tankMovements
            .filter(movement => movement.type === 'in')
            .reduce((sum, movement) => sum + Number(movement.liters), 0);
        const outSum = tankMovements
            .filter(movement => movement.type === 'out')
            .reduce((sum, movement) => sum + Number(movement.liters), 0);
        const capacity = Number(tank.capacity);
        const initialLevel = Number(tank.initial_level);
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
    }).sort((a, b) => a.id - b.id);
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

function hasDuplicate(items, field) {
    const values = items.map(item => String(item[field]).toLocaleLowerCase());
    return new Set(values).size !== values.length;
}

function hasDuplicateIds(items) {
    const ids = items.map(item => item.id);
    return new Set(ids).size !== ids.length;
}

function nextId(collection) {
    const id = state.nextIds[collection];
    state.nextIds[collection] += 1;
    return id;
}

router.post('/auth/login', asyncRoute(async (req, res) => {
    const body = req.body || {};
    if (typeof body.username !== 'string' || typeof body.password !== 'string') {
        return res.status(400).json({ error: 'نام کاربری و رمز عبور الزامی است' });
    }
    const user = state.users.find(account => account.username === body.username.trim());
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

router.get('/tanks', authRequired, (req, res) => res.json(tankBalances()));

router.post('/tanks', authRequired, adminRequired, (req, res) => {
    const tank = validateTank(req.body);
    if (!tank) return res.status(400).json({ error: 'مشخصات مخزن نامعتبر است' });
    if (state.tanks.some(item => item.name.toLocaleLowerCase() === tank.name.toLocaleLowerCase())) {
        return res.status(409).json({ error: 'نام مخزن تکراری است' });
    }
    const id = nextId('tanks');
    state.tanks.push({
        id,
        name: tank.name,
        capacity: tank.capacity,
        initial_level: tank.initialLevel
    });
    res.status(201).json({ id });
});

router.put('/tanks/:id', authRequired, adminRequired, (req, res) => {
    const id = validId(req.params.id);
    const tank = validateTank(req.body);
    if (!id || !tank) return res.status(400).json({ error: 'مشخصات مخزن نامعتبر است' });

    const currentTank = tankBalances().find(item => item.id === id);
    if (!currentTank) return res.status(404).json({ error: 'مخزن پیدا نشد' });
    if (state.tanks.some(item =>
        item.id !== id && item.name.toLocaleLowerCase() === tank.name.toLocaleLowerCase()
    )) {
        return res.status(409).json({ error: 'نام مخزن تکراری است' });
    }
    const currentWithNewInitial = tank.initialLevel + currentTank.inSum - currentTank.outSum;
    if (currentWithNewInitial < 0 || currentWithNewInitial > tank.capacity) {
        return res.status(400).json({ error: 'ظرفیت یا موجودی اولیه با تراکنش‌های ثبت‌شده سازگار نیست' });
    }

    const storedTank = state.tanks.find(item => item.id === id);
    storedTank.name = tank.name;
    storedTank.capacity = tank.capacity;
    storedTank.initial_level = tank.initialLevel;
    res.json({ success: true });
});

router.delete('/tanks/:id', authRequired, adminRequired, (req, res) => {
    const id = validId(req.params.id);
    if (!id) return res.status(400).json({ error: 'شناسه مخزن نامعتبر است' });
    const index = state.tanks.findIndex(item => item.id === id);
    if (index < 0) return res.status(404).json({ error: 'مخزن پیدا نشد' });
    if (state.movements.some(item => item.tank_id === id)) {
        return res.status(409).json({ error: 'مخزن دارای تراکنش است و قابل حذف نیست' });
    }
    state.tanks.splice(index, 1);
    res.json({ success: true });
});

router.get('/movements', authRequired, (req, res) => {
    const movements = state.movements
        .map(movement => ({
            ...movement,
            tank_name: state.tanks.find(tank => tank.id === movement.tank_id).name
        }))
        .sort((a, b) => b.id - a.id);
    res.json(movements);
});

router.post('/movements', authRequired, adminRequired, (req, res) => {
    const movement = validateMovement(req.body);
    if (!movement) return res.status(400).json({ error: 'اطلاعات تراکنش نامعتبر است' });
    const tank = tankBalances().find(item => item.id === movement.tankId);
    if (!tank) return res.status(404).json({ error: 'مخزن پیدا نشد' });
    if (movement.type === 'out' && movement.liters > tank.current) {
        return res.status(400).json({ error: 'موجودی مخزن کافی نیست' });
    }
    if (movement.type === 'in' && movement.liters + tank.current > tank.capacity) {
        return res.status(400).json({ error: 'مقدار ورودی از ظرفیت مخزن بیشتر است' });
    }

    const id = nextId('movements');
    state.movements.push({
        id,
        type: movement.type,
        date: movement.date,
        tank_id: movement.tankId,
        liters: movement.liters,
        plate: movement.plate,
        driver: movement.driver,
        source: movement.source,
        notes: movement.notes,
        created_by: req.user.username,
        created_at: new Date().toISOString()
    });
    res.status(201).json({ id });
});

router.delete('/movements/:id', authRequired, adminRequired, (req, res) => {
    const id = validId(req.params.id);
    if (!id) return res.status(400).json({ error: 'شناسه تراکنش نامعتبر است' });
    const index = state.movements.findIndex(item => item.id === id);
    if (index < 0) return res.status(404).json({ error: 'تراکنش پیدا نشد' });

    const movement = state.movements[index];
    const tank = tankBalances().find(item => item.id === movement.tank_id);
    const nextCurrent = tank.current +
        (movement.type === 'in' ? -Number(movement.liters) : Number(movement.liters));
    if (nextCurrent < 0 || nextCurrent > tank.capacity) {
        return res.status(400).json({ error: 'حذف این تراکنش موجودی مخزن را نامعتبر می‌کند' });
    }
    state.movements.splice(index, 1);
    res.json({ success: true });
});

router.get('/vehicles', authRequired, (req, res) => {
    res.json([...state.vehicles].sort((a, b) => a.plate.localeCompare(b.plate)));
});

router.post('/vehicles', authRequired, adminRequired, (req, res) => {
    const plate = validText(req.body && req.body.plate, 40);
    if (!plate) return res.status(400).json({ error: 'پلاک نامعتبر است' });
    if (state.vehicles.some(item => item.plate.toLocaleLowerCase() === plate.toLocaleLowerCase())) {
        return res.status(409).json({ error: 'این پلاک قبلاً ثبت شده است' });
    }
    const vehicle = { id: nextId('vehicles'), plate };
    state.vehicles.push(vehicle);
    res.status(201).json(vehicle);
});

router.delete('/vehicles/:id', authRequired, adminRequired, (req, res) => {
    const id = validId(req.params.id);
    if (!id) return res.status(400).json({ error: 'شناسه خودرو نامعتبر است' });
    const index = state.vehicles.findIndex(item => item.id === id);
    if (index < 0) return res.status(404).json({ error: 'خودرو پیدا نشد' });
    state.vehicles.splice(index, 1);
    res.json({ success: true });
});

router.get('/drivers', authRequired, (req, res) => {
    res.json([...state.drivers].sort((a, b) => a.name.localeCompare(b.name)));
});

router.post('/drivers', authRequired, adminRequired, (req, res) => {
    const name = validText(req.body && req.body.name, 100);
    if (!name) return res.status(400).json({ error: 'نام راننده نامعتبر است' });
    if (state.drivers.some(item => item.name.toLocaleLowerCase() === name.toLocaleLowerCase())) {
        return res.status(409).json({ error: 'این راننده قبلاً ثبت شده است' });
    }
    const driver = { id: nextId('drivers'), name };
    state.drivers.push(driver);
    res.status(201).json(driver);
});

router.delete('/drivers/:id', authRequired, adminRequired, (req, res) => {
    const id = validId(req.params.id);
    if (!id) return res.status(400).json({ error: 'شناسه راننده نامعتبر است' });
    const index = state.drivers.findIndex(item => item.id === id);
    if (index < 0) return res.status(404).json({ error: 'راننده پیدا نشد' });
    state.drivers.splice(index, 1);
    res.json({ success: true });
});

router.get('/backup', authRequired, adminRequired, (req, res) => {
    res.json({
        version: 1,
        tanks: state.tanks.map(item => ({ ...item })),
        movements: state.movements.map(item => ({ ...item })),
        vehicles: state.vehicles.map(item => ({ ...item })),
        drivers: state.drivers.map(item => ({ ...item }))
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
        if (!item || typeof item !== 'object') return null;
        const tank = validateTank({
            name: item.name,
            capacity: item.capacity,
            initialLevel: item.initial_level
        });
        const id = validId(item.id);
        return tank && id ? {
            id,
            name: tank.name,
            capacity: tank.capacity,
            initial_level: tank.initialLevel
        } : null;
    });
    const movements = backup.movements.map(item => {
        if (!item || typeof item !== 'object') return null;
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
        return movement && id ? {
            id,
            type: movement.type,
            date: movement.date,
            tank_id: movement.tankId,
            liters: movement.liters,
            plate: movement.plate,
            driver: movement.driver,
            source: movement.source,
            notes: movement.notes,
            created_by: optionalText(item.created_by),
            created_at: item.created_at || null
        } : null;
    });
    const vehicles = backup.vehicles.map(item => {
        if (!item || typeof item !== 'object') return null;
        const plate = validText(item.plate, 40);
        const id = validId(item.id);
        return plate && id ? { id, plate } : null;
    });
    const drivers = backup.drivers.map(item => {
        if (!item || typeof item !== 'object') return null;
        const name = validText(item.name, 100);
        const id = validId(item.id);
        return name && id ? { id, name } : null;
    });

    const lists = [tanks, movements, vehicles, drivers];
    if (lists.some(items => items.some(item => !item)) ||
        lists.some(items => hasDuplicateIds(items)) ||
        hasDuplicate(tanks, 'name') || hasDuplicate(vehicles, 'plate') ||
        hasDuplicate(drivers, 'name') ||
        movements.some(item => !tanks.some(tank => tank.id === item.tank_id))) {
        return res.status(400).json({ error: 'داده‌های فایل پشتیبان نامعتبر یا تکراری است' });
    }

    const balancesAreValid = tanks.every(tank => {
        const tankMovements = movements.filter(item => item.tank_id === tank.id);
        const inSum = tankMovements
            .filter(item => item.type === 'in')
            .reduce((sum, item) => sum + item.liters, 0);
        const outSum = tankMovements
            .filter(item => item.type === 'out')
            .reduce((sum, item) => sum + item.liters, 0);
        const current = tank.initial_level + inSum - outSum;
        return current >= 0 && current <= tank.capacity;
    });
    if (!balancesAreValid) {
        return res.status(400).json({ error: 'موجودی فایل پشتیبان با ظرفیت مخزن سازگار نیست' });
    }

    state.tanks = tanks;
    state.movements = movements;
    state.vehicles = vehicles;
    state.drivers = drivers;
    for (const collection of Object.keys(state.nextIds)) {
        state.nextIds[collection] = Math.max(0, ...state[collection].map(item => item.id)) + 1;
    }
    res.json({ success: true });
});

module.exports = router;
