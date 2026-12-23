// Demo data for the seller orders search: realistic customer/product names,
// a mix of item statuses, carriers and tracking numbers, spread over 120 days.
// The regular seeder makes "Customer 1" / "Product 1-1", all PENDING, which
// says nothing about typo search or index selectivity.
//
// Adds orders DEMO-000001.. next to the existing ones (nothing else is
// touched) to the three places that hold them:
//   orders            (MongoDB, source of truth)
//   order_status_view (MongoDB read model: the database path of /search/orders)
//   OpenSearch orders (the free-text path)
// The read model and index docs are written in bulk in their final shape
// (same fields the projector/indexer produce) instead of replaying events
// one by one. Demo items have no Postgres shipment, so "View shipment" shows
// nothing for them.
//
//   docker compose exec -T api node scripts/seed-search-demo.js            # add (skips if present)
//   docker compose exec -T api node scripts/seed-search-demo.js --remove   # take them out again
import { connectToMongoDb, disconnectFromMongodb } from '../src/core/config/mongodb.js';
import { connectToPostgres, disconnectFromPostgres, postgresPool } from '../src/core/config/postgres.js';
import { Order } from '../src/modules/orders/models/order.model.js';
import { OrderStatusView } from '../src/modules/orders/read-model/orderStatusView.model.js';
import { ORDERS_INDEX, ensureOrdersIndex, isSearchEnabled, osRequest } from '../src/core/clients/opensearch.js';

const TOTAL = Number(process.env.DEMO_ORDERS ?? 15000);
const BATCH = 1000;
const DAYS = 120;
const PREFIX = 'DEMO-';

const FIRST = ['Priya', 'Arjun', 'Fatima', 'Rahul', 'Aisha', 'Vikram', 'Meera', 'Omar', 'Ananya', 'Karthik',
    'Zara', 'Nikhil', 'Sara', 'Imran', 'Divya', 'Rohan', 'Leila', 'Aditya', 'Neha', 'Yusuf', 'Kavya', 'Sameer',
    'Alice', 'Daniel', 'Sophia', 'Michael', 'Hannah', 'Lucas', 'Emma', 'Gabriel'];
const LAST = ['Raman', 'Sharma', 'Khan', 'Menon', 'Iyer', 'Patel', 'Nair', 'Rahman', 'Reddy', 'Fernandes',
    'Kapoor', 'Joseph', 'Thomas', 'Pillai', 'Varghese', 'Siddiqui', 'Mathew', 'Bose', 'Chopra', 'Das',
    'Smith', 'Johnson', 'Williams', 'Brown', 'Garcia', 'Miller'];
const ADJ = ['Steel', 'Ceramic', 'Bamboo', 'Leather', 'Cotton', 'Wireless', 'Wooden', 'Glass', 'Copper', 'Linen',
    'Portable', 'Vintage', 'Organic', 'Stainless', 'Woolen'];
const NOUN = [['Water Bottle', 'Home'], ['Coffee Mug', 'Home'], ['Desk Lamp', 'Home'], ['Backpack', 'Accessories'],
    ['Wallet', 'Accessories'], ['Headphones', 'Electronics'], ['Keyboard', 'Electronics'], ['Phone Stand', 'Electronics'],
    ['T-Shirt', 'Clothing'], ['Scarf', 'Clothing'], ['Notebook', 'Accessories'], ['Cutting Board', 'Home'],
    ['Speaker', 'Electronics'], ['Jacket', 'Clothing'], ['Plant Pot', 'Home'], ['Sunglasses', 'Accessories']];

// item status -> share of items (out of 100)
const STATUS_MIX = [['PENDING', 30], ['BOOKED', 10], ['IN_TRANSIT', 20], ['OUT_FOR_DELIVERY', 5],
    ['DELIVERED', 28], ['DELIVERY_ATTEMPT_FAILED', 2], ['RETURNED', 2], ['CANCELLED', 3]];
