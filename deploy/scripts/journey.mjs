// Day 41 journey through every service, with one correlation ID:
//   admin creates an order (api)
//   -> the seller buys a label (api -> carrier, label in S3, events on SQS)
//   -> tracking history (SQS -> tracking-worker -> tracking-api)
//   -> a carrier status update (carrier-worker -> api webhook -> SQS -> api-worker)
//
// Run by verify.sh journey, which reads the passwords from SSM. Environment:
//   API_URL, ADMIN_EMAIL, ADMIN_PASSWORD, SELLER_EMAIL, SELLER_PASSWORD
//   CARRIER (default MOCK_EXPRESS), WAIT_SECONDS (default 300)
// Prints the correlation ID on the last line (CORRELATION_ID=...). Never
// prints a password or a token.
import { publicEncrypt, constants, randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';

const API = (process.env.API_URL ?? '').replace(/\/$/, '');
const CARRIER = process.env.CARRIER ?? 'MOCK_EXPRESS';
const WAIT_SECONDS = Number(process.env.WAIT_SECONDS ?? 300);
for (const name of ['API_URL', 'ADMIN_EMAIL', 'ADMIN_PASSWORD', 'SELLER_EMAIL', 'SELLER_PASSWORD']) {
    if (!process.env[name]) throw new Error(`${name} is not set`);
}

const correlationId = `day41-${randomUUID()}`;
const step = (text) => console.log(`\n[${new Date().toISOString()}] ${text}`);

// /auth/login expects the password RSA-OAEP (SHA-256) encrypted with the
// API's public key, as the web app does.
// The auth routes are rate limited: on 429 wait as long as Retry-After says.
async function authFetch(url, init) {
    for (let attempt = 1; ; attempt++) {
        const res = await fetch(url, init);
        if (res.status !== 429 || attempt === 5) return res;
        const seconds = Number(res.headers.get('retry-after')) || 30;
        console.log(`  auth rate limit, waiting ${seconds}s`);
        await sleep(seconds * 1000);
    }
}

async function login(email, password) {
    const keyRes = await authFetch(`${API}/auth/public-key`, { method: 'POST' });
    if (!keyRes.ok) throw new Error(`public key: HTTP ${keyRes.status}`);
    const { publicKey } = await keyRes.json();
    const encrypted = publicEncrypt(
        { key: publicKey, padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256' },
        Buffer.from(JSON.stringify({ password, ts: Date.now() })),
    ).toString('base64');
    const res = await authFetch(`${API}/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-correlation-id': correlationId },
        body: JSON.stringify({ email, password: encrypted }),
    });
    if (!res.ok) throw new Error(`login ${email}: HTTP ${res.status}`);
    return (await res.json()).data; // { accessToken, user }
}

// Access tokens are short-lived: log in again on 401.
function client(email, password) {
    let token = null;
    return async function gql(query, variables = {}, retried = false) {
        token ??= (await login(email, password)).accessToken;
        const res = await fetch(`${API}/graphql`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${token}`,
                'x-correlation-id': correlationId,
                'idempotency-key': randomUUID(),
            },
            body: JSON.stringify({ query, variables }),
        });
        if (res.status === 401 && !retried) {
            token = null;
            return gql(query, variables, true);
        }
        const echoed = res.headers.get('x-correlation-id');
        if (echoed !== correlationId) throw new Error(`API did not echo the correlation ID (got ${echoed})`);
        const body = await res.json();
        if (body.errors) throw new Error(JSON.stringify(body.errors));
        return body.data;
    };
}

const admin = client(process.env.ADMIN_EMAIL, process.env.ADMIN_PASSWORD);
const seller = client(process.env.SELLER_EMAIL, process.env.SELLER_PASSWORD);

console.log(`correlation ID: ${correlationId}`);

