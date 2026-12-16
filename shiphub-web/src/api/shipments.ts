import type { CarrierCode, Shipment, ShipmentStatus, ShipmentTracking } from '../types';
import { graphqlRequest } from '../http/graphql-client';
import { SHIPMENTS_BY_ORDER_QUERY, SHIPMENT_TRACKING_QUERY } from '../graphql/shipments/queries';
import { CREATE_SHIPMENT } from '../graphql/shipments/mutations';
import { type Paged, type ServerPage, fromPage, idempotencyHeaders } from './shared';
import { SellerEndPoints } from './endpoints/sellerEndPonts';
import { authRequest } from '@/http/http-client';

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
    args: {
        status: ShipmentStatus | '';
        carrier: CarrierCode | '';
        searchQuery: string;
        customer: string;
        product: string;
        page: number;
        limit: number;
    },
    accessToken: string,
): Promise<Paged<Shipment>> => {
    // GET /dashboard/shipments?page=1&limit=10&status=DELIVERED&carrier=SWIFT_POST&search=SP79
    const params = new URLSearchParams({ page: String(args.page), limit: String(args.limit) });
    if (args.status) params.set('status', args.status);
    if (args.carrier) params.set('carrier', args.carrier);
    if (args.searchQuery.trim()) params.set('search', args.searchQuery.trim());
    if (args.customer.trim()) params.set('customer', args.customer.trim());
    if (args.product.trim()) params.set('product', args.product.trim());

    const res: { data: ServerPage<Shipment> } = await authRequest(
        `${SellerEndPoints.shipments}?${params}`,
        accessToken,
    );
    return fromPage(res.data);
};
