import { config } from '../config/config.js';

// Tiny OpenSearch client over fetch: no extra dependency.
// With OPENSEARCH_URL unset, isSearchEnabled() is false and callers skip search.
export const SHIPMENTS_INDEX = 'shipments';

export const isSearchEnabled = () => Boolean(config.opensearchUrl);

export async function osRequest(method, path, body, { allow = [], timeoutMs = 5000 } = {}) {
    const res = await fetch(`${config.opensearchUrl}${path}`, {
        method,
        headers: { 'Content-Type': path.includes('/_bulk') ? 'application/x-ndjson' : 'application/json' },
        body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
        signal: AbortSignal.timeout(timeoutMs),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok && !allow.includes(res.status)) {
        const reason = json?.error?.reason ?? json?.error?.type ?? res.statusText;
        throw new Error(`OpenSearch ${method} ${path} failed (${res.status}): ${reason}`);
    }
    return { status: res.status, body: json };
}

// text  = split into words, for searching (customer, item name)
// keyword = exact value, for filters/sort (IDs, status, carrier, tracking number)
export const SHIPMENTS_MAPPING = {
    dynamic: 'strict',
    properties: {
        shipmentId:        { type: 'keyword' },
        shipmentReference: { type: 'keyword' },
        orderId:           { type: 'keyword' },
        itemId:            { type: 'keyword' },
        sellerId:          { type: 'keyword' },
        customer:          { type: 'text', fields: { raw: { type: 'keyword' } } },
        itemName:          { type: 'text' },
        trackingNumber:    { type: 'keyword' },
        carrier:           { type: 'keyword' },
        status:            { type: 'keyword' },
        carrierStatus:     { type: 'keyword' },
        createdAt:         { type: 'date' },
        updatedAt:         { type: 'date' },
    },
};

// One document per order; document ID = order ID. Items are nested so a
// filter like "seller 7's item with status SHIPPED" matches within one item,
// never sellerId from one item and status from another.
export const ORDERS_INDEX = 'orders';

export const ORDERS_MAPPING = {
    dynamic: 'strict',
    properties: {
        orderId:   { type: 'keyword' },
        customer:  { type: 'text', fields: { raw: { type: 'keyword' } } },
        priority:  { type: 'keyword' },
        channel:   { type: 'keyword' },
        sellerIds: { type: 'keyword' },   // every seller with an item in the order
        createdAt: { type: 'date' },
        updatedAt: { type: 'date' },
        items: {
            type: 'nested',
            properties: {
                itemId:         { type: 'keyword' },
                sellerId:       { type: 'keyword' },
                name:           { type: 'text', fields: { raw: { type: 'keyword' } } },
                status:         { type: 'keyword' },
                shipmentStatus: { type: 'keyword' },
                shipmentId:     { type: 'keyword' },
                carrier:        { type: 'keyword' },
                trackingNumber: { type: 'keyword' },
                statusEventAt:  { type: 'date' },
            },
        },
    },
};

async function ensureIndex(index, mappings) {
    const { status } = await osRequest('HEAD', `/${index}`, undefined, { allow: [404] });
    if (status === 200) return false;
    // Creating an index can take several seconds; 400 = another process created it meanwhile.
    await osRequest('PUT', `/${index}`, { mappings }, { allow: [400], timeoutMs: 30000 });
    return true;
}

export const ensureShipmentsIndex = () => ensureIndex(SHIPMENTS_INDEX, SHIPMENTS_MAPPING);
export const ensureOrdersIndex = () => ensureIndex(ORDERS_INDEX, ORDERS_MAPPING);
