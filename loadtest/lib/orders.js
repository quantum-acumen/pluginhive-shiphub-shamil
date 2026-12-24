import { sleep } from 'k6';
import { Session, gql, gqlErrors } from './session.js';

// Fresh pending items for the test, made the way real orders are made: the
// admin creates orders through the api from each seller's catalog, and the
// api projects them into the sellers' item lists (order_status_view). The
// seeded orders cannot be used in AWS: MongoDB Atlas keeps them between
// deploys while PostgreSQL (sellers, items) is new each time, and a full
// replay of the view takes about 95 minutes.
const tags = { tags: { name: 'setup' } };

export async function createPendingOrders(publicKey, perSeller) {
    if (!perSeller) return { created: 0, sellers: 0 };
    const admin = new Session(__ENV.ADMIN_EMAIL || 'admin@shiphub.com', publicKey, 'ADMIN_PASSWORD');
    await admin.login();
    const res = gql(admin.token, 'query { catalogItems(limit: 100) { item_id seller_id } }', {}, tags);
    const error = gqlErrors(res);
    if (error) throw new Error(`catalogItems: ${error}`);
    const bySeller = {};
    for (const item of res.json('data.catalogItems')) (bySeller[item.seller_id] = bySeller[item.seller_id] || []).push(item.item_id);
    let created = 0;
    const sellers = Object.keys(bySeller).length;
    for (const items of Object.values(bySeller)) {
        for (let n = 0; n < perSeller; n++) {
            const order = gql(admin.token,
                'mutation($input: CreateOrderInput) { createOrder(input: $input) { id } }',
                { input: { customer: 'k6 load test', priority: 'normal', items: [{ item_id: items[n % items.length] }] } }, tags);
            if (!gqlErrors(order)) created++;
        }
    }
    return { created, sellers };
}

// Waits until the sellers' item lists show the new orders (a few seconds).
export function waitForPending(sellerSessions, query, minPerSeller, sellersExpected, seconds = 60) {
    const deadline = Date.now() + seconds * 1000;
    for (;;) {
        let ready = 0;
        for (const session of sellerSessions) {
            const r = gql(session.token, query, { f: { status: 'PENDING' }, limit: minPerSeller }, tags);
            if (!gqlErrors(r) && r.json('data.sellerItems.data').length >= minPerSeller) ready++;
        }
        if (ready >= sellersExpected || Date.now() > deadline) return ready;
        sleep(3);
    }
}
