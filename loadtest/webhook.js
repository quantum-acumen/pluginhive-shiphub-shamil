// Carrier webhook: Mock Express tracking scans for real shipments, signed the
// way shiphub-carrier signs them (HMAC-SHA256 of "<timestamp>.<raw body>"
// with the carrier's webhook secret). Only ShipHub's own mock carrier is
// impersonated; never a real carrier.
//
//   API_URL=... SELLER_PASSWORD=... MOCK_EXPRESS_WEBHOOK_SECRET=... PROFILE=smoke k6 run webhook.js
import http from 'k6/http';
import { check } from 'k6';
import k6crypto from 'k6/crypto';
import exec from 'k6/execution';
import { Rate } from 'k6/metrics';
import { API, PROFILE, SELLER_EMAILS, required } from './lib/config.js';
import { Session, fetchPublicKey, gql, gqlErrors } from './lib/session.js';
import { createPendingOrders, waitForPending } from './lib/orders.js';
import { scenarioFor, stressStep, thresholdsFor } from './lib/profiles.js';
import { summaryFor, TREND_STATS } from './lib/summary.js';

// Busiest expected traffic and targets: see loadtest/targets.md.
export const TARGET_RPS = Number(__ENV.TARGET_RPS || 3);
const TARGETS = { p95: 300, p99: 800, errorRate: 0.005 };
const MIN_SHIPMENTS = Number(__ENV.MIN_SHIPMENTS || 20);
const RUN_ID = __ENV.RUN_ID || `${Date.now()}`;
const CARRIER = 'MOCK_EXPRESS';

const webhookFailed = new Rate('webhook_failed');

export const options = {
    scenarios: { webhook: { ...scenarioFor(TARGET_RPS), exec: 'webhook' } },
    thresholds: thresholdsFor('webhook', TARGETS),
    summaryTrendStats: TREND_STATS,
    setupTimeout: '3m',
};

const SHIPPED = `query($f: SellerItemFilter, $limit: Int) {
  sellerItems(filters: $f, limit: $limit) {
    data { item_id shipment { shipmentReference carrier trackingNumber status } } } }`;
const GET_RATES = `mutation($input: ShippingRateInput!) {
  getShippingRates(input: $input) { results { carrier status rates { quoteId } } } }`;
const BUY = `mutation($input: PurchaseShippingLabelInput!) {
  purchaseShippingLabel(input: $input) { shipmentId trackingNumber status } }`;

function must(res, what) {
    const error = gqlErrors(res);
    if (error) throw new Error(`${what}: ${error}`);
    return res.json('data');
}

