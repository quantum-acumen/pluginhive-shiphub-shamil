import type { Shipment } from '../types';
import { graphqlRequest } from '../http/graphql-client';
import { SHIPMENTS_BY_ORDER_QUERY } from '../graphql/shipments/queries';
import { CREATE_SHIPMENT } from '../graphql/shipments/mutations';
import { type Paged, idempotencyHeaders } from './shared';

export const fetchShipmentsByOrder = async (args: {
  id: string;
  page: number;
  limit: number;
}, accessToken: string): Promise<Paged<Shipment>> => {


    const res = await graphqlRequest<{ shipmentsByOrder: Paged<Shipment> }>(SHIPMENTS_BY_ORDER_QUERY, {
        orderId: args.id,
        page: args.page,
        limit: args.limit,
    },accessToken);
    return res.shipmentsByOrder;
};

export const createShipment = async ({
  orderId,
  trackingNumber,
  carrier,
  idempotencyKey,
}: Pick<Shipment, 'orderId' | 'carrier' | 'trackingNumber'> & { idempotencyKey?: string }, 
accessToken: string) => {
    const { createShipment } = await graphqlRequest<{ createShipment: Shipment }>(
        CREATE_SHIPMENT,
        { input: { orderId, carrier, trackingNumber } },
        accessToken,
        { headers: idempotencyHeaders(idempotencyKey) },
    );
    return createShipment;
};