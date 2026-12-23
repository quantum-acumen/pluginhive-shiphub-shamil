// Evidence for the seller orders search (GET /search/orders): what the API
// returns and why. Run inside the api container (dev/test stack only: it
// places a few real orders to measure indexing latency):
//
//   docker compose exec -T -e LOG_LEVEL=error api npm run -s search:evidence > evidence/search-evidence.txt
//
// 0. the OpenSearch "orders" index: mapping, count, one document (_id = order ID)
// 1. filter search (status + carrier + date): the API answer, MongoDB explain(),
//    and OpenSearch explain() of the same filters with free text
// 2. typo searches (customer, product): the API answer + matched terms from explain()
// 3. fallback: the same requests with OpenSearch unreachable
// 4. indexing latency: orders placed through the API, time until searchable,
//    and the shiphub_search_index_latency_seconds metric
import { config } from '../src/core/config/config.js';
import { connectToMongoDb, disconnectFromMongodb } from '../src/core/config/mongodb.js';
import { postgresPool } from '../src/core/config/postgres.js';
import { signJwt } from '../src/core/security/jwt.js';
import { ORDERS_INDEX, ORDERS_MAPPING, isSearchEnabled, osRequest } from '../src/core/clients/opensearch.js';
import { OrderStatusView } from '../src/modules/orders/read-model/orderStatusView.model.js';
import { buildSellerItemsQuery } from '../src/modules/orders/read-model/orderStatusView.queries.js';
import { buildOrderSearch, searchOrders } from '../src/modules/orders/search/order-search.service.js';
import { getSellerItems, normalizeSellerItemFilters } from '../src/modules/sellers/seller.service.js';

if (!isSearchEnabled()) {
    console.log('OPENSEARCH_URL not set: nothing to show');
    process.exit(1);
}

const API = 'http://127.0.0.1:3000';
const SELLER = 2;
const show = (title, value) =>
    console.log(`\n===== ${title} =====\n${typeof value === 'string' ? value : JSON.stringify(value, null, 2)}`);
const day = (offset) => new Date(Date.now() - offset * 86_400_000).toISOString().slice(0, 10);

// ---- tokens (same claims the login issues) ---------------------------------
async function token(role, sql, param) {
    const { rows } = await postgresPool.query(sql, param ? [param] : []);
    return signJwt({ sub: role === 'SELLER' ? String(param) : 'ADMIN', role, userId: rows[0].user_id },
        config.jwtSecret, { ttlSeconds: 600 });
}
const sellerToken = await token('SELLER', 'SELECT user_id FROM sellers WHERE seller_id = $1', SELLER);
const adminToken = await token('ADMIN', "SELECT user_id FROM auth_users WHERE role = 'ADMIN' ORDER BY user_id LIMIT 1");

/** GET /search/orders as the seller: { status, ms, source, pageInfo, rows } */
async function searchApi(query) {
    const started = Date.now();
    const res = await fetch(`${API}/search/orders?${new URLSearchParams({ limit: '5', ...query })}`, {
        headers: { Authorization: `Bearer ${sellerToken}` },
    });
    const ms = Date.now() - started;
    const json = await res.json();
    if (!res.ok) return { httpStatus: res.status, ms, error: json };
    const { data, pageInfo, source } = json.data;
    return {
        request: `GET /search/orders?${new URLSearchParams({ limit: '5', ...query })}`,
        httpStatus: res.status,
        ms,
        source,
        pageInfo,
        rows: data.map((r) => ({
            orderId: r.orderId, itemId: r.item_id, date: r.createdAt?.slice(0, 10), customer: r.customer,
            product: r.name, status: r.status, carrier: r.carrier, trackingNumber: r.trackingNumber,
        })),
    };
}

/** Terms the fuzzy query matched, read from an explain() tree: weight(customer:priya in 12) -> customer:priya */
const matchedTerms = (explanation) =>
    [...new Set((JSON.stringify(explanation ?? {}).match(/weight\(([^ )]+)/g) ?? []).map((w) => w.slice(7)))];

await connectToMongoDb();
console.log(`Captured ${new Date().toISOString()}  (seller ${SELLER})`);
// One untimed request of each kind first, so the timings below are not cold-cache numbers.
await searchApi({ status: 'IN_TRANSIT' });
await searchApi({ search: 'warm up' });

