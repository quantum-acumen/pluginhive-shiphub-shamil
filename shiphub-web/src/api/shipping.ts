import { graphqlRequest } from "@/http/graphql-client";
import type { ShippingLabel, ShippingRateSearch } from '@/types/shipping.types';
import {SHIPPING_RATES, PURCHASE_LABEL } from '@/graphql/shipping/queries' 

export const getShippingRates = async (
    args: { itemId: string },
    accessToken: string,
): Promise<ShippingRateSearch> => {
    const res = await graphqlRequest<{ getShippingRates: ShippingRateSearch }>(
        SHIPPING_RATES, { input: { itemId: args.itemId } }, accessToken,
    );
    return res.getShippingRates;
};

export const purchaseShippingLabel = async (
    args: { quoteId: string; idempotencyKey: string },
    accessToken: string,
): Promise<ShippingLabel> => {
    const res = await graphqlRequest<{ purchaseShippingLabel: ShippingLabel }>(
        PURCHASE_LABEL, { input: args }, accessToken,
    );
    return res.purchaseShippingLabel;
};