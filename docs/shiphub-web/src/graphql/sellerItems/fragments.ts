export const ORDER_SUMMARY_FIELDS = /* GraphQL */ `
  fragment OrderSummaryFields on Order {
    id
    customer
    status
    priority
    channel
    createdAt
    updatedAt
  }
`;

export const ORDER_ITEM_FIELDS = /* GraphQL */ `
  fragment OrderItemFields on OrderItem {
    _id
    item_id
    name
    type
    sellerId
    status
    pickUpAdress {
      id
      label
      city
      address
      pincode
    }
  }
`;