import { SHIPMENT_FIELDS } from "./fragments.ts";

export const SHIPMENTS_BY_ORDER_QUERY = /* GraphQL */ `
  query ShipmentsByOrder($orderId: ID!, $page: Int!, $limit: Int!) {
    shipmentsByOrder(orderId: $orderId, page: $page, limit: $limit) {
      data { ...ShipmentFields }
      page limit total totalPages
    }
  }
  ${SHIPMENT_FIELDS}
`;