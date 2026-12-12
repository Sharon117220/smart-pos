const crypto = require('node:crypto');

function hashPassword(password) {
    return new Promise((resolve, reject) => {
        const salt = crypto.randomBytes(16);
        crypto.scrypt(password, salt, 64, (error, derivedKey) => {
            if (error) return reject(error);
            resolve(`scrypt:${salt.toString('hex')}:${derivedKey.toString('hex')}`);
        });
    });
}

function verifyPassword(password, storedHash) {
    const [algorithm, saltHex, keyHex] = String(storedHash).split(':');
    if (algorithm !== 'scrypt' || !saltHex || !keyHex) return Promise.resolve(false);

    return new Promise((resolve, reject) => {
        crypto.scrypt(password, Buffer.from(saltHex, 'hex'), 64, (error, derivedKey) => {
            if (error) return reject(error);
            const expected = Buffer.from(keyHex, 'hex');
            resolve(expected.length === derivedKey.length && crypto.timingSafeEqual(expected, derivedKey));
        });
    });
}

function createSessionToken() {
    return crypto.randomBytes(32).toString('base64url');
}

function hashSessionToken(token) {
    return crypto.createHash('sha256').update(token).digest('hex');
}

module.exports = { hashPassword, verifyPassword, createSessionToken, hashSessionToken };
