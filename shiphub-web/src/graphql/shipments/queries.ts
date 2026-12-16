import { SHIPMENT_FIELDS } from "./fragments";

export const SHIPMENTS_BY_ORDER_QUERY = /* GraphQL */ `
  query ShipmentsByOrder($orderId: ID!, $page: Int!, $limit: Int!) {
    shipmentsByOrder(orderId: $orderId, page: $page, limit: $limit) {
      data { ...ShipmentFields }
      page limit total totalPages
    }
  }
  ${SHIPMENT_FIELDS}
`;
export const SHIPMENT_TRACKING_QUERY = /* GraphQL */ `
  query ShipmentTracking($shipmentId: ID!, $refresh: Boolean) {
    shipmentTracking(shipmentId: $shipmentId, refresh: $refresh) {
      shipmentId
      shipmentReference
      itemId
      carrier
      carrierName
      trackingNumber
      status
      carrierStatus
      itemStatus
      lastTrackedAt
      events { eventId status description location occurredAt }
    }
  }
`;

export const SELLER_SHIPMENTS_QUERY = /* GraphQL */ `
  query SellerShipments($filters: SellerShipmentFilter, $page: Int, $limit: Int) {
    sellerShipments(filters: $filters, page: $page, limit: $limit) {
      data {
        id
        shipmentReference
        itemId
        carrier
        trackingNumber
        status
        carrierStatus
        labelUrl
        createdAt
        updatedAt
      }
      pageInfo { page limit total totalPages }
    }
  }
`;
