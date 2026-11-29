let user = null;
let tanks = [];
let movements = [];
let vehicles = [];
let drivers = [];
let toastTimer;

const byId = id => document.getElementById(id);
const escapeHTML = value => String(value == null ? '' : value).replace(/[&<>"']/g, char => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
})[char]);

async function api(url, options) {
    const response = await fetch(url, options || {});
    const data = await response.json().catch(() => ({}));
    if (response.status === 401) {
        window.location.href = '/login';
        throw new Error('ابتدا وارد شوید');
    }
    if (!response.ok) throw new Error(data.error || 'ارتباط با سرور ناموفق بود');
    return data;
}

function showToast(message, isError) {
    const toast = byId('toast');
    toast.textContent = message;
    toast.classList.toggle('error', Boolean(isError));
    toast.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toast.classList.remove('show'), 2800);
}

async function init() {
    try {
        const result = await api('/api/auth/me');
        user = result.user;
        byId('userLabel').textContent = `👤 ${user.username} (${user.role === 'admin' ? 'مدیر' : 'مدیرعامل'})`;
        if (user.role !== 'admin') {
            byId('sidebarPanel').hidden = true;
            byId('mobileMenuToggle').hidden = true;
            document.querySelector('.layout').style.gridTemplateColumns = '1fr';
            const addNavigation = document.querySelector('.mobile-bottom-nav button:nth-child(2)');
            if (addNavigation) addNavigation.hidden = true;
        }
        byId('dateInput').value = new Intl.DateTimeFormat('fa-IR-u-ca-persian')
            .format(new Date()).replace(/[\u200e\u200f]/g, '');
        await loadData();
    } catch (error) {
        if (error.message !== 'ابتدا وارد شوید') showToast(error.message, true);
    }
}

async function loadData() {
    const [tankData, movementData, vehicleData, driverData] = await Promise.all([
        api('/api/tanks'),
        api('/api/movements'),
        api('/api/vehicles'),
        api('/api/drivers')
    ]);
    tanks = tankData;
    movements = movementData;
    vehicles = vehicleData;
    drivers = driverData;
    render();
}

function setMovementType(type) {
    if (type !== 'in' && type !== 'out') return;
    byId('movementType').value = type;
    byId('outFields').style.display = type === 'out' ? '' : 'none';
    byId('inFields').style.display = type === 'in' ? '' : 'none';
    document.querySelectorAll('.type-btn').forEach(button => {
        button.classList.toggle('active', button.dataset.type === type);
    });
}

function selectedMovements() {
    const from = normalizeDate(byId('fromDate').value);
    const to = normalizeDate(byId('toDate').value);
    return movements.filter(movement => {
        const date = normalizeDate(movement.date);
        return (!from || date >= from) && (!to || date <= to);
    });
}

function normalizeDate(value) {
    return String(value || '').replace(/[۰-۹]/g, digit => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(digit)))
        .replace(/[٠-٩]/g, digit => String('٠١٢٣٤٥٦٧٨٩'.indexOf(digit)))
        .replace(/-/g, '/').trim();
}

function render() {
    renderTanks();
    renderPickers();
    renderReports();
}

function renderTanks() {
    byId('tanksGrid').innerHTML = tanks.map(tank => {
        const percent = Math.max(0, Math.min(100, Math.round(tank.percent)));
        const levelClass = percent < 20 ? 'critical' : percent < 50 ? 'warning' : 'normal';
        return `<article class="tank-card">
            <div class="tank-card-header"><h3>${escapeHTML(tank.name)}</h3></div>
            <div class="tank-visual"><div class="tank-shell">
                <div class="tank-liquid ${levelClass}" style="height:${percent}%"></div>
                <div class="tank-percent">${Math.round(tank.percent)}%</div>
            </div></div>
            <div class="tank-stats">
                <div class="stat"><span class="label">موجودی</span><strong>${Math.round(tank.current)} L</strong></div>
                <div class="stat"><span class="label">ظرفیت</span><strong>${Math.round(tank.capacity)} L</strong></div>
                <div class="stat"><span class="label in">ورودی</span><strong>${Math.round(tank.inSum)} L</strong></div>
                <div class="stat"><span class="label out">خروجی</span><strong>${Math.round(tank.outSum)} L</strong></div>
            </div>
        </article>`;
    }).join('');

    byId('tanksList').innerHTML = tanks.map(tank => `<div class="mini-item">
        <span>${escapeHTML(tank.name)} (${Math.round(tank.current)} L)</span>
        <span>
            <button class="btn btn-outline btn-xs" onclick="openTankModal(${tank.id})">ویرایش</button>
            <button class="btn btn-danger btn-xs" onclick="deleteTank(${tank.id})">حذف</button>
        </span>
    </div>`).join('');
}

