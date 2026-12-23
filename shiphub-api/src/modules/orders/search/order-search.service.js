import { logger } from '../../../core/observability/logger.js';
import { recordSearchIndexWrite } from '../../../core/observability/metrics.js';
import { ORDERS_INDEX, ensureOrdersIndex, isSearchEnabled, osRequest } from '../../../core/clients/opensearch.js';

/**
 * Order search (OpenSearch index "orders"). One document per order, and the
 * document ID is the order ID.
 *
 * Kept up to date from the order events (the same events that feed the
 * order_status_view read model, see order-status-projection.service.js):
 *   OrderCreated          -> customer, priority, channel, every item
 *   ShipmentStatusChanged -> one item's status, shipment, carrier, tracking number
 *
 * MongoDB/Postgres stay the source of truth; npm run search:rebuild-orders
 * replays the events from them if a write was missed.
 */

const toIso = (value) => {
    const date = value ? new Date(value) : null;
    return date && !Number.isNaN(date.getTime()) ? date.toISOString() : null;
};
const str = (value) => (value === undefined || value === null ? null : String(value));

/**
 * One order event -> the params of the merge script. Returns null for events
 * this index does not use.
 * Item status fields are applied only if the event is newer than the item's
 * statusEventAt, so a late (older) event never overwrites fresher data.
 */
export function toOrderUpdate(event) {
    const eventAt = toIso(event?.occurredAt);
    if (!event?.orderId || !eventAt) return null;

    if (event.type === 'OrderCreated') {
        return {
            orderId: String(event.orderId),
            order: {
                customer: event.customer ?? null,
                priority: event.priority ?? null,
                channel: event.channel ?? null,
                createdAt: toIso(event.createdAt) ?? eventAt,
            },
            items: (event.items ?? []).map((item) => ({
                itemId: str(item.itemId),
                sellerId: str(item.sellerId),
                name: item.name ?? null,
                statusEventAt: eventAt,
                fields: { status: item.status ?? null },
            })),
            updatedAt: eventAt,
        };
    }

    if (event.type === 'ShipmentStatusChanged') {
        return {
            orderId: String(event.orderId),
            order: {},
            items: [{
                itemId: str(event.itemId),
                sellerId: str(event.sellerId),
                name: null,
                statusEventAt: eventAt,
                fields: {
                    status: event.itemStatus ?? null,
                    shipmentStatus: event.shipmentStatus ?? null,
                    shipmentId: str(event.shipmentId),
                    carrier: event.carrier ?? null,
                    trackingNumber: event.trackingNumber ?? null,
                },
            }],
            updatedAt: eventAt,
        };
    }

    return null;
}

/**
 * Creates the document if missing, then merges the event into it:
 * order fields are set when given; each item is found by itemId (added if
 * new) and its status fields are applied only if the event is newer.
 * Dates are toISOString() output (fixed width, UTC), so comparing the
 * strings compares the times.
 */
export const ORDER_MERGE_SCRIPT = {
    lang: 'painless',
    source: `
        def src = ctx._source;
        src.orderId = params.orderId;
        if (src.items == null) { src.items = []; }
        if (src.sellerIds == null) { src.sellerIds = []; }
        for (def e : params.order.entrySet()) {
            if (e.getValue() != null) { src[e.getKey()] = e.getValue(); }
        }
        for (def incoming : params.items) {
            def item = null;
            for (def existing : src.items) {
                if (existing.itemId == incoming.itemId) { item = existing; break; }
            }
            if (item == null) {
                item = ['itemId': incoming.itemId];
                src.items.add(item);
            }
            if (incoming.sellerId != null) {
                item.sellerId = incoming.sellerId;
                if (!src.sellerIds.contains(incoming.sellerId)) { src.sellerIds.add(incoming.sellerId); }
            }
            if (incoming.name != null) { item.name = incoming.name; }
            def stored = item.statusEventAt;
            if (stored == null || stored.compareTo(incoming.statusEventAt) < 0) {
                for (def f : incoming.fields.entrySet()) {
                    if (f.getValue() != null) { item[f.getKey()] = f.getValue(); }
                }
                item.statusEventAt = incoming.statusEventAt;
            }
        }
        if (src.updatedAt == null || src.updatedAt.compareTo(params.updatedAt) < 0) {
            src.updatedAt = params.updatedAt;
        }
    `,
};

