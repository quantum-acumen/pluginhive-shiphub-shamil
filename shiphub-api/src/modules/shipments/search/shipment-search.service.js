import { logger } from '../../../core/observability/logger.js';
import { recordSearchIndexWrite } from '../../../core/observability/metrics.js';
import { SHIPMENTS_INDEX, ensureShipmentsIndex, isSearchEnabled, osRequest } from '../../../core/clients/opensearch.js';

/** Shipment (as mapShipment returns it) -> full search document. */
export function toSearchDoc(shipment) {
    return {
        shipmentId: String(shipment.id),
        shipmentReference: shipment.shipmentReference ?? null,
        orderId: shipment.orderId ?? null,
        itemId: String(shipment.itemId),
        sellerId: String(shipment.sellerId),
        customer: shipment.customer ?? null,
        itemName: shipment.itemName ?? null,
        ...toMutableFields(shipment),
        createdAt: toIso(shipment.createdAt),
    };
}

/** The fields a shipment write can change. Customer and item name are not among them. */
export function toMutableFields(shipment) {
    return {
        trackingNumber: shipment.trackingNumber ?? null,
        carrier: shipment.carrierCode ?? shipment.carrier ?? null,
        status: shipment.status,
        carrierStatus: shipment.carrierStatus ?? null,
        updatedAt: toIso(shipment.updatedAt),
    };
}

const toIso = (value) => (value ? new Date(value).toISOString() : null);

/**
 * Applies params.doc unless the stored document is newer, so a late (older)
 * write never overwrites fresher data. updatedAt is always toISOString()
 * output (fixed width, UTC), so comparing the strings compares the times.
 */
export const GUARDED_MERGE_SCRIPT = {
    lang: 'painless',
    source: `
        String stored = ctx._source.updatedAt;
        String incoming = params.doc.updatedAt;
        if (stored != null && incoming != null && stored.compareTo(incoming) > 0) {
            ctx.op = 'none';
        } else {
            for (entry in params.doc.entrySet()) { ctx._source[entry.getKey()] = entry.getValue(); }
        }
    `,
};

/** Body of an _update that creates the document if missing, else merges it (newest wins). */
export const upsertBody = (doc) => ({
    scripted_upsert: true,
    script: { ...GUARDED_MERGE_SCRIPT, params: { doc } },
    upsert: {},
});

// An upsert into a missing index would create it with a guessed mapping, so
// make sure the real one exists first (once per process; retried after a failure).
let indexReady = null;
const ensureIndexOnce = () => {
    indexReady ??= ensureShipmentsIndex().catch((error) => {
        indexReady = null;
        throw error;
    });
    return indexReady;
};

const docPath = (shipmentId) =>
    `/${SHIPMENTS_INDEX}/_update/${encodeURIComponent(String(shipmentId))}?retry_on_conflict=3`;

/**
 * Called once, when a shipment is created: writes the full document, customer
 * and item name included. Never throws: the shipment is already saved in Postgres.
 */
export async function indexNewShipment(shipment) {
    if (!isSearchEnabled() || !shipment?.id) return;
    try {
        await ensureIndexOnce();
        await osRequest('POST', docPath(shipment.id), upsertBody(toSearchDoc(shipment)));
        recordSearchIndexWrite('shipments', 'create', 'success', shipment.updatedAt ?? shipment.createdAt);
        logger.debug('Shipment indexed for search', { event: 'search.index', shipmentId: shipment.id });
    } catch (error) {
        recordSearchIndexWrite('shipments', 'create', 'failure');
        logger.error('Shipment search indexing failed', {
            event: 'search.index.failed', outcome: 'failure', shipmentId: shipment.id, error,
        });
    }
}

export async function syncShipmentSearch(shipment) {
    if (!isSearchEnabled() || !shipment?.id) return;
    try {
        const { status } = await osRequest(
            'POST',
            docPath(shipment.id),
            { script: { ...GUARDED_MERGE_SCRIPT, params: { doc: toMutableFields(shipment) } } },
            { allow: [404] },
        );
        if (status === 404) {
            await indexNewShipment(shipment);
            return;
        }
        recordSearchIndexWrite('shipments', 'update', 'success', shipment.updatedAt);
    } catch (error) {
        recordSearchIndexWrite('shipments', 'update', 'failure');
        logger.error('Shipment search update failed', {
            event: 'search.update.failed', outcome: 'failure', shipmentId: shipment.id, error,
        });
    }
}

const escapeWildcard = (value) => value.replace(/[\\*?]/g, '\\$&');

/** Name filter: whole words with small typos, or the start of the name as typed. */
const nameFilter = (field, value) => ({
    bool: {
        minimum_should_match: 1,
        should: [
            { match: { [field]: { query: value, operator: 'and', fuzziness: 'AUTO' } } },
            { match_phrase_prefix: { [field]: { query: value } } },
        ],
    },
});

/** OpenSearch query for the seller shipments page. Pure: easy to test. */
export function buildShipmentSearch({
    sellerId, search, status, carrier, customer, product, from, to, timeZone, page, limit,
}) {
    const filter = [{ term: { sellerId: String(sellerId) } }];
    if (status) filter.push({ term: { status } });
    if (carrier) filter.push({ term: { carrier } });
    if (customer) filter.push(nameFilter('customer', customer));
    if (product) filter.push(nameFilter('itemName', product));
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
                    // words in the customer or item name; tolerates small typos
                    { multi_match: { query: search, fields: ['customer^2', 'itemName'], operator: 'and', fuzziness: 'AUTO' } },
                    // any part of the tracking number, order ID or item ID
                    { wildcard: { trackingNumber: { value: wildcard, case_insensitive: true } } },
                    { wildcard: { orderId: { value: wildcard, case_insensitive: true } } },
                    { wildcard: { itemId: { value: wildcard, case_insensitive: true } } },
                ],
            },
        });
    }

    return {
        from: (page - 1) * limit,
        size: limit,
        track_total_hits: true,
        _source: ['shipmentId'],
        query: { bool: { filter, must } },
        sort: [{ createdAt: { order: 'desc' } }, { shipmentId: { order: 'desc' } }],
    };
}

/** One page of matching shipment IDs, in display order. */
export async function searchShipments(params) {
    const { body } = await osRequest('POST', `/${SHIPMENTS_INDEX}/_search`, buildShipmentSearch(params));
    return {
        ids: body.hits.hits.map(({ _source: s }) => s.shipmentId),
        total: body.hits.total.value,
    };
}
