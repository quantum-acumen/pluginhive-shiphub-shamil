// Live cross-service test. Needs the Docker stack (API on 3000, tracking on 3001,
// both queues configured). Skipped unless E2E_BASE_URL and E2E_ITEM_ID are set.
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

const API = (process.env.E2E_BASE_URL ?? '').replace(/\/$/, '');
const TRACKING = (process.env.E2E_TRACKING_URL ?? 'http://127.0.0.1:3001').replace(/\/$/, '');
const ready = API && process.env.E2E_ITEM_ID && process.env.E2E_SELLER_EMAIL && process.env.E2E_SELLER_PASSWORD;
const skip = ready ? false : 'set E2E_BASE_URL, E2E_ITEM_ID, E2E_SELLER_EMAIL, E2E_SELLER_PASSWORD';

const CARRIER = process.env.E2E_CARRIER_CODE ?? 'MOCK_EXPRESS';
const RATES = `mutation($input: ShippingRateInput!){ getShippingRates(input:$input){ results{ carrier status rates{ quoteId } } } }`;
const BUY = `mutation($input: PurchaseShippingLabelInput!){ purchaseShippingLabel(input:$input){ id shipmentId status } }`;

test('both services are healthy', { skip }, async () => {
    assert.equal((await fetch(`${API}/health`)).status, 200);
    assert.equal((await fetch(`${TRACKING}/health`)).status, 200);
});

test('label purchase reaches the tracking service with the same correlation id', { skip, timeout: 90_000 }, async () => {
    const correlationId = `e2e-${randomUUID()}`;

    const login = await fetch(`${API}/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: process.env.E2E_SELLER_EMAIL, password: process.env.E2E_SELLER_PASSWORD }),
    });
    const token = (await login.json()).data.accessToken;

    const gql = async (query, variables) => {
        const res = await fetch(`${API}/graphql`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}`, 'x-correlation-id': correlationId },
            body: JSON.stringify({ query, variables }),
        });
        assert.equal(res.headers.get('x-correlation-id'), correlationId, 'API must echo the correlation id');
        const body = await res.json();
        assert.ok(!body.errors, JSON.stringify(body.errors));
        return body.data;
    };

    const rates = await gql(RATES, { input: { itemId: process.env.E2E_ITEM_ID } });
    const quote = rates.getShippingRates.results.find((r) => r.carrier === CARRIER)?.rates?.[0];
    assert.ok(quote, `no ${CARRIER} rate`);

    const label = (await gql(BUY, { input: { quoteId: quote.quoteId, idempotencyKey: `e2e-${randomUUID()}` } })).purchaseShippingLabel;
    assert.ok(label.id);

    // Poll the tracking service (async: API -> SQS -> tracking worker -> its own DB).
    let events = [];
    for (let i = 0; i < 40 && events.length === 0; i++) {
        const res = await fetch(`${TRACKING}/internal/v1/shipments/${label.id}/tracking`);
        if (res.status === 200) events = (await res.json()).data?.events ?? [];
        if (events.length === 0) await new Promise((r) => setTimeout(r, 2000));
    }

    assert.ok(events.length > 0, 'tracking service never received the event');
    assert.ok(
        events.some((e) => (e.correlationId ?? e.correlation_id) === correlationId),
        `no event carried correlation id ${correlationId}: ${JSON.stringify(events)}`,
    );
});
