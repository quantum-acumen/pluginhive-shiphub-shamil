SHIPHUB API

GraphQL Endpoint: POST /graphql
Auth Base Path: /api/auth
Content-Type: application/json

Authentication (REST)


1. Login

POST /api/auth/login
Authenticate with email and password to receive an access token and refresh session.
Request Body:
json
{
  "email": "seller@shiphub.in",
  "password": "ChangeMe123456!"
}
Use code with caution.
Fields:
• email: string — required, valid registered email address (ADMIN or SELLER).
• password: string — required.
200 OK
json
{
  "accessToken": "<jwt_access_token>",
  "user": {
    "userId": 2,
    "email": "seller@shiphub.in",
    "role": "SELLER",
    "sellerId": 2
  }
}
Use code with caution.
401 Unauthorized
json
{
  "error": "Invalid email or password"
}
Use code with caution.
429 Too Many Requests
json
{
  "error": "Too many authentication attempts, please try again later."
}
Use code with caution.

2. Refresh Token

POST /api/auth/refresh
Rotate the active refresh session and issue a new access token.
Request Headers / Cookies:
• Sends the HTTP-only refreshToken cookie (or refresh token payload, depending on client transport).
200 OK
json
{
  "accessToken": "<new_jwt_access_token>"
}
Use code with caution.
401 Unauthorized
json
{
  "error": "Invalid or expired refresh session"
}
Use code with caution.

3. Logout

POST /api/auth/logout
Revoke the current refresh session family and clear authentication cookies.
200 OK
json
{
  "message": "Logged out successfully"
}
Use code with caution.

GraphQL Headers & Enums

Required Header for Protected GraphQL Operations:
http
Authorization: Bearer <jwt_access_token>
Use code with caution.
Enums:
• OrderStatus: Pending | Processing | Shipped | Delivered | Cancelled
• Priority: low | normal | high
• CarrierCode: MOCK_EXPRESS | SWIFT_POST
• CarrierOperationStatus: SUCCESS | FAILED | TIMEOUT | CIRCUIT_OPEN
• ShipmentStatus: BOOKING_PENDING | BOOKED | PICKED_UP | IN_TRANSIT | OUT_FOR_DELIVERY | DELIVERED | FAILED | CANCELLED

Queries


1. List Orders (orders)

List orders with optional filtering and pagination.
Arguments:
• page: Int — optional, default 1.
• limit: Int — optional, default 20.
• status: String — optional, filters by order status.
• priority: Priority (low | normal | high) — optional.
• search: String — optional, searches customer and items.
Operation:
graphql
query ListOrders($page: Int, $limit: Int, $status: String, $priority: Priority, $search: String) {
  orders(page: $page, limit: $limit, status: $status, priority: $priority, search: $search) {
    data {
      id
      customer
      status
      priority
      channel
      items {
        item_id
        name
        type
        status
      }
      createdAt
      updatedAt
    }
    pageInfo {
      page
      total
      totalPages
      limit
    }
  }
}
Use code with caution.
Response (200 OK):
json
{
  "data": {
    "orders": {
      "data": [
        {
          "id": "ORD-001",
          "customer": "Alice Johnson",
          "status": "Pending",
          "priority": "high",
          "channel": "WEB",
          "items": [
            {
              "item_id": "ITEM-101",
              "name": "Smartphone",
              "type": "Electronics",
              "status": "Pending"
            }
          ],
          "createdAt": "2026-12-08T08:00:00.000Z",
          "updatedAt": "2026-12-08T08:00:00.000Z"
        }
      ],
      "pageInfo": {
        "page": 1,
        "total": 50,
        "totalPages": 3,
        "limit": 20
      }
    }
  }
}
Use code with caution.

2. Get Order (order)

