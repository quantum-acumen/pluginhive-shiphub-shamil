// Rates: logged-in sellers ask for shipping rates on their own pending items,
// as the web app's "Get rates" button does. The carriers behind the api are
// ShipHub's own mock carriers; never point this at a real carrier.
//
//   API_URL=http://localhost:3000 SELLER_PASSWORD=... PROFILE=smoke k6 run rates.js
import { check } from 'k6';
import exec from 'k6/execution';
import { Rate } from 'k6/metrics';
import { PROFILE } from './lib/config.js';
import { SELLER_EMAILS } from './lib/config.js';
import { Session, fetchPublicKey, gql, gqlErrors } from './lib/session.js';
import { createPendingOrders, waitForPending } from './lib/orders.js';
import { scenarioFor, stressStep, thresholdsFor } from './lib/profiles.js';
import { summaryFor, TREND_STATS } from './lib/summary.js';

// Busiest expected traffic and targets: see loadtest/targets.md.
export const TARGET_RPS = Number(__ENV.TARGET_RPS || 2);
const TARGETS = { p95: 800, p99: 1500, errorRate: 0.01 };
const ITEMS_PER_SELLER = 40;
// Orders the admin creates in setup for each seller (0 = use what is there).
const ORDERS_PER_SELLER = Number(__ENV.ORDERS_PER_SELLER ?? 15);
const RUN_ID = __ENV.RUN_ID || `${Date.now()}`;

const ratesFailed = new Rate('rates_failed');
const ratesPartial = new Rate('rates_partial'); // one carrier answered, the other did not

export const options = {
    scenarios: { rates: { ...scenarioFor(TARGET_RPS), exec: 'rates' } },
    thresholds: thresholdsFor('rates', TARGETS),
    summaryTrendStats: TREND_STATS,
    setupTimeout: '2m',
};

const SELLER_ITEMS = `query($f: SellerItemFilter, $limit: Int) {
  sellerItems(filters: $f, limit: $limit) { data { item_id status pickUpAdress { pincode } } } }`;
const GET_RATES = `mutation($input: ShippingRateInput!) {
  getShippingRates(input: $input) { results { carrier status rates { quoteId } } } }`;

// Each seller with the pending items it really owns and can really ship: the
// carriers serve only some pincodes, so setup asks for rates once per pickup
// pincode and keeps the items whose pickup address got a quote. A pincode
// no carrier serves is a correct "no rates" answer, not a failure under load.
export async function setup() {
    const publicKey = fetchPublicKey();
    const tags = { tags: { name: 'setup' } };
    const sellers = [];
    const served = {}; // pickup pincode -> a carrier quoted it
    const skipped = new Set();
    const logins = [];
    for (const email of SELLER_EMAILS) {
        const session = new Session(email, publicKey);
        await session.login();
        logins.push(session);
    }
    const orders = await createPendingOrders(publicKey, ORDERS_PER_SELLER);
    if (orders.created) waitForPending(logins, SELLER_ITEMS, Math.min(ORDERS_PER_SELLER, ITEMS_PER_SELLER), orders.sellers);
    for (const session of logins) {
        const email = session.email;
        const res = gql(session.token, SELLER_ITEMS, { f: { status: 'PENDING' }, limit: ITEMS_PER_SELLER }, tags);
        const error = gqlErrors(res);
        if (error) throw new Error(`sellerItems for ${email}: ${error}`);
        const items = [];
        for (const item of res.json('data.sellerItems.data')) {
            const pincode = item.pickUpAdress && item.pickUpAdress.pincode;
            if (!pincode) continue;
            if (served[pincode] === undefined) {
                const probe = gql(session.token, GET_RATES, { input: { itemId: item.item_id } }, tags);
                served[pincode] = !gqlErrors(probe)
                    && (probe.json('data.getShippingRates.results') || []).some((r) => r.rates && r.rates.length);
            }
            if (served[pincode]) items.push(item.item_id);
            else skipped.add(pincode);
        }
        if (items.length) sellers.push({ email, items });
    }
    // Every VU's sessions are logged in here, before the measured window: a
    // login is a deliberately slow scrypt hash, and VUs logging in mid-test
    // (when k6 adds VUs because the api slowed) made a login storm that the
    // test itself caused. During the test each VU only renews its tokens.
    const scenario = exec.test.options.scenarios.rates;
    const maxVUs = scenario.maxVUs || scenario.preAllocatedVUs || 4;
    const pool = [];
    for (let vu = 0; vu < maxVUs; vu++) {
        const row = [];
        for (const seller of sellers) {
            const session = new Session(seller.email, publicKey);
            await session.login();
            row.push(session.toJSON());
        }
        pool.push(row);
    }
    if (!sellers.length) throw new Error('no seller has pending items a carrier serves: seed the database first');
    console.log(`rates ${PROFILE}: ${orders.created} orders created for ${orders.sellers} sellers, ${maxVUs} VUs x ${sellers.length} sellers logged in before the test, ${sellers.map((s) => s.items.length).join('/')} shippable pending items`
        + ` (pickup pincodes no carrier serves, left out: ${[...skipped].join(', ') || 'none'}), run ${RUN_ID}`);
    return { publicKey, sellers, pool };
}

// One session per seller per VU, like a seller's open browser tab.
const sessions = {};

export async function rates(data) {
    const i = exec.scenario.iterationInTest;
    const s = i % data.sellers.length;
    const seller = data.sellers[s];
    const itemId = seller.items[Math.floor(i / data.sellers.length) % seller.items.length];
    const step = stressStep();

    if (!sessions[seller.email]) {
        const saved = data.pool[(exec.vu.idInTest - 1) % data.pool.length][s];
        sessions[seller.email] = Session.restore(saved, data.publicKey);
    }
    let token;
    try {
        token = await sessions[seller.email].accessToken();
    } catch (error) {
        // Could not log in or renew: the seller cannot get rates at all.
        console.warn(String(error.message));
        // A fresh login next time: the setup session's refresh token is used up.
        sessions[seller.email] = new Session(seller.email, data.publicKey);
        ratesFailed.add(true, { step });
        return;
    }

    const res = gql(token, GET_RATES, { input: { itemId } }, {
        tags: { name: 'rates', step },
        headers: { 'x-correlation-id': `k6-rates-${RUN_ID}-${i}` },
    });
    const error = gqlErrors(res);
    const results = error ? [] : res.json('data.getShippingRates.results') || [];
    const quoted = results.filter((r) => r.rates && r.rates.length);
    const ok = check(res, {
        'rates: no error': () => !error,
        'rates: at least one carrier quoted': () => quoted.length > 0,
    });
    if (!ok) {
        const why = error || `no quote (${results.map((r) => `${r.carrier} ${r.status}`).join(', ') || 'no carriers'})`;
        console.warn(`rates ${itemId}: ${why}`);
    }
    ratesFailed.add(!ok, { step });
    if (ok) ratesPartial.add(quoted.length < results.length, { step });
}

export const handleSummary = summaryFor('rates');
