require('dotenv').config();
const express = require('express');
const mysql = require('mysql2/promise');
const cors = require('cors');
const crypto = require('node:crypto');
const {
    calculateMpesaAmount,
    getMpesaConfig,
    interpretStkCallback,
    initiateStkPush,
    normalizeKenyanPhone,
} = require('./mpesa');
const { hashPassword, verifyPassword, createSessionToken, hashSessionToken } = require('./auth');

const app = express();
const allowedOrigins = new Set((process.env.CLIENT_ORIGIN || 'http://localhost:5173')
    .split(',').map((origin) => origin.trim()).filter(Boolean));
if (process.env.NODE_ENV !== 'production') {
    allowedOrigins.add('http://localhost:5173');
    allowedOrigins.add('http://127.0.0.1:5173');
}
app.use(cors({
    origin: (origin, callback) => {
        if (!origin || allowedOrigins.has(origin)) return callback(null, true);
        callback(new Error('Origin is not allowed.'));
    },
    credentials: true,
}));
app.use(express.json({ limit: '32kb' }));

const pool = mysql.createPool({
    host: process.env.DB_HOST || 'localhost',
    user: process.env.DB_USER || 'root',
    password: process.env.DB_PASSWORD,
    database: process.env.DB_NAME || 'smart_pos',
    waitForConnections: true,
    connectionLimit: 10,
    queueLimit: 0,
});

async function ensurePointOfSaleTables() {
    await pool.execute(`CREATE TABLE IF NOT EXISTS auth_users (
        id CHAR(36) PRIMARY KEY,
        name VARCHAR(100) NOT NULL,
        email VARCHAR(254) NOT NULL UNIQUE,
        password_hash VARCHAR(255) NOT NULL,
        role ENUM('ADMIN','SUPERVISOR','CASHIER') NOT NULL DEFAULT 'CASHIER',
        is_active BOOLEAN NOT NULL DEFAULT TRUE,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
    )`);
    await pool.execute(`CREATE TABLE IF NOT EXISTS auth_user_permissions (
        user_id CHAR(36) NOT NULL,
        section ENUM('INVENTORY','TRANSACTIONS') NOT NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY (user_id, section),
        CONSTRAINT fk_auth_user_permissions_user FOREIGN KEY (user_id) REFERENCES auth_users(id) ON DELETE CASCADE
    )`);
    await pool.execute(`CREATE TABLE IF NOT EXISTS auth_sessions (
        token_hash CHAR(64) PRIMARY KEY,
        user_id CHAR(36) NOT NULL,
        expires_at DATETIME NOT NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        INDEX idx_auth_sessions_expiry (expires_at),
        CONSTRAINT fk_auth_sessions_user FOREIGN KEY (user_id) REFERENCES auth_users(id) ON DELETE CASCADE
    )`);
    await pool.execute(`CREATE TABLE IF NOT EXISTS pos_products (
        id CHAR(36) PRIMARY KEY,
        name VARCHAR(100) NOT NULL,
        detail VARCHAR(100) NOT NULL DEFAULT '',
        sku VARCHAR(50) NOT NULL UNIQUE,
        category VARCHAR(50) NOT NULL,
        price_kes DECIMAL(10,2) NOT NULL,
        stock INT NOT NULL DEFAULT 0,
        sold_today INT NOT NULL DEFAULT 0,
        emoji VARCHAR(16) NOT NULL DEFAULT '📦',
        tone VARCHAR(30) NOT NULL DEFAULT 'blue',
        is_active BOOLEAN NOT NULL DEFAULT TRUE,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
    )`);
    await pool.execute(`CREATE TABLE IF NOT EXISTS pos_orders (
        id CHAR(36) PRIMARY KEY,
        receipt_number INT NOT NULL AUTO_INCREMENT UNIQUE,
        idempotency_key CHAR(36) NULL,
        customer_name VARCHAR(100) NOT NULL DEFAULT 'Walk-in customer',
        subtotal_minor INT NOT NULL,
        tax_minor INT NOT NULL,
        total_minor INT NOT NULL,
        rounding_minor INT NOT NULL DEFAULT 0,
        payment_method ENUM('MPESA','CASH','CARD') NOT NULL,
        cash_tendered_minor INT NULL,
        change_minor INT NULL,
        status ENUM('PENDING','PAYMENT_REVIEW','COMPLETED','REFUNDED','FAILED') NOT NULL DEFAULT 'COMPLETED',
        mpesa_receipt VARCHAR(50) NULL,
        phone_number VARCHAR(20) NULL,
        created_by CHAR(36) NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        UNIQUE KEY uq_pos_orders_idempotency_key (idempotency_key),
        INDEX idx_pos_orders_created_at (created_at),
        CONSTRAINT fk_pos_orders_user FOREIGN KEY (created_by) REFERENCES auth_users(id) ON DELETE SET NULL
    )`);
    const [idempotencyColumn] = await pool.query(
        `SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS
         WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'pos_orders' AND COLUMN_NAME = 'idempotency_key'`
    );
    if (!idempotencyColumn.length) {
        await pool.execute('ALTER TABLE pos_orders ADD COLUMN idempotency_key CHAR(36) NULL AFTER receipt_number');
    }
    const [idempotencyIndex] = await pool.query(
        `SELECT INDEX_NAME FROM INFORMATION_SCHEMA.STATISTICS
         WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'pos_orders' AND INDEX_NAME = 'uq_pos_orders_idempotency_key'`
    );
    if (!idempotencyIndex.length) {
        await pool.execute('ALTER TABLE pos_orders ADD UNIQUE INDEX uq_pos_orders_idempotency_key (idempotency_key)');
    }
    const [cashColumn] = await pool.query(
        `SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS
         WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'pos_orders' AND COLUMN_NAME = 'cash_tendered_minor'`
    );
    if (!cashColumn.length) {
        await pool.execute('ALTER TABLE pos_orders ADD COLUMN cash_tendered_minor INT NULL AFTER payment_method');
    }
    const [changeColumn] = await pool.query(
        `SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS
         WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'pos_orders' AND COLUMN_NAME = 'change_minor'`
    );
    if (!changeColumn.length) {
        await pool.execute('ALTER TABLE pos_orders ADD COLUMN change_minor INT NULL AFTER cash_tendered_minor');
    }
    const [roundingColumn] = await pool.query(
        `SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS
         WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'pos_orders' AND COLUMN_NAME = 'rounding_minor'`
    );
    if (!roundingColumn.length) {
        await pool.execute('ALTER TABLE pos_orders ADD COLUMN rounding_minor INT NOT NULL DEFAULT 0 AFTER total_minor');
    }
    const [receiptColumn] = await pool.query(
        `SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS
         WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'pos_orders' AND COLUMN_NAME = 'mpesa_receipt'`
    );
    if (!receiptColumn.length) {
        await pool.execute('ALTER TABLE pos_orders ADD COLUMN mpesa_receipt VARCHAR(50) NULL AFTER status');
    }
    const [statusColumn] = await pool.query(
        `SELECT COLUMN_TYPE FROM INFORMATION_SCHEMA.COLUMNS
         WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'pos_orders' AND COLUMN_NAME = 'status'`
    );
    if (!statusColumn[0] ||
        ["'PENDING'", "'PAYMENT_REVIEW'", "'FAILED'"].some((status) => !statusColumn[0].COLUMN_TYPE.includes(status))) {
        await pool.execute(
            `ALTER TABLE pos_orders MODIFY COLUMN status
             ENUM('PENDING','PAYMENT_REVIEW','COMPLETED','REFUNDED','FAILED') NOT NULL DEFAULT 'COMPLETED'`
        );
    }
    await pool.execute(`CREATE TABLE IF NOT EXISTS stk_requests (
        id CHAR(36) PRIMARY KEY,
        checkout_request_id VARCHAR(100) NULL UNIQUE,
        merchant_request_id VARCHAR(100) NULL,
        order_id VARCHAR(255) NOT NULL,
        amount_minor BIGINT NOT NULL,
        phone_number VARCHAR(20) NULL,
        status ENUM('PENDING','SUCCESS','FAILED','AMOUNT_MISMATCH') NOT NULL DEFAULT 'PENDING',
        mpesa_receipt VARCHAR(50) NULL,
        result_code INT NULL,
        result_desc TEXT NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        completed_at TIMESTAMP NULL,
        INDEX idx_stk_order_id (order_id)
    )`);
    const [stkCheckoutColumn] = await pool.query(
        `SELECT IS_NULLABLE FROM INFORMATION_SCHEMA.COLUMNS
         WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'stk_requests' AND COLUMN_NAME = 'checkout_request_id'`
    );
    if (stkCheckoutColumn.length && stkCheckoutColumn[0].IS_NULLABLE === 'NO') {
        await pool.execute('ALTER TABLE stk_requests MODIFY COLUMN checkout_request_id VARCHAR(100) NULL');
    }
    await pool.execute(`CREATE TABLE IF NOT EXISTS pos_order_items (
        id BIGINT AUTO_INCREMENT PRIMARY KEY,
        order_id CHAR(36) NOT NULL,
        product_id CHAR(36) NULL,
        product_name VARCHAR(100) NOT NULL,
        quantity INT NOT NULL,
        unit_price_minor INT NOT NULL,
        line_total_minor INT NOT NULL,
        CONSTRAINT fk_pos_order_items_order FOREIGN KEY (order_id) REFERENCES pos_orders(id) ON DELETE CASCADE,
        CONSTRAINT fk_pos_order_items_product FOREIGN KEY (product_id) REFERENCES pos_products(id) ON DELETE SET NULL
    )`);
    await pool.execute(`CREATE TABLE IF NOT EXISTS pos_settings (
        setting_key VARCHAR(50) PRIMARY KEY,
        setting_value JSON NOT NULL
    )`);
    await pool.execute(`INSERT IGNORE INTO pos_settings (setting_key, setting_value) VALUES
        ('store', JSON_OBJECT('name', 'Smart Supermarket', 'email', 'admin@smartsupermarket.co.ke', 'phone', '+254 712 345 678', 'address', 'Nairobi, Kenya'))`);

    const [[productCount]] = await pool.query('SELECT COUNT(*) AS count FROM pos_products');
    if (Number(productCount.count) === 0) {
        await pool.execute(`INSERT INTO pos_products (id, name, detail, sku, category, price_kes, stock, sold_today, emoji, tone) VALUES
            (UUID(), 'Fresh Milk', '500 ml', 'DAI-001', 'Dairy', 65, 48, 12, '🥛', 'blue'),
            (UUID(), 'Brown Bread', '400 g', 'BAK-014', 'Bakery', 70, 32, 8, '🍞', 'amber'),
            (UUID(), 'Free Range Eggs', 'Tray of 6', 'DAI-008', 'Dairy', 210, 15, 6, '🥚', 'cream'),
            (UUID(), 'Red Apples', '1 kg', 'FRT-022', 'Fruits', 180, 8, 14, '🍎', 'red'),
            (UUID(), 'Orange Juice', '1 litre', 'DRV-031', 'Drinks', 145, 27, 9, '🍊', 'orange'),
            (UUID(), 'Bananas', '1 bunch', 'FRT-019', 'Fruits', 120, 42, 18, '🍌', 'yellow'),
            (UUID(), 'Greek Yogurt', '500 g', 'DAI-012', 'Dairy', 190, 5, 11, '🥣', 'pink'),
            (UUID(), 'Mineral Water', '500 ml', 'DRV-004', 'Drinks', 45, 64, 21, '💧', 'cyan'),
            (UUID(), 'Tomatoes', '1 kg', 'VEG-009', 'Vegetables', 160, 35, 7, '🍅', 'tomato')`);
    }
}

