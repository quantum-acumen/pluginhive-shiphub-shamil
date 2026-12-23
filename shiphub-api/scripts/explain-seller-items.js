// Query analysis for the seller items list (GET /search/orders, GraphQL
// sellerItems): runs the exact query the API builds (buildSellerItemsQuery)
// with explain("executionStats") for each filter, first with no secondary
// index on order_status_view, then with SELLER_ITEM_INDEXES.
//
//   docker compose exec -T -e LOG_LEVEL=warn api node scripts/explain-seller-items.js > evidence/seller-items-explain.txt
//
// Drops and rebuilds the order_status_view indexes: dev/test stack only.
import { connectToMongoDb, disconnectFromMongodb } from '../src/core/config/mongodb.js';
import { OrderStatusView } from '../src/modules/orders/read-model/orderStatusView.model.js';
import { buildSellerItemsQuery } from '../src/modules/orders/read-model/orderStatusView.queries.js';

const SELLER = process.env.SELLER_ID ?? '2';
const LIMIT = 20;


await connectToMongoDb();
const collection = OrderStatusView.collection;

const out = (line = '') => console.log(line);
const section = (title) => out(`\n===== ${title} =====`);
const day = (offset) => new Date(Date.now() - offset * 86_400_000).toISOString().slice(0, 10);

// Real values from the data, so every filter returns rows.
const sample = await collection.findOne(
    { items: { $elemMatch: { sellerId: SELLER, carrier: 'SWIFT_POST', status: 'IN_TRANSIT' } } },
    { sort: { createdAt: -1 } },
);
const sampleItem = sample.items.find((i) => i.sellerId === SELLER && i.carrier === 'SWIFT_POST');

const CASES = [
    ['default list (no filter)', {}],
    ['status = IN_TRANSIT', { status: 'IN_TRANSIT' }],
    ['carrier = SWIFT_POST', { carrier: 'SWIFT_POST' }],
    [`trackingNumber starts with ${sampleItem.trackingNumber.slice(0, 6)}`, { trackingNumber: sampleItem.trackingNumber.slice(0, 6) }],
    [`date ${day(30)} .. ${day(14)}`, { from: day(30), to: day(14) }],
    [`status + carrier + date ${day(60)} .. ${day(0)}`, { status: 'IN_TRANSIT', carrier: 'SWIFT_POST', from: day(60), to: day(0) }],
    ['page 10 of status = DELIVERED', { status: 'DELIVERED', skip: 9 * LIMIT }],
];

/** Stage chain of a plan, top to bottom, e.g. LIMIT > SKIP > FETCH > IXSCAN(seller_status_created). */
function chain(plan) {
    const stages = [];
    for (let node = plan?.queryPlan ?? plan; node;) {
        const extra = node.indexName ? `(${node.indexName})` : '';
        stages.push(`${node.stage}${extra}`);
        node = node.inputStage ?? node.inputStages?.[0];
    }
    return stages.join(' > ');
}

function findIxscan(plan) {
    for (let node = plan?.queryPlan ?? plan; node;) {
        if (node.stage === 'IXSCAN') return node;
        node = node.inputStage ?? node.inputStages?.[0];
    }
    return null;
}

/** The query part of an aggregate explain: top level (SBE) or the first $cursor stage (classic). */
function queryPart(explain) {
    if (explain.queryPlanner) return explain;
    const cursor = explain.stages?.find((s) => s.$cursor)?.$cursor;
    return cursor ?? explain;
}

