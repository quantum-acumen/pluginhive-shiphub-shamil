import { ADAPTERS } from '../integrations/carriers/index.js';
import { HttpError } from '../lib/http-error.js';
import {
    reserveShipmentBooking,
    markShipmentBooked,
    markShipmentBookingOutcome,
} from '../repositories/shipment.repository.js';
import { validateSellerQuote } from '../validators/sellerQuote.validator.js';

export async function purchaseShippingLabel({
    quoteId,
    idempotencyKey,
    sellerId,
}) {

   await validateSellerQuote({sellerId, quoteId})
   
   const reservation = await reserveShipmentBooking({
        quoteId,
        sellerId,
        idempotencyKey,
    });

    if (reservation.kind !== 'RESERVED') {
        switch (reservation.kind) {
            case 'EXISTING':
                return reservation.shipment;

            case 'NOT_FOUND':
                throw HttpError.notFound('Shipping quote not found');

            case 'ITEM_ALREADY_HAS_SHIPMENT':
                throw HttpError.conflict(
                    'An active shipment already exists for this item'
                );

            default:
                throw HttpError.badRequest(
                    `Unable to reserve shipping quote: ${reservation.kind}`
                );
        }
    }

    const { quote, shipment } = reservation;

    // 4. Select the carrier using the saved quote.
    const adapter = ADAPTERS[quote.carrierCode];

    if (!adapter) {
        throw HttpError.badRequest('Carrier adapter not configured');
    }

    // 5. Construct the carrier-specific-independent payload.
    const carrierShipment = {
        reference: shipment.shipmentId,
        fromPincode: quote.fromPincode,
        toPincode: quote.toPincode,
        weightKg: quote.weightKg,
        service: quote.service,
    };

    // 6. Call external carrier.
    let booking;

    try {
        booking = await adapter.createLabel(carrierShipment);
       
        const trackingNumber = booking?.shipment?.trackingNumber || 
            booking?.trackingNumber

        if (!trackingNumber) {
            throw Object.assign(
                new Error('Invalid carrier booking response'),
                { kind: 'bad_response' }
            );
        }

    } catch (error) {
        const uncertain =
            ['timeout', 'unavailable', 'bad_response'].includes(error.kind) ||
            Number(error.status) >= 500;

        await markShipmentBookingOutcome({
            shipmentId: shipment.id,
            status: uncertain ? 'UNKNOWN' : 'FAILED',
            error,
        });

        throw error;
    }
    
    // 7. Save carrier response using your existing repository.
    return markShipmentBooked({shipmentId: shipment.id, booking});
}