// Real Mock Express shipments of the seeded sellers. When there are fewer than
// MIN_SHIPMENTS, labels are bought for pending items (from ShipHub's own mock
// carrier) until there are enough, so every event names a real shipment.
export async function setup() {
    required('MOCK_EXPRESS_WEBHOOK_SECRET'); // fail early, never print it
    const publicKey = fetchPublicKey();
    const tags = { tags: { name: 'setup' } };
    const shipments = [];
    const sessions = [];
    for (const email of SELLER_EMAILS) {
        const session = new Session(email, publicKey);
        await session.login();
        sessions.push(session);
        const data = must(gql(session.token, SHIPPED, { f: { carrier: CARRIER }, limit: 50 }, tags), `shipments of ${email}`);
        for (const item of data.sellerItems.data) {
            const s = item.shipment;
            if (s && s.carrier === CARRIER && s.shipmentReference) {
                shipments.push({ reference: s.shipmentReference, trackingNumber: s.trackingNumber });
            }
        }
    }
    // sellerItems is a read model updated after the purchase, so a bought item
    // stays PENDING there for a few seconds: each item is tried once only.
    let bought = 0;
    if (shipments.length < MIN_SHIPMENTS) {
        // Pending items to buy labels for, made by the admin like real orders.
        const perSeller = Math.ceil((MIN_SHIPMENTS - shipments.length) / 3) + 2;
        const orders = await createPendingOrders(publicKey, perSeller);
        if (orders.created) waitForPending(sessions, SHIPPED, perSeller, orders.sellers);
    }
    const tried = new Set();
    const skips = [];
    for (let round = 0; shipments.length < MIN_SHIPMENTS && round < 8; round++) {
        for (const session of sessions) {
            if (shipments.length >= MIN_SHIPMENTS) break;
            const pending = must(gql(session.token, SHIPPED, { f: { status: 'PENDING' }, limit: 20 }, tags),
                'pending items').sellerItems.data;
            const item = pending.find((p) => !tried.has(p.item_id));
            if (!item) { skips.push(`${session.email}: no untried pending item (${pending.length} pending)`); continue; }
            tried.add(item.item_id);
            const rates = gql(session.token, GET_RATES, { input: { itemId: item.item_id } }, tags);
            if (gqlErrors(rates)) { skips.push(`${item.item_id}: rates ${gqlErrors(rates)}`); continue; }
            const quote = (rates.json('data.getShippingRates.results').find((r) => r.carrier === CARRIER) || {}).rates;
            if (!quote || !quote.length) { skips.push(`${item.item_id}: no ${CARRIER} quote`); continue; }
            const res = gql(session.token, BUY,
                { input: { quoteId: quote[0].quoteId, idempotencyKey: `k6-${RUN_ID}-${item.item_id}` } }, tags);
            const error = gqlErrors(res);
            if (error) {
                console.warn(`label for ${item.item_id}: ${error}`);
                continue;
            }
            const label = res.json('data.purchaseShippingLabel');
            shipments.push({ reference: label.shipmentId, trackingNumber: label.trackingNumber });
            bought++;
        }
    }
    if (skips.length) console.warn(`setup skipped ${skips.length}: ${skips.slice(0, 8).join('; ')}`);
    if (shipments.length < MIN_SHIPMENTS) {
        throw new Error(`only ${shipments.length} ${CARRIER} shipments (${bought} bought), need ${MIN_SHIPMENTS}`);
    }
    // The same data on every run (Day 43 review): exactly MIN_SHIPMENTS, the
    // first by shipment reference, however many exist. The fingerprint in the
    // log shows two runs used the same set.
    const used = shipments.sort((a, b) => String(a.reference).localeCompare(String(b.reference))).slice(0, MIN_SHIPMENTS);
    const fingerprint = k6crypto.sha256(used.map((s) => s.reference).join(','), 'hex').slice(0, 12);
    console.log(`webhook ${PROFILE}: ${used.length} of ${shipments.length} ${CARRIER} shipments (${bought} bought in setup), `
        + `dataset ${fingerprint}, run ${RUN_ID}`);
    return { shipments: used };
}

// Mid-journey scans: carriers send many of these per shipment, between hubs.
const SCANS = [
    ['AT_TRANSIT_HUB', 'IN_TRANSIT', 'Shipment is in transit'],
    ['IN_TRANSIT', 'AT_TRANSIT_HUB', 'Shipment arrived at transit hub'],
];

export function webhook(data) {
    const i = exec.scenario.iterationInTest;
    const shipment = data.shipments[i % data.shipments.length];
    const [previous, current, description] = SCANS[Math.floor(i / data.shipments.length) % SCANS.length];
    const step = stressStep();
    const eventId = crypto.randomUUID();

    const body = JSON.stringify({
        event_id: eventId,
        event_type: 'shipment.status_changed',
        carrier: CARRIER,
        occurred_at: new Date().toISOString(),
        data: {
            tracking_number: shipment.trackingNumber,
            reference: shipment.reference,
            previous_status: previous,
            current_status: current,
            description,
        },
    });
    const timestamp = String(Math.floor(Date.now() / 1000));
    const signature = k6crypto.hmac('sha256', __ENV.MOCK_EXPRESS_WEBHOOK_SECRET, `${timestamp}.${body}`, 'hex');

    const res = http.post(`${API}/webhooks/carriers`, body, {
        tags: { name: 'webhook', step },
        responseCallback: http.expectedStatuses(202),
        headers: {
            'content-type': 'application/json',
            'x-carrier-event-id': eventId,
            'x-carrier-timestamp': timestamp,
            'x-carrier-signature': `sha256=${signature}`,
            'x-correlation-id': `k6-webhook-${RUN_ID}-${i}`,
        },
    });
    const ok = check(res, { 'webhook: accepted (202)': (r) => r.status === 202 });
    if (!ok && res.status !== 429) console.warn(`webhook ${shipment.reference}: HTTP ${res.status}`);
    webhookFailed.add(!ok, { step });
}

export const handleSummary = summaryFor('webhook');