export const orderUpsertBody = (params) => ({
    scripted_upsert: true,
    script: { ...ORDER_MERGE_SCRIPT, params },
    upsert: {},
});

let indexReady = null;
const ensureIndexOnce = () => {
    indexReady ??= ensureOrdersIndex().catch((error) => {
        indexReady = null;
        throw error;
    });
    return indexReady;
};

/** _update path; the document ID is the order ID. */
export const orderDocPath = (orderId) =>
    `/${ORDERS_INDEX}/_update/${encodeURIComponent(String(orderId))}?retry_on_conflict=3`;

/**
 * Applies one order event to the orders index. Never throws: the event's
 * write has already been committed. writtenAt = when the source write
 * happened, for the indexing latency metric.
 */
export async function indexOrderEvent(event, writtenAt = event?.occurredAt, { recordMetric = true } = {}) {
    if (!isSearchEnabled()) return;
    const params = toOrderUpdate(event);
    if (!params) return;
    const operation = event.type === 'OrderCreated' ? 'create' : 'update';

    try {
        await ensureIndexOnce();
        await osRequest('POST', orderDocPath(params.orderId), orderUpsertBody(params));
        if (recordMetric) recordSearchIndexWrite('orders', operation, 'success', writtenAt);
        logger.debug('Order indexed for search', {
            event: 'search.order.index', eventType: event.type, orderId: params.orderId,
        });
    } catch (error) {
        if (recordMetric) recordSearchIndexWrite('orders', operation, 'failure');
        logger.error('Order search indexing failed', {
            event: 'search.order.index.failed', outcome: 'failure',
            eventType: event.type, orderId: params.orderId, error,
        });
    }
}

const escapeWildcard = (value) => value.replace(/[\\*?]/g, '\\$&');

// Inner hits per order: well above the items one seller has in one order.
// Inner hits run a sub-query per hit, so only ever ask for one page of orders.
const MAX_ITEMS_PER_ORDER = 100;

/** Name filter: whole words with small typos (fuzzy), or the start of the name as typed. */
const nameQuery = (field, value) => ({
    bool: {
        minimum_should_match: 1,
        should: [
            { match: { [field]: { query: value, operator: 'and', fuzziness: 'AUTO' } } },
            { match_phrase_prefix: { [field]: { query: value } } },
        ],
    },
});

const itemIdsOnly = (name) => ({ name, size: MAX_ITEMS_PER_ORDER, _source: false, docvalue_fields: ['items.itemId'] });

/**
 * OpenSearch query for the free-text part of the seller items list: one page
 * of this seller's orders (newest first) that match the text and filters.
 * Pure, so it can be tested. The database then loads those orders and applies
 * the filters again (see getSellerItems), so the index never decides on its
 * own what the seller sees.
 *
 *   customer  fuzzy on the order's customer name          (order level)
 *   product   fuzzy on the seller's item name             (item level)
 *   search    fuzzy customer or item name, or part of the order ID or
 *             tracking number
 *   status, carrier, trackingNumber (prefix), from/to: the same filters as
 *   the database, on keyword/date fields.
 *
 * Item IDs come back as inner hits: "items" = every seller item that passes
 * the filters, "text_items" = the ones whose own name/tracking number matched
 * the search. When the search matched the order itself (named queries
 * "customer_text" / "order_id_text"), all the seller's items in it count.
 * (Each clause needs its own name: OpenSearch 2.19 reports nothing when two
 * clauses share one.)
 */