const CARRIERS = [['SWIFT_POST', 'SP'], ['MOCK_EXPRESS', 'ME']];

// Deterministic pseudo-random numbers: the same run makes the same data.
// mulberry32: 32-bit integer math, so it does not repeat after a few thousand draws.
let seed = 20261217;
const rand = () => {
    seed = (seed + 0x6D2B79F5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const pick = (list) => list[Math.floor(rand() * list.length)];
const hex = (n) => Array.from({ length: n }, () => Math.floor(rand() * 16).toString(16)).join('').toUpperCase();
const pickStatus = () => {
    let r = rand() * 100;
    for (const [status, share] of STATUS_MIX) if ((r -= share) < 0) return status;
    return 'PENDING';
};

function orderStatus(statuses) {
    const delivered = statuses.filter((s) => s === 'DELIVERED').length;
    const moving = statuses.filter((s) => !['PENDING', 'CANCELLED'].includes(s)).length;
    if (statuses.every((s) => s === 'CANCELLED')) return 'Cancelled';
    if (delivered === statuses.length) return 'Delivered';
    if (delivered > 0) return 'Partially Delivered';
    if (moving === statuses.length) return 'Shipped';
    if (moving > 0) return 'Partially Shipped';
    return 'Pending';
}

async function loadSellers() {
    const { rows } = await postgresPool.query(`
        SELECT s.seller_id, pa.address_id, pa.pickup_label, pa.address, pa.city, pa.pincode
        FROM sellers s JOIN pickup_addresses pa ON pa.seller_id = s.seller_id
        ORDER BY s.seller_id, pa.address_id`);
    const sellers = new Map();
    for (const r of rows) {
        if (!sellers.has(r.seller_id)) sellers.set(r.seller_id, []);
        sellers.get(r.seller_id).push(r);
    }
    if (!sellers.size) throw new Error('No sellers with pickup addresses: run npm run db:seed first');
    return [...sellers.entries()];
}

function makeOrder(n, sellers, now) {
    const orderId = `${PREFIX}${String(n).padStart(6, '0')}`;
    const createdAt = new Date(now - (n / TOTAL) * DAYS * 86_400_000 - Math.floor(rand() * 3_600_000));
    const customer = `${pick(FIRST)} ${pick(LAST)}`;
    const count = 1 + Math.floor(rand() * 3);

    const items = [];
    for (let j = 1; j <= count; j++) {
        const [sellerId, addresses] = sellers[(n + j) % sellers.length];
        const address = addresses[(n + j) % addresses.length];
        const [noun, type] = pick(NOUN);
        const status = pickStatus();
        const shipped = status !== 'PENDING';
        const [carrier, prefix] = pick(CARRIERS);
        items.push({
            itemId: `${orderId}-${j}`,
            sellerId: String(sellerId),
            name: `${pick(ADJ)} ${noun}`,
            type,
            status,
            pickup: {
                id: `${orderId}-PICKUP-${j}`,
                pickUpAdressId: String(address.address_id),
                seller_id: String(sellerId),
                pickup_label: address.pickup_label,
                city: address.city,
                address: address.address,
                pincode: address.pincode,
            },
            ...(shipped && {
                carrier,
                trackingNumber: `${prefix}${hex(12)}`,
                shipmentId: `${orderId}-SHIP-${j}`,
                statusEventAt: new Date(Math.min(now, createdAt.getTime() + (1 + Math.floor(rand() * 96)) * 3_600_000)),
            }),
        });
    }

    const order = {
        id: orderId,
        customer,
        status: orderStatus(items.map((i) => i.status)),
        priority: pick(['low', 'normal', 'high']),
        channel: pick(['web', 'app']),
        createdAt,
        items: items.map((i) => ({
            item_id: i.itemId, name: i.name, type: i.type, sellerId: i.sellerId,
            shipped: Boolean(i.carrier), pickUpAdress: i.pickup, status: i.status,
        })),
    };

    const view = {
        _id: orderId,
        customer,
        status: order.status,
        priority: order.priority,
        channel: order.channel,
        createdAt,
        projectedAt: new Date(now),
        items: items.map((i) => ({
            itemId: i.itemId,
            sellerId: i.sellerId,
            name: i.name,
            type: i.type,
            pickUpAdress: {
                id: i.pickup.id, pickup_label: i.pickup.pickup_label, city: i.pickup.city,
                address: i.pickup.address, pincode: i.pickup.pincode,
            },
            status: i.status,
            statusEventAt: i.statusEventAt ?? createdAt,
            ...(i.carrier && {
                shipmentStatus: i.status, shipmentId: i.shipmentId, carrier: i.carrier, trackingNumber: i.trackingNumber,
            }),
        })),
    };

    const iso = (d) => d.toISOString();
    const doc = {
        orderId,
        customer,
        priority: order.priority,
        channel: order.channel,
        sellerIds: [...new Set(items.map((i) => i.sellerId))],
        createdAt: iso(createdAt),
        updatedAt: iso(new Date(Math.max(...view.items.map((i) => i.statusEventAt.getTime())))),
        items: view.items.map((i) => ({
            itemId: i.itemId,
            sellerId: i.sellerId,
            name: i.name,
            status: i.status,
            statusEventAt: iso(i.statusEventAt),
            ...(i.carrier && {
                shipmentStatus: i.shipmentStatus, shipmentId: i.shipmentId, carrier: i.carrier, trackingNumber: i.trackingNumber,
            }),
        })),
    };

    return { order, view, doc };
}

async function remove() {
    const re = { $regex: `^${PREFIX}` };
    const orders = await Order.deleteMany({ id: re });
    const views = await OrderStatusView.deleteMany({ _id: re });
    let indexed = 0;
    if (isSearchEnabled()) {
        const { body } = await osRequest('POST', `/${ORDERS_INDEX}/_delete_by_query?refresh=true`,
            { query: { prefix: { orderId: PREFIX } } }, { timeoutMs: 120000 });
        indexed = body.deleted;
    }
    console.log(JSON.stringify({ removed: { orders: orders.deletedCount, views: views.deletedCount, indexed } }));
}

async function add() {
    if (await Order.exists({ id: `${PREFIX}000001` })) {
        console.log('Demo orders already present (run with --remove first to recreate)');
        return;
    }
    const sellers = await loadSellers();
    if (isSearchEnabled()) await ensureOrdersIndex();
    const now = Date.now();

    for (let start = 1; start <= TOTAL; start += BATCH) {
        const batch = Array.from({ length: Math.min(BATCH, TOTAL - start + 1) }, (_, k) => makeOrder(start + k, sellers, now));
        await Order.insertMany(batch.map((b) => b.order), { ordered: true });
        await OrderStatusView.collection.insertMany(batch.map((b) => b.view), { ordered: true });
        if (isSearchEnabled()) {
            const ndjson = batch.flatMap((b) => [
                JSON.stringify({ index: { _index: ORDERS_INDEX, _id: b.doc.orderId } }),
                JSON.stringify(b.doc),
            ]).join('\n') + '\n';
            const { body } = await osRequest('POST', '/_bulk', ndjson, { timeoutMs: 120000 });
            if (body.errors) throw new Error(`Bulk index failed: ${JSON.stringify(body.items.find((i) => i.index?.error))}`);
        }
        console.log(`added ${start + batch.length - 1} / ${TOTAL}`);
    }
    if (isSearchEnabled()) await osRequest('POST', `/${ORDERS_INDEX}/_refresh`);
    console.log(JSON.stringify({ added: TOTAL }));
}

await Promise.all([connectToMongoDb(), connectToPostgres()]);
try {
    await (process.argv.includes('--remove') ? remove() : add());
} finally {
    await Promise.all([disconnectFromMongodb(), disconnectFromPostgres()]);
}