const SESSION_COOKIE = 'smart_pos_session';
const SESSION_DURATION_MS = 8 * 60 * 60 * 1000;
const loginAttempts = new Map();
const pendingMpesaCallbacks = new Map();
const mpesaCallbackRateLimits = new Map();
const MPESA_CALLBACK_CACHE_LIMIT = 100;
const MPESA_CALLBACK_CACHE_TTL_MS = 60 * 1000;

function isMpesaCallbackRateLimited(req) {
    const now = Date.now();
    const key = req.ip || req.socket.remoteAddress || 'unknown';
    const current = mpesaCallbackRateLimits.get(key);
    if (!current || now - current.startedAt >= 60 * 1000) {
        mpesaCallbackRateLimits.set(key, { startedAt: now, count: 1 });
    } else if (current.count >= 120) {
        return true;
    } else {
        current.count += 1;
    }
    if (mpesaCallbackRateLimits.size > 1000) {
        for (const [address, limit] of mpesaCallbackRateLimits) {
            if (now - limit.startedAt >= 60 * 1000) mpesaCallbackRateLimits.delete(address);
        }
    }
    if (mpesaCallbackRateLimits.size > 10000) {
        const oldestAddress = mpesaCallbackRateLimits.keys().next().value;
        if (oldestAddress !== undefined) mpesaCallbackRateLimits.delete(oldestAddress);
    }
    return false;
}

function rememberPendingMpesaCallback(callback) {
    const checkoutRequestId = String(callback.CheckoutRequestID);
    const now = Date.now();
    for (const [id, entry] of pendingMpesaCallbacks) {
        if (now - entry.receivedAt > MPESA_CALLBACK_CACHE_TTL_MS) pendingMpesaCallbacks.delete(id);
    }
    if (pendingMpesaCallbacks.has(checkoutRequestId)) return true;
    if (pendingMpesaCallbacks.size >= MPESA_CALLBACK_CACHE_LIMIT) return false;
    pendingMpesaCallbacks.set(checkoutRequestId, { callback, receivedAt: now });
    return true;
}

