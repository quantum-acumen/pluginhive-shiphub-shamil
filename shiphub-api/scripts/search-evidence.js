// Prints evidence for the OpenSearch orders index, using the exact query the
// code builds (buildOrderSearch). Run inside the api container:
//
//   docker compose exec -T api npm run -s search:evidence > evidence/search-evidence.txt
//
// 1. a filter search (seller + status + carrier, keyword fields) with explain: true
// 2. a free-text search with a typo in the customer name
// 3. the indexing latency metric (api: OrderCreated, worker: ShipmentStatusChanged)
import { ORDERS_INDEX, ORDERS_MAPPING, isSearchEnabled, osRequest } from '../lib/opensearch.js';
import { buildOrderSearch, searchOrders } from '../services/order-search.service.js';

if (!isSearchEnabled()) {
    console.log('OPENSEARCH_URL not set: nothing to show');
    process.exit(1);
}

const show = (title, value) =>
    console.log(`\n===== ${title} =====\n${typeof value === 'string' ? value : JSON.stringify(value, null, 2)}`);

console.log(`Captured ${new Date().toISOString()}`);
await osRequest('POST', `/${ORDERS_INDEX}/_refresh`);
show('Index mapping (text = searched by words, keyword = exact filters/IDs)', ORDERS_MAPPING);
show('Document count', (await osRequest('GET', `/${ORDERS_INDEX}/_count`)).body);

// Pick a real order that has a shipped item with a carrier.
const { body: sample } = await osRequest('POST', `/${ORDERS_INDEX}/_search`, {
    size: 1,
    query: {
        bool: {
            filter: [
                { exists: { field: 'customer' } },
                { nested: { path: 'items', query: { exists: { field: 'items.carrier' } } } },
            ],
        },
    },
    sort: [{ updatedAt: 'desc' }],
});
const order = sample.hits.hits[0];
if (!order) {
    console.log('No indexed order with a shipped item: buy a label, or run npm run search:rebuild-orders');
    process.exit(1);
}
const item = order._source.items.find((i) => i.carrier);
show(`Sample document, _id = ${order._id} (the order ID)`, order._source);

// ---- 1. Filter search + explain -------------------------------------------
const filterParams = { sellerId: item.sellerId, status: item.status, carrier: item.carrier, page: 1, limit: 5 };
show('1. Filter search: params', filterParams);
show('1. Filter search: OpenSearch request', { ...buildOrderSearch(filterParams), explain: true });
const filtered = await searchOrders(filterParams, { explain: true });
show('1. Filter search: result', {
    took_ms: filtered.took,
    total: filtered.hits.total.value,
    hits: filtered.hits.hits.map((h) => ({
        _id: h._id,
        customer: h._source.customer,
        sellerItems: h._source.items
            .filter((i) => i.sellerId === item.sellerId)
            .map(({ itemId, status, carrier }) => ({ itemId, status, carrier })),
    })),
});
show('1. Filter search: explain() of the first hit', filtered.hits.hits[0]?._explanation ?? 'no hits');

// ---- 2. Free-text search with a typo --------------------------------------
// Swap two letters inside the longest word of the customer name ("Alice" -> "Ailce").
const word = order._source.customer.split(/\s+/).sort((a, b) => b.length - a.length)[0];
const typo = word.length >= 3 ? word[0] + word[2] + word[1] + word.slice(3) : `${word}x`;
const typoParams = { sellerId: item.sellerId, search: typo, page: 1, limit: 5 };
show('2. Typo search: params', { ...typoParams, correctWord: word });
show('2. Typo search: OpenSearch request', buildOrderSearch(typoParams));
const typoResult = await searchOrders(typoParams, { explain: true });
show('2. Typo search: result', {
    took_ms: typoResult.took,
    total: typoResult.hits.total.value,
    hits: typoResult.hits.hits.map((h) => ({ _id: h._id, score: h._score, customer: h._source.customer })),
});
// Which indexed term the fuzzy query matched, e.g. weight(customer:alice in 3).
const terms = JSON.stringify(typoResult.hits.hits[0]?._explanation ?? {}).match(/weight\([^)]*\)/g) ?? [];
show('2. Typo search: matched terms (from explain)', [...new Set(terms)]);

// ---- 3. Indexing latency metric -------------------------------------------
async function metricLines(url) {
    try {
        const text = await (await fetch(url, { signal: AbortSignal.timeout(5000) })).text();
        return text.split('\n').filter((l) => l.includes('shiphub_search_index')).join('\n') || '(no samples yet)';
    } catch (error) {
        return `(could not read ${url}: ${error.message})`;
    }
}
show('3. Indexing latency: api /metrics (OrderCreated = create, tracking refresh = update)', await metricLines('http://127.0.0.1:3000/metrics'));
show('3. Indexing latency: shiphub-worker /metrics (carrier webhooks = update)', await metricLines('http://shiphub-worker:9464/metrics'));

const promQuery = 'histogram_quantile(0.95, sum by (le, index, operation) (rate(shiphub_search_index_latency_seconds_bucket[15m])))';
try {
    const res = await fetch(`http://prometheus:9090/api/v1/query?query=${encodeURIComponent(promQuery)}`, { signal: AbortSignal.timeout(5000) });
    show(`3. Indexing latency p95 (Prometheus): ${promQuery}`, (await res.json()).data?.result ?? []);
} catch (error) {
    show('3. Indexing latency p95 (Prometheus)', `could not reach Prometheus: ${error.message}`);
}