Retrieve a single order by its ID.
Arguments:
• id: String! — required, order ID (e.g. ORD-001).
Operation:
graphql
query GetOrder($id: String!) {
  order(id: $id) {
    id
    customer
    status
    priority
    channel
    items {
      item_id
      sellerId
      name
      type
      status
      pickUpAdress {
        id
        label
        city
        address
        pincode
      }
    }
    createdAt
    updatedAt
  }
}
Use code with caution.
Response (200 OK):
json
{
  "data": {
    "order": {
      "id": "ORD-001",
      "customer": "Alice Johnson",
      "status": "Pending",
      "priority": "high",
      "channel": "WEB",
      "items": [
        {
          "item_id": "ITEM-101",
          "sellerId": 2,
          "name": "Smartphone",
          "type": "Electronics",
          "status": "Pending",
          "pickUpAdress": {
            "id": "1",
            "label": "Main Warehouse",
            "city": "Kochi",
            "address": "MG Road, Ernakulam",
            "pincode": "682001"
          }
        }
      ],
      "createdAt": "2026-12-08T08:00:00.000Z",
      "updatedAt": "2026-12-08T08:00:00.000Z"
    }
  }
}
Use code with caution.

3. List Shipped Orders (shippedOrders)

Retrieve paginated orders that have been shipped.
Arguments:
• page: Int — optional, default 1.
• limit: Int — optional, default 20.
Operation:
graphql
query ListShippedOrders($page: Int, $limit: Int) {
  shippedOrders(page: $page, limit: $limit) {
    data {
      id
      customer
      status
      priority
      createdAt
    }
    pageInfo {
      page
      total
      totalPages
      limit
    }
  }
}
Use code with caution.

4. Get Seller (seller)

Retrieve seller details and their paginated shipped items.
Arguments:
• id: Int! — required, seller ID.
• shippedItems(limit: Int = 5): nested pagination argument — optional, default 5.
Operation:
graphql
query GetSeller($id: Int!, $limit: Int) {
  seller(id: $id) {
    seller_id
    name
    email
    shippedItems(limit: $limit) {
      data {
        item_id
        orderId
        customer
        name
        status
        type
      }
      pageInfo {
        page
        total
        totalPages
        limit
      }
    }
  }
}
Use code with caution.

5. List Catalog Items (catalogItems)

Search available catalog items.
Arguments:
• search: String — optional, search query.
• limit: Int — optional, maximum items to return.
Operation:
graphql
query ListCatalogItems($search: String, $limit: Int) {
  catalogItems(search: $search, limit: $limit) {
    item_id
    seller_id
    pickup_id
    name
    type
    seller_name {
      seller_id
      name
    }
  }
}
Use code with caution.

6. List Seller Items (sellerItems)

Retrieve paginated items belonging to a seller with optional filters.
Arguments:
• filters: SellerItemFilter — optional (status, orderId, search).
• page: Int — optional, default 1.
• limit: Int — optional, default 20.
Operation:
graphql
query ListSellerItems($filters: SellerItemFilter, $page: Int, $limit: Int) {
  sellerItems(filters: $filters, page: $page, limit: $limit) {
    data {
      item_id
      orderId
      customer
      name
      type
      status
      pickUpAdress {
        id
        label
        city
        address
        pincode
      }
    }
    pageInfo {
      page
      total
      totalPages
      limit
    }
  }
}
Use code with caution.

7. Get Carrier Shipment (carrierShipment & carrierShipmentByItem)

Retrieve shipment tracking and label details by shipment ID or item ID.
Arguments:
• carrierShipment(id: ID!): id — required, shipment UUID.
• carrierShipmentByItem(itemId: ID!): itemId — required, order item ID.
Operation:
graphql
query GetCarrierShipmentByItem($itemId: ID!) {
  carrierShipmentByItem(itemId: $itemId) {
    id
    itemId
    carrier
    trackingNumber
    service
    pricePaise
    weightGrams
    status
    label {
      id
      shipmentId
      trackingNumber
      labelUrl
      status
    }
    createdAt
    updatedAt
  }
}
Use code with caution.

Mutations


1. Create Order (createOrder)

