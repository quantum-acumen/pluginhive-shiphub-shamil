// Live cross-service test against the Docker stack (npm run test:stack).
// Flow: label purchase -> API publishes SHIPMENT.TRACKING_UPDATED -> SQS ->
// tracking-worker -> shiphub_tracking DB -> API reads it back from
// tracking-api for GraphQL shipmentTracking.
//
// Needs E2E_BASE_URL, E2E_ITEM_ID, E2E_SELLER_EMAIL, E2E_SELLER_PASSWORD.
// tracking-api is not published on the host, so everything goes through the
// API; the correlation ID is checked in the tracking-worker's logs.
// Set E2E_REQUIRE_CROSS_SERVICE=1 to fail instead of skip when not configured.
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID, publicEncrypt, constants } from 'node:crypto';
import { execFileSync } from 'node:child_process';

const API = (process.env.E2E_BASE_URL ?? '').replace(/\/$/, '');
const PROJECT = process.env.E2E_COMPOSE_PROJECT ?? 'shiphub_e2e';
const CARRIER = process.env.E2E_CARRIER_CODE ?? 'MOCK_EXPRESS';
const DOCKER_CONTROL = process.env.E2E_DOCKER_CONTROL !== '0';

const missing = ['E2E_BASE_URL', 'E2E_ITEM_ID', 'E2E_SELLER_EMAIL', 'E2E_SELLER_PASSWORD']
    .filter((name) => !process.env[name]);

if (missing.length && process.env.E2E_REQUIRE_CROSS_SERVICE === '1') {
    throw new Error(`cross-service e2e is required but not configured: ${missing.join(', ')}`);
}
const skip = missing.length ? `set ${missing.join(', ')}` : false;
const dockerSkip = skip || (!DOCKER_CONTROL && 'E2E_DOCKER_CONTROL=0');

const RATES = `mutation($input: ShippingRateInput!){ getShippingRates(input:$input){ results{ carrier status rates{ quoteId } } } }`;
const BUY = `mutation($input: PurchaseShippingLabelInput!){ purchaseShippingLabel(input:$input){ id shipmentId status } }`;
const PENDING_ITEMS = `query{ sellerItems(filters:{status:"PENDING"}, limit: 50){ data{ item_id } } }`;
const TRACKING = `query($id: ID!){ shipmentTracking(shipmentId:$id){ shipmentId status historySource events{ eventId status occurredAt } } }`;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function compose(...args) {
    // stderr piped, so compose's "Container ... Stopping" lines stay out of the test output.
    return execFileSync('docker', ['compose', '-p', PROJECT, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
}

// /auth/login expects the password RSA-OAEP (SHA-256) encrypted with the
// API's public key, as the web app does.
async function encryptPassword(password) {
    const res = await fetch(`${API}/auth/public-key`, { method: 'POST' });
    assert.equal(res.status, 200, 'fetching public key failed');
    const { publicKey } = await res.json();
    return publicEncrypt(
        { key: publicKey, padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256' },
        Buffer.from(JSON.stringify({ password, ts: Date.now() })),
    ).toString('base64');
}

async function login() {
    const res = await fetch(`${API}/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
            email: process.env.E2E_SELLER_EMAIL,
            password: await encryptPassword(process.env.E2E_SELLER_PASSWORD),
        }),
    });
    assert.equal(res.status, 200, 'seller login failed');
    return (await res.json()).data.accessToken;
}

// Access tokens live 90 seconds and the test polls for longer, so log in
// again when the API answers 401.
function graphql(correlationId) {
    let token = null;
    return async function gql(query, variables, retried = false) {
        token ??= await login();
        const res = await fetch(`${API}/graphql`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}`, 'x-correlation-id': correlationId },
            body: JSON.stringify({ query, variables }),
        });
        if (res.status === 401 && !retried) {
            token = null;
            return gql(query, variables, true);
        }
        assert.equal(res.headers.get('x-correlation-id'), correlationId, 'API must echo the correlation id');
        const body = await res.json();
        assert.ok(!body.errors, JSON.stringify(body.errors));
        assert.ok(body.data, `HTTP ${res.status} without GraphQL data: ${JSON.stringify(body)}`);
        return body.data;
    };
}

