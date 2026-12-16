import type { Shipment, ShipmentStatus, ShipmentTracking } from '../types';
import { graphqlRequest } from '../http/graphql-client';
import { SELLER_SHIPMENTS_QUERY, SHIPMENTS_BY_ORDER_QUERY, SHIPMENT_TRACKING_QUERY } from '../graphql/shipments/queries';
import { CREATE_SHIPMENT } from '../graphql/shipments/mutations';
import { type Paged, type ServerPage, fromPage, idempotencyHeaders, orNull } from './shared';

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
  itemId,
  trackingNumber,
  carrier,
  idempotencyKey,
}: Pick<Shipment, 'itemId' | 'carrier' | 'trackingNumber'> & { idempotencyKey?: string }, 
accessToken: string) => {
    const { createShipment } = await graphqlRequest<{ createShipment: Shipment }>(
        CREATE_SHIPMENT,
        { input: { itemId, carrier, trackingNumber } },
        accessToken,
        { headers: idempotencyHeaders(idempotencyKey) },
    );
    return createShipment;
};

export const fetchShipmentTracking = async (
  args: { shipmentId: string; refresh?: boolean },
  accessToken: string,
): Promise<ShipmentTracking> => {
  const res = await graphqlRequest<{ shipmentTracking: ShipmentTracking }>(
    SHIPMENT_TRACKING_QUERY,
    { shipmentId: args.shipmentId, refresh: args.refresh ?? false },
    accessToken,
  );
  return res.shipmentTracking;
};
export const fetchSellerShipments = async (
  args: { status: ShipmentStatus | ''; searchQuery: string; page: number; limit: number },
  accessToken: string,
): Promise<Paged<Shipment>> => {
  const res = await graphqlRequest<{ sellerShipments: ServerPage<Shipment> }>(
    SELLER_SHIPMENTS_QUERY,
    {
      filters: { status: orNull(args.status), search: orNull(args.searchQuery) },
      page: args.page,
      limit: args.limit,
    },
    accessToken,
  );
  return fromPage(res.sellerShipments);
};