function getCookie(req, name) {
    const cookie = (req.headers.cookie || '').split(';').map((part) => part.trim())
        .find((part) => part.startsWith(`${name}=`));
    if (!cookie) return null;
    try {
        return decodeURIComponent(cookie.slice(name.length + 1));
    } catch {
        return null;
    }
}

function setSessionCookie(res, token) {
    res.cookie(SESSION_COOKIE, token, {
        httpOnly: true,
        secure: process.env.NODE_ENV === 'production',
        sameSite: 'lax',
        path: '/',
        maxAge: SESSION_DURATION_MS,
    });
}

function clearSessionCookie(res) {
    res.clearCookie(SESSION_COOKIE, {
        httpOnly: true,
        secure: process.env.NODE_ENV === 'production',
        sameSite: 'lax',
        path: '/',
    });
}

function loginRateLimit(req, res, next) {
    const now = Date.now();
    const key = req.ip;
    const attempt = loginAttempts.get(key);
    if (attempt && attempt.blockedUntil > now) {
        return res.status(429).json({ error: 'Too many sign-in attempts. Try again in 15 minutes.' });
    }
    if (attempt && attempt.startedAt + 15 * 60 * 1000 < now) loginAttempts.delete(key);
    req.loginAttemptKey = key;
    next();
}

function recordFailedLogin(key) {
    const now = Date.now();
    const current = loginAttempts.get(key);
    const attempt = current && current.startedAt + 15 * 60 * 1000 >= now
        ? current
        : { count: 0, startedAt: now, blockedUntil: 0 };
    attempt.count += 1;
    if (attempt.count >= 8) attempt.blockedUntil = now + 15 * 60 * 1000;
    loginAttempts.set(key, attempt);
}

async function getAllowedSections(userId) {
    const [rows] = await pool.execute(
        'SELECT section FROM auth_user_permissions WHERE user_id = ?',
        [userId]
    );
    return rows.map((row) => row.section);
}

async function requireAuth(req, res, next) {
    const token = getCookie(req, SESSION_COOKIE);
    if (!token || !/^[A-Za-z0-9_-]{40,50}$/.test(token)) {
        return res.status(401).json({ error: 'Sign in required.' });
    }
    try {
        const [rows] = await pool.execute(
            `SELECT u.id, u.name, u.email, u.role
             FROM auth_sessions s
             JOIN auth_users u ON u.id = s.user_id
             WHERE s.token_hash = ? AND s.expires_at > NOW() AND u.is_active = TRUE`,
            [hashSessionToken(token)]
        );
        if (!rows.length) return res.status(401).json({ error: 'Session expired. Sign in again.' });
        req.user = rows[0];
        req.user.allowedSections = req.user.role === 'CASHIER' ? await getAllowedSections(req.user.id) : [];
        next();
    } catch (error) {
        next(error);
    }
}

function requireRole(...roles) {
    return (req, res, next) => {
        if (!req.user || !roles.includes(req.user.role)) {
            return res.status(403).json({ error: 'You do not have permission to access this resource.' });
        }
        next();
    };
}

function requireSectionAccess(section, ...roles) {
    return (req, res, next) => {
        if (roles.includes(req.user.role) ||
            (req.user.role === 'CASHIER' && req.user.allowedSections.includes(section))) {
            return next();
        }
        return res.status(403).json({ error: 'You do not have permission to access this resource.' });
    };
}

app.get('/api/health', async (req, res) => {
    try {
        const [rows] = await pool.query('SELECT 1 as ok');
        res.json({ status: 'ok', db: rows[0].ok === 1 });
    } catch (err) {
        console.error('DB ERROR:', err);
        res.status(500).json({ error: 'Database is unavailable.' });
    }
});

app.post('/api/auth/login', loginRateLimit, async (req, res, next) => {
    const email = typeof req.body.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const password = typeof req.body.password === 'string' ? req.body.password : '';
    if (!email || !password || email.length > 254 || password.length > 256) {
        return res.status(400).json({ error: 'Enter your email and password.' });
    }

    try {
        const [rows] = await pool.execute(
            `SELECT id, name, email, password_hash, role
             FROM auth_users WHERE email = ? AND is_active = TRUE LIMIT 1`,
            [email]
        );
        const valid = rows.length && await verifyPassword(password, rows[0].password_hash);
        if (!valid) {
            recordFailedLogin(req.loginAttemptKey);
            return res.status(401).json({ error: 'Invalid email or password.' });
        }

        loginAttempts.delete(req.loginAttemptKey);
        const token = createSessionToken();
        await pool.execute(
            'INSERT INTO auth_sessions (token_hash, user_id, expires_at) VALUES (?, ?, DATE_ADD(NOW(), INTERVAL 8 HOUR))',
            [hashSessionToken(token), rows[0].id]
        );
        setSessionCookie(res, token);
        const allowedSections = rows[0].role === 'CASHIER' ? await getAllowedSections(rows[0].id) : [];
        res.json({
            user: {
                id: rows[0].id,
                name: rows[0].name,
                email: rows[0].email,
                role: rows[0].role,
                allowedSections,
            },
        });
    } catch (error) {
        next(error);
    }
});

app.get('/api/auth/me', requireAuth, (req, res) => {
    res.json({ user: req.user });
});

app.post('/api/auth/logout', async (req, res, next) => {
    const token = getCookie(req, SESSION_COOKIE);
    try {
        if (token) {
            await pool.execute('DELETE FROM auth_sessions WHERE token_hash = ?', [hashSessionToken(token)]);
        }
        clearSessionCookie(res);
        res.json({ ok: true });
    } catch (error) {
        next(error);
    }
});

app.get('/api/catalog', requireAuth, async (req, res, next) => {
    try {
        const [rows] = await pool.execute(
            'SELECT id, name, detail, sku, category, price_kes, stock, emoji, tone FROM pos_products WHERE is_active = TRUE ORDER BY name'
        );
        res.json({ products: rows.map((row) => ({
            ...row,
            price: Number(row.price_kes),
            id: row.id,
        })) });
    } catch (error) {
        next(error);
    }
});

app.get('/api/inventory', requireAuth, requireSectionAccess('INVENTORY', 'ADMIN', 'SUPERVISOR'), async (req, res, next) => {
    try {
        const [rows] = await pool.execute(
            'SELECT id, name, detail, sku, category, stock, sold_today, price_kes FROM pos_products WHERE is_active = TRUE ORDER BY name'
        );
        res.json({ inventory: rows.map((row) => ({
            id: row.id,
            name: row.name,
            detail: row.detail,
            sku: row.sku,
            category: row.category,
            stock: row.stock,
            soldToday: row.sold_today,
            price: Number(row.price_kes),
        })) });
    } catch (error) {
        next(error);
    }
});

