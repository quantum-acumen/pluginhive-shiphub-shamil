import { HttpError } from '../lib/http-error.js';
import { buildPaginatedResponse } from '../utils/pagination.js';
import { findPaginatedItemsBySeller } from '../repositories/seller.repositories.js'
import { escapeRegex } from '../lib/regex.js'
import { findShipmentsByIdsForSeller, findShipmentsForSeller } from '../repositories/shipment.repository.js';
import { isSearchEnabled } from '../lib/opensearch.js';
import { searchShipments } from './shipment-search.service.js';
import { logger } from '../lib/logger.js';
import {
  findSellersWithPickupCount,
  findSellersWithoutPickupAddresses,
  findSellerById,
  findSellersByIds,
} from '../repositories/seller.repositories.js';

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

    const trimmedSearch = filters.searchQuery?.trim();
    const searchRegex = trimmedSearch ? escapeRegex(trimmedSearch) : null;
    const normalizedStatus = filters.status ? String(filters.status).trim().toUpperCase() : null;

    const { rows, total } = await findPaginatedItemsBySeller({
        sellerId: String(safeSellerId),
        statuses: normalizedStatus,
        searchRegex,
        skip,
        limit: safeLimit,
    });

    return buildPaginatedResponse({
        data: rows,
        total,
        page: safePage,
        limit: safeLimit,
    });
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