function renderPickers() {
    byId('tankSelect').innerHTML = tanks.map(tank =>
        `<option value="${tank.id}">${escapeHTML(tank.name)}</option>`
    ).join('');
    byId('vehiclesDatalist').innerHTML = vehicles.map(vehicle =>
        `<option value="${escapeHTML(vehicle.plate)}">`
    ).join('');
    byId('driversDatalist').innerHTML = drivers.map(driver =>
        `<option value="${escapeHTML(driver.name)}">`
    ).join('');
    byId('vehiclesList').innerHTML = vehicles.map(vehicle => `<div class="mini-item">
        <span>${escapeHTML(vehicle.plate)}</span>
        <button class="btn btn-danger btn-xs" onclick="deleteVehicle(${vehicle.id})">حذف</button>
    </div>`).join('');
    byId('driversList').innerHTML = drivers.map(driver => `<div class="mini-item">
        <span>${escapeHTML(driver.name)}</span>
        <button class="btn btn-danger btn-xs" onclick="deleteDriver(${driver.id})">حذف</button>
    </div>`).join('');
}

function renderReports() {
    if (!user) return;
    const filtered = selectedMovements();
    const incoming = filtered.filter(item => item.type === 'in').reduce((sum, item) => sum + item.liters, 0);
    const outgoing = filtered.filter(item => item.type === 'out').reduce((sum, item) => sum + item.liters, 0);
    const currentStock = tanks.reduce((sum, tank) => sum + tank.current, 0);
    byId('totalMeta').textContent = `موجودی کل: ${Math.round(currentStock).toLocaleString('fa-IR')} لیتر`;
    byId('summaryGrid').innerHTML = [
        ['تعداد تراکنش‌ها', filtered.length.toLocaleString('fa-IR'), 'در بازه انتخاب‌شده'],
        ['ورودی', `${Math.round(incoming).toLocaleString('fa-IR')} L`, 'مجموع شارژ مخازن'],
        ['خروجی', `${Math.round(outgoing).toLocaleString('fa-IR')} L`, 'مجموع تحویل'],
        ['موجودی فعلی', `${Math.round(currentStock).toLocaleString('fa-IR')} L`, 'تمام مخازن']
    ].map((item, index) => `<article class="summary-card${index === 3 ? ' summary-total' : ''}">
        <div class="summary-label">${item[0]}</div><div class="summary-value">${item[1]}</div>
        <div class="summary-sub">${item[2]}</div>
    </article>`).join('');

    byId('mTable').querySelector('tbody').innerHTML = filtered.map(item => `<tr>
        <td><span class="badge ${item.type === 'in' ? 'badge-in' : 'badge-out'}">${item.type === 'in' ? 'ورود' : 'خروج'}</span></td>
        <td>${escapeHTML(item.date)}</td><td>${escapeHTML(item.tank_name)}</td>
        <td class="num">${Number(item.liters).toLocaleString('fa-IR')}</td>
        <td>${escapeHTML(item.plate || item.source || '-')}</td><td>${escapeHTML(item.driver || '-')}</td>
        <td>${user.role === 'admin' ? `<button class="btn btn-danger btn-xs" onclick="deleteMovement(${item.id})">حذف</button>` : ''}</td>
    </tr>`).join('');

    byId('vTable').querySelector('tbody').innerHTML = renderGroupReport(
        filtered.filter(item => item.type === 'out' && item.plate),
        item => item.plate
    );
    byId('dTable').querySelector('tbody').innerHTML = renderGroupReport(
        filtered.filter(item => item.type === 'out' && item.driver),
        item => item.driver
    );
}

function renderGroupReport(items, getName) {
    const groups = new Map();
    items.forEach(item => {
        const name = getName(item);
        const group = groups.get(name) || { count: 0, liters: 0 };
        group.count += 1;
        group.liters += item.liters;
        groups.set(name, group);
    });
    return Array.from(groups.entries()).sort((a, b) => b[1].liters - a[1].liters)
        .map(([name, group]) => `<tr><td>${escapeHTML(name)}</td>
            <td>${group.count.toLocaleString('fa-IR')}</td>
            <td class="num">${Math.round(group.liters).toLocaleString('fa-IR')}</td></tr>`).join('');
}

async function saveMovement() {
    const body = {
        type: byId('movementType').value,
        date: byId('dateInput').value.trim(),
        tankId: Number(byId('tankSelect').value),
        liters: Number(byId('litersInput').value),
        plate: byId('plateInput').value.trim(),
        driver: byId('driverInput').value.trim(),
        source: byId('sourceInput').value.trim(),
        notes: byId('notesInput').value.trim()
    };
    try {
        await api('/api/movements', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body)
        });
        byId('litersInput').value = '';
        byId('notesInput').value = '';
        showToast('تراکنش ثبت شد');
        await loadData();
    } catch (error) {
        showToast(error.message, true);
    }
}

