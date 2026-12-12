require('dotenv').config();
const mysql = require('mysql2/promise');
const { hashPassword } = require('../auth');

async function main() {
    const name = process.env.ADMIN_NAME;
    const email = process.env.ADMIN_EMAIL;
    const password = process.env.ADMIN_PASSWORD;

    if (!name || !email || !password) {
        throw new Error('Set ADMIN_NAME, ADMIN_EMAIL, and ADMIN_PASSWORD in the environment.');
    }
    if (password.length < 12) {
        throw new Error('ADMIN_PASSWORD must be at least 12 characters.');
    }

    const pool = mysql.createPool({
        host: process.env.DB_HOST || 'localhost',
        user: process.env.DB_USER || 'root',
        password: process.env.DB_PASSWORD,
        database: process.env.DB_NAME || 'smart_pos',
        waitForConnections: true,
        connectionLimit: 2,
    });

    try {
        const [rows] = await pool.query('SELECT COUNT(*) AS count FROM auth_users WHERE role = ?', ['ADMIN']);
        if (Number(rows[0].count) > 0) {
            throw new Error('An admin account already exists. Use staff account management to add users.');
        }

        const passwordHash = await hashPassword(password);
        await pool.execute(
            'INSERT INTO auth_users (id, name, email, password_hash, role) VALUES (UUID(), ?, ?, ?, ?)',
            [name.trim(), email.trim().toLowerCase(), passwordHash, 'ADMIN']
        );
        console.log(`Created initial admin account for ${email.trim().toLowerCase()}.`);
    } finally {
        await pool.end();
    }
}

main().catch((error) => {
    console.error(`Admin setup failed: ${error.message}`);
    process.exitCode = 1;
});