app.patch('/api/inventory/:id', requireAuth, requireRole('ADMIN', 'SUPERVISOR'), async (req, res, next) => {
    const delta = Number(req.body.delta);
    if (!Number.isInteger(delta) || delta === 0) {
        return res.status(400).json({ error: 'Stock change must be a non-zero integer.' });
    }
    try {
        const [rows] = await pool.execute('SELECT stock FROM pos_products WHERE id = ? AND is_active = TRUE', [req.params.id]);
        if (!rows.length) return res.status(404).json({ error: 'Product not found.' });
        const stock = Math.max(0, rows[0].stock + delta);
        await pool.execute('UPDATE pos_products SET stock = ? WHERE id = ?', [stock, req.params.id]);
        res.json({ stock });
    } catch (error) {
        next(error);
    }
});

app.post('/api/inventory/restock-all', requireAuth, requireRole('ADMIN', 'SUPERVISOR'), async (req, res, next) => {
    const quantity = Number(req.body.quantity);
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > 10000) {
        return res.status(400).json({ error: 'Restock quantity must be between 1 and 10,000.' });
    }
    try {
        await pool.execute('UPDATE pos_products SET stock = stock + ? WHERE is_active = TRUE', [quantity]);
        res.json({ ok: true });
    } catch (error) {
        next(error);
    }
});

app.post('/api/admin/products', requireAuth, requireRole('ADMIN'), async (req, res, next) => {
    const name = typeof req.body.name === 'string' ? req.body.name.trim() : '';
    const detail = typeof req.body.detail === 'string' ? req.body.detail.trim() : '';
    const sku = typeof req.body.sku === 'string' ? req.body.sku.trim().toUpperCase() : '';
    const category = typeof req.body.category === 'string' ? req.body.category.trim() : '';
    const price = Number(req.body.price);
    const stock = Number(req.body.stock);
    if (!name || name.length > 100 || !sku || sku.length > 50 || !category || category.length > 50) {
        return res.status(400).json({ error: 'Enter a product name, SKU, and category.' });
    }
    if (!Number.isFinite(price) || price <= 0 || price > 10000000) {
        return res.status(400).json({ error: 'Enter a valid product price.' });
    }
    if (!Number.isInteger(stock) || stock < 0 || stock > 1000000) {
        return res.status(400).json({ error: 'Enter a valid opening stock quantity.' });
    }
    try {
        const [result] = await pool.execute(
            `INSERT INTO pos_products (id, name, detail, sku, category, price_kes, stock)
             VALUES (UUID(), ?, ?, ?, ?, ?, ?)`,
            [name, detail.slice(0, 100), sku, category, price, stock]
        );
        res.status(201).json({ created: result.affectedRows === 1 });
    } catch (error) {
        if (error.code === 'ER_DUP_ENTRY') return res.status(409).json({ error: 'A product with that SKU already exists.' });
        next(error);
    }
});

app.patch('/api/admin/products/:id', requireAuth, requireRole('ADMIN'), async (req, res, next) => {
    const name = typeof req.body.name === 'string' ? req.body.name.trim() : '';
    const detail = typeof req.body.detail === 'string' ? req.body.detail.trim() : '';
    const sku = typeof req.body.sku === 'string' ? req.body.sku.trim().toUpperCase() : '';
    const category = typeof req.body.category === 'string' ? req.body.category.trim() : '';
    const price = Number(req.body.price);
    if (!name || name.length > 100 || !sku || sku.length > 50 || !category || category.length > 50) {
        return res.status(400).json({ error: 'Enter a product name, SKU, and category.' });
    }
    if (!Number.isFinite(price) || price <= 0 || price > 10000000) {
        return res.status(400).json({ error: 'Enter a valid product price.' });
    }
    try {
        const [result] = await pool.execute(
            `UPDATE pos_products
             SET name = ?, detail = ?, sku = ?, category = ?, price_kes = ?
             WHERE id = ? AND is_active = TRUE`,
            [name, detail.slice(0, 100), sku, category, price, req.params.id]
        );
        if (!result.affectedRows) {
            const [rows] = await pool.execute(
                'SELECT id FROM pos_products WHERE id = ? AND is_active = TRUE',
                [req.params.id]
            );
            if (!rows.length) return res.status(404).json({ error: 'Product not found.' });
        }
        res.json({ updated: true });
    } catch (error) {
        if (error.code === 'ER_DUP_ENTRY') return res.status(409).json({ error: 'A product with that SKU already exists.' });
        next(error);
    }
});

async function findOrderByIdempotencyKey(executor, idempotencyKey) {
    const [orders] = await executor.execute(
        `SELECT id, receipt_number, created_at, subtotal_minor, tax_minor, total_minor,
                rounding_minor, payment_method, cash_tendered_minor, change_minor,
                status, mpesa_receipt, phone_number
         FROM pos_orders WHERE idempotency_key = ?`,
        [idempotencyKey]
    );
    if (!orders.length) return null;

    const order = orders[0];
    const [items] = await executor.execute(
        `SELECT product_name, quantity, unit_price_minor, line_total_minor
         FROM pos_order_items WHERE order_id = ? ORDER BY id`,
        [order.id]
    );
    return {
        id: order.id,
        receiptNumber: Number(order.receipt_number),
        createdAt: new Date(order.created_at).toISOString(),
        subtotalMinor: Number(order.subtotal_minor),
        taxMinor: Number(order.tax_minor),
        totalMinor: Number(order.total_minor),
        roundingMinor: Number(order.rounding_minor),
        paymentMethod: order.payment_method,
        cashTenderedMinor: order.cash_tendered_minor === null ? null : Number(order.cash_tendered_minor),
        changeMinor: order.change_minor === null ? null : Number(order.change_minor),
        status: order.status,
        mpesaReceipt: order.mpesa_receipt,
        phoneNumber: order.phone_number,
        items: items.map((item) => ({
            name: item.product_name,
            quantity: Number(item.quantity),
            unitPriceMinor: Number(item.unit_price_minor),
            lineTotalMinor: Number(item.line_total_minor),
        })),
    };
}

async function updateStkRequest(orderId, update) {
    const connection = await pool.getConnection();
    try {
        await connection.beginTransaction();
        const [requests] = await connection.execute(
            'SELECT id, status FROM stk_requests WHERE order_id = ? FOR UPDATE',
            [orderId]
        );
        const [orders] = await connection.execute(
            'SELECT status FROM pos_orders WHERE id = ? FOR UPDATE',
            [orderId]
        );
        if (!requests.length || !orders.length ||
            !['PENDING', 'PAYMENT_REVIEW'].includes(orders[0].status) ||
            requests[0].status !== 'PENDING') {
            await connection.commit();
            return;
        }

        if (update.checkoutRequestId) {
            await connection.execute(
                `UPDATE stk_requests
                 SET checkout_request_id = ?, merchant_request_id = ?
                 WHERE id = ?`,
                [update.checkoutRequestId, update.merchantRequestId, requests[0].id]
            );
        } else if (update.status === 'PAYMENT_REVIEW') {
            await connection.execute(
                'UPDATE pos_orders SET status = ? WHERE id = ?',
                ['PAYMENT_REVIEW', orderId]
            );
            await connection.execute(
                'UPDATE stk_requests SET result_desc = ? WHERE id = ?',
                [update.resultDescription, requests[0].id]
            );
        } else {
            const [items] = await connection.execute(
                'SELECT product_id, quantity FROM pos_order_items WHERE order_id = ?',
                [orderId]
            );
            for (const item of items) {
                if (item.product_id) {
                    await connection.execute(
                        'UPDATE pos_products SET stock = stock + ? WHERE id = ?',
                        [item.quantity, item.product_id]
                    );
                }
            }
            await connection.execute(
                `UPDATE pos_orders SET status = 'FAILED' WHERE id = ?`,
                [orderId]
            );
            await connection.execute(
                `UPDATE stk_requests
                 SET status = 'FAILED', result_desc = ?, completed_at = CURRENT_TIMESTAMP
                 WHERE id = ?`,
                [update.resultDescription, requests[0].id]
            );
        }
        await connection.commit();
    } catch (error) {
        await connection.rollback();
        throw error;
    } finally {
        connection.release();
    }
}

