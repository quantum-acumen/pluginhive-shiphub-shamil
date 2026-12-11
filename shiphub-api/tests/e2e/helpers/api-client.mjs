import assert from 'node:assert/strict';

const BASE_URL = (
    process.env.E2E_BASE_URL ?? 'http://127.0.0.1:3000'
).replace(/\/$/, '');

let accessToken;

export async function loginSeller() {
    const response = await fetch(`${BASE_URL}/auth/login`, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
        },
        body: JSON.stringify({
            email: process.env.E2E_SELLER_EMAIL,
            password: process.env.E2E_SELLER_PASSWORD,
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