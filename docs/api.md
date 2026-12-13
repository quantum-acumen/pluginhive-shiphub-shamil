# ShipHub API Reference

| Property | Value |
| :--- | :--- |
| **GraphQL Endpoint** | `POST /graphql` |
| **Auth Base Path** | `/api/auth` |
| **Content-Type** | `application/json` |
| **Auth Header** | `Authorization: Bearer <jwt_access_token>` |

---

## Table of Contents
* [Authentication (REST)](#authentication-rest)
* [Enums](#enums)
* [Queries](#queries)
* [Mutations](#mutations)
* [Error Handling](#error-handling)

---

## Authentication (REST)

### 1. Login
`POST /api/auth/login`

Authenticate with email and password to receive an access token and set an HTTP-only refresh cookie.

**Request Body**
```json
{
  "email": "seller@shiphub.in",
  "password": "ChangeMe123456!"
}
```

| Field | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| `email` | `string` | Yes | Registered email address (`ADMIN` or `SELLER`). |
| `password` | `string` | Yes | Account password. |

**Responses**
* **`200 OK`**
  ```json
  {
    "accessToken": "<jwt_access_token>",
    "user": {
      "userId": 2,
      "email": "seller@shiphub.in",
      "role": "SELLER",
      "sellerId": 2
    }
  }
  ```
* **`401 Unauthorized`** — `{ "error": "Invalid email or password" }`
* **`429 Too Many Requests`** — `{ "error": "Too many authentication attempts, please try again later." }`

---

### 2. Refresh Token
`POST /api/auth/refresh`

Rotates the active HTTP-only `refreshToken` cookie and issues a new access token.

**Responses**
* **`200 OK`** — `{ "accessToken": "<new_jwt_access_token>" }`
* **`401 Unauthorized`** — `{ "error": "Invalid or expired refresh session" }`

---

### 3. Logout
`POST /api/auth/logout`

Revokes the current refresh session family and clears authentication cookies.

**Responses**
* **`200 OK`** — `{ "message": "Logged out successfully" }`

---

## Enums

| Enum | Values |
| :--- | :--- |
| `OrderStatus` | `Pending`, `Processing`, `Shipped`, `Delivered`, `Cancelled` |
| `Priority` | `low`, `normal`, `high` |
| `CarrierCode` | `MOCK_EXPRESS`, `SWIFT_POST` |
| `CarrierOperationStatus` | `SUCCESS`, `FAILED`, `TIMEOUT`, `CIRCUIT_OPEN` |
| `ShipmentStatus` | `BOOKING`, `BOOKED`, `UNKNOWN`, `FAILED` (ShipHub booking states) and the carrier statuses `LABEL_CREATED`, `PICKED_UP`, `IN_TRANSIT`, `AT_TRANSIT_HUB`, `AT_DESTINATION_HUB`, `OUT_FOR_DELIVERY`, `DELIVERY_ATTEMPT_FAILED`, `RETURN_INITIATED`, `RETURNED`, `DELIVERED`, `CANCELLED` |
| Item status | `PENDING`, `BOOKED`, `IN_TRANSIT`, `OUT_FOR_DELIVERY`, `DELIVERY_ATTEMPT_FAILED`, `RETURN_INITIATED`, `RETURNED`, `DELIVERED`, `CANCELLED` |

---

## Queries

### 1. List Orders (`orders`)
Fetch paginated orders with optional search and status filters.

| Argument | Type | Default | Description |
| :--- | :--- | :--- | :--- |
| `page` | `Int` | `1` | Page number. |
| `limit` | `Int` | `20` | Items per page. |
| `status` | `String` | `null` | Filter by order status. |
| `priority` | `Priority` | `null` | Filter by `low`, `normal`, or `high`. |
| `search` | `String` | `null` | Search by customer name or item. |

```graphql
query ListOrders(\$page: Int, limit: Int, status: String, priority: Priority, search: String) {
  orders(page: \$page, limit: limit, status: status, priority: priority, search: search) {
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
```

<details>
<summary>Example Response (200 OK)</summary>

```json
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
```
</details>

---

### 2. Get Order (`order`)
Retrieve a single order and its item pickup addresses by order ID.

| Argument | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| `id` | `String!` | Yes | Order identifier (e.g., `ORD-001`). |

```graphql
query GetOrder(\$id: String!) {
  order(id: \$id) {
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
```

<details>
<summary>Example Response (200 OK)</summary>

```json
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
```
</details>

---

### 3. List Shipped Orders (`shippedOrders`)
Retrieve paginated orders marked as shipped.

| Argument | Type | Default | Description |
| :--- | :--- | :--- | :--- |
| `page` | `Int` | `1` | Page number. |
| `limit` | `Int` | `20` | Items per page. |

```graphql
query ListShippedOrders(page: Int, limit: Int) {
  shippedOrders(page: page, limit: limit) {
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
```

---

### 4. Get Seller (`seller`)
Retrieve a seller's profile and paginated shipped items.

| Argument | Type | Default | Description |
| :--- | :--- | :--- | :--- |
| `id` | `Int!` | Required | Seller ID. |
| `shippedItems(limit)` | `Int` | `5` | Max nested shipped items to return. |

```graphql
query GetSeller(id: Int!, limit: Int) {
  seller(id: \$id) {
    seller_id
    name
    email
    shippedItems(limit: \$limit) {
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
```

---

### 5. List Catalog Items (`catalogItems`)
Search available items in the catalog.

| Argument | Type | Default | Description |
| :--- | :--- | :--- | :--- |
| `search` | `String` | `null` | Search term. |
| `limit` | `Int` | `null` | Maximum results to return. |

```graphql
query ListCatalogItems(search: String, limit: Int) {
  catalogItems(search: search, limit: limit) {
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
```

---

### 6. List Seller Items (`sellerItems`)
Retrieve paginated order items assigned to the authenticated seller.

| Argument | Type | Default | Description |
| :--- | :--- | :--- | :--- |
| `filters` | `SellerItemFilter` | `null` | Filter by `{ status, orderId, search }`. |
| `page` | `Int` | `1` | Page number. |
| `limit` | `Int` | `20` | Items per page. |

```graphql
query ListSellerItems(\$filters: SellerItemFilter, page: Int, limit: Int) {
  sellerItems(filters: \$filters, page: page, limit: limit) {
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
```

---

### 7. Get Carrier Shipment (`carrierShipment` & `carrierShipmentByItem`)
Retrieve shipment tracking and label metadata by shipment UUID or item ID.

| Query | Argument | Type | Description |
| :--- | :--- | :--- | :--- |
| `carrierShipment` | `id` | `ID!` | Shipment UUID. |
| `carrierShipmentByItem` | `itemId` | `ID!` | Order item ID. |

```graphql
query GetCarrierShipmentByItem(\$itemId: ID!) {
  carrierShipmentByItem(itemId: \$itemId) {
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
```

---

### 8. Shipment Tracking (`shipmentTracking`)
Tracking for one shipment by its UUID. Event and shipment statuses are the carrier's own; `itemStatus` is the rigid order-item status derived from them. Sellers can only read their own shipments; admins can read any. `refresh: true` pulls the latest from the carrier first.

| Argument | Type | Default | Description |
| :--- | :--- | :--- | :--- |
| `shipmentId` | `ID!` | Required | Shipment UUID. |
| `refresh` | `Boolean` | `false` | Fetch live tracking from the carrier before answering. |

```graphql
query ShipmentTracking($shipmentId: ID!, $refresh: Boolean) {
  shipmentTracking(shipmentId: $shipmentId, refresh: $refresh) {
    shipmentId
    shipmentReference
    itemId
    carrier
    trackingNumber
    status
    carrierStatus
    itemStatus
    lastTrackedAt
    events { eventId status description location occurredAt }
  }
}
```

---

## Mutations

### 1. Create Order (`createOrder`)
Create a new order with one or more catalog items.

| Input Field | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| `customer` | `String!` | Yes | Customer full name. |
| `priority` | `Priority!` | Yes | `low`, `normal`, or `high`. |
| `items` | `[OrderItemInput!]!` | Yes | Array of `{ item_id: String! }`. |
| `note` | `String` | No | Optional order note. |

```graphql
mutation CreateOrder(\$input: CreateOrderInput!) {
  createOrder(input: \$input) {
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
```

**Variables**
```json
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
```

---

### 2. Update Order Status (`updateOrderStatus`)
Transition an existing order to a new status.

| Argument | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| `id` | `ID!` | Yes | Order ID. |
| `status` | `OrderStatus!` | Yes | Target status (`Pending`, `Processing`, `Shipped`, `Delivered`, `Cancelled`). |

```graphql
mutation UpdateOrderStatus(id: ID!, status: OrderStatus!) {
  updateOrderStatus(id: id, status: status) {
    id
    status
    updatedAt
  }
}
```

---

### 3. Get Shipping Rates (`getShippingRates`)
Shop live carrier rates for an order item and persist temporary quotes.

| Input Field | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| `itemId` | `ID!` | Yes | Order item ID. |

```graphql
mutation GetShippingRates(\$input: ShippingRateInput!) {
  getShippingRates(input: \$input) {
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
```

---

### 4. Purchase Shipping Label (`purchaseShippingLabel`)
Book a shipment from an active quote and generate a shipping label.

| Input Field | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| `quoteId` | `ID!` | Yes | Quote UUID returned by `getShippingRates`. |
| `idempotencyKey` | `String!` | Yes | Unique client-generated key (e.g., UUID) to make retries safe. |

```graphql
mutation PurchaseShippingLabel(\$input: PurchaseShippingLabelInput!) {
  purchaseShippingLabel(input: \$input) {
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
```

---

## Error Handling

GraphQL errors return standard error objects with `extensions.code`:

```json
{
  "errors": [
    {
      "message": "Quote has expired",
      "locations": [{ "line": 2, "column": 3 }],
      "path": ["purchaseShippingLabel"],
      "extensions": {
        "code": "BAD_USER_INPUT"
      }
    }
  ],
  "data": null
}
```