app.post('/api/mpesa/stk-push', requireAuth, async (req, res, next) => {
    const items = Array.isArray(req.body.items) ? req.body.items : [];
    const idempotencyKey = typeof req.body.idempotencyKey === 'string' ? req.body.idempotencyKey : '';
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(idempotencyKey)) {
        return res.status(400).json({ error: 'A valid payment request key is required.' });
    }
    let existingOrder;
    try {
        existingOrder = await findOrderByIdempotencyKey(pool, idempotencyKey);
    } catch (error) {
        return next(error);
    }
    if (existingOrder) {
        if (existingOrder.paymentMethod !== 'MPESA') {
            return res.status(409).json({ error: 'This payment request key is already associated with another payment.' });
        }
        return res.status(existingOrder.status === 'PENDING' ? 202 : 200).json({ order: existingOrder });
    }

    if (!items.length || items.length > 100) return res.status(400).json({ error: 'Add at least one valid item.' });
    let phoneNumber;
    let config;
    try {
        phoneNumber = normalizeKenyanPhone(req.body.phoneNumber);
    } catch (error) {
        return res.status(400).json({ error: error.message });
    }
    try {
        config = getMpesaConfig();
    } catch (error) {
        return res.status(503).json({ error: error.message });
    }

    const connection = await pool.getConnection();
    let orderId;
    let transactionOpen = false;
    let connectionReleased = false;
    try {
        await connection.beginTransaction();
        transactionOpen = true;
        existingOrder = await findOrderByIdempotencyKey(connection, idempotencyKey);
        if (existingOrder) {
            await connection.commit();
            transactionOpen = false;
            if (existingOrder.paymentMethod !== 'MPESA') {
                return res.status(409).json({ error: 'This payment request key is already associated with another payment.' });
            }
            return res.status(existingOrder.status === 'PENDING' ? 202 : 200).json({ order: existingOrder });
        }

        const requestedQuantities = new Map();
        for (const item of items) {
            const quantity = Number(item.quantity);
            if (typeof item.id !== 'string' || !item.id || !Number.isInteger(quantity) || quantity < 1 || quantity > 1000) {
                throw Object.assign(new Error('Invalid order item.'), { statusCode: 400 });
            }
            const combinedQuantity = (requestedQuantities.get(item.id) || 0) + quantity;
            if (combinedQuantity > 1000) {
                throw Object.assign(new Error('Order quantity exceeds the allowed limit.'), { statusCode: 400 });
            }
            requestedQuantities.set(item.id, combinedQuantity);
        }

        let subtotalMinor = 0;
        const normalized = [];
        for (const [productId, quantity] of requestedQuantities) {
            const [rows] = await connection.execute(
                'SELECT id, name, price_kes, stock FROM pos_products WHERE id = ? AND is_active = TRUE FOR UPDATE',
                [productId]
            );
            if (!rows.length) throw Object.assign(new Error('A product is no longer available.'), { statusCode: 400 });
            if (rows[0].stock < quantity) throw Object.assign(new Error(`Not enough stock for ${rows[0].name}.`), { statusCode: 409 });
            const unitMinor = Math.round(Number(rows[0].price_kes) * 100);
            subtotalMinor += unitMinor * quantity;
            normalized.push({ id: rows[0].id, name: rows[0].name, quantity, unitMinor });
        }

        const taxMinor = Math.round(subtotalMinor * 0.16);
        const totalMinor = subtotalMinor + taxMinor;
        const { chargedMinor, amountKes, roundingMinor } = calculateMpesaAmount(totalMinor);
        orderId = crypto.randomUUID();
        const [orderInsert] = await connection.execute(
            `INSERT INTO pos_orders
             (id, idempotency_key, customer_name, subtotal_minor, tax_minor, total_minor, rounding_minor,
              payment_method, status, phone_number, created_by)
             VALUES (?, ?, 'Walk-in customer', ?, ?, ?, ?, 'MPESA', 'PENDING', ?, ?)`,
            [orderId, idempotencyKey, subtotalMinor, taxMinor, chargedMinor, roundingMinor, phoneNumber, req.user.id]
        );
        for (const item of normalized) {
            await connection.execute(
                `INSERT INTO pos_order_items (order_id, product_id, product_name, quantity, unit_price_minor, line_total_minor)
                 VALUES (?, ?, ?, ?, ?, ?)`,
                [orderId, item.id, item.name, item.quantity, item.unitMinor, item.unitMinor * item.quantity]
            );
            await connection.execute(
                'UPDATE pos_products SET stock = stock - ? WHERE id = ? AND stock >= ?',
                [item.quantity, item.id, item.quantity]
            );
        }
        await connection.execute(
            `INSERT INTO stk_requests (id, order_id, amount_minor, phone_number, status)
             VALUES (?, ?, ?, ?, 'PENDING')`,
            [crypto.randomUUID(), orderId, chargedMinor, phoneNumber]
        );
        await connection.commit();
        transactionOpen = false;
        connection.release();
        connectionReleased = true;

        let push;
        try {
            push = await initiateStkPush(config, {
                phoneNumber,
                amountKes,
                accountReference: `POS${orderInsert.insertId}`,
            });
        } catch (error) {
            const update = error.code === 'MPESA_OUTCOME_UNKNOWN'
                ? { status: 'PAYMENT_REVIEW', resultDescription: error.message }
                : { status: 'FAILED', resultDescription: error.message };
            await updateStkRequest(orderId, update);
            const order = await findOrderByIdempotencyKey(pool, idempotencyKey);
            if (update.status === 'PAYMENT_REVIEW') {
                return res.status(202).json({ order, message: 'Payment outcome is not yet known. Check status before trying again.' });
            }
            return res.status(502).json({ order, error: error.message });
        }
        await updateStkRequest(orderId, push);
        await processStoredMpesaCallback(push.checkoutRequestId);
        const order = await findOrderByIdempotencyKey(pool, idempotencyKey);
        res.status(202).json({ order, message: push.customerMessage });
    } catch (error) {
        if (transactionOpen) await connection.rollback();
        if (error.statusCode || error.code === 'ER_DUP_ENTRY') {
            const order = await findOrderByIdempotencyKey(pool, idempotencyKey);
            if (order) {
                if (order.paymentMethod !== 'MPESA') {
                    return res.status(409).json({ error: 'This payment request key is already associated with another payment.' });
                }
                return res.status(order.status === 'PENDING' ? 202 : 200).json({ order });
            }
        }
        if (error.statusCode) return res.status(error.statusCode).json({ error: error.message });
        next(error);
    } finally {
        if (!connectionReleased) connection.release();
    }
});