async function analyse(params) {
    const { filter, pipeline } = buildSellerItemsQuery({ sellerId: SELLER, limit: LIMIT, ...params });
    const explain = queryPart(await OrderStatusView.aggregate(pipeline).explain('executionStats'));
    const stats = explain.executionStats;
    const winning = explain.queryPlanner.winningPlan;
    const ix = findIxscan(winning);
    const total = await OrderStatusView.countDocuments(filter);
    // pageInfo.total: countDocuments(filter) = $match + $group
    const countExplain = queryPart(await collection.aggregate([{ $match: filter }, { $group: { _id: 1, n: { $sum: 1 } } }])
        .explain('executionStats'));
    return {
        count: {
            plan: chain(countExplain.queryPlanner.winningPlan),
            totalKeysExamined: countExplain.executionStats.totalKeysExamined,
            totalDocsExamined: countExplain.executionStats.totalDocsExamined,
            executionTimeMillis: countExplain.executionStats.executionTimeMillis,
        },
        plan: chain(winning),
        sortInMemory: chain(winning).includes('SORT') && !chain(winning).includes('SORT_KEY_GENERATOR'),
        index: ix ? { name: ix.indexName, keyPattern: ix.keyPattern, indexBounds: ix.indexBounds } : null,
        rejectedPlans: explain.queryPlanner.rejectedPlans?.length ?? 0,
        nReturned: stats.nReturned,
        totalKeysExamined: stats.totalKeysExamined,
        totalDocsExamined: stats.totalDocsExamined,
        executionTimeMillis: stats.executionTimeMillis,
        matchingOrders: total,
        filter,
    };
}

async function runAll(label) {
    section(label);
    const results = {};
    for (const [name, params] of CASES) {
        results[name] = await analyse(params);
        const r = results[name];
        out(`\n--- ${name}`);
        out(`plan:   ${r.plan}`);
        out(`index:  ${r.index ? `${r.index.name} ${JSON.stringify(r.index.keyPattern)}` : 'none (COLLSCAN)'}`);
        if (r.index) out(`bounds: ${JSON.stringify(r.index.indexBounds)}`);
        out(`stats:  nReturned=${r.nReturned} keysExamined=${r.totalKeysExamined} docsExamined=${r.totalDocsExamined} ` +
            `time=${r.executionTimeMillis}ms inMemorySort=${r.sortInMemory} rejectedPlans=${r.rejectedPlans} matchingOrders=${r.matchingOrders}`);
        out(`total:  ${r.count.plan}  keysExamined=${r.count.totalKeysExamined} docsExamined=${r.count.totalDocsExamined} time=${r.count.executionTimeMillis}ms`);
    }
    return results;
}

const docCount = await collection.estimatedDocumentCount();
const sellerItems = (await collection.aggregate([
    { $match: { 'items.sellerId': SELLER } }, { $unwind: '$items' }, { $match: { 'items.sellerId': SELLER } }, { $count: 'n' },
]).toArray())[0]?.n;
out(`Captured ${new Date().toISOString()}`);
out(`order_status_view: ${docCount} orders; seller ${SELLER}: ${sellerItems} items. Page size ${LIMIT} orders.`);
section('Query the API runs (status + carrier + date example)');
out(JSON.stringify(buildSellerItemsQuery({ sellerId: SELLER, status: 'IN_TRANSIT', carrier: 'SWIFT_POST', from: day(60), to: day(0), limit: LIMIT }), null, 2));

// ---- before: only the _id index -------------------------------------------
for (const ix of await collection.indexes()) {
    if (ix.name !== '_id_') await collection.dropIndex(ix.name);
}
const before = await runAll('BEFORE: no secondary index (only _id)');

// ---- after: the indexes the model defines ---------------------------------
await OrderStatusView.syncIndexes();
section('Indexes now on order_status_view');
for (const ix of await collection.indexes()) out(`${ix.name}  ${JSON.stringify(ix.key)}`);
const after = await runAll('AFTER: SELLER_ITEM_INDEXES');

section('Summary (docsExamined / keysExamined / ms, before -> after)');
out('| filter | before plan | after plan | docs examined | keys examined | ms | total count: docs examined |');
out('|---|---|---|---|---|---|---|');
for (const [name] of CASES) {
    const b = before[name];
    const a = after[name];
    out(`| ${name} | ${b.plan} | ${a.plan} | ${b.totalDocsExamined} -> ${a.totalDocsExamined} | ` +
        `${b.totalKeysExamined} -> ${a.totalKeysExamined} | ${b.executionTimeMillis} -> ${a.executionTimeMillis} | ` +
        `${b.count.totalDocsExamined} -> ${a.count.totalDocsExamined} |`);
}

await disconnectFromMongodb();
