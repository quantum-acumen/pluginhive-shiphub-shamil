
import { HttpError } from '../lib/http-error.js';
import { logger } from '../lib/logger.js';
import { summaryForSeller } from '../models/read-models/orderStatusView.queries.js';
import { getSellerShipments, searchSellerOrderItems } from '../services/seller.service.js';

// GET SELLER ITEM SUMMARY
export async function getSellerItemSummary(req, res, next) {
    try {

        const sellerId = req.user?.sellerId;

        if(!sellerId) {
            throw new HttpError(401, "Unable to track authenitcated seller");
        }
      
        const sellerItemSummary = await summaryForSeller(sellerId)

        return res.status(200).json({
            success: true,
            message: 'Seller item fetched succesfully',
            data: sellerItemSummary
        });
    } catch (error) {
        logger.debug(error)
        next(error);
    }
}

// GET SELLER SHIPMENTS (paginated, newest first)
export async function getSellerShipmentsList(req, res, next) {
    try {
        const sellerId = req.user?.sellerId;

        if (!sellerId) {
            throw new HttpError(401, 'Unable to track authenitcated seller');
        }

        const { status, carrier, search, customer, product, page, limit } = req.query;

        const shipments = await getSellerShipments({
            sellerId,
            filters: {
                status: typeof status === 'string' ? status : undefined,
                carrier: typeof carrier === 'string' ? carrier : undefined,
                search: typeof search === 'string' ? search : undefined,
                customer: typeof customer === 'string' ? customer : undefined,
                product: typeof product === 'string' ? product : undefined,
            },
            page,
            limit,
        });

        return res.status(200).json({
            success: true,
            message: 'Seller shipments fetched successfully',
            data: shipments,
        });
    } catch (error) {
        logger.debug(error)
        next(error);
    }
}

const queryString = (value) => (typeof value === 'string' ? value : undefined);

// SEARCH SELLER ORDER ITEMS (paginated, newest order first)
// GET /search/orders?search=alce&customer=&product=&status=DELIVERED&carrier=SWIFT_POST
//     &trackingNumber=SP7&from=2026-12-01&to=2026-12-17&orderId=&page=1&limit=20
export async function searchSellerOrders(req, res, next) {
    try {
        const sellerId = req.user?.sellerId;

        if (!sellerId) {
            throw new HttpError(401, 'Unable to track authenitcated seller');
        }

        const { page, limit, ...query } = req.query;
        const filters = Object.fromEntries(
            ['search', 'customer', 'product', 'status', 'carrier', 'trackingNumber', 'from', 'to', 'orderId']
                .map((key) => [key, queryString(query[key])]),
        );

        const items = await searchSellerOrderItems({ sellerId, filters, page, limit });

        return res.status(200).json({
            success: true,
            message: 'Seller order items fetched successfully',
            data: items,
        });
    } catch (error) {
        logger.debug(error)
        next(error);
    }
}
