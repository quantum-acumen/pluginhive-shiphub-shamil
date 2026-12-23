import { createAppError } from "../../../core/errors/app.errors.js";
import { getQuoteBySellerAndQuoteId } from "../shipment.repository.js";

export async function validateSellerQuote({sellerId, quoteId}) {
    const quote = await getQuoteBySellerAndQuoteId({
        sellerId, 
        quoteId
    });

    if (!quote) {
        throw createAppError(
            'Quote does not belong to seller or quote not found.', 
            'FORBIDDEN',
            403
        )
    }

    return quote;
}