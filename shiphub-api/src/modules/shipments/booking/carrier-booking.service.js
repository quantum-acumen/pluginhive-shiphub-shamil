import { ADAPTERS } from '../../carriers/index.js';
import { HttpError } from '../../../core/errors/http-error.js';
import { logger } from '../../../core/observability/logger.js';
import { handleBookingConfirm } from './booking-confirm.publisher.js';
import {
    reserveShipmentBooking,
    markShipmentBooked,
    markShipmentBookingOutcome,
} from '../shipment.repository.js';
import { validateSellerQuote } from './seller-quote.validator.js';
import { indexNewShipment } from '../search/shipment-search.service.js';
import { findOrderItemNames } from '../../orders/index.js';
import { orderFailureOutcome, recordLabelPurchase } from '../../../core/observability/metrics.js';

/**
 * Buys a label and counts the outcome in shiphub_labels_purchased_total
 * (carrier and outcome only; never the seller, quote or shipment).
 */
export async function purchaseShippingLabel(args) {
    const seen = { carrier: null, replayed: false };
    try {
        const shipment = await bookLabel(args, seen);
        recordLabelPurchase(seen.carrier, seen.replayed ? 'replayed' : 'purchased');
        return shipment;
    } catch (error) {
        recordLabelPurchase(seen.carrier, orderFailureOutcome(error));
        throw error;
    }
}

async function bookLabel({
    quoteId,
    idempotencyKey,
    sellerId,
}, seen) {

   const sellerQuote = await validateSellerQuote({sellerId, quoteId})
   seen.carrier = sellerQuote.carrier_code;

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
                seen.replayed = true;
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
