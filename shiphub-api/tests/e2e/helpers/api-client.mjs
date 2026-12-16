import assert from 'node:assert/strict';
import crypto from 'node:crypto';

const BASE_URL = (
    process.env.E2E_BASE_URL ?? 'http://127.0.0.1:3000'
).replace(/\/$/, '');

let accessToken;

// /auth/login expects the password RSA-OAEP (SHA-256) encrypted with the
// server's public key, as shiphub-web/src/utils/encryptPassword.ts does.
async function encryptPassword(password) {
    const keyResponse = await fetch(`${BASE_URL}/auth/public-key`, { method: 'POST' });
    const keyBody = await keyResponse.json();
    assert.equal(
        keyResponse.status,
        200,
        `Fetching public key failed: ${JSON.stringify(keyBody)}`
    );

    return crypto.publicEncrypt(
        {
            key: keyBody.publicKey,
            padding: crypto.constants.RSA_PKCS1_OAEP_PADDING,
            oaepHash: 'sha256',
        },
        Buffer.from(JSON.stringify({ password, ts: Date.now() })),
    ).toString('base64');
}

export async function loginSeller() {
    const response = await fetch(`${BASE_URL}/auth/login`, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
        },
        body: JSON.stringify({
            email: process.env.E2E_SELLER_EMAIL,
            password: await encryptPassword(process.env.E2E_SELLER_PASSWORD),
        }),
    });
    const body = await response.json();

    assert.equal(
        response.status,
        200,
        `Seller login failed: ${JSON.stringify(body)}`
    );

    accessToken = body.data.accessToken;

    assert.ok(accessToken, 'Login did not return an accessToken');

    return { accessToken }
}

export async function graphql(query, variables = {}) {
    assert.ok(accessToken, 'Call loginSeller() before GraphQL requests');

    const response = await fetch(`${BASE_URL}/graphql`, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${accessToken}`,
        },
        body: JSON.stringify({ query, variables }),
    });

    const body = await response.json();

    assert.equal(
        response.status,
        200,
        `GraphQL HTTP error: ${JSON.stringify(body)}`
    );

    assert.ok(
        !body.errors,
        `GraphQL errors: ${JSON.stringify(body.errors)}`
    );

    return body.data;
}

export function getApiUrl() {
    return BASE_URL;
}