
import { HttpError } from '../lib/http-error.js';
import { logger } from '../lib/logger.js';
import { summaryForSeller } from '../models/read-models/orderStatusView.queries.js';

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