async function processMpesaCallback(callback) {
    const checkoutRequestId = String(callback.CheckoutRequestID);
    const cached = rememberPendingMpesaCallback(callback);
    const connection = await pool.getConnection();
    try {
        await connection.beginTransaction();
        const [requests] = await connection.execute(
            'SELECT id, order_id, amount_minor, phone_number, merchant_request_id, status FROM stk_requests WHERE checkout_request_id = ? FOR UPDATE',
            [checkoutRequestId]
        );
        if (!requests.length) {
            await connection.commit();
            return cached ? 'PENDING' : 'CACHE_FULL';
        }
        const request = requests[0];
        const [orders] = await connection.execute(
            'SELECT status FROM pos_orders WHERE id = ? FOR UPDATE',
            [request.order_id]
        );
        if (!orders.length || request.status !== 'PENDING' ||
            !['PENDING', 'PAYMENT_REVIEW'].includes(orders[0].status)) {
            await connection.commit();
            pendingMpesaCallbacks.delete(checkoutRequestId);
            return 'PROCESSED';
        }

        const outcome = interpretStkCallback(callback, {
            amountMinor: Number(request.amount_minor),
            phoneNumber: request.phone_number,
            merchantRequestId: request.merchant_request_id,
        });
        if (outcome.status === 'REVIEW') {
            await connection.execute(
                `UPDATE pos_orders SET status = 'PAYMENT_REVIEW' WHERE id = ?`,
                [request.order_id]
            );
            await connection.execute(
                `UPDATE stk_requests SET result_code = ?, result_desc = ?
                 WHERE id = ?`,
                [outcome.resultCode, outcome.resultDescription, request.id]
            );
            await connection.commit();
            pendingMpesaCallbacks.delete(checkoutRequestId);
            return 'PROCESSED';
        }

        if (outcome.status === 'SUCCESS') {
            const [items] = await connection.execute(
                'SELECT product_id, quantity FROM pos_order_items WHERE order_id = ?',
                [request.order_id]
            );
            for (const item of items) {
                if (item.product_id) {
                    await connection.execute(
                        'UPDATE pos_products SET sold_today = sold_today + ? WHERE id = ?',
                        [item.quantity, item.product_id]
                    );
                }
            }
            await connection.execute(
                `UPDATE pos_orders SET status = 'COMPLETED', mpesa_receipt = ? WHERE id = ?`,
                [outcome.receipt, request.order_id]
            );
            await connection.execute(
                `UPDATE stk_requests
                 SET status = 'SUCCESS', mpesa_receipt = ?, result_code = ?, result_desc = ?, completed_at = CURRENT_TIMESTAMP
                 WHERE id = ?`,
                [outcome.receipt, outcome.resultCode, outcome.resultDescription, request.id]
            );
        } else {
            const [items] = await connection.execute(
                'SELECT product_id, quantity FROM pos_order_items WHERE order_id = ?',
                [request.order_id]
            );
            for (const item of items) {
                if (item.product_id) {
                    await connection.execute(
                        'UPDATE pos_products SET stock = stock + ? WHERE id = ?',
                        [item.quantity, item.product_id]
                    );
                }
            }
            await connection.execute(
                `UPDATE pos_orders SET status = 'FAILED' WHERE id = ?`,
                [request.order_id]
            );
            await connection.execute(
                `UPDATE stk_requests
                 SET status = 'FAILED', result_code = ?, result_desc = ?, completed_at = CURRENT_TIMESTAMP
                 WHERE id = ?`,
                [outcome.resultCode, outcome.resultDescription, request.id]
            );
        }
        await connection.commit();
        pendingMpesaCallbacks.delete(checkoutRequestId);
        return 'PROCESSED';
    } catch (error) {
        await connection.rollback();
        throw error;
    } finally {
        connection.release();
    }
}

async function processStoredMpesaCallback(checkoutRequestId) {
    const cached = pendingMpesaCallbacks.get(checkoutRequestId);
    if (!cached) return;
    if (Date.now() - cached.receivedAt > MPESA_CALLBACK_CACHE_TTL_MS) {
        pendingMpesaCallbacks.delete(checkoutRequestId);
        return;
    }
    await processMpesaCallback(cached.callback);
}

app.post('/api/mpesa/callback', async (req, res, next) => {
    const callback = req.body?.Body?.stkCallback;
    if (isMpesaCallbackRateLimited(req)) {
        res.set('Retry-After', '60');
        return res.status(429).json({ error: 'Too many M-Pesa callbacks.' });
    }
    if (typeof callback?.CheckoutRequestID !== 'string' ||
        !callback.CheckoutRequestID ||
        callback.CheckoutRequestID.length > 100 ||
        typeof callback.MerchantRequestID !== 'string' ||
        !callback.MerchantRequestID) {
        return res.status(400).json({ error: 'Invalid M-Pesa callback.' });
    }
    try {
        const result = await processMpesaCallback(callback);
        if (result === 'CACHE_FULL') {
            res.set('Retry-After', '5');
            return res.status(503).json({ error: 'M-Pesa callback could not be queued. Please retry.' });
        }
        res.json({ Result: 'OK' });
    } catch (error) {
        next(error);
    }
});

app.get('/api/orders/:id/payment-status', requireAuth, async (req, res, next) => {
    try {
        const [rows] = await pool.execute(
            `SELECT idempotency_key FROM pos_orders WHERE id = ? AND created_by = ?`,
            [req.params.id, req.user.id]
        );
        if (!rows.length) return res.status(404).json({ error: 'Payment not found.' });
        const order = await findOrderByIdempotencyKey(pool, rows[0].idempotency_key);
        if (!order) return res.status(404).json({ error: 'Payment not found.' });
        res.json({ order });
    } catch (error) {
        next(error);
    }
});

