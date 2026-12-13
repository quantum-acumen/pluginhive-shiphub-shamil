const ORDER_SUMMARY_FIELDS = /* GraphQL */ `
  fragment OrderSummaryFields on Order {
    id customer status priority channel createdAt updatedAt
  }
`;

const ORDER_ITEM_FIELDS = /* GraphQL */ `
  fragment OrderItemFields on OrderItem {
    item_id name type sellerId status
    pickUpAdress { id, seller_id, label, city, 
    address pincode }
    seller {name email}

  }
`;

// List view: only what the table needs (no items), paginated on the server
export const ORDERS_QUERY = /* GraphQL */ `
  query Orders($status: String, $search: String, $priority: Priority, $page: Int, $limit: Int) {
    orders(status: $status, search: $search, priority: $priority, page: $page, limit: $limit) {
      data { id customer status priority }
      itemStatusCounts { status count }
      pageInfo { page limit total totalPages }
    }
  }
`;

export const ORDER_QUERY = /* GraphQL */ `
  query Order($id: String!) {
    order(id: $id) {
      ...OrderSummaryFields
      items { ...OrderItemFields }
    }
  }
  ${ORDER_SUMMARY_FIELDS}
  ${ORDER_ITEM_FIELDS}
`;