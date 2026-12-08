import { HttpError } from '../lib/http-error.js';
import { shopRates } from './carrier-rate.service.js';

import { findOrderItemForSeller } from '../repositories/seller.repositories.js';
import { getEnabledCarriers } from '../repositories/carrier.repository.js';
import { createShippingQuotes } from '../repositories/shipping-quote.repository.js';

export async function getShippingRatesForItem({
    itemId,
    sellerId,
}) {
    const { orderId, item } = await findOrderItemForSeller({
        itemId,
        sellerId
    }) || {};

    if (!item) {
        throw HttpError.notFound(
            'Item not found or does not belong to this seller'
        );
    }

    const pickupAddress = item.pickupAddress;
    
    if (!pickupAddress) {
        throw HttpError.badRequest(
            'Please configure a pickup address before shipping'
        );
    }

    /** should remove rmv */ 
    const tempDeliveryPincode = { pincode: '682001'} // remove once proper delivery address schema added

    const deliveryAddress = item.deliveryAddressSnapshot || tempDeliveryPincode;

    if (!deliveryAddress?.pincode) {
        throw HttpError.badRequest(
            'Delivery pincode is unavailable'
        );
    }

    /** should remove rmv */ 
    const tempRandomWeight = Number((Math.random() * 4.5 + 0.5).toFixed(2)); // remove once proper wight field added

    const weightKg = Number(item.weightKg) || tempRandomWeight;

    if (!Number.isFinite(weightKg) || weightKg <= 0) {
        throw HttpError.badRequest(
            'Item has invalid shipping weight'
        );
    }

    const carrierRecords = await getEnabledCarriers()
    const result = await shopRates({
        itemId,
        sellerId,
        fromPincode: pickupAddress.pincode,
        toPincode: deliveryAddress.pincode,
        weightKg,
        carrierRecords,
    });

    const savedQuotes = await createShippingQuotes({
        orderId,
        itemId,
        sellerId,
        shipment: {
           fromPincode: pickupAddress.pincode,
           toPincode: deliveryAddress.pincode,
           weightKg,
        },
        rates: result.rates,
    });

    // 1. Group savedQuotes by carrierCode
    const quotesByCarrier = savedQuotes.reduce((acc, quote) => {
        const list = acc.get(quote.carrierCode) ?? [];
        list.push(quote);
        
        acc.set(quote.carrierCode, list);
            return acc;
    }, new Map());

    // 2. Replace each carrier's raw rates array with its matching savedQuotes
    const updatedResults = result.results.map((carrierRes) => ({
        ...carrierRes,
        rates: quotesByCarrier.get(carrierRes.carrier) ?? [],
    }));

    const { rates: _discardedRates, ...restResult } = result;

    return {
    ...restResult,
    results: updatedResults,
    };

}