app.post('/api/orders', requireAuth, async (req, res, next) => {
    const items = Array.isArray(req.body.items) ? req.body.items : [];
    const paymentMethod = String(req.body.paymentMethod || '').toUpperCase();
    const idempotencyKey = typeof req.body.idempotencyKey === 'string' ? req.body.idempotencyKey : '';
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(idempotencyKey)) {
        return res.status(400).json({ error: 'A valid payment request key is required.' });
    }
    if (!items.length || items.length > 100) return res.status(400).json({ error: 'Add at least one valid item.' });
    if (paymentMethod === 'MPESA') {
        return res.status(400).json({ error: 'Use the M-Pesa STK prompt to complete M-Pesa payments.' });
    }
    if (!['CASH', 'CARD'].includes(paymentMethod)) {
        return res.status(400).json({ error: 'Choose a valid payment method.' });
    }

    const connection = await pool.getConnection();
    try {
        await connection.beginTransaction();
        const existingOrder = await findOrderByIdempotencyKey(connection, idempotencyKey);
        if (existingOrder) {
            await connection.commit();
            if (existingOrder.paymentMethod !== paymentMethod) {
                return res.status(409).json({ error: 'This payment request key is already associated with another payment.' });
            }
            return res.json({ order: existingOrder });
        }
        let subtotalMinor = 0;
        const normalized = [];

        for (const item of items) {
            const quantity = Number(item.quantity);
            if (!item.id || !Number.isInteger(quantity) || quantity < 1 || quantity > 1000) {
                throw Object.assign(new Error('Invalid order item.'), { statusCode: 400 });
            }
            const [rows] = await connection.execute(
                'SELECT id, name, price_kes, stock FROM pos_products WHERE id = ? AND is_active = TRUE FOR UPDATE',
                [item.id]
            );
            if (!rows.length) throw Object.assign(new Error('A product is no longer available.'), { statusCode: 400 });
            if (rows[0].stock < quantity) throw Object.assign(new Error(`Not enough stock for ${rows[0].name}.`), { statusCode: 409 });
            const unitMinor = Math.round(Number(rows[0].price_kes) * 100);
            subtotalMinor += unitMinor * quantity;
            normalized.push({ id: rows[0].id, name: rows[0].name, quantity, unitMinor });
        }

        const taxMinor = Math.round(subtotalMinor * 0.16);
        const totalMinor = subtotalMinor + taxMinor;
        let cashTenderedMinor = null;
        let changeMinor = null;
        if (paymentMethod === 'CASH') {
            const parsedCash = Number(req.body.cashTendered);
            if (!Number.isFinite(parsedCash) || parsedCash < 0) {
                throw Object.assign(new Error('Enter the cash amount received.'), { statusCode: 400 });
            }
            cashTenderedMinor = Math.round(parsedCash * 100);
            if (cashTenderedMinor < totalMinor) {
                throw Object.assign(new Error('Cash received is less than the total amount.'), { statusCode: 400 });
            }
            changeMinor = cashTenderedMinor - totalMinor;
        }
        const orderId = crypto.randomUUID();
        const [orderInsert] = await connection.execute(
            `INSERT INTO pos_orders (id, idempotency_key, customer_name, subtotal_minor, tax_minor, total_minor, payment_method, cash_tendered_minor, change_minor, phone_number, created_by)
             VALUES (?, ?, 'Walk-in customer', ?, ?, ?, ?, ?, ?, ?, ?)`,
            [orderId, idempotencyKey, subtotalMinor, taxMinor, totalMinor, paymentMethod, cashTenderedMinor, changeMinor, req.body.phoneNumber || null, req.user.id]
        );

        for (const item of normalized) {
            await connection.execute(
                `INSERT INTO pos_order_items (order_id, product_id, product_name, quantity, unit_price_minor, line_total_minor)
                 VALUES (?, ?, ?, ?, ?, ?)`,
                [orderId, item.id, item.name, item.quantity, item.unitMinor, item.unitMinor * item.quantity]
            );
            await connection.execute(
                'UPDATE pos_products SET stock = stock - ?, sold_today = sold_today + ? WHERE id = ?',
                [item.quantity, item.quantity, item.id]
            );
        }
        await connection.commit();
        res.status(201).json({
            order: {
                id: orderId,
                receiptNumber: orderInsert.insertId,
                createdAt: new Date().toISOString(),
                subtotalMinor,
                taxMinor,
                totalMinor,
                roundingMinor: 0,
                paymentMethod,
                status: 'COMPLETED',
                mpesaReceipt: null,
                cashTenderedMinor,
                changeMinor,
                items: normalized.map((item) => ({
                    name: item.name,
                    quantity: item.quantity,
                    unitPriceMinor: item.unitMinor,
                    lineTotalMinor: item.unitMinor * item.quantity,
                })),
            }
        });
    } catch (error) {
        await connection.rollback();
        const existingOrder = await findOrderByIdempotencyKey(pool, idempotencyKey);
        if (existingOrder) {
            if (existingOrder.paymentMethod !== paymentMethod) {
                return res.status(409).json({ error: 'This payment request key is already associated with another payment.' });
            }
            return res.json({ order: existingOrder });
        }
        if (error.statusCode) return res.status(error.statusCode).json({ error: error.message });
        next(error);
    } finally {
        connection.release();
    }
});

app.get('/api/store/receipt', requireAuth, async (req, res, next) => {
    try {
        const [rows] = await pool.execute(
            'SELECT setting_value FROM pos_settings WHERE setting_key = ?',
            ['store']
        );
        res.json({ store: rows.length ? rows[0].setting_value : {} });
    } catch (error) {
        next(error);
    }
});

app.get('/api/sales', requireAuth, requireSectionAccess('TRANSACTIONS', 'ADMIN', 'SUPERVISOR'), async (req, res, next) => {
    try {
        const [summaryRows] = await pool.query(
            `SELECT COALESCE(SUM(CASE WHEN DATE(created_at) = CURDATE() AND status = 'COMPLETED' THEN total_minor ELSE 0 END), 0) gross,
                    COALESCE(SUM(CASE WHEN DATE(created_at) = DATE_SUB(CURDATE(), INTERVAL 1 DAY) AND status = 'COMPLETED' THEN total_minor ELSE 0 END), 0) yesterday_gross,
                    SUM(DATE(created_at) = CURDATE() AND status = 'COMPLETED') orders,
                    SUM(DATE(created_at) = CURDATE() AND status = 'REFUNDED') refunds
             FROM pos_orders WHERE created_at >= DATE_SUB(CURDATE(), INTERVAL 1 DAY)`
        );
        const [dailyRows] = await pool.query(
            `SELECT DATE_FORMAT(DATE(created_at), '%Y-%m-%d') AS sale_date, COALESCE(SUM(total_minor), 0) gross
             FROM pos_orders
             WHERE created_at >= DATE_SUB(CURDATE(), INTERVAL 6 DAY) AND status = 'COMPLETED'
             GROUP BY sale_date ORDER BY sale_date`
        );
        const [orders] = await pool.query(
            `SELECT o.id, o.receipt_number, o.customer_name, o.payment_method, o.total_minor,
                    o.cash_tendered_minor, o.change_minor, u.name AS cashier_name,
                    o.status, o.created_at, DATE_FORMAT(o.created_at, '%Y-%m-%d') AS sale_date,
                    COALESCE(SUM(i.quantity), 0) item_count
             FROM pos_orders o
             LEFT JOIN pos_order_items i ON i.order_id = o.id
             LEFT JOIN auth_users u ON u.id = o.created_by
             GROUP BY o.id
             ORDER BY o.created_at DESC LIMIT 100`
        );
        res.json({
            summary: {
                grossMinor: Number(summaryRows[0].gross),
                yesterdayGrossMinor: Number(summaryRows[0].yesterday_gross),
                orders: Number(summaryRows[0].orders),
                refunds: Number(summaryRows[0].refunds),
            },
            dailySales: dailyRows.map((row) => ({
                date: new Date(row.sale_date).toISOString().slice(0, 10),
                grossMinor: Number(row.gross),
            })),
            orders: orders.map((order) => ({
                id: `#${order.receipt_number}`,
                customer: order.customer_name,
                cashier: order.cashier_name || 'Former staff member',
                items: Number(order.item_count),
                payment: order.payment_method === 'MPESA' ? 'M-Pesa' : order.payment_method,
                total: Number(order.total_minor) / 100,
                cashTendered: order.cash_tendered_minor == null ? null : Number(order.cash_tendered_minor) / 100,
                change: order.change_minor == null ? null : Number(order.change_minor) / 100,
                date: order.sale_date,
                time: new Date(order.created_at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }),
                status: ({
                    PENDING: 'Pending',
                    PAYMENT_REVIEW: 'Payment review',
                    COMPLETED: 'Completed',
                    REFUNDED: 'Refunded',
                    FAILED: 'Failed',
                })[order.status] || 'Unknown',
            })),
        });
    } catch (error) {
        next(error);
    }
});