step(`1. admin creates an order with one of ${process.env.SELLER_EMAIL}'s catalog items`);
// The login response carries the seller ID; catalog items carry the seller_id that owns them.
const { sellerId } = (await login(process.env.SELLER_EMAIL, process.env.SELLER_PASSWORD)).user;
const { catalogItems } = await admin('query { catalogItems(limit: 100) { item_id name seller_id } }');
const item = catalogItems.find((i) => String(i.seller_id) === String(sellerId));
if (!item) {
    const owners = [...new Set(catalogItems.map((i) => i.seller_id))].join(', ');
    throw new Error(`seller ${sellerId} has no catalog items (sellers with items: ${owners || 'none, run deploy.sh seed'})`);
}
const { createOrder: order } = await admin(
    'mutation($input: CreateOrderInput) { createOrder(input: $input) { id status } }',
    { input: { customer: 'Day 41 journey', priority: 'normal', items: [{ item_id: item.item_id }] } },
);
console.log(`order ${order.id} (${order.status}), item "${item.name}"`);

step('2. seller gets rates and buys a label (api -> carrier; label to S3; events to SQS)');
// sellerItems reads the order_status_view read model, which the api projects
// asynchronously after createOrder (a few seconds of lag), so poll for it.
// The projector adds the item first and sets its status in a second write;
// in between, the non-null SellerItem.status makes the query error: retry that too.
let orderItem;
for (const viewDeadline = Date.now() + 30_000; ;) {
    try {
        const { sellerItems } = await seller(
            'query($f: SellerItemFilter) { sellerItems(filters: $f, limit: 10) { data { item_id status } } }',
            { f: { orderId: order.id } },
        );
        orderItem = sellerItems.data[0];
    } catch (error) {
        if (!String(error.message).includes('SellerItem.status') || Date.now() > viewDeadline) throw error;
    }
    if (orderItem || Date.now() > viewDeadline) break;
    await new Promise((r) => setTimeout(r, 2000));
}
if (!orderItem) throw new Error(`order ${order.id} is not in the seller's items after 30s (order_status_view projection)`);
const { getShippingRates } = await seller(
    'mutation($input: ShippingRateInput!) { getShippingRates(input: $input) { results { carrier status rates { quoteId } } } }',
    { input: { itemId: orderItem.item_id } },
);
const quote = getShippingRates.results.find((r) => r.carrier === CARRIER)?.rates?.[0];
if (!quote) throw new Error(`no ${CARRIER} quote: ${JSON.stringify(getShippingRates.results)}`);
const { purchaseShippingLabel: label } = await seller(
    'mutation($input: PurchaseShippingLabelInput!) { purchaseShippingLabel(input: $input) { id shipmentId status } }',
    { input: { quoteId: quote.quoteId, idempotencyKey: `day41-${randomUUID()}` } },
);
console.log(`shipment ${label.id}, reference ${label.shipmentId}, status ${label.status}`);

step(`3. waiting up to ${WAIT_SECONDS}s for tracking history and a carrier status update`);
const TRACKING = 'query($id: ID!) { shipmentTracking(shipmentId: $id) { status historySource events { status occurredAt } } }';
const deadline = Date.now() + WAIT_SECONDS * 1000;
let tracking;
let sawTrackingService = false;
let sawCarrierUpdate = false;
while (Date.now() < deadline && !(sawTrackingService && sawCarrierUpdate)) {
    tracking = (await seller(TRACKING, { id: label.id })).shipmentTracking;
    sawTrackingService ||= tracking.historySource === 'TRACKING_SERVICE' && tracking.events.length > 0;
    // The label starts as LABEL_CREATED; any later status came from a carrier webhook.
    sawCarrierUpdate ||= tracking.status !== label.status;
    console.log(`  status ${tracking.status}, ${tracking.events.length} events from ${tracking.historySource}`);
    if (!(sawTrackingService && sawCarrierUpdate)) await sleep(10_000);
}
console.log(`events: ${tracking.events.map((e) => e.status).join(' -> ')}`);

step('Result');
console.log(`  order created by the api:                      yes`);
console.log(`  label bought from ${CARRIER}:              yes`);
console.log(`  history served by the Tracking Service:        ${sawTrackingService ? 'yes' : 'NO'}`);
console.log(`  carrier status update reached the api:         ${sawCarrierUpdate ? 'yes' : 'NO'}`);
console.log(`CORRELATION_ID=${correlationId}`);
process.exitCode = sawTrackingService && sawCarrierUpdate ? 0 : 1;
