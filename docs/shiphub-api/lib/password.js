import { randomBytes, scrypt as scryptCallback, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const scrypt = promisify(scryptCallback);
const KEY_LENGTH = 64;
const PARAMETERS = { N: 16384, r: 8, p: 1 };

export async function hashPassword(password) {
    if (typeof password !== 'string' || password.length < 12 || password.length > 256) {
        throw new TypeError('Password must contain between 12 and 256 characters');
    }
    const salt = randomBytes(16);
    const derived = await scrypt(password, salt, KEY_LENGTH, PARAMETERS);
    return `scrypt$${PARAMETERS.N}$${PARAMETERS.r}$${PARAMETERS.p}$${salt.toString('base64url')}$${derived.toString('base64url')}`;
}

export async function verifyPassword(password, encoded) {
    if (typeof password !== 'string' || typeof encoded !== 'string') return false;
    const [algorithm, n, r, p, saltText, hashText] = encoded.split('$');
    if (algorithm !== 'scrypt' || !/^\d+$/.test(n ?? '') || !/^\d+$/.test(r ?? '') || !/^\d+$/.test(p ?? '') || !saltText || !hashText) {
        return false;
    }
    try {
        const expected = Buffer.from(hashText, 'base64url');
        const actual = await scrypt(password, Buffer.from(saltText, 'base64url'), expected.length, {
        N: Number(n), r: Number(r), p: Number(p),
        });
        return expected.length === actual.length && timingSafeEqual(expected, actual);
    } catch {
        return false;
    }
}