// ---- 0. Index ---------------------------------------------------------------
await osRequest('POST', `/${ORDERS_INDEX}/_refresh`);
show('0. Index mapping (text = searched by words/typos, keyword = exact filters and IDs)', ORDERS_MAPPING);
show('0. Document count (one document per order)', (await osRequest('GET', `/${ORDERS_INDEX}/_count`)).body.count);
const sampleId = (await OrderStatusView.findOne({ items: { $elemMatch: { sellerId: String(SELLER), carrier: 'SWIFT_POST' } } })
    .sort({ createdAt: -1 }).lean())._id;
const { body: sampleDoc } = await osRequest('GET', `/${ORDERS_INDEX}/_doc/${encodeURIComponent(sampleId)}`);
show(`0. GET /${ORDERS_INDEX}/_doc/${sampleId}: the document ID is the order ID`, {
    _id: sampleDoc._id, 'idEqualsOrderId': sampleDoc._id === sampleDoc._source.orderId, _source: sampleDoc._source,
});

// ---- 1. Filter search -------------------------------------------------------
const filterQuery = { status: 'IN_TRANSIT', carrier: 'SWIFT_POST', from: day(60), to: day(0) };
show('1a. Filter search through the API (filters only -> MongoDB)', await searchApi(filterQuery));

const { pipeline, filter } = buildSellerItemsQuery({ sellerId: String(SELLER), ...normalizeSellerItemFilters(filterQuery), limit: 5 });
const mongoExplain = await OrderStatusView.aggregate(pipeline).explain('executionStats');
const qp = mongoExplain.queryPlanner ?? mongoExplain.stages[0].$cursor.queryPlanner;
const es = mongoExplain.executionStats ?? mongoExplain.stages[0].$cursor.executionStats;
show('1b. MongoDB explain("executionStats") of that query', {
    filter,
    winningPlan: qp.winningPlan.queryPlan ?? qp.winningPlan,
    rejectedPlans: qp.rejectedPlans.length,
    executionStats: {
        nReturned: es.nReturned,
        totalKeysExamined: es.totalKeysExamined,
        totalDocsExamined: es.totalDocsExamined,
        executionTimeMillis: es.executionTimeMillis,
    },
    note: 'before/after index comparison for every filter: evidence/seller-items-explain.txt',
});

// The same filters inside OpenSearch (used when free text is present).
const freeTextWithFilters = { sellerId: SELLER, ...normalizeSellerItemFilters({ ...filterQuery, search: 'mug' }), limit: 3 };
const osFiltered = await searchOrders(freeTextWithFilters, { explain: true });
show('1c. OpenSearch: filters + free text "mug": request', buildOrderSearch(freeTextWithFilters));
show('1c. OpenSearch: result', {
    took_ms: osFiltered.took,
    total: osFiltered.hits.total.value,
    hits: osFiltered.hits.hits.map((h) => ({
        _id: h._id, matched_queries: h.matched_queries ?? [],
        text_items: h.inner_hits.text_items.hits.hits.map((i) => i.fields['items.itemId'][0]),
    })),
});
show('1c. OpenSearch explain() of the first hit (filters are non-scoring; the score comes from the text)',
    osFiltered.hits.hits[0]?._explanation ?? 'no hits');

// ---- 2. Typo searches -------------------------------------------------------
// A real customer and product of this seller, then a typo of each.
const real = await OrderStatusView.findOne({ _id: /^DEMO-/, 'items.sellerId': String(SELLER) }).sort({ createdAt: -1 }).lean();
const realItem = real.items.find((i) => i.sellerId === String(SELLER));
const swap = (word) => (word.length >= 4 ? word[0] + word[2] + word[1] + word.slice(3) : word);   // Priya -> Pirya
const dropOne = (word) => (word.length >= 5 ? word.slice(0, 2) + word.slice(3) : word);           // Coffee -> Cofee
const customerTypo = real.customer.split(' ').map(swap).join(' ');
const productTypo = realItem.name.split(' ').map(dropOne).join(' ');

for (const [label, query, correct] of [
    ['2a. Typo in the customer name (search box)', { search: customerTypo }, real.customer],
    ['2b. Typo in the product name (product filter)', { product: productTypo }, realItem.name],
    ['2c. Typo in customer + product together, with a status filter', { customer: customerTypo, product: productTypo, status: realItem.status }, `${real.customer} / ${realItem.name}`],
]) {
    show(`${label}: "${Object.values(query).join('", "')}" (correct: ${correct})`, await searchApi(query));
    // customer/product are non-scoring filters, so their explain() has no term
    // weights; the same text as a scored search shows which indexed terms it hit.
    const texts = [query.search, query.customer, query.product].filter(Boolean);
    const terms = [];
    for (const text of texts) {
        const body = await searchOrders({ sellerId: SELLER, ...normalizeSellerItemFilters({ search: text }), limit: 1 }, { explain: true });
        terms.push(...matchedTerms(body.hits.hits[0]?._explanation));
    }
    show(`${label}: terms the fuzzy query matched (explain() of search=${texts.map((t) => `"${t}"`).join(', ')})`, terms);
}