export function buildOrderSearch({
    sellerId, search, customer, product, status, carrier, trackingNumber, orderId, from, to, timeZone,
    page = 1, limit = 20,
}) {
    const seller = String(sellerId);
    const itemFilter = [{ term: { 'items.sellerId': seller } }];
    if (status) itemFilter.push({ term: { 'items.status': status } });
    if (carrier) itemFilter.push({ term: { 'items.carrier': carrier } });
    if (trackingNumber) {
        itemFilter.push({ prefix: { 'items.trackingNumber': { value: trackingNumber, case_insensitive: true } } });
    }
    if (product) itemFilter.push(nameQuery('items.name', product));

    const filter = [
        { term: { sellerIds: seller } },
        {
            nested: {
                path: 'items',
                query: { bool: { filter: itemFilter } },
                inner_hits: itemIdsOnly('items'),
            },
        },
    ];
    if (customer) filter.push(nameQuery('customer', customer));
    if (orderId) filter.push({ term: { orderId: String(orderId) } });
    if (from || to) {
        filter.push({
            range: {
                createdAt: {
                    ...(from && { gte: `${from}||/d` }),   // start of the "from" day
                    ...(to && { lte: `${to}||/d` }),       // end of the "to" day (lte rounds up)
                    format: 'yyyy-MM-dd',
                    time_zone: timeZone || 'UTC',
                },
            },
        });
    }

    const must = [];
    if (search) {
        const wildcard = `*${escapeWildcard(search)}*`;
        must.push({
            bool: {
                minimum_should_match: 1,
                should: [
                    { match: { customer: { query: search, operator: 'and', fuzziness: 'AUTO', boost: 2, _name: 'customer_text' } } },
                    { wildcard: { orderId: { value: wildcard, case_insensitive: true, _name: 'order_id_text' } } },
                    {
                        nested: {
                            path: 'items',
                            score_mode: 'max',
                            query: {
                                bool: {
                                    filter: itemFilter,
                                    minimum_should_match: 1,
                                    should: [
                                        { match: { 'items.name': { query: search, operator: 'and', fuzziness: 'AUTO' } } },
                                        { wildcard: { 'items.trackingNumber': { value: wildcard, case_insensitive: true } } },
                                    ],
                                },
                            },
                            inner_hits: itemIdsOnly('text_items'),
                        },
                    },
                ],
            },
        });
    }

    return {
        from: (page - 1) * limit,
        size: limit,
        track_total_hits: true,
        _source: false,
        query: { bool: { filter, must } },
        sort: [{ createdAt: 'desc' }, { orderId: 'desc' }],
    };
}

export async function searchOrders(params, extra = {}) {
    const { body } = await osRequest('POST', `/${ORDERS_INDEX}/_search`, { ...buildOrderSearch(params), ...extra });
    return body;
}

const ORDER_LEVEL_QUERIES = ['customer_text', 'order_id_text'];

/** Search response -> the page's order IDs and matched seller item IDs (see buildOrderSearch). Pure. */
export function toItemMatches(body, { search } = {}) {
    const itemIds = [];
    const orderIds = [];
    for (const hit of body?.hits?.hits ?? []) {
        const wholeOrder = !search || (hit.matched_queries ?? []).some((q) => ORDER_LEVEL_QUERIES.includes(q));
        const inner = hit.inner_hits?.[wholeOrder ? 'items' : 'text_items']?.hits?.hits ?? [];
        const ids = inner.flatMap((h) => h.fields?.['items.itemId'] ?? []);
        if (!ids.length) continue;
        orderIds.push(hit._id);
        itemIds.push(...ids);
    }
    return { orderIds, itemIds, total: body?.hits?.total?.value ?? 0, tookMs: body?.took ?? null };
}

/** One page of matching orders + seller item IDs, from OpenSearch. Throws if search is down. */
export async function findSellerItemMatches(params) {
    const matches = toItemMatches(await searchOrders(params), params);
    logger.debug('Order search page', {
        event: 'search.query', index: 'orders', total: matches.total,
        orders: matches.orderIds.length, items: matches.itemIds.length, tookMs: matches.tookMs,
    });
    return matches;
}
