import { ORDER_ITEM_FIELDS, ORDER_SUMMARY_FIELDS } from "./fragments";

export const ORDER_QUERY = /* GraphQL */ `
  query Order($id: ID!) {
    order(id: $id) {
      ...OrderSummaryFields
      items { ...OrderItemFields }
    }
  }
  ${ORDER_SUMMARY_FIELDS}
  ${ORDER_ITEM_FIELDS}
`;

export const UPDATE_ORDER_STATUS = /* GraphQL */ `
  mutation UpdateOrderStatus($id: ID!, $status: OrderStatus!) {
    updateOrderStatus(id: $id, status: $status) { id status }
  }
`;

export const CREATE_ORDER = /* GraphQL */ `
  mutation CreateOrder($input: CreateOrderInput!) {
    createOrder(input: $input) { ...OrderSummaryFields }
  }
  ${ORDER_SUMMARY_FIELDS}
`;