import { HttpError } from '../lib/http-error.js';
import { buildPaginatedResponse } from '../utils/pagination.js';
import { findShipmentsByIdsForSeller, findShipmentsByItemIds, findShipmentsForSeller } from '../repositories/shipment.repository.js';
import { findSellerItemsPage } from '../models/read-models/orderStatusView.queries.js';
import { findSellerItemMatches } from './order-search.service.js';
import { mapShipmentStatusToItemStatus } from '../constants/item-status.js';
import { isSearchEnabled } from '../lib/opensearch.js';
import { searchShipments } from './shipment-search.service.js';
import { logger } from '../lib/logger.js';
import {
  findSellersWithPickupCount,
  findSellersWithoutPickupAddresses,
  findSellerById,
  findSellersByIds,
} from '../repositories/seller.repositories.js';

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_TEXT = 100;   // the order model's maxlength for customer and item name

const isRealDate = (value) => {
    const d = new Date(`${value}T00:00:00.000Z`);
    return !Number.isNaN(d.getTime()) && d.toISOString().startsWith(value);
};

/**
 * Query/GraphQL filters -> clean values. Throws 400 on a bad date or text
 * that is too long. Empty strings mean "no filter".
 */
export function normalizeSellerItemFilters(filters = {}) {
    const text = (value, field) => {
        if (value === undefined || value === null) return null;
        const trimmed = String(value).trim();
        if (trimmed.length > MAX_TEXT) {
            throw HttpError.badRequest(`${field} must be at most ${MAX_TEXT} characters`, {
                code: 'BAD_USER_INPUT', details: { [field]: `at most ${MAX_TEXT} characters` },
            });
        }
        return trimmed || null;
    };
    const upper = (value, field) => text(value, field)?.toUpperCase() ?? null;
    const date = (value, field) => {
        const v = text(value, field);
        if (v && !(DATE_RE.test(v) && isRealDate(v))) {
            throw HttpError.badRequest(`${field} must be a date (YYYY-MM-DD)`, {
                code: 'BAD_USER_INPUT', details: { [field]: 'YYYY-MM-DD' },
            });
        }
        return v;
    };

    const result = {
        status: upper(filters.status, 'status'),
        carrier: upper(filters.carrier, 'carrier'),
        trackingNumber: upper(filters.trackingNumber, 'trackingNumber'),
        orderId: text(filters.orderId, 'orderId'),
        from: date(filters.from, 'from'),
        to: date(filters.to, 'to'),
        // searchQuery: older clients
        search: text(filters.search ?? filters.searchQuery, 'search'),
        customer: text(filters.customer, 'customer'),
        product: text(filters.product, 'product'),
    };
    if (result.from && result.to && result.from > result.to) {
        throw HttpError.badRequest('from must be on or before to', {
            code: 'BAD_USER_INPUT', details: { from: 'on or before to' },
        });
    }
    return result;
}

/**
 * Seller items list, newest order first, paged by order: a page is `limit`
 * orders and lists this seller's matching items in them (pageInfo.total
 * counts orders). Used by GET /search/orders and the GraphQL sellerItems query.
 *
 *   Filters only (status, carrier, trackingNumber, from/to, orderId):
 *     MongoDB order_status_view, on the SELLER_ITEM_INDEXES.
 *   Free text (search, customer, product):
 *     OpenSearch "orders" picks the page of matching orders and items (fuzzy
 *     names); MongoDB loads them with the same filters.
 *     If OpenSearch is off or fails, the MongoDB query matches the text
 *     itself (case-insensitive "contains", no typo tolerance).
 *
 * The result says which path answered: source = "opensearch" | "database".
 */
export async function getSellerItems({
  sellerId,
  filters = {},
  page = 1,
  limit = 20,
}) {
    const safeSellerId = Number(sellerId);
    if (!Number.isInteger(safeSellerId) || safeSellerId <= 0) {
        throw HttpError.badRequest('sellerId must be a positive integer', {
        code: 'BAD_USER_INPUT',
        details: { sellerId: 'must be a positive integer' },
        });
    }

    const safePage = Math.max(1, Number.parseInt(page, 10) || 1);
    const safeLimit = Math.min(100, Math.max(1, Number.parseInt(limit, 10) || 20));
    const skip = (safePage - 1) * safeLimit;

    const { search, customer, product, ...exact } = normalizeSellerItemFilters(filters);
    const base = { sellerId: String(safeSellerId), ...exact, skip, limit: safeLimit };
    const toPage = ({ rows, total }, source) => ({
        ...buildPaginatedResponse({ data: rows, total, page: safePage, limit: safeLimit }),
        source,
    });

    if ((search || customer || product) && isSearchEnabled()) {
        try {
            // OpenSearch picks the page of orders; MongoDB loads them (and
            // checks the filters again), in the same newest-first order.
            const { orderIds, itemIds, total } = await findSellerItemMatches({
                sellerId: safeSellerId, search, customer, product, ...exact, page: safePage, limit: safeLimit,
            });
            if (!orderIds.length) return toPage({ rows: [], total }, 'opensearch');
            const { rows } = await findSellerItemsPage(
                { ...base, orderIds, itemIds, skip: 0 },
                { countTotal: false },
            );
            return toPage({ rows, total }, 'opensearch');
        } catch (error) {
            logger.warn('Order search unavailable, using MongoDB', {
                event: 'search.query.failed', outcome: 'fallback', index: 'orders', error,
            });
        }
    }

    return toPage(await findSellerItemsPage({ ...base, text: { search, customer, product } }), 'database');
}