Create a new order with one or more catalog items.
Input (CreateOrderInput):
• customer: String! — required.
• priority: Priority! (low | normal | high) — required.
• items: [OrderItemInput!]! — required, list of { item_id: String! }.
• note: String — optional.
Operation:
graphql
mutation CreateOrder($input: CreateOrderInput!) {
  createOrder(input: $input) {
    id
    customer
    status
    priority
    items {
      item_id
      name
      type
      status
    }
    createdAt
  }
}
Use code with caution.
Variables:
json
{
  "input": {
    "customer": "Alice Johnson",
    "priority": "high",
    "items": [
      { "item_id": "ITEM-101" }
    ],
    "note": "Handle with care"
  }
}
Use code with caution.

2. Update Order Status (updateOrderStatus)

Transition an existing order to a new status.
Arguments:
• id: ID! — required, order ID.
• status: OrderStatus! (Pending | Processing | Shipped | Delivered | Cancelled) — required.
Operation:
graphql
mutation UpdateOrderStatus($id: ID!, $status: OrderStatus!) {
  updateOrderStatus(id: $id, status: $status) {
    id
    status
    updatedAt
  }
}
Use code with caution.

3. Get Shipping Rates (getShippingRates)

Shop live shipping rates across enabled carriers for a specific item and save temporary quotes.
Input (ShippingRateInput):
• itemId: ID! — required, order item ID.
Operation:
graphql
mutation GetShippingRates($input: ShippingRateInput!) {
  getShippingRates(input: $input) {
    itemId
    totalQuotes
    successfulCarriers
    failedCarriers
    completedAt
    results {
      carrier
      status
      responseTimeMs
      rates {
        quoteId
        carrier
        carrierName
        service
        serviceName
        pricePaise
        currency
        minDays
        maxDays
        expiresAt
      }
    }
  }
}
Use code with caution.
Response (200 OK):
json
{
  "data": {
    "getShippingRates": {
      "itemId": "11",
      "totalQuotes": 2,
      "successfulCarriers": 1,
      "failedCarriers": 1,
      "completedAt": "2026-12-08T08:15:00.000Z",
      "results": [
        {
          "carrier": "MOCK_EXPRESS",
          "status": "SUCCESS",
          "responseTimeMs": 58,
          "rates": [
            {
              "quoteId": "834aaa08-1a2c-45a8-b726-42df76b840bc",
              "carrier": "MOCK_EXPRESS",
              "carrierName": "Mock Express",
              "service": "STANDARD",
              "serviceName": "Standard Delivery",
              "pricePaise": 8000,
              "currency": "INR",
              "minDays": 1,
              "maxDays": 2,
              "expiresAt": "2026-12-08T08:30:00.000Z"
            }
          ]
        },
        {
          "carrier": "SWIFT_POST",
          "status": "FAILED",
          "responseTimeMs": 59,
          "rates": []
        }
      ]
    }
  }
}
Use code with caution.

4. Purchase Shipping Label (purchaseShippingLabel)

Book a shipment and generate a shipping label from an active quote. Uses idempotencyKey to make retries safe.
Input (PurchaseShippingLabelInput):
• quoteId: ID! — required, UUID returned by getShippingRates.
• idempotencyKey: String! — required, unique client-generated key (e.g., UUID) to prevent duplicate bookings.
Operation:
graphql
mutation PurchaseShippingLabel($input: PurchaseShippingLabelInput!) {
  purchaseShippingLabel(input: $input) {
    id
    shipmentId
    itemId
    carrier
    carrierName
    trackingNumber
    labelUrl
    service
    pricePaise
    currency
    status
    createdAt
  }
}
Use code with caution.
Response (200 OK):
json
{
  "data": {
    "purchaseShippingLabel": {
      "id": "lbl_95ea19c3",
      "shipmentId": "95ea19c3-9400-408d-bc7e-ceb67cf3be7d",
      "itemId": "11",
      "carrier": "MOCK_EXPRESS",
      "carrierName": "Mock Express",
      "trackingNumber": "MOCK123456789IN",
      "labelUrl": "https://shiphub.local",
      "service": "STANDARD",
      "pricePaise": 8000,
      "currency": "INR",
      "status": "BOOKED",
      "createdAt": "2026-12-08T08:16:00.000Z"
    }
  }
}
Use code with caution.

Error Responses

GraphQL errors follow the standard GraphQL specification with custom extension codes: