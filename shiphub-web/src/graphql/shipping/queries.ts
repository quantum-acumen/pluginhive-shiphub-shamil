export const SHIPPING_RATES = /* GraphQL */ `
    mutation GetShippingRates($input: ShippingRateInput!) {
        getShippingRates(input: $input) {
            # searchId
            itemId
            totalQuotes
            successfulCarriers
            failedCarriers
            completedAt
            results {
                carrier
                status
                responseTimeMs
                # error { code message retryable }
                rates {
                    quoteId carrier carrierName service serviceName
                    pricePaise currency minDays maxDays expiresAt
                }
            }
        }
    }
`;

export const PURCHASE_LABEL = /* GraphQL */ `
    mutation PurchaseShippingLabel($input: PurchaseShippingLabelInput!) {
        purchaseShippingLabel(input: $input) {
        id shipmentId itemId carrierName trackingNumber labelUrl
        service pricePaise currency status
        }
    }
`;