/**
 * getSellerItems plus each item's shipment (Postgres, the source of truth),
 * the same values the GraphQL SellerItem.shipment/status resolvers give.
 */
export async function searchSellerOrderItems({ sellerId, filters, page, limit }) {
    const result = await getSellerItems({ sellerId, filters, page, limit });
    const shipments = await findShipmentsByItemIds(result.data.map((r) => r.item_id), sellerId);
    return {
        ...result,
        data: result.data.map((row) => {
            const shipment = shipments.get(String(row.item_id)) ?? null;
            return {
                ...row,
                status: mapShipmentStatusToItemStatus(shipment?.status) ?? row.status,
                shipment,
            };
        }),
    };
}

export async function getSellersWithPickupCount({
  pickup_address_count,
  allowgreater = false,
} = {}) {
  let parsedCount = null;

  if (pickup_address_count !== undefined && pickup_address_count !== null) {
    parsedCount = Number(pickup_address_count);
    if (!Number.isInteger(parsedCount) || parsedCount < 0) {
      throw HttpError.badRequest('pickup_address_count must be a non-negative integer', {
        code: 'BAD_USER_INPUT',
        details: { pickup_address_count: 'must be a non-negative integer' },
      });
    }
  }

  return findSellersWithPickupCount({
    pickupAddressCount: parsedCount,
    allowGreater: Boolean(allowgreater),
  });
}

export async function getSellersWithoutPickupAddresses() {
  return findSellersWithoutPickupAddresses();
}

export async function getSellerById(id) {
  const sellerId = Number(id);
  if (!Number.isInteger(sellerId) || sellerId <= 0) {
    throw HttpError.badRequest('Seller id must be a positive integer', {
      code: 'BAD_USER_INPUT',
      details: { id: 'must be a positive integer' },
    });
  }

  const seller = await findSellerById(sellerId);
  if (!seller) {
    throw HttpError.notFound(`Seller not found: ${sellerId}`, {
      code: 'NOT_FOUND',
    });
  }

  return seller;
}

/**
 * Batch-fetches sellers by IDs and returns them in the exact order requested
 * (required by GraphQL DataLoader).
 */
export async function getSellersByIds(ids = []) {
    if (!Array.isArray(ids) || ids.length === 0) {
        return [];
    }

    const numericIds = ids.map(Number);
    if (numericIds.some((id) => !Number.isInteger(id) || id <= 0)) {
        throw HttpError.badRequest('All seller IDs must be positive integers', {
        code: 'BAD_USER_INPUT',
        details: { ids: 'must contain only positive integers' },
        });
    }

    const uniqueIds = [...new Set(numericIds)];
    const sellers = await findSellersByIds(uniqueIds);
    const sellerById = new Map(sellers.map((s) => [s.id, s]));
    return numericIds.map((id) => sellerById.get(id) ?? null);
}


export async function getSellerShipments({
  sellerId,
  filters = {},
  page = 1,
  limit = 20,
}) {
    const safeSellerId = Number(sellerId);
    if (!Number.isInteger(safeSellerId) || safeSellerId <= 0) {
        throw HttpError.badRequest('sellerId must be a positive integer', {
        code: 'BAD_USER_INPUT',
        details: { sellerId: 'must be a positive integer' },
        });
    }

    const safePage = Math.max(1, Number.parseInt(page, 10) || 1);
    const safeLimit = Math.min(100, Math.max(1, Number.parseInt(limit, 10) || 20));

    const status = filters.status ? String(filters.status).trim().toUpperCase() : null;
    const carrier = filters.carrier ? String(filters.carrier).trim().toUpperCase() : null;
    const search = filters.search?.trim() || null;
    const customer = filters.customer?.trim() || null;
    const product = filters.product?.trim() || null;
    const toPage = (rows, total) => buildPaginatedResponse({ data: rows, total, page: safePage, limit: safeLimit });

    if (isSearchEnabled()) {
        try {
            const { ids, total } = await searchShipments({
                sellerId: safeSellerId, status, carrier, search, customer, product,
                page: safePage, limit: safeLimit,
            });
            // Search picks the page; Postgres (source of truth) supplies the rows.
            return toPage(await findShipmentsByIdsForSeller(ids, safeSellerId), total);
        } catch (error) {
            logger.warn('Shipment search unavailable, using Postgres', {
                event: 'search.query.failed', outcome: 'fallback', error,
            });
        }
    }

    // Escape LIKE wildcards so text is matched as typed.
    const likeText = (value) => value?.replace(/[\\%_]/g, '\\$&') || null;
    const { rows, total } = await findShipmentsForSeller({
        sellerId: safeSellerId,
        status,
        carrier,
        search: likeText(search),
        customer: likeText(customer),
        product: likeText(product),
        limit: safeLimit,
        offset: (safePage - 1) * safeLimit,
    });

    return toPage(rows, total);
}

