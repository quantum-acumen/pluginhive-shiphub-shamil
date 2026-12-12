export const SELLER_ITEMS_QUERY = /* GraphQL */ `
  query SellerItems($filters: SellerItemFilter, $page: Int, $limit: Int) {
    sellerItems(filters: $filters, page: $page, limit: $limit) {
      data {
        item_id
        orderId
        customer
        name
        type
        status
        pickUpAdress { id label city address pincode }
        shipment { 
            status
            trackingNumber 
            labelUrl 
            trackingEvents {eventId  status description location occurredAt }
            carrierStatus 
            itemId 
            # shipmentReference 
        }
      }
      pageInfo { page limit total totalPages }
    }
  }
`;