// One label per run, shared by the tests below.
let shipmentId;
let correlationId;

test('API is healthy', { skip }, async () => {
    assert.equal((await fetch(`${API}/health`)).status, 200);
});

test('label purchase reaches the Tracking Service and the API reads history from it', { skip, timeout: 120_000 }, async () => {
    correlationId = `e2e-${randomUUID()}`;
    const gql = graphql(correlationId);

    // Each run buys a label, and an item can have only one active shipment.
    // An item's status can stay PENDING after a label is bought, so try the
    // seller's PENDING items in turn (E2E_ITEM_ID first) until one books.
    const pending = (await gql(PENDING_ITEMS)).sellerItems.data.map((item) => String(item.item_id));
    const candidates = [...new Set([String(process.env.E2E_ITEM_ID), ...pending])];
    let label = null;
    for (const itemId of candidates) {
        try {
            const rates = await gql(RATES, { input: { itemId } });
            const quote = rates.getShippingRates.results.find((r) => r.carrier === CARRIER)?.rates?.[0];
            if (!quote) continue;
            label = (await gql(BUY, { input: { quoteId: quote.quoteId, idempotencyKey: `e2e-${randomUUID()}` } })).purchaseShippingLabel;
            console.log(`item: ${itemId}`);
            break;
        } catch (error) {
            if (!String(error.message).includes('already exists')) throw error;
        }
    }
    assert.ok(label, 'no item could be booked; reset the stack: docker compose -p shiphub_e2e down -v && npm run test:stack');
    shipmentId = label.id; // ShippingLabel.id is the shipment UUID (shipmentId is the reference)
    assert.ok(shipmentId, 'label purchase returned no shipment id');

    // Async path: API -> SQS -> tracking-worker -> its own DB. Poll the API
    // until it reports history served by the Tracking Service.
    let tracking;
    for (let i = 0; i < 45; i++) {
        tracking = (await gql(TRACKING, { id: shipmentId })).shipmentTracking;
        if (tracking.historySource === 'TRACKING_SERVICE' && tracking.events.length > 0) break;
        await sleep(2000);
    }

    console.log('shipmentTracking:', JSON.stringify(tracking));
    assert.equal(tracking.historySource, 'TRACKING_SERVICE', 'API never served history from the Tracking Service');
    assert.ok(tracking.events.length > 0, 'Tracking Service returned no events');
});

test('tracking-worker logged the same correlation id', { skip: dockerSkip, timeout: 30_000 }, async () => {
    assert.ok(correlationId, 'previous test did not run');
    const lines = compose('logs', '--no-color', 'tracking-worker')
        .split('\n')
        .filter((line) => line.includes(correlationId));
    console.log(`tracking-worker lines with ${correlationId}:\n${lines.join('\n')}`);
    assert.ok(lines.length > 0, `correlation id ${correlationId} not found in tracking-worker logs (the stack must run with LOG_LEVEL=info or debug)`);
});

test('API falls back to the order copy when the Tracking Service is down', { skip: dockerSkip, timeout: 180_000 }, async () => {
    assert.ok(shipmentId, 'previous test did not run');
    const gql = graphql(`e2e-fallback-${randomUUID()}`);

    compose('stop', 'tracking-api');
    try {
        const started = Date.now();
        const tracking = (await gql(TRACKING, { id: shipmentId })).shipmentTracking;
        console.log(`fallback answered in ${Date.now() - started}ms:`, JSON.stringify(tracking));
        assert.equal(tracking.historySource, 'ORDER_FALLBACK');
        assert.equal(tracking.shipmentId, shipmentId);
    } finally {
        compose('start', 'tracking-api');
        // Wait for the healthcheck so the stack is left healthy.
        for (let i = 0; i < 30; i++) {
            const id = compose('ps', '-q', 'tracking-api').trim();
            const health = execFileSync('docker', ['inspect', '-f', '{{.State.Health.Status}}', id], { encoding: 'utf8' }).trim();
            if (health === 'healthy') break;
            await sleep(2000);
        }
    }
});