// ---- 3. Fallback --------------------------------------------------------------
// In this process only: point the search client at a closed port, then run the
// same service call the API runs.
const realUrl = config.opensearchUrl;
config.opensearchUrl = 'http://127.0.0.1:9';
const fallback = async (query) => {
    const started = Date.now();
    const page = await getSellerItems({ sellerId: SELLER, filters: query, page: 1, limit: 5 });
    return {
        filters: query, ms: Date.now() - started, source: page.source, pageInfo: page.pageInfo,
        rows: page.data.map((r) => `${r.orderId} ${r.customer} / ${r.name} / ${r.status}`),
    };
};
show('3. OpenSearch unreachable: same service call falls back to MongoDB', [
    await fallback({ search: real.customer }),
    await fallback({ search: customerTypo }),
    await fallback(filterQuery),
]);
config.opensearchUrl = realUrl;

// ---- 4. Indexing latency ------------------------------------------------------
// Place orders through the API (admin), then poll the search as the seller.
const { rows: catalog } = await postgresPool.query(
    `SELECT i.item_id FROM items i JOIN pickup_addresses a ON a.address_id = i.pickup_address_id AND a.seller_id = i.seller_id
     WHERE i.seller_id = $1 ORDER BY i.item_id LIMIT 1`, [SELLER]);
const placed = [];
for (let n = 1; n <= 5; n++) {
    const customer = `Evidence Shopper ${Date.now().toString(36)}${n}`;
    const res = await fetch(`${API}/graphql`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({
            query: 'mutation($input: CreateOrderInput) { createOrder(input: $input) { id createdAt } }',
            variables: { input: { customer, priority: 'normal', items: [{ item_id: catalog[0].item_id }] } },
        }),
    });
    const json = await res.json();
    const placedAt = Date.now();
    const orderId = json.data?.createOrder?.id;
    // Poll the free-text search (with a typo) until the new order shows up.
    let visibleAfterMs = null;
    for (let i = 0; i < 100 && orderId; i++) {
        const hit = await searchApi({ search: customer.replace('Shopper', 'Shoper') });
        if (hit.source === 'opensearch' && hit.rows.some((r) => r.orderId === orderId)) {
            visibleAfterMs = Date.now() - placedAt;
            break;
        }
        await new Promise((r) => setTimeout(r, 100));
    }
    placed.push({ orderId: orderId ?? json.errors, customer, visibleInSearchAfterMs: visibleAfterMs });
}
show('4a. Orders placed through the API -> found by typo search (index refresh interval: 1 s)', placed);

async function metricLines(url) {
    try {
        const text = await (await fetch(url, { signal: AbortSignal.timeout(5000) })).text();
        return text.split('\n').filter((l) => l.includes('shiphub_search_index') && l.includes('index="orders"')).join('\n')
            || '(no samples yet)';
    } catch (error) {
        return `(could not read ${url}: ${error.message})`;
    }
}
show('4b. api /metrics: orders index writes and latency (OrderCreated = create)', await metricLines(`${API}/metrics`));
show('4c. shiphub-worker /metrics (shipment status events = update)', await metricLines('http://shiphub-worker:9464/metrics'));

await new Promise((r) => setTimeout(r, 12000));   // a couple of Prometheus scrapes (every 5 s)
const promQuery = 'histogram_quantile(0.95, sum by (le, index, operation) (rate(shiphub_search_index_latency_seconds_bucket{index="orders"}[5m])))';
try {
    const res = await fetch(`http://prometheus:9090/api/v1/query?query=${encodeURIComponent(promQuery)}`, { signal: AbortSignal.timeout(5000) });
    show(`4d. Indexing latency p95 (Prometheus): ${promQuery}`, (await res.json()).data?.result ?? []);
} catch (error) {
    show('4d. Indexing latency p95 (Prometheus)', `could not reach Prometheus: ${error.message}`);
}

await postgresPool.end();
await disconnectFromMongodb();