async function deleteMovement(id) {
    if (!window.confirm('این تراکنش حذف شود؟')) return;
    try {
        await api(`/api/movements/${id}`, { method: 'DELETE' });
        showToast('تراکنش حذف شد');
        await loadData();
    } catch (error) {
        showToast(error.message, true);
    }
}

function openTankModal(id) {
    const tank = tanks.find(item => item.id === id);
    byId('tankEditId').value = tank ? tank.id : '';
    byId('tankModalTitle').textContent = tank ? 'ویرایش مخزن' : 'افزودن مخزن';
    byId('tankName').value = tank ? tank.name : '';
    byId('tankCapacity').value = tank ? tank.capacity : 5000;
    byId('tankInitial').value = tank ? tank.initial_level : 0;
    byId('tankModal').hidden = false;
}

async function saveTank() {
    const id = byId('tankEditId').value;
    const body = {
        name: byId('tankName').value.trim(),
        capacity: Number(byId('tankCapacity').value),
        initialLevel: Number(byId('tankInitial').value)
    };
    try {
        await api(id ? `/api/tanks/${id}` : '/api/tanks', {
            method: id ? 'PUT' : 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body)
        });
        byId('tankModal').hidden = true;
        showToast('مخزن ذخیره شد');
        await loadData();
    } catch (error) {
        showToast(error.message, true);
    }
}

async function deleteTank(id) {
    if (!window.confirm('مخزن حذف شود؟')) return;
    try {
        await api(`/api/tanks/${id}`, { method: 'DELETE' });
        showToast('مخزن حذف شد');
        await loadData();
    } catch (error) {
        showToast(error.message, true);
    }
}

async function addVehicle() {
    const input = byId('newPlate');
    try {
        await api('/api/vehicles', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ plate: input.value.trim() })
        });
        input.value = '';
        await loadData();
    } catch (error) {
        showToast(error.message, true);
    }
}

async function deleteVehicle(id) {
    try {
        await api(`/api/vehicles/${id}`, { method: 'DELETE' });
        await loadData();
    } catch (error) {
        showToast(error.message, true);
    }
}

async function addDriver() {
    const input = byId('newDriverName');
    try {
        await api('/api/drivers', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ name: input.value.trim() })
        });
        input.value = '';
        await loadData();
    } catch (error) {
        showToast(error.message, true);
    }
}

async function deleteDriver(id) {
    try {
        await api(`/api/drivers/${id}`, { method: 'DELETE' });
        await loadData();
    } catch (error) {
        showToast(error.message, true);
    }
}

function clearFilter() {
    byId('fromDate').value = '';
    byId('toDate').value = '';
    renderReports();
}

function csvCell(value) {
    let text = String(value == null ? '' : value);
    if (/^[=+\-@]/.test(text)) text = `'${text}`;
    return `"${text.replace(/"/g, '""')}"`;
}

function exportCSV() {
    const rows = [
        ['نوع', 'تاریخ', 'مخزن', 'لیتر', 'پلاک/منبع', 'راننده', 'توضیحات'],
        ...selectedMovements().map(item => [
            item.type === 'in' ? 'ورود' : 'خروج',
            item.date,
            item.tank_name,
            item.liters,
            item.plate || item.source || '',
            item.driver || '',
            item.notes || ''
        ])
    ];
    downloadFile(`\uFEFF${rows.map(row => row.map(csvCell).join(',')).join('\r\n')}`, 'gasoil-report.csv', 'text/csv;charset=utf-8');
}

async function exportBackup() {
    try {
        const backup = await api('/api/backup');
        downloadFile(JSON.stringify(backup, null, 2), 'gasoil-backup.json', 'application/json');
    } catch (error) {
        showToast(error.message, true);
    }
}

async function restoreBackup(event) {
    const file = event.target.files && event.target.files[0];
    if (!file) return;
    try {
        const backup = JSON.parse(await file.text());
        if (!window.confirm('بازیابی اطلاعات جایگزین داده‌های فعلی می‌شود. ادامه می‌دهید؟')) return;
        await api('/api/backup', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(backup)
        });
        showToast('بازیابی انجام شد');
        await loadData();
    } catch (error) {
        showToast(error instanceof SyntaxError ? 'فایل پشتیبان JSON معتبر نیست' : error.message, true);
    } finally {
        event.target.value = '';
    }
}

function downloadFile(content, name, type) {
    const url = URL.createObjectURL(new Blob([content], { type }));
    const link = document.createElement('a');
    link.href = url;
    link.download = name;
    link.click();
    URL.revokeObjectURL(url);
}

async function logout() {
    try {
        await api('/api/auth/logout', { method: 'POST' });
    } finally {
        window.location.href = '/login';
    }
}

init();