app.get('/api/settings/store', requireAuth, requireRole('ADMIN'), async (req, res, next) => {
    try {
        const [rows] = await pool.execute('SELECT setting_value FROM pos_settings WHERE setting_key = ?', ['store']);
        res.json({ store: rows.length ? rows[0].setting_value : {} });
    } catch (error) {
        next(error);
    }
});

app.put('/api/settings/store', requireAuth, requireRole('ADMIN'), async (req, res, next) => {
    const store = req.body.store || {};
    const allowed = ['name', 'email', 'phone', 'address'];
    const value = Object.fromEntries(allowed.map((key) => [key, typeof store[key] === 'string' ? store[key].trim().slice(0, 200) : '']));
    if (!value.name || value.email.length > 254) return res.status(400).json({ error: 'Enter a valid store name and email.' });
    try {
        await pool.execute(
            'INSERT INTO pos_settings (setting_key, setting_value) VALUES (?, ?) ON DUPLICATE KEY UPDATE setting_value = VALUES(setting_value)',
            ['store', JSON.stringify(value)]
        );
        res.json({ store: value });
    } catch (error) {
        next(error);
    }
});

app.get('/api/admin/staff', requireAuth, requireRole('ADMIN'), async (req, res, next) => {
    try {
        const [rows] = await pool.execute(
            `SELECT u.id, u.name, u.email, u.role, u.is_active, u.created_at,
                    (SELECT GROUP_CONCAT(p.section)
                     FROM auth_user_permissions p
                     WHERE p.user_id = u.id) AS permission_sections
             FROM auth_users u ORDER BY u.created_at DESC`
        );
        res.json({ staff: rows.map((row) => ({
            ...row,
            permissions: row.permission_sections ? row.permission_sections.split(',') : [],
        })) });
    } catch (error) {
        next(error);
    }
});

app.post('/api/admin/staff', requireAuth, requireRole('ADMIN'), async (req, res, next) => {
    const name = typeof req.body.name === 'string' ? req.body.name.trim() : '';
    const email = typeof req.body.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const password = typeof req.body.password === 'string' ? req.body.password : '';
    const role = req.body.role;
    if (!name || name.length > 100 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) {
        return res.status(400).json({ error: 'Enter a name and a valid email address.' });
    }
    if (password.length < 12 || password.length > 256) {
        return res.status(400).json({ error: 'Password must be at least 12 characters.' });
    }
    if (!['SUPERVISOR', 'CASHIER'].includes(role)) {
        return res.status(400).json({ error: 'Choose a valid staff role.' });
    }

    try {
        const passwordHash = await hashPassword(password);
        const [result] = await pool.execute(
            'INSERT INTO auth_users (id, name, email, password_hash, role) VALUES (UUID(), ?, ?, ?, ?)',
            [name, email, passwordHash, role]
        );
        res.status(201).json({ created: result.affectedRows === 1 });
    } catch (error) {
        if (error.code === 'ER_DUP_ENTRY') return res.status(409).json({ error: 'An account with that email already exists.' });
        next(error);
    }
});

app.patch('/api/admin/staff/:id/status', requireAuth, requireRole('ADMIN'), async (req, res, next) => {
    if (req.params.id === req.user.id) {
        return res.status(400).json({ error: 'You cannot disable your own account.' });
    }
    if (typeof req.body.isActive !== 'boolean') {
        return res.status(400).json({ error: 'Choose a valid account status.' });
    }
    try {
        const [result] = await pool.execute(
            'UPDATE auth_users SET is_active = ? WHERE id = ? AND role != ?',
            [req.body.isActive, req.params.id, 'ADMIN']
        );
        if (!result.affectedRows) return res.status(404).json({ error: 'Staff account not found.' });
        res.json({ updated: true });
    } catch (error) {
        next(error);
    }
});

app.put('/api/admin/staff/:id/permissions', requireAuth, requireRole('ADMIN'), async (req, res, next) => {
    const allowedSections = ['INVENTORY', 'TRANSACTIONS'];
    const sections = req.body.sections;
    if (!Array.isArray(sections) || sections.some((section) => !allowedSections.includes(section))) {
        return res.status(400).json({ error: 'Choose valid cashier access areas.' });
    }
    const uniqueSections = [...new Set(sections)];
    const connection = await pool.getConnection();
    try {
        await connection.beginTransaction();
        const [users] = await connection.execute(
            'SELECT role FROM auth_users WHERE id = ? FOR UPDATE',
            [req.params.id]
        );
        if (!users.length) {
            await connection.rollback();
            return res.status(404).json({ error: 'Staff account not found.' });
        }
        if (users[0].role !== 'CASHIER') {
            await connection.rollback();
            return res.status(400).json({ error: 'Area access can only be customized for cashiers.' });
        }
        await connection.execute('DELETE FROM auth_user_permissions WHERE user_id = ?', [req.params.id]);
        for (const section of uniqueSections) {
            await connection.execute(
                'INSERT INTO auth_user_permissions (user_id, section) VALUES (?, ?)',
                [req.params.id, section]
            );
        }
        await connection.commit();
        res.json({ permissions: uniqueSections });
    } catch (error) {
        await connection.rollback();
        next(error);
    } finally {
        connection.release();
    }
});
app.use((error, req, res, next) => {
    console.error('API ERROR:', error);
    if (res.headersSent) return next(error);
    res.status(500).json({ error: 'The request could not be completed.' });
});

const PORT = process.env.PORT || 3001;
ensurePointOfSaleTables()
    .then(() => app.listen(PORT, () => console.log(`Server running on port ${PORT}`)))
    .catch((error) => {
        console.error('Startup failed:', error);
        process.exitCode = 1;
    });
