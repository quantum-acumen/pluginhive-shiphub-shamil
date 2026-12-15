import { randomBytes, scrypt as scryptCallback, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import crypto from 'node:crypto';
import { config } from '../config/config.js'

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

function getPrivateKey(rawPrivateKey) {
    if (!rawPrivateKey) throw new Error('AUTH_PRIVATE_KEY_B64 is required');
    return Buffer.from(rawPrivateKey, 'base64').toString('utf8');
}

export const getPublicKey = (privateKey) =>
     crypto.createPublicKey(getPrivateKey(privateKey)).export({ type: 'spki', format: 'pem' });

export function decryptPassword(encryptedB64, privateKey) {
    const json = crypto.privateDecrypt(
        { key: getPrivateKey(privateKey), padding: crypto.constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256' },
        Buffer.from(encryptedB64, 'base64'),
    ).toString('utf8');

    const { password, ts } = JSON.parse(json);
    if (Math.abs(Date.now() - ts) > 60_000) throw new Error('Encrypted password expired');
    return password;
}