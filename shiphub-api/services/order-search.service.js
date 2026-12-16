import { logger } from '../lib/logger.js';
import { recordSearchIndexWrite } from '../lib/metrics.js';
import { ORDERS_INDEX, ensureOrdersIndex, isSearchEnabled, osRequest } from '../lib/opensearch.js';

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

/**
 * OpenSearch query: a seller's orders. Pure, so it can be tested.
 * Filters (status, carrier) apply to the seller's own items inside one
 * nested item. Free text matches the customer or the seller's item names
 * (small typos allowed), or part of the order ID / tracking number.
 */
export function buildOrderSearch({ sellerId, search, status, carrier, from, to, timeZone, page = 1, limit = 20 }) {
    const seller = String(sellerId);
    const itemFilter = [{ term: { 'items.sellerId': seller } }];
    if (status) itemFilter.push({ term: { 'items.status': status } });
    if (carrier) itemFilter.push({ term: { 'items.carrier': carrier } });

    const filter = [
        { term: { sellerIds: seller } },
        { nested: { path: 'items', query: { bool: { filter: itemFilter } } } },
    ];
    if (from || to) {
        filter.push({
            range: {
                createdAt: {
                    ...(from && { gte: `${from}||/d` }),
                    ...(to && { lte: `${to}||/d` }),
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
                    { match: { customer: { query: search, operator: 'and', fuzziness: 'AUTO', boost: 2 } } },
                    {
                        nested: {
                            path: 'items',
                            score_mode: 'max',
                            query: {
                                bool: {
                                    filter: [{ term: { 'items.sellerId': seller } }],
                                    should: [
                                        { match: { 'items.name': { query: search, operator: 'and', fuzziness: 'AUTO' } } },
                                        { wildcard: { 'items.trackingNumber': { value: wildcard, case_insensitive: true } } },
                                    ],
                                    minimum_should_match: 1,
                                },
                            },
                        },
                    },
                    { wildcard: { orderId: { value: wildcard, case_insensitive: true } } },
                ],
            },
        });
    }

    return {
        from: (page - 1) * limit,
        size: limit,
        track_total_hits: true,
        query: { bool: { filter, must } },
        sort: [{ _score: 'desc' }, { createdAt: 'desc' }, { orderId: 'desc' }],
    };
}

export async function searchOrders(params, extra = {}) {
    const { body } = await osRequest('POST', `/${ORDERS_INDEX}/_search`, { ...buildOrderSearch(params), ...extra });
    return body;
}
