import { ADAPTERS } from '../integrations/carriers/index.js';
import { HttpError } from '../lib/http-error.js';
import { logger } from '../lib/logger.js';
import { handleBookingConfirm } from '../publishers/booking-confirm.publisher.js';
import {
    reserveShipmentBooking,
    markShipmentBooked,
    markShipmentBookingOutcome,
} from '../repositories/shipment.repository.js';
import { validateSellerQuote } from '../validators/sellerQuote.validator.js';
import { indexNewShipment } from './shipment-search.service.js';
import { findOrderItemNames } from '../repositories/order.repository.js';

export async function purchaseShippingLabel({
    quoteId,
    idempotencyKey,
    sellerId,
}) {

   const sellerQuote = await validateSellerQuote({sellerId, quoteId})

   // Copied onto the shipment once, so lists and search never need the order again.
   const { customer, itemName } = await findOrderItemNames(sellerQuote.order_id, sellerQuote.item_id);

   const reservation = await reserveShipmentBooking({
        quoteId,
        sellerId,
        idempotencyKey,
        customer,
        itemName,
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

    // First write of this shipment to search, with the customer and item name
    // stored on it. Later writes only update status/tracking. Never throws.
    await indexNewShipment(shipment);

    // 4. Select the carrier using the saved quote.
    const adapter = ADAPTERS[quote.carrierCode];

    if (!adapter) {
        throw HttpError.badRequest('Carrier adapter not configured');
    }

    // 5. Construct the carrier-specific-independent payload.
    const carrierShipment = {
        reference: shipment.reference,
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

        logger.warn('Shipment booking failed', {
            event: 'shipment.booking.failed',
            outcome: uncertain ? 'unknown' : 'failure',
            shipmentId: shipment.id,
            quoteId,
            carrierCode: quote.carrierCode,
            error,
        });

        throw error;
    }

    // 7. Persist the carrier response first, then announce it: the worker
    // must never see a booking event for a shipment still in BOOKING.
    const booked = await markShipmentBooked({
        shipmentId: shipment.id,
        booking,
    });

    logger.info('Shipment booked', {
        event: 'shipment.booked',
        outcome: 'success',
        shipmentId: booked.id,
        quoteId,
        carrierCode: quote.carrierCode,
    });

    // The booking is already committed; a failed publish must not turn a
    // paid label into an error for the seller.
    try {
        await handleBookingConfirm({ shipment: booked });
    } catch (error) {
        logger.error('Booking confirmation publish failed', {
            event: 'booking.publish.failed',
            outcome: 'failure',
            shipmentId: booked.id,
            error,
        });
    }

    return booked;
}
